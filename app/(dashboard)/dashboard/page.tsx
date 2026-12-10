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
import { api, getToken, wsUrl } from "@/lib/monitoring-api"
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

// ─── Main Component ───────────────────────────────────────────────────────────

export function DashboardClient() {
  const router = useRouter()
  const mapRef = useRef<MapViewHandle | null>(null)
  const audioUpRef   = useRef<HTMLAudioElement | null>(null)
  const audioDownRef = useRef<HTMLAudioElement | null>(null)
  const prevStatusRef = useRef<Record<number, string>>({})
  const pendingWsRef = useRef<
    Map<number, { status?: string; latency_ms?: number | null; last_check?: string | null }>
  >(new Map())
  const wsFlushTimerRef = useRef<number | null>(null)

  // ── Data state ─────────────────────────────────────────────────────────────
  const [stats,     setStats]     = useState<DashboardStats | null>(null)
  const [customers, setCustomers] = useState<MapCustomer[]>([])
  const [features,  setFeatures]  = useState<MapFeature[]>([])
  const [vpns,      setVpns]      = useState<VpnItem[]>([])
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

  // Dialog simpan fitur peta
  const [featureDialogOpen, setFeatureDialogOpen] = useState(false)
  const [saving,         setSaving]         = useState(false)
  const [draftGeometry,  setDraftGeometry]  = useState<GeoJSONGeometry | null>(null)
  const [draftType,      setDraftType]      = useState<"point"|"line"|"polygon">("point")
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

  // ── WebSocket (batched 150ms to stay lightweight under high ping volume) ───

  useEffect(() => {
    let ws: WebSocket | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let closed = false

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
          const nextCheck = d.last_check !== undefined ? d.last_check : c.last_check
          if (nextStatus === c.status && nextLat === c.latency_ms && nextCheck === c.last_check) {
            return c
          }
          changed = true
          return { ...c, status: nextStatus, latency_ms: nextLat, last_check: nextCheck }
        })
        return changed ? next : list
      })
    }

    const connect = () => {
      if (closed) return
      const token = getToken()
      if (!token) return
      try { ws = new WebSocket(wsUrl(`/api/events?token=${encodeURIComponent(token)}`)) }
      catch { timer = setTimeout(connect, 3000); return }

      ws.onopen  = () => setWsConnected(true)
      ws.onclose = () => { setWsConnected(false); if (!closed) timer = setTimeout(connect, 3000) }
      ws.onerror = () => ws?.close()
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string)
          if (msg?.event === "customer:update" && msg.data?.customer_id) {
            const d = msg.data
            pendingWsRef.current.set(d.customer_id, {
              status: d.status,
              latency_ms: d.latency_ms,
              last_check: d.last_check,
            })
            if (wsFlushTimerRef.current == null) {
              wsFlushTimerRef.current = window.setTimeout(flushWsUpdates, 150)
            }
          }
        } catch { /* ignore */ }
      }
    }

    const pendingWs = pendingWsRef.current
    connect()
    return () => {
      closed = true
      if (timer) clearTimeout(timer)
      if (wsFlushTimerRef.current != null) {
        window.clearTimeout(wsFlushTimerRef.current)
        wsFlushTimerRef.current = null
      }
      pendingWs.clear()
      ws?.close()
    }
  }, [])

  // ── Initial load ───────────────────────────────────────────────────────────

  const loadData = useCallback(async () => {
    const [sRes, cRes, fRes, vRes] = await Promise.allSettled([
      api.get<DashboardStats>("/api/dashboard/stats"),
      api.get<{ data?: MapCustomer[] } | MapCustomer[]>("/api/map/customers"),
      api.get<{ data?: MapFeature[] }  | MapFeature[]>("/api/map/features"),
      api.get<{ data?: VpnItem[] }     | VpnItem[]>("/api/vpn"),
    ])
    if (sRes.status === "fulfilled" && sRes.value) setStats(sRes.value)
    if (cRes.status === "fulfilled") {
      const raw  = cRes.value
      const list = Array.isArray(raw) ? raw : raw?.data || []
      const uniq = Array.from(new Map(list.map((c) => [c.id, c])).values())
      prevStatusRef.current = Object.fromEntries(uniq.map((c) => [c.id, c.status]))
      setCustomers(uniq)
    }
    if (fRes.status === "fulfilled") {
      const raw  = fRes.value
      const list = Array.isArray(raw) ? raw : raw?.data || []
      setFeatures(Array.from(new Map(list.map((f) => [f.id, f])).values()))
    }
    if (vRes.status === "fulfilled") {
      const raw = vRes.value
      setVpns(Array.isArray(raw) ? raw : raw?.data || [])
    }
  }, [])

  const refreshCustomersAndStats = useCallback(async (saved?: SavedCustomerMeta) => {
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
    setDrawMode((m) => (m === mode ? "" : mode))
    setDrawOpen(true)
  }
  const togglePointPreset = (key: string, color: string) => {
    setClickToAddCustomer(false)
    setPointPreset({ key, color })
    setDrawMode("point")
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
    setDrawMode("")
    setDrawOpen(false)
    setEditingFeature(null)
    setFeatureForm({
      name: "",
      icon:  featureType === "point" ? pointPreset.key   : "dot",
      color: featureType === "point" ? pointPreset.color : "#3b82f6",
      description: "",
    })
    setFeatureDialogOpen(true)
  }

  // ── Feature actions ────────────────────────────────────────────────────────

  const handleFeatureEdit = (f: MapFeature) => {
    setEditingFeature(f)
    setDraftType(f.feature_type === "line" || f.feature_type === "polygon" ? f.feature_type : "point")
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

  // Edit pelanggan dari popup peta → ambil data lengkap lalu buka CustomerFormSheet
  const handleCustomerEdit = useCallback(async (c: MapCustomer) => {
    setClickToAddCustomer(false)
    setDrawMode("")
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
  // ── Feature dialog reset & save ────────────────────────────────────────────

  const resetFeatureDialog = () => {
    setFeatureDialogOpen(false)
    setEditingFeature(null)
    setDraftGeometry(null)
    setFeatureForm({ name: "", icon: "dot", color: "#3b82f6", description: "" })
  }

  const handleSaveFeature = async () => {
    if (!featureForm.name.trim()) return
    setSaving(true)
    try {
      if (editingFeature) {
        const res = await api.patch<{ data?: MapFeature } | MapFeature>(
          `/api/map/features/${editingFeature.id}`,
          { name: featureForm.name.trim(), description: featureForm.description, icon: featureForm.icon, color: featureForm.color },
        )
        const updated = "data" in res && res.data ? res.data : (res as MapFeature)
        setFeatures((prev) =>
          prev.map((f) =>
            f.id === editingFeature.id
              ? { ...f, ...(updated?.id ? updated : {}), name: featureForm.name.trim(), description: featureForm.description, icon: featureForm.icon, color: featureForm.color }
              : f
          )
        )
      } else if (draftGeometry) {
        const res = await api.post<{ data?: MapFeature; id?: number }>("/api/map/features", {
          name: featureForm.name.trim(),
          feature_type: draftType,
          icon: featureForm.icon,
          color: featureForm.color,
          description: featureForm.description,
          geometry: draftGeometry,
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
            clickToAdd={clickToAddCustomer}
            onOpenDetail={(c) => router.push(`/customers/${c.id}`)}
            onMapClick={handleMapClickForCustomer}
            onDrawComplete={handleDrawComplete}
            onDrawCancel={cancelDraw}
            onFeatureEdit={handleFeatureEdit}
            onFeatureDelete={handleFeatureDelete}
            onCustomerEdit={handleCustomerEdit}
          />

          {/* Toolbar kiri atas — hanya fitur gambar peta */}
          <div className="absolute left-3 top-3 z-[500] flex max-w-[calc(100%-5.5rem)] flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-background/95 p-1.5 shadow-md backdrop-blur">
              <Button
                type="button" size="sm"
                variant={drawOpen ? "default" : "outline"}
                className="h-8 gap-1.5 px-2.5"
                onClick={() => setDrawOpen((v) => !v)}
              >
                <PencilRuler className="size-4" />
                Gambar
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

          {/* Hint bar */}
          {(drawMode || clickToAddCustomer) && (
            <div className="pointer-events-none absolute bottom-4 left-1/2 z-[550] -translate-x-1/2 rounded-full border border-border bg-background/95 px-3 py-1.5 text-[11px] font-medium shadow-md backdrop-blur">
              {clickToAddCustomer
                ? "Klik di peta untuk menentukan lokasi pelanggan baru"
                : drawMode === "point"
                  ? "Klik di peta untuk menempatkan titik"
                  : "Klik titik di peta, lalu klik Selesai untuk menyimpan"}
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