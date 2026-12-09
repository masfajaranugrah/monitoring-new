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

const FEATURE_ICONS = [
  { key: "dot", label: "Titik", icon: CircleDot, color: "#3b82f6" },
  { key: "customer", label: "Pelanggan", icon: Users, color: "#22c55e" },
  { key: "wifi", label: "WiFi / AP", icon: Wifi, color: "#06b6d4" },
  { key: "jb", label: "ODP / JB", icon: Pentagon, color: "#8b5cf6" },
  { key: "router", label: "Router", icon: Router, color: "#f97316" },
] as const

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

function drawResultToGeometry(result: DrawResult): {
  featureType: "point" | "line" | "polygon"
  geometry: GeoJSONGeometry
} {
  if (result.type === "point") {
    return {
      featureType: "point",
      geometry: {
        type: "Point",
        coordinates: [result.latlng.lng, result.latlng.lat],
      },
    }
  }
  if (result.type === "line") {
    return {
      featureType: "line",
      geometry: {
        type: "LineString",
        coordinates: result.latlngs.map((pt) => [pt.lng, pt.lat]),
      },
    }
  }
  const ring = result.latlngs.map((pt) => [pt.lng, pt.lat])
  if (ring.length > 0) {
    ring.push(ring[0])
  }
  return {
    featureType: "polygon",
    geometry: {
      type: "Polygon",
      coordinates: [ring],
    },
  }
}

