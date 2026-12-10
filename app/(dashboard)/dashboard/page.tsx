"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import dynamic from "next/dynamic"
import { useRouter } from "next/navigation"
import type { CSSProperties } from "react"
import {
  Activity,
  CheckCircle2,
  CircleDot,
  Loader2,
  Maximize2,
  Minimize2,
  Move,
  PencilRuler,
  Pentagon,
  Route,
  Router,
  UserPlus,
  Users,
  Wifi,
  WifiOff,
  X,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { api } from "@/lib/monitoring-api"
import { subscribeCustomerUpdates, subscribeWsConnection } from "@/lib/monitoring-ws"
import {
  CustomerFormSheet,
  type CustomerRecord,
  type SavedCustomerMeta,
  type VpnOption,
} from "@/components/monitoring/customer-form-sheet"
import type {
  DrawMode,
  DrawResult,
  GeoJSONGeometry,
  MapCustomer,
  MapFeature,
  MapViewHandle,
  MoveTarget,
} from "@/components/monitoring/map-view"

const MapViewClient = dynamic(
  () => import("@/components/monitoring/map-view").then((m) => m.MapView),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    ),
  },
)

// ─── Types ────────────────────────────────────────────────────────────────────

type DashboardStats = {
  total_customers: number
  online_count: number
  offline_count: number
  warning_count: number
  active_vpns: number
  total_vpns: number
  avg_latency?: number | null
}

type VpnItem = {
  id: number
  name: string
  vpn_type?: string
  status?: string
  latency_ms?: number | null
}

// ─── Constants ────────────────────────────────────────────────────────────────

// Ikon untuk fitur peta (rute/area/titik) — BUKAN untuk pelanggan
const FEATURE_ICONS = [
  { key: "dot",    label: "Titik",     icon: CircleDot, color: "#3b82f6" },
  { key: "wifi",   label: "WiFi / AP", icon: Wifi,      color: "#06b6d4" },
  { key: "jb",     label: "ODP / JB",  icon: Pentagon,  color: "#8b5cf6" },
  { key: "router", label: "Router",    icon: Router,    color: "#f97316" },
] as const

// ─── KPI Card ─────────────────────────────────────────────────────────────────

function KpiCard({
  title, value, subtitle,
  icon: Icon, iconColor,
}: {
  title: string; value: string | number; subtitle: string
  icon: React.ComponentType<{ className?: string }>; iconColor: string
}) {
  return (
    <Card className="relative overflow-hidden transition-shadow hover:shadow-md">
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-medium text-muted-foreground">{title}</p>
            <p className="mt-1 text-2xl font-bold tracking-tight">{value}</p>
          </div>
          <div className={`flex size-10 items-center justify-center rounded-xl ${iconColor}`}>
            <Icon className="size-5 text-white" />
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
      </CardContent>
    </Card>
  )
}

// ─── Geometry helper ──────────────────────────────────────────────────────────

function drawResultToGeometry(result: DrawResult): {
  featureType: "point" | "line" | "polygon"
  geometry: GeoJSONGeometry
} {
  if (result.type === "point") {
    return {
      featureType: "point",
      geometry: { type: "Point", coordinates: [result.latlng.lng, result.latlng.lat] },
    }
  }
  if (result.type === "line") {
    return {
      featureType: "line",
      geometry: { type: "LineString", coordinates: result.latlngs.map((p) => [p.lng, p.lat]) },
    }
  }
  const ring = result.latlngs.map((p) => [p.lng, p.lat])
  if (ring.length > 0) ring.push(ring[0])
  return { featureType: "polygon", geometry: { type: "Polygon", coordinates: [ring] } }
}

// Module-level SWR cache so navigating back to /dashboard renders immediately
const dashboardCache: {
  stats: DashboardStats | null
  customers: MapCustomer[]
  features: MapFeature[]
  vpns: VpnItem[]
} = {
  stats: null,
  customers: [],
  features: [],
  vpns: [],
}

// ─── Main Component ───────────────────────────────────────────────────────────

