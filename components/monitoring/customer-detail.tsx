"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Activity,
  ArrowLeft,
  ExternalLink,
  Globe,
  Loader2,
  Network,
  Pencil,
  Power,
  RefreshCw,
  Router,
  Signal,
  Terminal,
  Waypoints,
  Wifi,
} from "lucide-react"
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

import {
  DetailsCard,
  InfoField,
} from "@/components/contacts/details/contact-details-ui"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  CustomerFormSheet,
  type CustomerRecord,
  type VpnOption,
} from "@/components/monitoring/customer-form-sheet"
import { api, getCurrentUser, getToken } from "@/lib/monitoring-api"

type PingRow = {
  id: number
  customer_id: number
  vpn_id?: number | null
  status: string
  latency_ms?: number | null
  pinged_at: string
}

type StatusLogRow = {
  id: number
  customer_id: number
  old_status?: string | null
  new_status: string
  latency_ms?: number | null
  reason?: string
  created_at: string
}

type ModemResult = {
  section?: string
  feature?: string
  source?: string
  data?: unknown
}

type OpticalReading = { label: string; value: string }

const statusStyle: Record<string, string> = {
  ONLINE:
    "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400",
  OFFLINE:
    "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400",
  WARNING:
    "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400",
}

function fmtTime(t?: string | null) {
  if (!t) return "-"
  const d = new Date(t)
  if (Number.isNaN(d.getTime())) return "-"
  return d.toLocaleString("id-ID")
}

function fmtClock(t?: string | null) {
  if (!t) return "-"
  const d = new Date(t)
  if (Number.isNaN(d.getTime())) return "-"
  return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
}

function isOpticalKey(key: string) {
  return /(rx|receive|tx|transmit|optic|optical|power|pon)/i.test(key)
}

function formatOpticalLabel(key: string) {
  const normalized = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim()
  if (/^(rx|receive|received)( power)?$/i.test(normalized)) return "Daya terima (Rx)"
  if (/^(tx|transmit)( power)?$/i.test(normalized)) return "Daya kirim (Tx)"
  return normalized || "Data optik"
}

function extractOpticalReadings(data: unknown): OpticalReading[] {
  const readings: OpticalReading[] = []
  const seen = new Set<string>()
  const add = (key: string, value: unknown) => {
    if (!isOpticalKey(key) || value == null || typeof value === "object") return
    const text = String(value).trim()
    if (!text || text.length > 80 || !/[\d]|dbm/i.test(text)) return
    const label = formatOpticalLabel(key)
    const id = `${label}:${text}`
    if (!seen.has(id)) {
      seen.add(id)
      readings.push({ label, value: /dbm/i.test(text) ? text : `${text} dBm` })
    }
  }
  const visit = (value: unknown, key = "") => {
    if (readings.length >= 8 || value == null) return
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, key))
      return
    }
    if (typeof value === "object") {
      Object.entries(value as Record<string, unknown>).forEach(([entryKey, entryValue]) => {
        if (
          typeof entryValue === "string" &&
          /(?:rx|receive|tx|transmit|optic|optical|power|pon)[^\n:=]*[:=]\s*-?\d+(?:\.\d+)?\s*(?:dbm)?/i.test(
            entryValue,
          )
        ) {
          entryValue.split(/\r?\n/).forEach((line) => {
            const match = line.match(/^\s*([^:=]+)\s*[:=]\s*(-?\d+(?:\.\d+)?\s*(?:dbm)?)\s*$/i)
            if (match) add(match[1], match[2])
          })
        }
        add(entryKey, entryValue)
        visit(entryValue, entryKey)
      })
      return
    }
    add(key, value)
  }
  visit(data)
  return readings
}