export function DashboardClient() {
  const router = useRouter()
  const mapRef = useRef<MapViewHandle | null>(null)
  const audioUpRef = useRef<HTMLAudioElement | null>(null)
  const audioDownRef = useRef<HTMLAudioElement | null>(null)
  const prevStatusRef = useRef<Record<number, string>>({})

  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [customers, setCustomers] = useState<MapCustomer[]>([])
  const [features, setFeatures] = useState<MapFeature[]>([])
  const [vpns, setVpns] = useState<VpnItem[]>([])
  const [wsConnected, setWsConnected] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ONLINE" | "OFFLINE" | "WARNING">("ALL")
  const [vpnFilter, setVpnFilter] = useState<string>("ALL")
  const [drawOpen, setDrawOpen] = useState(false)
  const [drawMode, setDrawMode] = useState<DrawMode>("")
  const [pointPreset, setPointPreset] = useState({ key: "dot", color: "#3b82f6" })
  const [draftGeometry, setDraftGeometry] = useState<GeoJSONGeometry | null>(null)
  const [draftType, setDraftType] = useState<"point" | "line" | "polygon">("point")
  const [editingFeature, setEditingFeature] = useState<MapFeature | null>(null)
  const [editingCustomer, setEditingCustomer] = useState<MapCustomer | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    name: "",
    ip: "",
    icon: "dot",
    color: "#3b82f6",
    description: "",
  })

  // Load notification audio settings and keep synced with Settings -> Notification Sounds
  useEffect(() => {
    const refreshSounds = () => {
      audioUpRef.current = new Audio(localStorage.getItem("noc.sound.up") || "/audio/up.wav")
      audioDownRef.current = new Audio(localStorage.getItem("noc.sound.down") || "/audio/down.wav")
      api
        .get<{ settings?: { sound_up_url?: string; sound_down_url?: string } }>("/api/settings/monitoring")
        .then((res) => {
          if (res?.settings?.sound_up_url) {
            audioUpRef.current = new Audio(res.settings.sound_up_url)
          }
          if (res?.settings?.sound_down_url) {
            audioDownRef.current = new Audio(res.settings.sound_down_url)
          }
        })
        .catch(() => {})
    }
    refreshSounds()
    window.addEventListener("nexora:sounds-updated", refreshSounds)
    return () => window.removeEventListener("nexora:sounds-updated", refreshSounds)
  }, [])

  // Initialize WebSocket connection for real-time ping & alert updates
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
          const msg = JSON.parse(ev.data)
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
          // Ignore malformed WS payload
        }
      }
      ws.onclose = () => {
        setWsConnected(false)
        if (!closed) timer = setTimeout(connect, 3000)
      }
      ws.onerror = () => {
        ws?.close()
      }
    }

    connect()
    return () => {
      closed = true
      if (timer) clearTimeout(timer)
      ws?.close()
    }
  }, [])

  // Initial data load
  const loadData = useCallback(async () => {
    const [statsRes, customersRes, featuresRes, vpnsRes] = await Promise.allSettled([
      api.get<DashboardStats>("/api/dashboard/stats"),
      api.get<{ data?: MapCustomer[] } | MapCustomer[]>("/api/map/customers"),
      api.get<{ data?: MapFeature[] } | MapFeature[]>("/api/map/features"),
      api.get<{ data?: VpnItem[] } | VpnItem[]>("/api/vpn"),
    ])

    if (statsRes.status === "fulfilled" && statsRes.value) {
      setStats(statsRes.value)
    }
    if (customersRes.status === "fulfilled") {
      const raw = customersRes.value
      const list = Array.isArray(raw) ? raw : raw?.data || []
      const uniq = Array.from(new Map(list.map((c) => [c.id, c])).values())
      const map: Record<number, string> = {}
      uniq.forEach((c) => {
        map[c.id] = c.status
      })
      prevStatusRef.current = map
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
    const t = window.setTimeout(() => {
      void loadData()
    }, 0)
    return () => window.clearTimeout(t)
  }, [loadData])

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

  const onlineLive = useMemo(
    () => customers.filter((c) => c.status === "ONLINE").length,
    [customers],
  )
  const offlineLive = useMemo(
    () => customers.filter((c) => c.status === "OFFLINE").length,
    [customers],
  )
  const warningLive = useMemo(
    () => customers.filter((c) => c.status === "WARNING").length,
    [customers],
  )

  const presetColor = (key: string) =>
    FEATURE_ICONS.find((t) => t.key === key)?.color ?? "#3b82f6"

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

  const handleDrawComplete = (result: DrawResult) => {
    const { featureType, geometry } = drawResultToGeometry(result)
    setDraftType(featureType)
    setDraftGeometry(geometry)
    setDrawMode("")
    setDrawOpen(false)
    setEditingFeature(null)
    setEditingCustomer(null)
    setForm({
      name: "",
      ip: "",
      icon: featureType === "point" ? pointPreset.key : "dot",
      color: featureType === "point" ? pointPreset.color : "#3b82f6",
      description: "",
    })
    setDialogOpen(true)
  }

  const handleFeatureEdit = (f: MapFeature) => {
    setEditingFeature(f)
    setEditingCustomer(null)
    setDraftType(
      f.feature_type === "line" || f.feature_type === "polygon" ? f.feature_type : "point",
    )
    setForm({
      name: f.name,
      ip: "",
      icon: f.icon || "dot",
      color: f.color || "#3b82f6",
      description: f.description || "",
    })
    setDialogOpen(true)
  }

  const handleFeatureDelete = async (feature: MapFeature) => {
    if (!confirm(`Hapus fitur peta "${feature.name}"?`)) return
    try {
      await api.del(`/api/map/features/${feature.id}`)
      setFeatures((prev) => prev.filter((f) => f.id !== feature.id))
    } catch {
      // Ignore delete error
    }
  }

  const handleCustomerEdit = (c: MapCustomer) => {
    setEditingCustomer(c)
    setEditingFeature(null)
    setForm({
      name: c.customer_name,
      ip: c.ip_address,
      icon: c.icon || "router",
      color: "#3b82f6",
      description: "",
    })
    setDialogOpen(true)
  }

  const resetDialog = () => {
    setDialogOpen(false)
    setForm({ name: "", ip: "", icon: "dot", color: "#3b82f6", description: "" })
    setEditingFeature(null)
    setEditingCustomer(null)
    setDraftGeometry(null)
  }

  const handleSaveDialog = async () => {
    if (!form.name.trim()) return
    setSaving(true)
    try {
      if (editingFeature) {
        const res = await api.patch<{ data?: MapFeature } | MapFeature>(
          `/api/map/features/${editingFeature.id}`,
          {
            name: form.name.trim(),
            description: form.description,
            icon: form.icon,
            color: form.color,
          },
        )
        const updated = "data" in res && res.data ? res.data : (res as MapFeature)
        setFeatures((prev) =>
          prev.map((f) =>
            f.id === editingFeature.id
              ? {
                  ...f,
                  ...(updated?.id ? updated : {}),
                  name: form.name.trim(),
                  description: form.description,
                  icon: form.icon,
                  color: form.color,
                }
              : f,
          ),
        )
      } else if (editingCustomer) {
        await api.put(`/api/customers/${editingCustomer.id}`, {
          customer_name: form.name.trim(),
          ip_address: form.ip.trim() || editingCustomer.ip_address,
        })
        setCustomers((prev) =>
          prev.map((c) =>
            c.id === editingCustomer.id
              ? {
                  ...c,
                  customer_name: form.name.trim(),
                  ip_address: form.ip.trim() || c.ip_address,
                }
              : c,
          ),
        )
      } else if (draftGeometry) {
        const res = await api.post<{ data?: MapFeature; id?: number }>("/api/map/features", {
          name: form.name.trim(),
          feature_type: draftType,
          icon: form.icon,
          color: form.color,
          description: form.description,
          geometry: draftGeometry,
        })
        const created = res?.data
        setFeatures((prev) => [
          ...prev,
          created ?? {
            id: res.id || Date.now(),
            name: form.name.trim(),
            feature_type: draftType,
            icon: form.icon,
            color: form.color,
            description: form.description,
            geometry: draftGeometry,
          },
        ])
      }
      resetDialog()
    } catch {
      // Ignore error
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col gap-4 overflow-hidden">
      {/* 4 KPI Cards - Top Row */}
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
            stats?.avg_latency != null
              ? `Rata-rata RTT ${stats.avg_latency} ms`
              : "Rata-rata RTT -"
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
        {vpns.length > 0 ? (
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
        ) : null}
        <Badge variant="outline" className="ml-auto">
          {filtered.length} node ditampilkan
        </Badge>
      </div>

      {/* Map - Full Width Below KPIs */}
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
            onOpenDetail={(c) => router.push(`/customers/${c.id}`)}
            onDrawComplete={handleDrawComplete}
            onDrawCancel={cancelDraw}
            onFeatureEdit={handleFeatureEdit}
            onFeatureDelete={handleFeatureDelete}
            onCustomerEdit={handleCustomerEdit}
          />

          {/* Drawing toolbar */}
          <div className="absolute left-3 top-3 z-[500] flex max-w-[calc(100%-5.5rem)] flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-background/95 p-1.5 shadow-md backdrop-blur">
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
              {drawOpen ? (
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
                        style={
                          active
                            ? undefined
                            : ({ "--tool-color": presetColor(tool.key) } as CSSProperties)
                        }
                        onClick={() => togglePointPreset(tool.key, presetColor(tool.key))}
                      >
                        <Icon
                          className="size-4"
                          style={active ? undefined : { color: presetColor(tool.key) }}
                        />
                        {tool.label}
                      </Button>
                    )
                  })}
                  {drawMode ? (
                    <>
                      <span className="mx-0.5 h-5 w-px bg-border" />
                      {drawMode !== "point" ? (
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
                      ) : null}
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
                  ) : null}
                </>
              ) : null}
            </div>
          </div>

          {/* Expand / collapse */}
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

          {drawMode ? (
            <div className="pointer-events-none absolute bottom-4 left-1/2 z-[550] -translate-x-1/2 rounded-full border border-border bg-background/95 px-3 py-1.5 text-[11px] font-medium shadow-md backdrop-blur">
              {drawMode === "point"
                ? "Klik di peta untuk menempatkan titik"
                : "Klik titik di peta, lalu klik Selesai untuk menyimpan"}
            </div>
          ) : null}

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

      {/* Dialog for saving features/customers */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open) resetDialog()
          else setDialogOpen(true)
        }}
      >
        <DialogContent className="z-[1200] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingCustomer
                ? "Edit Pelanggan"
                : editingFeature
                  ? "Edit Fitur Peta"
                  : "Simpan Fitur Peta"}
            </DialogTitle>
            <DialogDescription>
              {editingCustomer
                ? "Perbarui nama dan alamat IP pelanggan."
                : draftType === "point"
                  ? "Titik informasi"
                  : draftType === "line"
                    ? "Jalur / routing"
                    : "Area / wilayah"}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="feature-name">Nama *</Label>
              <Input
                id="feature-name"
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder={
                  editingCustomer ? "Nama pelanggan" : "mis. Jalur Feeder ODP, Titik OLT"
                }
                autoFocus
              />
            </div>

            {editingCustomer ? (
              <div className="grid gap-1.5">
                <Label htmlFor="customer-ip">IP Address *</Label>
                <Input
                  id="customer-ip"
                  value={form.ip}
                  onChange={(e) => setForm((prev) => ({ ...prev, ip: e.target.value }))}
                  placeholder="10.0.0.1"
                />
              </div>
            ) : (
              <>
                {draftType === "point" ? (
                  <div className="grid gap-1.5">
                    <Label>Ikon</Label>
                    <div className="flex flex-wrap gap-1.5">
                      {FEATURE_ICONS.map((icon) => {
                        const active = form.icon === icon.key
                        return (
                          <button
                            key={icon.key}
                            type="button"
                            title={icon.label}
                            onClick={() =>
                              setForm((prev) => ({
                                ...prev,
                                icon: icon.key,
                                color: icon.color,
                              }))
                            }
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
                ) : null}

                <div className="grid gap-1.5">
                  <Label htmlFor="feature-desc">Deskripsi</Label>
                  <Textarea
                    id="feature-desc"
                    value={form.description}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, description: e.target.value }))
                    }
                    placeholder="Catatan tambahan..."
                    rows={3}
                    className="h-20"
                  />
                </div>
              </>
            )}

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={resetDialog}>
                Batal
              </Button>
              <Button type="button" onClick={handleSaveDialog} disabled={saving}>
                {saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
                Simpan
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default function DashboardPage() {
  return <DashboardClient />
}
