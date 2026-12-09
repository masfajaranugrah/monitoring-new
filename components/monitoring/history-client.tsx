"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import {
  Activity,
  Check,
  ChevronsUpDown,
  ExternalLink,
  Gauge,
  RefreshCw,
  Search,
  Signal,
  TrendingUp,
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

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api } from "@/lib/monitoring-api"

type Customer = {
  id: number
  customer_name: string
  ip_address: string
  customer_code?: string
  status?: string
}

type PingRow = {
  id?: number
  status?: string
  latency_ms?: number | null
  pinged_at?: string
  vpn_id?: number | null
}

type StatusLogRow = {
  id: number
  old_status?: string | null
  new_status: string
  latency_ms?: number | null
  reason?: string
  created_at: string
}

const statusClass = (status?: string | null) => {
  if (status === "ONLINE") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
  }
  if (status === "OFFLINE") {
    return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400"
  }
  return "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400"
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

function CustomerCombobox({
  customers,
  value,
  onChange,
}: {
  customers: Customer[]
  value: number | null
  onChange: (id: number) => void
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState("")
  const boxRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onDown)
    return () => document.removeEventListener("mousedown", onDown)
  }, [open])

  const filtered = useMemo(() => {
    const query = q.toLowerCase().trim()
    if (!query) return customers
    return customers.filter((c) =>
      [c.customer_name, c.customer_code, c.ip_address].some((v) =>
        String(v || "").toLowerCase().includes(query),
      ),
    )
  }, [customers, q])

  const current = customers.find((c) => c.id === value)

  return (
    <div ref={boxRef} className="relative w-full sm:w-[320px]">
      <Button
        variant="outline"
        role="combobox"
        aria-expanded={open}
        className="h-9 w-full justify-between gap-2 font-normal"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="truncate">
          {current ? `${current.customer_name} — ${current.ip_address}` : "Pilih pelanggan..."}
        </span>
        <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
      </Button>

      {open ? (
        <div className="absolute right-0 z-50 mt-1 w-full min-w-[320px] overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-md">
          <div className="flex items-center gap-2 border-b px-2.5 py-2">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <Input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Cari nama, kode, atau IP..."
              className="h-7 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
            />
          </div>
          <div className="max-h-64 overflow-y-auto p-1">
            {filtered.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                Pelanggan tidak ditemukan.
              </p>
            ) : (
              filtered.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onChange(c.id)
                    setOpen(false)
                    setQ("")
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-accent"
                >
                  <Check className={`size-4 shrink-0 ${c.id === value ? "opacity-100" : "opacity-0"}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{c.customer_name}</span>
                    <span className="block truncate font-mono text-[11px] text-muted-foreground">
                      {c.customer_code ? `${c.customer_code} · ` : ""}
                      {c.ip_address}
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}

export function HistoryClient() {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [limit, setLimit] = useState(100)
  const [rows, setRows] = useState<PingRow[]>([])
  const [logs, setLogs] = useState<StatusLogRow[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    api
      .get<{ data: Customer[] } | Customer[]>("/api/customers?page_size=500")
      .then((d) => {
        const list = Array.isArray(d) ? d : d.data || []
        setCustomers(list)
        if (list[0]) setSelected(list[0].id)
      })
      .catch(() => {})
  }, [])

  const loadHistory = useCallback(async () => {
    if (!selected) return
    setLoading(true)
    try {
      const [pingRes, logRes] = await Promise.all([
        api.get<{ data: PingRow[] } | PingRow[]>(`/api/customers/${selected}/ping-history?limit=${limit}`),
        api.get<{ data: StatusLogRow[] } | StatusLogRow[]>(`/api/customers/${selected}/status-logs`),
      ])
      setRows(Array.isArray(pingRes) ? pingRes : pingRes.data || [])
      setLogs(Array.isArray(logRes) ? logRes : logRes.data || [])
    } catch {
      setRows([])
      setLogs([])
    } finally {
      setLoading(false)
    }
  }, [selected, limit])

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadHistory()
    }, 0)
    return () => window.clearTimeout(t)
  }, [loadHistory])

  const current = customers.find((c) => c.id === selected)

  const summary = useMemo(() => {
    const latencies = rows.map((r) => r.latency_ms).filter((v): v is number => v != null)
    const avg = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null
    const max = latencies.length ? Math.max(...latencies) : null
    const onlineCount = rows.filter((r) => r.status === "ONLINE").length
    const rate = rows.length ? Math.round((onlineCount / rows.length) * 100) : 0
    return { avg, max, rate }
  }, [rows])

  const chartData = useMemo(
    () =>
      rows
        .slice(0, 100)
        .reverse()
        .map((r) => ({
          time: fmtClock(r.pinged_at),
          latency: r.latency_ms ?? 0,
        })),
    [rows],
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold tracking-tight">Ping History</h2>
          <p className="text-sm text-muted-foreground">
            Inspect historical ICMP latency samples and status transition logs per customer.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CustomerCombobox customers={customers} value={selected} onChange={setSelected} />
          <select
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            aria-label="Sample limit"
            className="h-9 rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            {[50, 100, 200, 500].map((v) => (
              <option key={v} value={v}>
                {v} samples
              </option>
            ))}
          </select>
          <Button variant="outline" size="icon-sm" className="size-9" onClick={loadHistory} disabled={loading}>
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
          {current ? (
            <Button variant="outline" size="sm" nativeButton={false} render={<Link href={`/customers/${current.id}`} />}>
              <ExternalLink className="mr-1.5 size-4" /> Detail
            </Button>
          ) : null}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-12 gap-4">
        {[
          {
            title: "Current Status",
            value: current?.status || "-",
            icon: Signal,
            iconBg: "bg-gradient-to-br from-emerald-500 to-teal-600",
          },
          {
            title: "Avg Latency",
            value: summary.avg != null ? `${summary.avg} ms` : "-",
            icon: Gauge,
            iconBg: "bg-gradient-to-br from-cyan-500 to-blue-600",
          },
          {
            title: "Peak Latency",
            value: summary.max != null ? `${summary.max} ms` : "-",
            icon: TrendingUp,
            iconBg: "bg-gradient-to-br from-amber-500 to-orange-600",
          },
          {
            title: "Sample Online Rate",
            value: `${summary.rate}%`,
            icon: Activity,
            iconBg: "bg-gradient-to-br from-violet-500 to-purple-600",
          },
        ].map((kpi) => {
          const Icon = kpi.icon
          return (
            <Card
              key={kpi.title}
              className="relative col-span-12 overflow-hidden bg-card/80 backdrop-blur-sm bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] dark:bg-[radial-gradient(#1f2937_1px,transparent_1px)] [background-size:16px_16px] sm:col-span-6 xl:col-span-3"
            >
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">{kpi.title}</CardTitle>
                <div className="flex size-9 items-center justify-center rounded-lg border border-border p-0.5 shadow-sm">
                  <div className={`flex size-full items-center justify-center rounded-md text-white ${kpi.iconBg}`}>
                    <Icon className="size-4" />
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-semibold tracking-tight">{kpi.value}</div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      {/* Latency Trend Chart */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold">
            {current ? `Latency Trend — ${current.customer_name}` : "Latency Trend"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {chartData.length < 2 ? (
            <div className="flex h-44 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">
              Belum cukup data untuk grafik latency.
            </div>
          ) : (
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <defs>
                    <linearGradient id="histLatencyGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis dataKey="time" tick={{ fontSize: 11 }} minTickGap={24} />
                  <YAxis tick={{ fontSize: 11 }} unit=" ms" width={54} />
                  <Tooltip contentStyle={{ borderRadius: "0.5rem", fontSize: "12px" }} />
                  <Area
                    type="monotone"
                    dataKey="latency"
                    stroke="#3b82f6"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#histLatencyGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <Tabs defaultValue="pings" className="space-y-4">
        <TabsList>
          <TabsTrigger value="pings">Ping Results ({rows.length})</TabsTrigger>
          <TabsTrigger value="logs">Status Changes ({logs.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="pings">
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
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={4} className="h-24 text-center text-sm text-muted-foreground">
                      Memuat riwayat ping...
                    </TableCell>
                  </TableRow>
                ) : rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="h-24 text-center text-sm text-muted-foreground">
                      Belum ada riwayat ping.
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((r, i) => (
                    <TableRow key={r.id ?? i}>
                      <TableCell className="font-mono text-xs">{fmtTime(r.pinged_at)}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`rounded-md px-2 py-0.5 text-xs font-medium ${statusClass(r.status)}`}>
                          {r.status || "-"}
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

        <TabsContent value="logs">
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Waktu</TableHead>
                  <TableHead>Perubahan Status</TableHead>
                  <TableHead>Latency</TableHead>
                  <TableHead>Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={4} className="h-24 text-center text-sm text-muted-foreground">
                      Memuat log status...
                    </TableCell>
                  </TableRow>
                ) : logs.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="h-24 text-center text-sm text-muted-foreground">
                      Belum ada perubahan status.
                    </TableCell>
                  </TableRow>
                ) : (
                  logs.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="font-mono text-xs">{fmtTime(l.created_at)}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <Badge variant="outline" className="text-xs">
                            {l.old_status || "INIT"}
                          </Badge>
                          <span className="text-xs text-muted-foreground">→</span>
                          <Badge variant="outline" className={`text-xs ${statusClass(l.new_status)}`}>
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
    </div>
  )
}