export function CustomerDetail({ id }: { id: string }) {
  const [customer, setCustomer] = useState<CustomerRecord | null>(null)
  const [vpns, setVpns] = useState<VpnOption[]>([])
  const [history, setHistory] = useState<PingRow[]>([])
  const [statusLogs, setStatusLogs] = useState<StatusLogRow[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)
  const [editOpen, setEditOpen] = useState(false)

  const [opticalReadings, setOpticalReadings] = useState<OpticalReading[]>([])
  const [opticalLoading, setOpticalLoading] = useState(false)
  const [opticalError, setOpticalError] = useState("")

  const [modemLoading, setModemLoading] = useState<string | null>(null)
  const [modemOutput, setModemOutput] = useState<string>("")
  const [modemError, setModemError] = useState("")
  const [diagTarget, setDiagTarget] = useState("8.8.8.8")
  const [rebootOpen, setRebootOpen] = useState(false)

  useEffect(() => {
    const stored = getCurrentUser()
    const t = window.setTimeout(() => {
      if (stored?.role === "ADMIN") setIsAdmin(true)
    }, 0)
    api
      .get<{ role?: string }>("/api/auth/me")
      .then((me) => setIsAdmin(me?.role === "ADMIN"))
      .catch(() => {})
    api
      .get<{ data?: VpnOption[] } | VpnOption[]>("/api/vpn")
      .then((res) => setVpns(Array.isArray(res) ? res : res?.data || []))
      .catch(() => {})
    return () => window.clearTimeout(t)
  }, [])

  const load = useCallback(async () => {
    setRefreshing(true)
    try {
      const [c, h, logs] = await Promise.all([
        api.get<CustomerRecord>(`/api/customers/${id}`),
        api.get<{ data: PingRow[] } | PingRow[]>(`/api/customers/${id}/ping-history?limit=200`),
        api.get<{ data: StatusLogRow[] } | StatusLogRow[]>(`/api/customers/${id}/status-logs`),
      ])
      setCustomer(c)
      setHistory(Array.isArray(h) ? h : h.data || [])
      setStatusLogs(Array.isArray(logs) ? logs : logs.data || [])
    } catch {
      setCustomer(null)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [id])

  useEffect(() => {
    const initial = window.setTimeout(() => {
      void load()
    }, 0)
    const timer = setInterval(load, 15000)
    return () => {
      window.clearTimeout(initial)
      clearInterval(timer)
    }
  }, [load])

  const chartPoints = useMemo(
    () =>
      history
        .slice(0, 80)
        .reverse()
        .map((r) => ({
          time: fmtClock(r.pinged_at),
          latency: r.latency_ms ?? 0,
          status: r.status,
        })),
    [history],
  )

  async function toggleMonitoring(nextVal: boolean) {
    if (!customer) return
    setCustomer((prev) => (prev ? { ...prev, monitoring_enabled: nextVal } : prev))
    try {
      await api.patch(`/api/customers/${customer.id}/monitoring`, { monitoring_enabled: nextVal })
    } catch {
      setCustomer((prev) => (prev ? { ...prev, monitoring_enabled: !nextVal } : prev))
    }
  }

  async function loadOptical() {
    setOpticalLoading(true)
    setOpticalError("")
    try {
      const result = await api.get<ModemResult>(`/api/modems/${id}/diagnosis/optical`)
      const readings = extractOpticalReadings(result.data)
      setOpticalReadings(readings)
      if (readings.length === 0) {
        setOpticalError("Modem merespons, tetapi nilai redaman/dBm tidak dikenali.")
      }
    } catch (err) {
      setOpticalReadings([])
      setOpticalError(err instanceof Error ? err.message : "Gagal membaca data optik dari modem.")
    } finally {
      setOpticalLoading(false)
    }
  }

  async function runModemAction(
    label: string,
    fn: () => Promise<unknown>,
  ) {
    setModemLoading(label)
    setModemError("")
    try {
      const res = await fn()
      setModemOutput(JSON.stringify(res, null, 2))
    } catch (err) {
      setModemError(err instanceof Error ? err.message : `Gagal menjalankan ${label}.`)
    } finally {
      setModemLoading(null)
    }
  }

  function openModemProxy() {
    const token = getToken() || ""
    window.open(
      `/api/modem/proxy/${id}/?token=${encodeURIComponent(token)}`,
      "_blank",
      "noopener,noreferrer",
    )
  }

  if (loading) {
    return (
      <div className="flex h-[60vh] items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Memuat detail pelanggan...
      </div>
    )
  }

  if (!customer) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <Router className="size-10 text-muted-foreground" />
        <h2 className="text-lg font-semibold">Pelanggan tidak ditemukan</h2>
        <Button variant="outline" nativeButton={false} render={<Link href="/customers" />}>
          <ArrowLeft className="mr-2 size-4" />
          Kembali ke Customers
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* Top Hero Header Card matching Nexora Details Header */}
      <Card>
        <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex size-14 items-center justify-center rounded-xl border border-border bg-muted text-muted-foreground">
              <Signal className="size-6" />
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-semibold leading-none">{customer.customer_name}</h1>
                <Badge
                  variant="outline"
                  className={`rounded-md px-2 py-0.5 text-xs font-medium ${statusStyle[customer.status] || "border-border"}`}
                >
                  {customer.status}
                </Badge>
                <div className="flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs">
                  <span className="text-muted-foreground">Monitor</span>
                  <Switch
                    checked={Boolean(customer.monitoring_enabled)}
                    onCheckedChange={toggleMonitoring}
                  />
                </div>
              </div>
              <p className="font-mono text-sm text-muted-foreground">
                {customer.customer_code || "-"} · {customer.ip_address}
              </p>
              <p className="text-xs text-muted-foreground">
                Latency:{" "}
                <span className="font-medium text-foreground">
                  {customer.latency_ms != null ? `${customer.latency_ms} ms` : "-"}
                </span>
                <span className="mx-2">•</span>
                Uptime 24 jam:{" "}
                <span className="font-medium text-foreground">{customer.uptime_percentage ?? 0}%</span>
                <span className="mx-2">•</span>
                VPN: <span className="font-medium text-foreground">{customer.vpn_name || "Direct"}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={openModemProxy} className="gap-1.5">
              <ExternalLink className="size-4" />
              Modem Web UI
            </Button>
            <Button variant="outline" size="sm" onClick={() => setEditOpen(true)} className="gap-1.5">
              <Pencil className="size-4" />
              Edit
            </Button>
            <Button variant="outline" size="sm" onClick={load} disabled={refreshing} className="gap-1.5">
              <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/customers" />}>
              <ArrowLeft className="mr-1.5 size-4" />
              Kembali
            </Button>
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList>
          <TabsTrigger value="overview">Overview &amp; Modem</TabsTrigger>
          <TabsTrigger value="ping-history">Ping History ({history.length})</TabsTrigger>
          <TabsTrigger value="status-logs">Status Logs ({statusLogs.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          {/* Latency Chart */}
          <DetailsCard title="Grafik Latency Ping" icon={<Waypoints />}>
            {chartPoints.length < 2 ? (
              <div className="flex h-44 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">
                Belum cukup data ping untuk menampilkan grafik.
              </div>
            ) : (
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartPoints}>
                    <defs>
                      <linearGradient id="custLatencyGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                    <XAxis dataKey="time" tick={{ fontSize: 11 }} minTickGap={24} />
                    <YAxis tick={{ fontSize: 11 }} unit=" ms" width={54} />
                    <Tooltip
                      contentStyle={{
                        borderRadius: "0.5rem",
                        fontSize: "12px",
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="latency"
                      stroke="#10b981"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#custLatencyGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </DetailsCard>

          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-3">
            {/* Column 1 */}
            <div className="space-y-4">
              <DetailsCard title="Customer Information" icon={<Activity />}>
                <InfoField label="Kode">
                  <p className="font-mono text-sm font-medium">{customer.customer_code || "-"}</p>
                </InfoField>
                <InfoField label="Nama">
                  <p className="text-sm font-medium">{customer.customer_name}</p>
                </InfoField>
                <InfoField label="Deskripsi">
                  <p className="text-sm text-muted-foreground">{customer.description || "-"}</p>
                </InfoField>
                <InfoField label="Dibuat">
                  <p className="text-sm text-muted-foreground">{fmtTime(customer.created_at)}</p>
                </InfoField>
              </DetailsCard>

              <DetailsCard title="Network Information" icon={<Globe />}>
                <InfoField label="IP Address">
                  <p className="font-mono text-sm font-medium">{customer.ip_address}</p>
                </InfoField>
                <InfoField label="Koordinat">
                  <p className="font-mono text-xs text-muted-foreground">
                    {customer.latitude}, {customer.longitude}
                  </p>
                </InfoField>
                <InfoField label="Modem Web">
                  <p className="font-mono text-xs text-muted-foreground">
                    {customer.modem_web_https ? "https" : "http"}://{customer.ip_address}:
                    {customer.modem_web_port || 80} ({customer.modem_web_user || "default"})
                  </p>
                </InfoField>
              </DetailsCard>
            </div>

            {/* Column 2 */}
            <div className="space-y-4">
              <DetailsCard title="VPN & Monitoring" icon={<Network />}>
                <InfoField label="VPN">
                  <p className="text-sm font-medium">{customer.vpn_name || "Direct"}</p>
                </InfoField>
                <InfoField label="Monitoring">
                  <p className="text-sm text-muted-foreground">
                    {customer.monitoring_enabled ? "Enabled" : "Disabled"}
                  </p>
                </InfoField>
                <InfoField label="Interval / Timeout / Retry">
                  <p className="text-sm text-muted-foreground">
                    {customer.ping_interval}s / {customer.timeout_ms} ms / {customer.retry_count}x
                  </p>
                </InfoField>
                <InfoField label="Total Check & Uptime">
                  <p className="text-sm text-muted-foreground">
                    {customer.total_checks ?? 0} checks · {customer.uptime_percentage ?? 0}% uptime
                  </p>
                </InfoField>
              </DetailsCard>

              <DetailsCard title="Status History" icon={<Signal />}>
                <InfoField label="Status">
                  <Badge
                    variant="outline"
                    className={`rounded-md px-2 py-0.5 text-xs font-medium ${statusStyle[customer.status] || "border-border"}`}
                  >
                    {customer.status}
                  </Badge>
                </InfoField>
                <InfoField label="Last Check">
                  <p className="text-sm text-muted-foreground">{fmtTime(customer.last_check)}</p>
                </InfoField>
                <InfoField label="Last Online">
                  <p className="text-sm text-muted-foreground">{fmtTime(customer.last_online)}</p>
                </InfoField>
                <InfoField label="Last Offline">
                  <p className="text-sm text-muted-foreground">{fmtTime(customer.last_offline)}</p>
                </InfoField>
                <InfoField label="Consecutive Failures">
                  <p className="text-sm text-muted-foreground">{customer.consecutive_failures ?? 0}</p>
                </InfoField>
              </DetailsCard>
            </div>

            {/* Column 3: Modem Diagnostics */}
            <div className="space-y-4">
              <DetailsCard title="Redaman Modem / Optik" icon={<Wifi />}>
                <div className="space-y-3">
                  <p className="text-xs text-muted-foreground">
                    Baca daya optik ONT/modem langsung dari perangkat pelanggan.
                  </p>
                  <Button size="sm" variant="outline" onClick={loadOptical} disabled={opticalLoading}>
                    <RefreshCw className={`mr-2 size-3.5 ${opticalLoading ? "animate-spin" : ""}`} />
                    {opticalLoading ? "Membaca modem..." : "Cek redaman modem"}
                  </Button>
                  {opticalReadings.map((reading) => (
                    <InfoField key={`${reading.label}-${reading.value}`} label={reading.label}>
                      <p className="font-mono text-sm font-medium">{reading.value}</p>
                    </InfoField>
                  ))}
                  {opticalError ? <p className="text-xs text-rose-500">{opticalError}</p> : null}
                </div>
              </DetailsCard>

              <DetailsCard title="Modem Diagnostics & Control" icon={<Terminal />}>
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={modemLoading !== null}
                      onClick={() => runModemAction("Probe", () => api.get(`/api/modems/${id}/probe`))}
                    >
                      Probe
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={modemLoading !== null}
                      onClick={() => runModemAction("Device", () => api.get(`/api/modems/${id}/status/device`))}
                    >
                      Device Info
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={modemLoading !== null}
                      onClick={() =>
                        runModemAction("Network", () => api.get(`/api/modems/${id}/status/network-info`))
                      }
                    >
                      WAN/LAN
                    </Button>
                    {isAdmin ? (
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={modemLoading !== null}
                        onClick={() => setRebootOpen(true)}
                        className="gap-1"
                      >
                        <Power className="size-3.5" />
                        Reboot
                      </Button>
                    ) : null}
                  </div>

                  <div className="flex gap-2">
                    <Input
                      value={diagTarget}
                      onChange={(e) => setDiagTarget(e.target.value)}
                      placeholder="Target host (8.8.8.8)"
                      className="h-8 font-mono text-xs"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={modemLoading !== null || !diagTarget.trim()}
                      onClick={() =>
                        runModemAction("Modem Ping", () =>
                          api.post(`/api/modems/${id}/diagnosis/ping`, { host: diagTarget.trim() }),
                        )
                      }
                    >
                      Ping
                    </Button>
                  </div>

                  {modemLoading ? (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin" /> Menjalankan {modemLoading}...
                    </div>
                  ) : null}
                  {modemError ? <p className="text-xs text-rose-500">{modemError}</p> : null}
                  {modemOutput ? (
                    <pre className="max-h-56 overflow-auto rounded-lg border bg-muted/40 p-2.5 font-mono text-[11px] leading-relaxed">
                      {modemOutput}
                    </pre>
                  ) : null}
                </div>
              </DetailsCard>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="ping-history">
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Waktu</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Latency</TableHead>
                  <TableHead>VPN ID</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="h-24 text-center text-sm text-muted-foreground">
                      Belum ada riwayat ping.
                    </TableCell>
                  </TableRow>
                ) : (
                  history.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-mono text-xs">{fmtTime(r.pinged_at)}</TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={`rounded-md px-2 py-0.5 text-xs font-medium ${statusStyle[r.status] || "border-border"}`}
                        >
                          {r.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {r.latency_ms != null ? `${r.latency_ms} ms` : "-"}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{r.vpn_id ?? "-"}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        <TabsContent value="status-logs">
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Waktu</TableHead>
                  <TableHead>Perubahan Status</TableHead>
                  <TableHead>Latency</TableHead>
                  <TableHead>Keterangan</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {statusLogs.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="h-24 text-center text-sm text-muted-foreground">
                      Belum ada perubahan status tercatat.
                    </TableCell>
                  </TableRow>
                ) : (
                  statusLogs.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="font-mono text-xs">{fmtTime(l.created_at)}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <Badge variant="outline" className="text-xs">
                            {l.old_status || "INIT"}
                          </Badge>
                          <span className="text-xs text-muted-foreground">→</span>
                          <Badge
                            variant="outline"
                            className={`text-xs ${statusStyle[l.new_status] || "border-border"}`}
                          >
                            {l.new_status}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {l.latency_ms != null ? `${l.latency_ms} ms` : "-"}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{l.reason || "-"}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>
      </Tabs>

      <CustomerFormSheet
        open={editOpen}
        onOpenChange={setEditOpen}
        customer={customer}
        vpns={vpns}
        onSaved={load}
      />

      <AlertDialog open={rebootOpen} onOpenChange={setRebootOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reboot modem pelanggan?</AlertDialogTitle>
            <AlertDialogDescription>
              Perangkat modem <strong>{customer.customer_name}</strong> ({customer.ip_address}) akan direstart dan koneksi pelanggan terputus sementara.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setRebootOpen(false)
                runModemAction("Reboot", () => api.post(`/api/modems/${id}/manage/reboot`))
              }}
            >
              Reboot Modem
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