export function DashboardClient() {
  const router = useRouter()
  const mapRef = useRef<MapViewHandle | null>(null)
  const audioUpRef   = useRef<HTMLAudioElement | null>(null)
  const audioDownRef = useRef<HTMLAudioElement | null>(null)
  const prevStatusRef = useRef<Record<number, string>>(
    dashboardCache.customers.length > 0
      ? Object.fromEntries(dashboardCache.customers.map((c) => [c.id, c.status]))
      : {},
  )
  const pendingWsRef = useRef<
    Map<number, { status?: string; latency_ms?: number | null; last_check?: string | null }>
  >(new Map())
  const wsFlushTimerRef = useRef<number | null>(null)

  // ── Data state ─────────────────────────────────────────────────────────────
  const [stats,     setStats]     = useState<DashboardStats | null>(() => dashboardCache.stats)
  const [customers, setCustomers] = useState<MapCustomer[]>(() => dashboardCache.customers)
  const [features,  setFeatures]  = useState<MapFeature[]>(() => dashboardCache.features)
  const [vpns,      setVpns]      = useState<VpnItem[]>(() => dashboardCache.vpns)
  const [wsConnected, setWsConnected] = useState(false)

  // ── UI state ───────────────────────────────────────────────────────────────
  const [expanded,     setExpanded]     = useState(false)
  const [query,        setQuery]        = useState("")
  const [statusFilter, setStatusFilter] = useState<"ALL"|"ONLINE"|"OFFLINE"|"WARNING">("ALL")
  const [vpnFilter,    setVpnFilter]    = useState("ALL")

  // Draw (fitur peta)
  const [drawOpen,    setDrawOpen]    = useState(false)
  const [drawMode,    setDrawMode]    = useState<DrawMode>("")
  const [pointPreset, setPointPreset] = useState({ key: "dot", color: "#3b82f6" })

  // Move (pindah posisi titik pelanggan / fitur peta)
  const [moveMode, setMoveMode] = useState(false)
  const [movingTarget, setMovingTarget] = useState<
    | { kind: "customer"; customer: MapCustomer }
    | { kind: "feature"; feature: MapFeature }
    | null
  >(null)
  const [moveFeedback, setMoveFeedback] = useState<{
    type: "saving" | "success" | "error"
    message: string
  } | null>(null)
  const moveFeedbackTimerRef = useRef<number | null>(null)

  const showMoveFeedback = useCallback(
    (type: "saving" | "success" | "error", message: string) => {
      if (moveFeedbackTimerRef.current != null) {
        window.clearTimeout(moveFeedbackTimerRef.current)
        moveFeedbackTimerRef.current = null
      }
      setMoveFeedback({ type, message })
      if (type !== "saving") {
        moveFeedbackTimerRef.current = window.setTimeout(
          () => {
            setMoveFeedback(null)
            moveFeedbackTimerRef.current = null
          },
          type === "error" ? 5000 : 2800,
        )
      }
    },
    [],
  )

  useEffect(() => {
    return () => {
      if (moveFeedbackTimerRef.current != null) {
        window.clearTimeout(moveFeedbackTimerRef.current)
      }
    }
  }, [])

  const activeMoveTarget = useMemo<MoveTarget | null>(() => {
    if (!movingTarget) return null
    return movingTarget.kind === "customer"
      ? { kind: "customer", id: movingTarget.customer.id }
      : { kind: "feature", id: movingTarget.feature.id }
  }, [movingTarget])

  // Dialog simpan fitur peta
  const [featureDialogOpen, setFeatureDialogOpen] = useState(false)
  const [saving,         setSaving]         = useState(false)
  const [draftGeometry,  setDraftGeometry]  = useState<GeoJSONGeometry | null>(null)
  const [draftType,      setDraftType]      = useState<"point"|"line"|"polygon">("point")
  const [draftDrawMode,  setDraftDrawMode]  = useState<DrawMode>("")
  const [editingFeature, setEditingFeature] = useState<MapFeature | null>(null)
  const [featureForm,    setFeatureForm]    = useState({ name: "", icon: "dot", color: "#3b82f6", description: "" })

  // CustomerFormSheet — tambah / edit pelanggan langsung dari peta
  const [customerSheetOpen,     setCustomerSheetOpen]     = useState(false)
  const [clickToAddCustomer,    setClickToAddCustomer]    = useState(false)
  const [editingCustomerRec,    setEditingCustomerRec]    = useState<CustomerRecord | null>(null)
  const [customerInitialLatLng, setCustomerInitialLatLng] = useState<{ lat: number; lng: number } | undefined>(undefined)
  const vpnOptions = useMemo<VpnOption[]>(
    () => vpns.map((v) => ({ id: v.id, name: v.name, status: v.status })),
    [vpns],
  )

  // Konfirmasi sebelum pindah lokasi titik
  type PendingMove =
    | { kind: "customer"; target: MapCustomer; latlng: { lat: number; lng: number } }
    | { kind: "feature";  target: MapFeature;  latlng: { lat: number; lng: number } }
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null)
  const [movingSaving, setMovingSaving] = useState(false)

  useEffect(() => {
    const refresh = () => {
      audioUpRef.current   = new Audio(localStorage.getItem("noc.sound.up")   || "/audio/up.wav")
      audioDownRef.current = new Audio(localStorage.getItem("noc.sound.down") || "/audio/down.wav")
      api.get<{ settings?: { sound_up_url?: string; sound_down_url?: string } }>("/api/settings/monitoring")
        .then((res) => {
          if (res?.settings?.sound_up_url)   audioUpRef.current   = new Audio(res.settings.sound_up_url)
          if (res?.settings?.sound_down_url) audioDownRef.current = new Audio(res.settings.sound_down_url)
        }).catch(() => {})
    }
    refresh()
    window.addEventListener("nexora:sounds-updated", refresh)
    return () => window.removeEventListener("nexora:sounds-updated", refresh)
  }, [])

  useEffect(() => {
    dashboardCache.stats = stats
  }, [stats])

  useEffect(() => {
    dashboardCache.customers = customers
  }, [customers])

  useEffect(() => {
    dashboardCache.features = features
  }, [features])

  useEffect(() => {
    dashboardCache.vpns = vpns
  }, [vpns])

  // ── WebSocket (shared singleton, batched 800ms, skips last_check-only diffs) ─

  useEffect(() => {
    const flushWsUpdates = () => {
      wsFlushTimerRef.current = null
      const batch = pendingWsRef.current
      if (batch.size === 0) return

      const updates = new Map(batch)
      batch.clear()

      let playUp = false
      let playDown = false
      for (const [id, d] of updates) {
        const newStatus = d.status ?? ""
        if (!newStatus) continue
        const prev = prevStatusRef.current[id]
        if (prev && prev !== newStatus) {
          if (newStatus === "ONLINE") playUp = true
          else if (newStatus === "OFFLINE") playDown = true
        }
        prevStatusRef.current[id] = newStatus
      }
      if (playUp) audioUpRef.current?.play().catch(() => {})
      if (playDown) audioDownRef.current?.play().catch(() => {})

      setCustomers((list) => {
        let changed = false
        const next = list.map((c) => {
          const d = updates.get(c.id)
          if (!d) return c
          const nextStatus = d.status || c.status
          const nextLat = d.latency_ms !== undefined ? d.latency_ms : c.latency_ms
          if (nextStatus === c.status && nextLat === c.latency_ms) {
            return c
          }
          changed = true
          return {
            ...c,
            status: nextStatus,
            latency_ms: nextLat,
            last_check: d.last_check !== undefined ? d.last_check : c.last_check,
          }
        })
        return changed ? next : list
      })
    }

    const pendingWs = pendingWsRef.current
    const unsubConn = subscribeWsConnection(setWsConnected)
    const unsubUpdates = subscribeCustomerUpdates((d) => {
      pendingWsRef.current.set(d.customer_id, {
        status: d.status,
        latency_ms: d.latency_ms,
        last_check: d.last_check,
      })
      if (wsFlushTimerRef.current == null) {
        wsFlushTimerRef.current = window.setTimeout(flushWsUpdates, 800)
      }
    })

    return () => {
      unsubConn()
      unsubUpdates()
      if (wsFlushTimerRef.current != null) {
        window.clearTimeout(wsFlushTimerRef.current)
        wsFlushTimerRef.current = null
      }
      pendingWs.clear()
    }
  }, [])

  // ── Initial load (non-blocking independent requests + SWR cache) ───────────

  const loadData = useCallback(() => {
    api
      .get<DashboardStats>("/api/dashboard/stats")
      .then((res) => {
        if (res) setStats(res)
      })
      .catch(() => {})

    api
      .get<{ data?: MapCustomer[] } | MapCustomer[]>("/api/map/customers")
      .then((raw) => {
        const list = Array.isArray(raw) ? raw : raw?.data || []
        const uniq = Array.from(new Map(list.map((c) => [c.id, c])).values())
        prevStatusRef.current = Object.fromEntries(uniq.map((c) => [c.id, c.status]))
        setCustomers(uniq)
      })
      .catch(() => {})

    api
      .get<{ data?: MapFeature[] } | MapFeature[]>("/api/map/features")
      .then((raw) => {
        const list = Array.isArray(raw) ? raw : raw?.data || []
        setFeatures(Array.from(new Map(list.map((f) => [f.id, f])).values()))
      })
      .catch(() => {})

    api
      .get<{ data?: VpnItem[] } | VpnItem[]>("/api/vpn")
      .then((raw) => {
        setVpns(Array.isArray(raw) ? raw : raw?.data || [])
      })
      .catch(() => {})
  }, [])

  const refreshCustomersAndStats = useCallback(async (saved?: SavedCustomerMeta) => {
    if (saved?.customer) {
      const nextCust = saved.customer
      prevStatusRef.current[nextCust.id] = nextCust.status
      setCustomers((prev) => {
        const idx = prev.findIndex((item) => item.id === nextCust.id)
        if (idx === -1) return [...prev, nextCust]
        const copy = prev.slice()
        copy[idx] = { ...copy[idx], ...nextCust }
        return copy
      })
      if (saved.isNew) {
        setStats((prev) =>
          prev
            ? {
                ...prev,
                total_customers: prev.total_customers + 1,
                offline_count:
                  nextCust.status === "OFFLINE" ? prev.offline_count + 1 : prev.offline_count,
                online_count:
                  nextCust.status === "ONLINE" ? prev.online_count + 1 : prev.online_count,
              }
            : prev,
        )
        mapRef.current?.flyTo(saved.latitude, saved.longitude, 16)
      }
      api
        .get<DashboardStats>("/api/dashboard/stats")
        .then((res) => {
          if (res) setStats(res)
        })
        .catch(() => {})
      return
    }

    const [sRes, cRes] = await Promise.allSettled([
      api.get<DashboardStats>("/api/dashboard/stats"),
      api.get<{ data?: MapCustomer[] } | MapCustomer[]>("/api/map/customers"),
    ])
    if (sRes.status === "fulfilled" && sRes.value) setStats(sRes.value)
    if (cRes.status === "fulfilled") {
      const raw = cRes.value
      const list = Array.isArray(raw) ? raw : raw?.data || []
      const map = new Map<number, MapCustomer>(list.map((c) => [c.id, c]))

      // Ensure newly saved customer appears immediately even if map limit is reached
      if (saved?.id && !map.has(saved.id)) {
        try {
          const created = await api.get<MapCustomer>(`/api/customers/${saved.id}`)
          if (created?.id) map.set(created.id, created)
        } catch { /* ignore */ }
      }

      const uniq = Array.from(map.values())
      prevStatusRef.current = Object.fromEntries(uniq.map((c) => [c.id, c.status]))
      setCustomers(uniq)
    }
    if (saved?.isNew) {
      mapRef.current?.flyTo(saved.latitude, saved.longitude, 16)
    }
  }, [])

  useEffect(() => {
    const t = window.setTimeout(() => { void loadData() }, 0)
    return () => window.clearTimeout(t)
  }, [loadData])

  useEffect(() => {
    if (!clickToAddCustomer) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setClickToAddCustomer(false)
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [clickToAddCustomer])

  // ── Filters ────────────────────────────────────────────────────────────────

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim()
    return customers.filter((c) => {
      if (statusFilter !== "ALL" && c.status !== statusFilter) return false
      if (vpnFilter    !== "ALL" && (c.vpn_name || "") !== vpnFilter) return false
      if (!q) return true
      return (
        c.customer_name.toLowerCase().includes(q) ||
        c.customer_code?.toLowerCase().includes(q) ||
        c.ip_address.includes(q)
      )
    })
  }, [customers, query, statusFilter, vpnFilter])

  const statusCounts = useMemo(() => {
    let online = 0
    let offline = 0
    let warning = 0
    for (const c of customers) {
      if (c.status === "ONLINE") online++
      else if (c.status === "OFFLINE") offline++
      else if (c.status === "WARNING") warning++
    }
    return { online, offline, warning }
  }, [customers])

  // ── Draw helpers ───────────────────────────────────────────────────────────

  const presetColor = (key: string) => FEATURE_ICONS.find((t) => t.key === key)?.color ?? "#3b82f6"

  const toggleLineOrPolygon = (mode: "line" | "polygon") => {
    setClickToAddCustomer(false)
    setMoveMode(false)
    setMovingTarget(null)
    setDrawMode((m) => (m === mode ? "" : mode))
    setDrawOpen(true)
  }
  const togglePointPreset = (key: string, color: string) => {
    setClickToAddCustomer(false)
    setMoveMode(false)
    setMovingTarget(null)
    setPointPreset({ key, color })
    setDrawMode("point")
    setDrawOpen(true)
  }
  const toggleODP = () => {
    setClickToAddCustomer(false)
    setMoveMode(false)
    setMovingTarget(null)
    setPointPreset({ key: "jb", color: "#8b5cf6" })
    setDrawMode("odp")
    setDrawOpen(true)
  }
  const toggleCable = () => {
    setClickToAddCustomer(false)
    setMoveMode(false)
    setMovingTarget(null)
    setDrawMode((m) => (m === "cable" ? "" : "cable"))
    setDrawOpen(true)
  }
  const cancelDraw = () => {
    setDrawMode("")
    setClickToAddCustomer(false)
    setDraftGeometry(null)
    setDrawOpen(false)
  }

  // Selesai menggambar → buka dialog simpan fitur
  const handleDrawComplete = (result: DrawResult) => {
    const { featureType, geometry } = drawResultToGeometry(result)
    setDraftType(featureType)
    setDraftGeometry(geometry)
    setDraftDrawMode(drawMode)
    setDrawMode("")
    setDrawOpen(false)
    setEditingFeature(null)
    // ODP default: JB icon + violet color
    const defaultIcon = featureType === "point"
      ? (drawMode === "odp" ? "jb" : pointPreset.key)
      : "dot"
    const defaultColor = featureType === "point"
      ? (drawMode === "odp" ? "#8b5cf6" : pointPreset.color)
      : (drawMode === "cable" ? "#22c55e" : "#3b82f6")

    setFeatureForm({
      name: "",
      icon: defaultIcon,
      color: defaultColor,
      description: "",
    })
    setFeatureDialogOpen(true)
  }

  // ── Feature actions ────────────────────────────────────────────────────────

  const handleFeatureEdit = (f: MapFeature) => {
    setEditingFeature(f)
    setDraftType(f.feature_type === "line" || f.feature_type === "polygon" ? f.feature_type : "point")
    const props = (f.properties as Record<string, unknown>) || {}
    setDraftDrawMode(props.type === "odp" ? "odp" : props.type === "cable" ? "cable" : "")
    setFeatureForm({ name: f.name, icon: f.icon || "dot", color: f.color || "#3b82f6", description: f.description || "" })
    setFeatureDialogOpen(true)
  }

  const handleFeatureDelete = async (feature: MapFeature) => {
    if (!confirm(`Hapus fitur peta "${feature.name}"?`)) return
    try {
      await api.del(`/api/map/features/${feature.id}`)
      setFeatures((prev) => prev.filter((f) => f.id !== feature.id))
    } catch { /* ignore */ }
  }

  // ── Cable status toggle ────────────────────────────────────────────────────────
  const handleCableToggle = useCallback(async (feature: MapFeature, status: "connected" | "broken") => {
    try {
      const props = (feature.properties as Record<string, unknown>) || {};
      const updatedProps = { ...props, status };
      await api.patch(`/api/map/features/${feature.id}`, { properties: updatedProps });
      // Update local state
      setFeatures((prev) =>
        prev.map((f) =>
          f.id === feature.id ? { ...f, properties: updatedProps } : f
        )
      );
    } catch (e) {
      console.error("Gagal update status kabel:", e);
    }
  }, []);

  // Edit pelanggan dari popup peta → ambil data lengkap lalu buka CustomerFormSheet
  const handleCustomerEdit = useCallback(async (c: MapCustomer) => {
    setClickToAddCustomer(false)
    setDrawMode("")
    setMoveMode(false)
    setMovingTarget(null)
    setCustomerInitialLatLng(undefined)
    try {
      const full = await api.get<CustomerRecord>(`/api/customers/${c.id}`)
      setEditingCustomerRec(full)
    } catch {
      setEditingCustomerRec({
        id: c.id,
        customer_code: c.customer_code,
        customer_name: c.customer_name,
        ip_address: c.ip_address,
        latitude: Number(c.latitude) || 0,
        longitude: Number(c.longitude) || 0,
        vpn_id: vpns.find((v) => v.name === c.vpn_name)?.id ?? null,
        vpn_name: c.vpn_name,
        icon: c.icon || "customer",
        monitoring_enabled: true,
        ping_interval: 10,
        timeout_ms: 2000,
        retry_count: 2,
        status: c.status,
        latency_ms: c.latency_ms,
      })
    }
    setCustomerSheetOpen(true)
  }, [vpns])

  // Klik peta saat mode tambah pelanggan aktif
  const handleMapClickForCustomer = useCallback((pt: { lat: number; lng: number }) => {
    if (!clickToAddCustomer) return
    setClickToAddCustomer(false)
    setDrawOpen(false)
    setEditingCustomerRec(null)
    setCustomerInitialLatLng(pt)
    setCustomerSheetOpen(true)
  }, [clickToAddCustomer])

  // ── Move points (pelanggan & titik fitur peta) ─────────────────────────────

  const cancelMove = useCallback(() => {
    setMoveMode(false)
    setMovingTarget(null)
  }, [])

  const handleCustomerMoveRequest = useCallback((c: MapCustomer) => {
    setClickToAddCustomer(false)
    setDrawMode("")
    setDrawOpen(false)
    setMoveMode(false)
    setMovingTarget({ kind: "customer", customer: c })
  }, [])

  const handleFeatureMoveRequest = useCallback((f: MapFeature) => {
    setClickToAddCustomer(false)
    setDrawMode("")
    setDrawOpen(false)
    setMoveMode(false)
    setMovingTarget({ kind: "feature", feature: f })
  }, [])

  const handleCustomerMove = useCallback(
    (c: MapCustomer, latlng: { lat: number; lng: number }) => {
      const lat = Number(latlng.lat.toFixed(6))
      const lng = Number(latlng.lng.toFixed(6))
      setPendingMove({ kind: "customer", target: c, latlng: { lat, lng } })
    },
    [],
  )

  const handleFeatureMove = useCallback(
    (f: MapFeature, latlng: { lat: number; lng: number }) => {
      const lat = Number(latlng.lat.toFixed(6))
      const lng = Number(latlng.lng.toFixed(6))
      setPendingMove({ kind: "feature", target: f, latlng: { lat, lng } })
    },
    [],
  )

  const cancelPendingMove = useCallback(() => {
    if (movingSaving) return
    if (pendingMove) {
      mapRef.current?.revertMarkerPosition({
        kind: pendingMove.kind,
        id: pendingMove.target.id,
      })
    }
    setPendingMove(null)
  }, [movingSaving, pendingMove])

  const confirmPendingMove = useCallback(async () => {
    if (!pendingMove || movingSaving) return
    const move = pendingMove
    const { lat, lng } = move.latlng
    setMovingSaving(true)

    if (move.kind === "customer") {
      const c = move.target
      const prevLat = c.latitude
      const prevLng = c.longitude

      setCustomers((prev) =>
        prev.map((item) => (item.id === c.id ? { ...item, latitude: lat, longitude: lng } : item)),
      )
      setMovingTarget((cur) => (cur?.kind === "customer" && cur.customer.id === c.id ? null : cur))
      showMoveFeedback("saving", `Menyimpan posisi ${c.customer_name}...`)

      try {
        const full = await api.get<CustomerRecord>(`/api/customers/${c.id}`)
        await api.put(`/api/customers/${c.id}`, {
          customer_code: full.customer_code || "",
          customer_name: full.customer_name,
          ip_address: full.ip_address,
          latitude: lat,
          longitude: lng,
          vpn_id: full.vpn_id ?? null,
          icon: full.icon || "customer",
          description: full.description || "",
          monitoring_enabled: full.monitoring_enabled ?? true,
          ping_interval: Math.max(5, Number(full.ping_interval) || 10),
          timeout_ms: Math.max(500, Number(full.timeout_ms) || 2000),
          retry_count: Math.max(1, Number(full.retry_count) || 2),
          modem_web_user: full.modem_web_user || "",
          modem_web_port: full.modem_web_port || 80,
          modem_web_https: Boolean(full.modem_web_https),
          modem_telnet_user: full.modem_telnet_user || "",
          modem_telnet_port: full.modem_telnet_port || 23,
        })
        setPendingMove(null)
        showMoveFeedback(
          "success",
          `Posisi ${c.customer_name} diperbarui (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
        )
      } catch (err) {
        setCustomers((prev) =>
          prev.map((item) =>
            item.id === c.id ? { ...item, latitude: prevLat, longitude: prevLng } : item,
          ),
        )
        mapRef.current?.revertMarkerPosition({ kind: "customer", id: c.id })
        setPendingMove(null)
        showMoveFeedback(
          "error",
          err instanceof Error ? err.message : "Gagal memindahkan posisi pelanggan",
        )
      } finally {
        setMovingSaving(false)
      }
      return
    }

    const f = move.target
    const prevGeometry = f.geometry
    const nextGeometry: GeoJSONGeometry =
      f.geometry?.type === "MultiPoint" && Array.isArray(f.geometry.coordinates)
        ? {
            type: "MultiPoint",
            coordinates: [[lng, lat], ...f.geometry.coordinates.slice(1)],
          }
        : {
            type: "Point",
            coordinates: [lng, lat],
          }

    setFeatures((prev) =>
      prev.map((item) => (item.id === f.id ? { ...item, geometry: nextGeometry } : item)),
    )
    setMovingTarget((cur) => (cur?.kind === "feature" && cur.feature.id === f.id ? null : cur))
    showMoveFeedback("saving", `Menyimpan posisi ${f.name || "titik"}...`)

    try {
      await api.patch(`/api/map/features/${f.id}`, {
        geometry: nextGeometry,
        icon: f.icon || "dot",
        color: f.color || "#3b82f6",
      })
      setPendingMove(null)
      showMoveFeedback(
        "success",
        `Posisi ${f.name || "titik"} diperbarui (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
      )
    } catch (err) {
      setFeatures((prev) =>
        prev.map((item) => (item.id === f.id ? { ...item, geometry: prevGeometry } : item)),
      )
      mapRef.current?.revertMarkerPosition({ kind: "feature", id: f.id })
      setPendingMove(null)
      showMoveFeedback(
        "error",
        err instanceof Error ? err.message : "Gagal memindahkan posisi titik",
      )
    } finally {
      setMovingSaving(false)
    }
  }, [pendingMove, movingSaving, showMoveFeedback])
  // ── Feature dialog reset & save ────────────────────────────────────────────

  const resetFeatureDialog = () => {
    setFeatureDialogOpen(false)
    setEditingFeature(null)
    setDraftGeometry(null)
    setDraftDrawMode("")
    setFeatureForm({ name: "", icon: "dot", color: "#3b82f6", description: "" })
  }

  const buildFeatureProperties = (type: "point"|"line"|"polygon", drawMode: DrawMode, name: string): Record<string, unknown> => {
    if (drawMode === "odp" && type === "point") {
      return { type: "odp", odp_code: name.trim(), capacity: 16, port_used: 0 }
    }
    if (drawMode === "cable" && type === "line") {
      return { type: "cable", cable_code: name.trim(), status: "connected" }
    }
    return {}
  }

  const handleSaveFeature = async () => {
    if (!featureForm.name.trim()) return
    setSaving(true)
    try {
      if (editingFeature) {
        const props = (editingFeature.properties as Record<string, unknown>) || {}
        const updatedProps = { ...props, ...buildFeatureProperties(draftType, draftDrawMode, featureForm.name.trim()) }
        const res = await api.patch<{ data?: MapFeature } | MapFeature>(
          `/api/map/features/${editingFeature.id}`,
          { name: featureForm.name.trim(), description: featureForm.description, icon: featureForm.icon, color: featureForm.color, properties: updatedProps },
        )
        const updated = "data" in res && res.data ? res.data : (res as MapFeature)
        setFeatures((prev) =>
          prev.map((f) =>
            f.id === editingFeature.id
              ? { ...f, ...(updated?.id ? updated : {}), name: featureForm.name.trim(), description: featureForm.description, icon: featureForm.icon, color: featureForm.color, properties: updatedProps }
              : f
          )
        )
      } else if (draftGeometry) {
        const properties = buildFeatureProperties(draftType, draftDrawMode, featureForm.name.trim())
        const res = await api.post<{ data?: MapFeature; id?: number }>("/api/map/features", {
          name: featureForm.name.trim(),
          feature_type: draftType,
          icon: featureForm.icon,
          color: featureForm.color,
          description: featureForm.description,
          geometry: draftGeometry,
          properties,
        })
        const created = res?.data
        setFeatures((prev) => [
          ...prev,
          created ?? {
            id: res.id || Date.now(),
            name: featureForm.name.trim(),
            feature_type: draftType,
            icon: featureForm.icon,
            color: featureForm.color,
            description: featureForm.description,
            geometry: draftGeometry,
            properties,
          },
        ])
      }
      resetFeatureDialog()
    } finally {
      setSaving(false)
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col gap-4 overflow-hidden">

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          title="Total Pelanggan"
          value={(customers.length || stats?.total_customers || 0).toLocaleString()}
          subtitle={`${features.length} fitur peta aktif`}
          icon={Users} iconColor="bg-blue-500"
        />
        <KpiCard
          title="Online"
          value={(customers.length ? statusCounts.online : stats?.online_count || 0).toLocaleString()}
          subtitle={wsConnected ? "Realtime WebSocket terhubung" : "Menghubungkan realtime..."}
          icon={CheckCircle2} iconColor="bg-emerald-500"
        />
        <KpiCard
          title="Offline / Warning"
          value={`${customers.length ? statusCounts.offline : stats?.offline_count || 0} / ${customers.length ? statusCounts.warning : stats?.warning_count || 0}`}
          subtitle="Node bermasalah saat ini"
          icon={WifiOff} iconColor="bg-rose-500"
        />
        <KpiCard
          title="VPN & Latency"
          value={`${stats?.active_vpns ?? 0}/${stats?.total_vpns ?? vpns.length}`}
          subtitle={stats?.avg_latency != null ? `Rata-rata RTT ${stats.avg_latency} ms` : "Rata-rata RTT -"}
          icon={Activity} iconColor="bg-violet-500"
        />
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          placeholder="Cari nama, kode, atau IP pelanggan..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-8 w-full sm:w-64"
        />
        <div className="flex items-center gap-1">
          {(["ALL", "ONLINE", "OFFLINE", "WARNING"] as const).map((s) => (
            <Button key={s} type="button" size="sm"
              variant={statusFilter === s ? "default" : "outline"}
              className="h-8 px-2.5 text-xs"
              onClick={() => setStatusFilter(s)}
            >{s}</Button>
          ))}
        </div>
        {vpns.length > 0 && (
          <select
            value={vpnFilter}
            onChange={(e) => setVpnFilter(e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
          >
            <option value="ALL">Semua VPN</option>
            {vpns.map((v) => <option key={v.id} value={v.name}>{v.name}</option>)}
          </select>
        )}
        <Badge variant="outline" className="ml-auto">{filtered.length} node ditampilkan</Badge>
      </div>

      {/* Map */}
      <div className="relative min-h-0 flex-1">
        <div className={
          expanded
            ? "fixed inset-0 z-40 isolate h-screen w-screen overflow-hidden border-0 bg-card shadow-none"
            : "relative isolate h-full w-full overflow-hidden rounded-xl border border-border bg-card shadow-sm"
        }>
          <MapViewClient
            ref={mapRef}
            customers={filtered}
            features={features}
            drawMode={drawMode}
            moveMode={moveMode}
            movingTarget={activeMoveTarget}
            clickToAdd={clickToAddCustomer}
            onOpenDetail={(c) => router.push(`/customers/${c.id}`)}
            onMapClick={handleMapClickForCustomer}
            onDrawComplete={handleDrawComplete}
            onDrawCancel={cancelDraw}
            onFeatureEdit={handleFeatureEdit}
            onFeatureDelete={handleFeatureDelete}
            onCustomerEdit={handleCustomerEdit}
            onCustomerMove={handleCustomerMove}
            onFeatureMove={handleFeatureMove}
            onCustomerMoveRequest={handleCustomerMoveRequest}
            onFeatureMoveRequest={handleFeatureMoveRequest}
            onMoveCancel={cancelMove}
            onCableToggle={handleCableToggle}
          />

          {/* Toolbar kiri atas — fitur gambar & pindah posisi titik */}
          <div className="absolute left-3 top-3 z-[500] flex max-w-[calc(100%-5.5rem)] flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-background/95 p-1.5 shadow-md backdrop-blur">
              <Button
                type="button" size="sm"
                variant={drawOpen ? "default" : "outline"}
                className="h-8 gap-1.5 px-2.5"
                onClick={() => {
                  setDrawOpen((v) => !v)
                  if (!drawOpen) {
                    setMoveMode(false)
                    setMovingTarget(null)
                  }
                }}
              >
                <PencilRuler className="size-4" />
                Gambar
              </Button>

              <Button
                type="button" size="sm"
                variant={moveMode || movingTarget ? "default" : "outline"}
                className="h-8 gap-1.5 px-2.5"
                onClick={() => {
                  if (moveMode || movingTarget) {
                    cancelMove()
                  } else {
                    setMoveMode(true)
                    setDrawMode("")
                    setDraftGeometry(null)
                    setClickToAddCustomer(false)
                    setDrawOpen(false)
                  }
                }}
              >
                <Move className="size-4" />
                {moveMode || movingTarget ? "Selesai Pindah" : "Pindah Titik"}
              </Button>

              {drawOpen && (
                <>
                  <span className="mx-0.5 h-5 w-px bg-border" />

                  {/* Tambah pelanggan langsung dari peta */}
                  <Button
                    type="button" size="sm"
                    variant={clickToAddCustomer ? "default" : "ghost"}
                    className="h-8 gap-1.5 px-2.5"
                    onClick={() => {
                      setClickToAddCustomer((v) => !v)
                      setMoveMode(false)
                      setMovingTarget(null)
                      if (drawMode) {
                        setDrawMode("")
                        setDraftGeometry(null)
                      }
                    }}
                  >
                    <UserPlus className="size-4" style={clickToAddCustomer ? undefined : { color: "#10b981" }} />
                    Pelanggan
                  </Button>

                  <span className="mx-0.5 h-5 w-px bg-border" />

                  <Button type="button" size="sm"
                    variant={drawMode === "line" ? "default" : "ghost"}
                    className="h-8 gap-1.5 px-2.5"
                    onClick={() => { setClickToAddCustomer(false); toggleLineOrPolygon("line") }}
                  >
                    <Route className="size-4" /> Jalur
                  </Button>
                  <Button type="button" size="sm"
                    variant={drawMode === "polygon" ? "default" : "ghost"}
                    className="h-8 gap-1.5 px-2.5"
                    onClick={() => { setClickToAddCustomer(false); toggleLineOrPolygon("polygon") }}
                  >
                    <Pentagon className="size-4" /> Area
                  </Button>
                  <span className="mx-0.5 h-5 w-px bg-border" />

                  {/* ODP */}
                  <Button
                    type="button" size="sm"
                    variant={drawMode === "odp" ? "default" : "ghost"}
                    className="h-8 gap-1.5 px-2.5 border-[#8b5cf6] text-[#8b5cf6] hover:bg-purple-50"
                    onClick={toggleODP}
                  >
                    <Pentagon className="size-4" style={{ color: "#8b5cf6" }} /> ODP
                  </Button>

                  {/* Kabel */}
                  <Button
                    type="button" size="sm"
                    variant={drawMode === "cable" ? "default" : "ghost"}
                    className="h-8 gap-1.5 px-2.5 border-[#22c55e] text-[#22c55e] hover:bg-green-50"
                    onClick={toggleCable}
                  >
                    <Route className="size-4" style={{ color: "#22c55e" }} /> Kabel
                  </Button>
                  <span className="mx-0.5 h-5 w-px bg-border" />
                  {FEATURE_ICONS.map((tool) => {
                    const Icon = tool.icon
                    const active = drawMode === "point" && pointPreset.key === tool.key
                    return (
                      <Button
                        key={tool.key} type="button" size="sm"
                        variant={active ? "default" : "ghost"}
                        className="h-8 gap-1.5 px-2.5"
                        style={active ? undefined : ({ "--tool-color": presetColor(tool.key) } as CSSProperties)}
                        onClick={() => { setClickToAddCustomer(false); togglePointPreset(tool.key, presetColor(tool.key)) }}
                      >
                        <Icon className="size-4" style={active ? undefined : { color: presetColor(tool.key) }} />
                        {tool.label}
                      </Button>
                    )
                  })}
                  {(drawMode || clickToAddCustomer) && (
                    <>
                      <span className="mx-0.5 h-5 w-px bg-border" />
                      {drawMode !== "point" && drawMode !== "" && (
                        <Button type="button" size="sm" variant="secondary" className="h-8 gap-1.5 px-2.5"
                          onClick={() => mapRef.current?.finishDraw()}
                        >
                          <CheckCircle2 className="size-4" /> Selesai
                        </Button>
                      )}
                      <Button type="button" size="sm" variant="ghost"
                        className="h-8 gap-1.5 px-2.5 text-destructive hover:text-destructive"
                        onClick={() => { setClickToAddCustomer(false); cancelDraw() }}
                      >
                        <X className="size-4" /> Batal
                      </Button>
                    </>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Expand / collapse */}
          <Button
            type="button" size="sm" variant="outline"
            className="absolute right-3 top-3 z-[600] h-8 gap-1.5 bg-background/95 px-2.5 shadow-md backdrop-blur"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            {expanded ? "Perkecil" : "Perbesar"}
          </Button>

          {/* Feedback status pindah titik */}
          {moveFeedback && (
            <div
              className={`pointer-events-none absolute left-1/2 top-16 z-[560] flex -translate-x-1/2 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium shadow-md backdrop-blur ${
                moveFeedback.type === "error"
                  ? "border-destructive/40 bg-destructive/95 text-destructive-foreground"
                  : moveFeedback.type === "success"
                    ? "border-emerald-500/40 bg-emerald-600/95 text-white"
                    : "border-border bg-background/95 text-foreground"
              }`}
            >
              {moveFeedback.type === "saving" && <Loader2 className="size-3.5 animate-spin" />}
              {moveFeedback.type === "success" && <CheckCircle2 className="size-3.5" />}
              <span>{moveFeedback.message}</span>
            </div>
          )}

          {/* Hint bar */}
          {(drawMode || clickToAddCustomer || moveMode || movingTarget) && (
            <div className="absolute bottom-4 left-1/2 z-[550] flex -translate-x-1/2 items-center gap-2 rounded-full border border-border bg-background/95 px-3 py-1.5 text-[11px] font-medium shadow-md backdrop-blur">
              <span className="pointer-events-none">
                {movingTarget
                  ? `Seret titik "${
                      movingTarget.kind === "customer"
                        ? movingTarget.customer.customer_name
                        : movingTarget.feature.name || "Titik"
                    }" atau klik posisi baru di peta`
                  : moveMode
                    ? "Mode pindah titik aktif — seret titik pelanggan atau fitur peta ke posisi baru"
                    : clickToAddCustomer
                      ? "Klik di peta untuk menentukan lokasi pelanggan baru"
                      : drawMode === "point"
                        ? "Klik di peta untuk menempatkan titik"
                        : "Klik titik di peta, lalu klik Selesai untuk menyimpan"}
              </span>
              {(moveMode || movingTarget) && (
                <button
                  type="button"
                  onClick={cancelMove}
                  className="rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] font-semibold text-foreground hover:bg-muted/80"
                >
                  {movingTarget ? "Batal" : "Selesai"}
                </button>
              )}
            </div>
          )}

          {/* Legend */}
          <div className="absolute bottom-4 left-4 z-[500] flex flex-col gap-1.5 rounded-lg border border-border bg-background/95 px-3 py-2 text-[11px] font-semibold text-foreground shadow-md backdrop-blur">
            <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-emerald-500" /> ONLINE</div>
            <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-rose-500"    /> OFFLINE</div>
            <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-amber-500"   /> WARNING</div>
            <div className="mt-1 border-t border-border pt-1.5 text-muted-foreground">{features.length} fitur peta</div>
          </div>
        </div>
      </div>

      {/* Dialog simpan fitur peta */}
      <Dialog open={featureDialogOpen} onOpenChange={(o) => { if (!o) resetFeatureDialog() }}>
        <DialogContent className="z-[1200] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingFeature ? "Edit Fitur Peta" : "Simpan Fitur Peta"}</DialogTitle>
            <DialogDescription>
              {draftType === "point" ? "Titik informasi" : draftType === "line" ? "Jalur / routing" : "Area / wilayah"}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="f-name">Nama *</Label>
              <Input
                id="f-name" autoFocus
                value={featureForm.name}
                onChange={(e) => setFeatureForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="mis. Jalur Feeder ODP, Titik OLT"
              />
            </div>
            {draftType === "point" && (
              <div className="grid gap-1.5">
                <Label>Ikon</Label>
                <div className="flex flex-wrap gap-1.5">
                  {FEATURE_ICONS.map((icon) => {
                    const active = featureForm.icon === icon.key
                    return (
                      <button
                        key={icon.key} type="button" title={icon.label}
                        onClick={() => setFeatureForm((p) => ({ ...p, icon: icon.key, color: icon.color }))}
                        className={`flex min-w-16 flex-col items-center gap-1 rounded-lg border px-2 py-2 text-[11px] font-medium transition ${
                          active
                            ? "border-primary bg-primary/5 text-foreground ring-2 ring-primary/30"
                            : "border-border text-muted-foreground hover:bg-muted"
                        }`}
                      >
                        <icon.icon className="size-5" style={{ color: icon.color }} />
                        <span>{icon.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor="f-desc">Deskripsi</Label>
              <Textarea
                id="f-desc" rows={3} className="h-20"
                value={featureForm.description}
                onChange={(e) => setFeatureForm((p) => ({ ...p, description: e.target.value }))}
                placeholder="Catatan tambahan..."
              />
            </div>
          </div>
          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={resetFeatureDialog}>Batal</Button>
            <Button type="button" onClick={handleSaveFeature} disabled={saving || !featureForm.name.trim()}>
              {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
              Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog konfirmasi pindah posisi titik */}
      <Dialog
        open={Boolean(pendingMove)}
        onOpenChange={(open) => {
          if (!open) cancelPendingMove()
        }}
      >
        <DialogContent className="z-[1200] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Konfirmasi Pindah Posisi</DialogTitle>
            <DialogDescription>
              Apakah Anda yakin ingin memindahkan posisi{" "}
              <span className="font-semibold text-foreground">
                {pendingMove?.kind === "customer"
                  ? pendingMove.target.customer_name
                  : pendingMove?.target.name || "titik ini"}
              </span>
              ?
            </DialogDescription>
          </DialogHeader>
          {pendingMove && (() => {
            let oldLat: number | null = null
            let oldLng: number | null = null
            if (pendingMove.kind === "customer") {
              const lat = Number(pendingMove.target.latitude)
              const lng = Number(pendingMove.target.longitude)
              if (Number.isFinite(lat) && Number.isFinite(lng)) {
                oldLat = lat
                oldLng = lng
              }
            } else {
              const coords = Array.isArray(pendingMove.target.geometry?.coordinates)
                ? pendingMove.target.geometry.coordinates
                : []
              const pair =
                pendingMove.target.geometry?.type === "MultiPoint" ? coords[0] : coords
              if (Array.isArray(pair) && pair.length >= 2) {
                const lng = Number(pair[0])
                const lat = Number(pair[1])
                if (Number.isFinite(lat) && Number.isFinite(lng)) {
                  oldLat = lat
                  oldLng = lng
                }
              }
            }
            return (
              <div className="grid gap-2 rounded-lg border border-border bg-muted/40 p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Tipe</span>
                  <span className="font-medium">
                    {pendingMove.kind === "customer" ? "Pelanggan" : "Fitur Peta"}
                  </span>
                </div>
                {oldLat != null && oldLng != null && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Posisi Lama</span>
                    <span className="font-mono">
                      {oldLat.toFixed(6)}, {oldLng.toFixed(6)}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Posisi Baru</span>
                  <span className="font-mono font-semibold text-foreground">
                    {pendingMove.latlng.lat.toFixed(6)}, {pendingMove.latlng.lng.toFixed(6)}
                  </span>
                </div>
              </div>
            )
          })()}
          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={cancelPendingMove}
              disabled={movingSaving}
            >
              Tidak, Batal
            </Button>
            <Button
              type="button"
              onClick={() => void confirmPendingMove()}
              disabled={movingSaving}
            >
              {movingSaving && <Loader2 className="mr-2 size-4 animate-spin" />}
              Ya, Pindahkan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Sheet tambah / edit pelanggan dari peta */}
      <CustomerFormSheet
        open={customerSheetOpen}
        onOpenChange={(o) => {
          setCustomerSheetOpen(o)
          if (!o) {
            setEditingCustomerRec(null)
            setCustomerInitialLatLng(undefined)
          }
        }}
        customer={editingCustomerRec}
        vpns={vpnOptions}
        initialLatLng={customerInitialLatLng}
        onSaved={(saved) => void refreshCustomersAndStats(saved)}
      />
    </div>
  )
}

export default function DashboardPage() {
  return <DashboardClient />
}