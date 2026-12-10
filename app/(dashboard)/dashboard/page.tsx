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

const FEATURE_ICONS = [
  { key: "dot", label: "Titik", icon: CircleDot, color: "#3b82f6" },
  { key: "customer", label: "Pelanggan", icon: Users, color: "#22c55e" },
  { key: "wifi", label: "WiFi / AP", icon: Wifi, color: "#06b6d4" },
  { key: "jb", label: "ODP / JB", icon: Pentagon, color: "#8b5cf6" },
  { key: "router", label: "Router", icon: Router, color: "#f97316" },
] as const

// ─── KPI Card ─────────────────────────────────────────────────────────────────

function KpiCard({
  title,
  value,
  subtitle,
  icon: Icon,
  iconColor,
}: {
  title: string
  value: string | number
  subtitle: string
  icon: React.ComponentType<{ className?: string }>
  iconColor: string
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
      geometry: { type: "LineString", coordinates: result.latlngs.map((pt) => [pt.lng, pt.lat]) },
    }
  }
  const ring = result.latlngs.map((pt) => [pt.lng, pt.lat])
  if (ring.length > 0) ring.push(ring[0])
  return {
    featureType: "polygon",
    geometry: { type: "Polygon", coordinates: [ring] },
  }
}

// ─── Main Component ───────────────────────────────────────────────────────────

export function DashboardClient() {
  const router = useRouter()
  const mapRef = useRef<MapViewHandle | null>(null)
  const audioUpRef = useRef<HTMLAudioElement | null>(null)
  const audioDownRef = useRef<HTMLAudioElement | null>(null)
  const prevStatusRef = useRef<Record<number, string>>({})

  // ── State ──────────────────────────────────────────────────────────────────
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [customers, setCustomers] = useState<MapCustomer[]>([])
  const [features, setFeatures] = useState<MapFeature[]>([])
  const [vpns, setVpns] = useState<VpnItem[]>([])
  const [wsConnected, setWsConnected] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ONLINE" | "OFFLINE" | "WARNING">("ALL")
  const [vpnFilter, setVpnFilter] = useState<string>("ALL")

  // Draw state
  const [drawOpen, setDrawOpen] = useState(false)
  const [drawMode, setDrawMode] = useState<DrawMode>("")
  const [pointPreset, setPointPreset] = useState({ key: "dot", color: "#3b82f6" })

  // Dialog state — three modes: "feature" | "customer-new" | "customer-edit" | "feature-edit"
  type DialogMode = "feature" | "customer-new" | "customer-edit" | "feature-edit" | null
  const [dialogMode, setDialogMode] = useState<DialogMode>(null)
  const [saving, setSaving] = useState(false)

  // Shared draft for map features
  const [draftGeometry, setDraftGeometry] = useState<GeoJSONGeometry | null>(null)
  const [draftType, setDraftType] = useState<"point" | "line" | "polygon">("point")
  const [editingFeature, setEditingFeature] = useState<MapFeature | null>(null)
  const [editingCustomer, setEditingCustomer] = useState<MapCustomer | null>(null)

  // Form for map features
  const [featureForm, setFeatureForm] = useState({
    name: "",
    icon: "dot",
    color: "#3b82f6",
    description: "",
  })

  // Form for new/edit customer
  const [customerForm, setCustomerForm] = useState({
    customer_name: "",
    customer_code: "",
    ip_address: "",
    vpn_id: "" as string, // string for select value, convert to number on submit
    latitude: 0,
    longitude: 0,
    monitoring_enabled: true,
  })

  // ── Sounds ─────────────────────────────────────────────────────────────────

  useEffect(() => {
    const refreshSounds = () => {
      audioUpRef.current = new Audio(localStorage.getItem("noc.sound.up") || "/audio/up.wav")
      audioDownRef.current = new Audio(localStorage.getItem("noc.sound.down") || "/audio/down.wav")
      api
        .get<{ settings?: { sound_up_url?: string; sound_down_url?: string } }>("/api/settings/monitoring")
        .then((res) => {
          if (res?.settings?.sound_up_url) audioUpRef.current = new Audio(res.settings.sound_up_url)
          if (res?.settings?.sound_down_url) audioDownRef.current = new Audio(res.settings.sound_down_url)
        })
        .catch(() => {})
    }
    refreshSounds()
    window.addEventListener("nexora:sounds-updated", refreshSounds)
    return () => window.removeEventListener("nexora:sounds-updated", refreshSounds)
  }, [])

  // ── WebSocket ──────────────────────────────────────────────────────────────

  useEffect(() => {
    let ws: WebSocket | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let closed = false

    const connect = () => {
      if (closed) return
      const token = getToken()
      if (!token) return
      try {
        ws = new WebSocket(wsUrl(`/api/events?token=${encodeURIComponent(token)}`))
      } catch {
        timer = setTimeout(connect, 3000)
        return
      }
      ws.onopen = () => setWsConnected(true)
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string)
          if (msg?.event === "customer:update") {
            const d = msg.data || {}
            const newStatus = d.status ?? ""
            const prev = prevStatusRef.current[d.customer_id]
            if (prev && newStatus && prev !== newStatus) {
              if (newStatus === "ONLINE") audioUpRef.current?.play().catch(() => {})
              else if (newStatus === "OFFLINE") audioDownRef.current?.play().catch(() => {})
            }
            if (newStatus) prevStatusRef.current[d.customer_id] = newStatus
            setCustomers((prevList) =>
              prevList.map((c) =>
                c.id === d.customer_id
                  ? {
                      ...c,
                      status: newStatus || c.status,
                      latency_ms: d.latency_ms ?? c.latency_ms,
                      last_check: d.last_check ?? c.last_check,
                    }
                  : c,
              ),
            )
          }
        } catch {
          // ignore malformed
        }
      }
      ws.onclose = () => {
        setWsConnected(false)
        if (!closed) timer = setTimeout(connect, 3000)
      }
      ws.onerror = () => ws?.close()
    }

    connect()
    return () => {
      closed = true
      if (timer) clearTimeout(timer)
      ws?.close()
    }
  }, [])

  // ── Initial data load ──────────────────────────────────────────────────────

  const loadData = useCallback(async () => {
    const [statsRes, customersRes, featuresRes, vpnsRes] = await Promise.allSettled([
      api.get<DashboardStats>("/api/dashboard/stats"),
      api.get<{ data?: MapCustomer[] } | MapCustomer[]>("/api/map/customers"),
      api.get<{ data?: MapFeature[] } | MapFeature[]>("/api/map/features"),
      api.get<{ data?: VpnItem[] } | VpnItem[]>("/api/vpn"),
    ])

    if (statsRes.status === "fulfilled" && statsRes.value) setStats(statsRes.value)

    if (customersRes.status === "fulfilled") {
      const raw = customersRes.value
      const list = Array.isArray(raw) ? raw : raw?.data || []
      const uniq = Array.from(new Map(list.map((c) => [c.id, c])).values())
      prevStatusRef.current = Object.fromEntries(uniq.map((c) => [c.id, c.status]))
      setCustomers(uniq)
    }
    if (featuresRes.status === "fulfilled") {
      const raw = featuresRes.value
      const list = Array.isArray(raw) ? raw : raw?.data || []
      setFeatures(Array.from(new Map(list.map((f) => [f.id, f])).values()))
    }
    if (vpnsRes.status === "fulfilled") {
      const raw = vpnsRes.value
      setVpns(Array.isArray(raw) ? raw : raw?.data || [])
    }
  }, [])

  useEffect(() => {
    const t = window.setTimeout(() => { void loadData() }, 0)
    return () => window.clearTimeout(t)
  }, [loadData])

  // ── Filtered list ──────────────────────────────────────────────────────────

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim()
    return customers.filter((c) => {
      if (statusFilter !== "ALL" && c.status !== statusFilter) return false
      if (vpnFilter !== "ALL" && (c.vpn_name || "") !== vpnFilter) return false
      if (!q) return true
      return (
        c.customer_name.toLowerCase().includes(q) ||
        c.customer_code?.toLowerCase().includes(q) ||
        c.ip_address.includes(q)
      )
    })
  }, [customers, query, statusFilter, vpnFilter])

  const onlineLive = useMemo(() => customers.filter((c) => c.status === "ONLINE").length, [customers])
  const offlineLive = useMemo(() => customers.filter((c) => c.status === "OFFLINE").length, [customers])
  const warningLive = useMemo(() => customers.filter((c) => c.status === "WARNING").length, [customers])

  // ── Draw helpers ───────────────────────────────────────────────────────────

  const presetColor = (key: string) => FEATURE_ICONS.find((t) => t.key === key)?.color ?? "#3b82f6"

  const toggleDrawTools = () => setDrawOpen((v) => !v)
  const toggleLineOrPolygon = (mode: "line" | "polygon") => {
    setDrawMode((m) => (m === mode ? "" : mode))
    setDrawOpen(true)
  }
  const togglePointPreset = (key: string, color: string) => {
    setPointPreset({ key, color })
    setDrawMode("point")
    setDrawOpen(true)
  }
  const cancelDraw = () => {
    setDrawMode("")
    setDraftGeometry(null)
    setDrawOpen(false)
  }

  // Called when user finishes drawing — opens feature save dialog
  const handleDrawComplete = (result: DrawResult) => {
    const { featureType, geometry } = drawResultToGeometry(result)
    setDraftType(featureType)
    setDraftGeometry(geometry)
    setDrawMode("")
    setDrawOpen(false)
    setEditingFeature(null)
    setEditingCustomer(null)
    setFeatureForm({
      name: "",
      icon: featureType === "point" ? pointPreset.key : "dot",
      color: featureType === "point" ? pointPreset.color : "#3b82f6",
      description: "",
    })
    setDialogMode("feature")
  }

  // ── Map click to add customer ──────────────────────────────────────────────
  // When drawMode is "" but clickToAdd is active, map fires onMapClick.
  // We use a dedicated "add customer" button that sets clickToAdd mode.
  const [clickToAddCustomer, setClickToAddCustomer] = useState(false)

  const handleMapClickForCustomer = useCallback((pt: { lat: number; lng: number }) => {
    if (!clickToAddCustomer) return
    setClickToAddCustomer(false)
    setEditingCustomer(null)
    setEditingFeature(null)
    setCustomerForm({
      customer_name: "",
      customer_code: "",
      ip_address: "",
      vpn_id: "",
      latitude: parseFloat(pt.lat.toFixed(6)),
      longitude: parseFloat(pt.lng.toFixed(6)),
      monitoring_enabled: true,
    })
    setDialogMode("customer-new")
  }, [clickToAddCustomer])

  // ── Feature actions ────────────────────────────────────────────────────────

  const handleFeatureEdit = (f: MapFeature) => {
    setEditingFeature(f)
    setEditingCustomer(null)
    setDraftType(f.feature_type === "line" || f.feature_type === "polygon" ? f.feature_type : "point")
    setFeatureForm({
      name: f.name,
      icon: f.icon || "dot",
      color: f.color || "#3b82f6",
      description: f.description || "",
    })
    setDialogMode("feature-edit")
  }

  const handleFeatureDelete = async (feature: MapFeature) => {
    if (!confirm(`Hapus fitur peta "${feature.name}"?`)) return
    try {
      await api.del(`/api/map/features/${feature.id}`)
      setFeatures((prev) => prev.filter((f) => f.id !== feature.id))
    } catch {
      // ignore
    }
  }

  // ── Customer actions ───────────────────────────────────────────────────────

  const handleCustomerEdit = (c: MapCustomer) => {
    setEditingCustomer(c)
    setEditingFeature(null)
    setCustomerForm({
      customer_name: c.customer_name,
      customer_code: c.customer_code || "",
      ip_address: c.ip_address,
      vpn_id: c.vpn_name
        ? String(vpns.find((v) => v.name === c.vpn_name)?.id ?? "")
        : "",
      latitude: Number(c.latitude) || 0,
      longitude: Number(c.longitude) || 0,
      monitoring_enabled: true,
    })
    setDialogMode("customer-edit")
  }

  // ── Dialog close ───────────────────────────────────────────────────────────

  const resetDialog = () => {
    setDialogMode(null)
    setFeatureForm({ name: "", icon: "dot", color: "#3b82f6", description: "" })
    setCustomerForm({
      customer_name: "",
      customer_code: "",
      ip_address: "",
      vpn_id: "",
      latitude: 0,
      longitude: 0,
      monitoring_enabled: true,
    })
    setEditingFeature(null)
    setEditingCustomer(null)
    setDraftGeometry(null)
  }

  // ── Save handlers ──────────────────────────────────────────────────────────

  const handleSaveFeature = async () => {
    if (!featureForm.name.trim()) return
    setSaving(true)
    try {
      if (editingFeature) {
        const res = await api.patch<{ data?: MapFeature } | MapFeature>(
          `/api/map/features/${editingFeature.id}`,
          {
            name: featureForm.name.trim(),
            description: featureForm.description,
            icon: featureForm.icon,
            color: featureForm.color,
          },
        )
        const updated = "data" in res && res.data ? res.data : (res as MapFeature)
        setFeatures((prev) =>
          prev.map((f) =>
            f.id === editingFeature.id
              ? {
                  ...f,
                  ...(updated?.id ? updated : {}),
                  name: featureForm.name.trim(),
                  description: featureForm.description,
                  icon: featureForm.icon,
                  color: featureForm.color,
                }
              : f,
          ),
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
      resetDialog()
    } finally {
      setSaving(false)
    }
  }

  const handleSaveCustomer = async () => {
    if (!customerForm.customer_name.trim() || !customerForm.ip_address.trim()) return
    setSaving(true)
    try {
      if (editingCustomer) {
        // Edit existing customer
        await api.put(`/api/customers/${editingCustomer.id}`, {
          customer_name: customerForm.customer_name.trim(),
          customer_code: customerForm.customer_code.trim() || undefined,
          ip_address: customerForm.ip_address.trim(),
          latitude: customerForm.latitude,
          longitude: customerForm.longitude,
          vpn_id: customerForm.vpn_id ? Number(customerForm.vpn_id) : null,
          monitoring_enabled: customerForm.monitoring_enabled,
          // Preserve existing ping settings — not changed from this dialog
          ping_interval: 60,
          timeout_ms: 2000,
          retry_count: 2,
        })
        setCustomers((prev) =>
          prev.map((c) =>
            c.id === editingCustomer.id
              ? {
                  ...c,
                  customer_name: customerForm.customer_name.trim(),
                  customer_code: customerForm.customer_code.trim() || c.customer_code,
                  ip_address: customerForm.ip_address.trim(),
                  latitude: customerForm.latitude,
                  longitude: customerForm.longitude,
                  vpn_name:
                    vpns.find((v) => String(v.id) === customerForm.vpn_id)?.name ?? c.vpn_name,
                }
              : c,
          ),
        )
      } else {
        // Create new customer
        const res = await api.post<{ id?: number }>("/api/customers", {
          customer_name: customerForm.customer_name.trim(),
          customer_code: customerForm.customer_code.trim() || undefined,
          ip_address: customerForm.ip_address.trim(),
          latitude: customerForm.latitude,
          longitude: customerForm.longitude,
          vpn_id: customerForm.vpn_id ? Number(customerForm.vpn_id) : null,
          monitoring_enabled: customerForm.monitoring_enabled,
          ping_interval: 60,
          timeout_ms: 2000,
          retry_count: 2,
        })
        // Reload customers so new one appears on map immediately
        const newId = res?.id
        const vpnName = vpns.find((v) => String(v.id) === customerForm.vpn_id)?.name ?? ""
        if (newId) {
          setCustomers((prev) => [
            ...prev,
            {
              id: newId,
              customer_name: customerForm.customer_name.trim(),
              customer_code: customerForm.customer_code.trim() || `CO-${newId}`,
              ip_address: customerForm.ip_address.trim(),
              status: "OFFLINE",
              latitude: customerForm.latitude,
              longitude: customerForm.longitude,
              vpn_name: vpnName,
            },
          ])
        }
      }
      resetDialog()
    } finally {
      setSaving(false)
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  const isFeatureDialog = dialogMode === "feature" || dialogMode === "feature-edit"
  const isCustomerDialog = dialogMode === "customer-new" || dialogMode === "customer-edit"

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col gap-4 overflow-hidden">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          title="Total Pelanggan"
          value={(customers.length || stats?.total_customers || 0).toLocaleString()}
          subtitle={`${features.length} fitur peta aktif`}
          icon={Users}
          iconColor="bg-blue-500"
        />
        <KpiCard
          title="Online"
          value={(customers.length ? onlineLive : stats?.online_count || 0).toLocaleString()}
          subtitle={wsConnected ? "Realtime WebSocket terhubung" : "Menghubungkan realtime..."}
          icon={CheckCircle2}
          iconColor="bg-emerald-500"
        />
        <KpiCard
          title="Offline / Warning"
          value={`${customers.length ? offlineLive : stats?.offline_count || 0} / ${customers.length ? warningLive : stats?.warning_count || 0}`}
          subtitle="Node bermasalah saat ini"
          icon={WifiOff}
          iconColor="bg-rose-500"
        />
        <KpiCard
          title="VPN & Latency"
          value={`${stats?.active_vpns ?? 0}/${stats?.total_vpns ?? vpns.length}`}
          subtitle={
            stats?.avg_latency != null ? `Rata-rata RTT ${stats.avg_latency} ms` : "Rata-rata RTT -"
          }
          icon={Activity}
          iconColor="bg-violet-500"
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
            <Button
              key={s}
              type="button"
              size="sm"
              variant={statusFilter === s ? "default" : "outline"}
              className="h-8 px-2.5 text-xs"
              onClick={() => setStatusFilter(s)}
            >
              {s}
            </Button>
          ))}
        </div>
        {vpns.length > 0 && (
          <select
            value={vpnFilter}
            onChange={(e) => setVpnFilter(e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
          >
            <option value="ALL">Semua VPN</option>
            {vpns.map((v) => (
              <option key={v.id} value={v.name}>
                {v.name}
              </option>
            ))}
          </select>
        )}
        <Badge variant="outline" className="ml-auto">
          {filtered.length} node ditampilkan
        </Badge>
      </div>

      {/* Map */}
      <div className="relative min-h-0 flex-1">
        <div
          className={
            expanded
              ? "fixed inset-0 z-40 isolate h-screen w-screen overflow-hidden border-0 bg-card shadow-none"
              : "relative isolate h-full w-full overflow-hidden rounded-xl border border-border bg-card shadow-sm"
          }
        >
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

          {/* Toolbar kiri atas */}
          <div className="absolute left-3 top-3 z-[500] flex max-w-[calc(100%-5.5rem)] flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-background/95 p-1.5 shadow-md backdrop-blur">

              {/* Tombol tambah pelanggan */}
              <Button
                type="button"
                size="sm"
                variant={clickToAddCustomer ? "default" : "outline"}
                className="h-8 gap-1.5 px-2.5"
                onClick={() => {
                  setClickToAddCustomer((v) => !v)
                  if (drawMode) cancelDraw()
                }}
              >
                <UserPlus className="size-4" />
                {clickToAddCustomer ? "Klik di peta..." : "Tambah Pelanggan"}
              </Button>

              <span className="mx-0.5 h-5 w-px bg-border" />

              {/* Tombol gambar fitur peta */}
              <Button
                type="button"
                size="sm"
                variant={drawOpen ? "default" : "outline"}
                className="h-8 gap-1.5 px-2.5"
                onClick={toggleDrawTools}
              >
                <PencilRuler className="size-4" />
                Gambar
              </Button>

              {drawOpen && (
                <>
                  <span className="mx-0.5 h-5 w-px bg-border" />
                  <Button
                    type="button"
                    size="sm"
                    variant={drawMode === "line" ? "default" : "ghost"}
                    className="h-8 gap-1.5 px-2.5"
                    onClick={() => toggleLineOrPolygon("line")}
                  >
                    <Route className="size-4" />
                    Jalur
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={drawMode === "polygon" ? "default" : "ghost"}
                    className="h-8 gap-1.5 px-2.5"
                    onClick={() => toggleLineOrPolygon("polygon")}
                  >
                    <Pentagon className="size-4" />
                    Area
                  </Button>
                  <span className="mx-0.5 h-5 w-px bg-border" />
                  {FEATURE_ICONS.map((tool) => {
                    const Icon = tool.icon
                    const active = drawMode === "point" && pointPreset.key === tool.key
                    return (
                      <Button
                        key={tool.key}
                        type="button"
                        size="sm"
                        variant={active ? "default" : "ghost"}
                        className="h-8 gap-1.5 px-2.5"
                        style={active ? undefined : ({ "--tool-color": presetColor(tool.key) } as CSSProperties)}
                        onClick={() => togglePointPreset(tool.key, presetColor(tool.key))}
                      >
                        <Icon className="size-4" style={active ? undefined : { color: presetColor(tool.key) }} />
                        {tool.label}
                      </Button>
                    )
                  })}
                  {drawMode && (
                    <>
                      <span className="mx-0.5 h-5 w-px bg-border" />
                      {drawMode !== "point" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          className="h-8 gap-1.5 px-2.5"
                          onClick={() => mapRef.current?.finishDraw()}
                        >
                          <CheckCircle2 className="size-4" />
                          Selesai
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8 gap-1.5 px-2.5 text-destructive hover:text-destructive"
                        onClick={cancelDraw}
                      >
                        <X className="size-4" />
                        Batal
                      </Button>
                    </>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Expand/collapse */}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="absolute right-3 top-3 z-[600] h-8 gap-1.5 bg-background/95 px-2.5 shadow-md backdrop-blur"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            {expanded ? "Perkecil" : "Perbesar"}
          </Button>

          {/* Hint bar bawah */}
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
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-500" /> ONLINE
            </div>
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-rose-500" /> OFFLINE
            </div>
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-amber-500" /> WARNING
            </div>
            <div className="mt-1 border-t border-border pt-1.5 text-muted-foreground">
              {features.length} fitur peta
            </div>
          </div>
        </div>
      </div>

      {/* ── Dialog fitur peta ──────────────────────────────────────────────── */}
      <Dialog open={isFeatureDialog} onOpenChange={(open) => { if (!open) resetDialog() }}>
        <DialogContent className="z-[1200] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {dialogMode === "feature-edit" ? "Edit Fitur Peta" : "Simpan Fitur Peta"}
            </DialogTitle>
            <DialogDescription>
              {draftType === "point" ? "Titik informasi" : draftType === "line" ? "Jalur / routing" : "Area / wilayah"}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="feature-name">Nama *</Label>
              <Input
                id="feature-name"
                value={featureForm.name}
                onChange={(e) => setFeatureForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="mis. Jalur Feeder ODP, Titik OLT"
                autoFocus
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
                        key={icon.key}
                        type="button"
                        title={icon.label}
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
              <Label htmlFor="feature-desc">Deskripsi</Label>
              <Textarea
                id="feature-desc"
                value={featureForm.description}
                onChange={(e) => setFeatureForm((p) => ({ ...p, description: e.target.value }))}
                placeholder="Catatan tambahan..."
                rows={3}
                className="h-20"
              />
            </div>
          </div>
          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={resetDialog}>Batal</Button>
            <Button type="button" onClick={handleSaveFeature} disabled={saving || !featureForm.name.trim()}>
              {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
              Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Dialog tambah / edit pelanggan ────────────────────────────────── */}
      <Dialog open={isCustomerDialog} onOpenChange={(open) => { if (!open) resetDialog() }}>
        <DialogContent className="z-[1200] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {dialogMode === "customer-edit" ? "Edit Pelanggan" : "Tambah Pelanggan Baru"}
            </DialogTitle>
            <DialogDescription>
              {dialogMode === "customer-edit"
                ? "Perbarui data pelanggan."
                : `Lokasi: ${customerForm.latitude.toFixed(5)}, ${customerForm.longitude.toFixed(5)}`}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3">
            {/* Nama pelanggan */}
            <div className="grid gap-1.5">
              <Label htmlFor="c-name">Nama Pelanggan *</Label>
              <Input
                id="c-name"
                value={customerForm.customer_name}
                onChange={(e) => setCustomerForm((p) => ({ ...p, customer_name: e.target.value }))}
                placeholder="mis. Budi Santoso"
                autoFocus
              />
            </div>

            {/* Customer code */}
            <div className="grid gap-1.5">
              <Label htmlFor="c-code">
                ID Pelanggan / Kode{" "}
                <span className="text-muted-foreground font-normal">(opsional, otomatis jika kosong)</span>
              </Label>
              <Input
                id="c-code"
                value={customerForm.customer_code}
                onChange={(e) => setCustomerForm((p) => ({ ...p, customer_code: e.target.value }))}
                placeholder="mis. CO-001 atau CO-10.0.0.1"
              />
            </div>

            {/* IP Address */}
            <div className="grid gap-1.5">
              <Label htmlFor="c-ip">IP Address *</Label>
              <Input
                id="c-ip"
                value={customerForm.ip_address}
                onChange={(e) => setCustomerForm((p) => ({ ...p, ip_address: e.target.value }))}
                placeholder="10.0.0.1"
              />
            </div>

            {/* VPN dropdown */}
            <div className="grid gap-1.5">
              <Label htmlFor="c-vpn">VPN</Label>
              <select
                id="c-vpn"
                value={customerForm.vpn_id}
                onChange={(e) => setCustomerForm((p) => ({ ...p, vpn_id: e.target.value }))}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
              >
                <option value="">— Tanpa VPN —</option>
                {vpns.map((v) => (
                  <option key={v.id} value={String(v.id)}>
                    {v.name}{v.status ? ` (${v.status})` : ""}
                  </option>
                ))}
              </select>
            </div>

            {/* Koordinat — tampil & bisa diedit manual */}
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="c-lat">Latitude</Label>
                <Input
                  id="c-lat"
                  type="number"
                  step="0.000001"
                  value={customerForm.latitude}
                  onChange={(e) => setCustomerForm((p) => ({ ...p, latitude: parseFloat(e.target.value) || 0 }))}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="c-lng">Longitude</Label>
                <Input
                  id="c-lng"
                  type="number"
                  step="0.000001"
                  value={customerForm.longitude}
                  onChange={(e) => setCustomerForm((p) => ({ ...p, longitude: parseFloat(e.target.value) || 0 }))}
                />
              </div>
            </div>

            {/* Monitoring toggle */}
            <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
              <input
                id="c-monitoring"
                type="checkbox"
                checked={customerForm.monitoring_enabled}
                onChange={(e) => setCustomerForm((p) => ({ ...p, monitoring_enabled: e.target.checked }))}
                className="h-4 w-4 rounded border-gray-300"
              />
              <Label htmlFor="c-monitoring" className="cursor-pointer text-sm font-normal">
                Aktifkan monitoring otomatis
              </Label>
            </div>
          </div>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={resetDialog}>Batal</Button>
            <Button
              type="button"
              onClick={handleSaveCustomer}
              disabled={
                saving ||
                !customerForm.customer_name.trim() ||
                !customerForm.ip_address.trim()
              }
            >
              {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
              {dialogMode === "customer-edit" ? "Simpan Perubahan" : "Tambah Pelanggan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default function DashboardPage() {
  return <DashboardClient />
}
