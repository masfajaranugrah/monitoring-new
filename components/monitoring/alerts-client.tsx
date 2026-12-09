"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react"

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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, getToken, wsUrl } from "@/lib/monitoring-api"

type AlertRow = {
  id: number
  customer_id?: number
  customer_name?: string
  customer_code?: string
  alert_type?: string
  severity?: string
  title?: string
  message?: string
  is_read?: boolean
  created_at?: string
}

function fmtTime(t?: string) {
  if (!t) return "-"
  const d = new Date(t)
  if (Number.isNaN(d.getTime())) return "-"
  return d.toLocaleString("id-ID")
}

function severityBadge(severity?: string, type?: string) {
  const s = (severity || "").toUpperCase()
  const t = (type || "").toUpperCase()
  if (s === "CRITICAL" || t.includes("OFFLINE")) {
    return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400"
  }
  if (s === "WARNING" || t.includes("WARNING")) {
    return "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400"
  }
  return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
}

export function AlertsClient() {
  const [items, setItems] = useState<AlertRow[]>([])
  const [loading, setLoading] = useState(true)
  const [filterMode, setFilterMode] = useState<"all" | "unread">("all")
  const [limit, setLimit] = useState(100)
  const [q, setQ] = useState("")
  const [markingAll, setMarkingAll] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ limit: String(limit) })
      if (filterMode === "unread") params.set("unread", "1")
      const d = await api.get<{ data: AlertRow[] } | AlertRow[]>(`/api/alerts?${params.toString()}`)
      const raw = Array.isArray(d) ? d : d.data || []
      // Drop duplicates / rows without id (from WS merges) so React keys stay unique.
      const seen = new Set<number>()
      const clean = raw.filter((a) => {
        if (a?.id == null || seen.has(a.id)) return false
        seen.add(a.id)
        return true
      })
      setItems(clean)
    } catch {
      setItems([])
    } finally {
      setLoading(false)
    }
  }, [filterMode, limit])

  useEffect(() => {
    const id = window.setTimeout(() => {
      void load()
    }, 0)
    return () => window.clearTimeout(id)
  }, [load])

  useEffect(() => {
    const token = getToken()
    if (!token) return
    let ws: WebSocket | null = null
    let closed = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const connect = () => {
      if (closed) return
      ws = new WebSocket(wsUrl(`/api/events?token=${encodeURIComponent(token)}`))
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data)
          if (msg?.event === "alert:new" && msg.data?.id != null) {
            setItems((prev) => [msg.data, ...prev.filter((a) => a.id !== msg.data.id)])
          }
        } catch {}
      }
      ws.onclose = () => {
        if (!closed) timer = setTimeout(connect, 5000)
      }
    }
    connect()
    return () => {
      closed = true
      if (timer) clearTimeout(timer)
      ws?.close()
    }
  }, [])

  async function markRead(id: number) {
    setItems((prev) => prev.map((a) => (a.id === id ? { ...a, is_read: true } : a)))
    try {
      await api.patch(`/api/alerts/${id}/read`)
    } catch {
      load()
    }
  }

  async function markAllRead() {
    const unreadIds = items.filter((a) => !a.is_read).map((a) => a.id)
    if (unreadIds.length === 0) return
    setMarkingAll(true)
    try {
      await Promise.all(unreadIds.map((id) => api.patch(`/api/alerts/${id}/read`)))
      setItems((prev) => prev.map((a) => ({ ...a, is_read: true })))
    } finally {
      setMarkingAll(false)
    }
  }

  const filtered = useMemo(() => {
    const query = q.toLowerCase().trim()
    return items.filter((a) => {
      if (filterMode === "unread" && a.is_read) return false
      if (!query) return true
      return [a.customer_name, a.customer_code, a.title, a.message, a.alert_type, a.severity].some((v) =>
        String(v || "").toLowerCase().includes(query),
      )
    })
  }, [items, filterMode, q])

  const unreadCount = items.filter((a) => !a.is_read).length
  const criticalCount = items.filter((a) => (a.severity || "").toUpperCase() === "CRITICAL").length
  const warningCount = items.filter((a) => (a.severity || "").toUpperCase() === "WARNING").length

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold tracking-tight">Alerts</h2>
          <p className="text-sm text-muted-foreground">
            Real-time network outage, latency warning, and recovery alerts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={markAllRead}
            disabled={markingAll || unreadCount === 0}
          >
            <CheckCheck className="size-4" />
            Mark All Read ({unreadCount})
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={load} disabled={loading}>
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-12 gap-4">
        {[
          {
            title: "Loaded Alerts",
            value: items.length,
            icon: Bell,
            iconBg: "bg-gradient-to-br from-cyan-500 to-blue-600",
          },
          {
            title: "Unread",
            value: unreadCount,
            icon: ShieldAlert,
            iconBg: "bg-gradient-to-br from-violet-500 to-purple-600",
          },
          {
            title: "Critical",
            value: criticalCount,
            icon: AlertTriangle,
            iconBg: "bg-gradient-to-br from-rose-500 to-red-600",
          },
          {
            title: "Warnings",
            value: warningCount,
            icon: CheckCircle2,
            iconBg: "bg-gradient-to-br from-amber-500 to-orange-600",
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

      {/* Toolbar */}
      <Card className="py-0">
        <CardContent className="flex flex-wrap items-center gap-3 p-3">
          <Tabs value={filterMode} onValueChange={(v) => setFilterMode(v as "all" | "unread")}>
            <TabsList>
              <TabsTrigger value="all">All Alerts</TabsTrigger>
              <TabsTrigger value="unread">Unread ({unreadCount})</TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Cari customer, pesan, tipe..."
              className="h-9 pl-8"
            />
          </div>

          <select
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            aria-label="Alert limit"
            className="ml-auto h-9 rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            {[50, 100, 250, 500].map((v) => (
              <option key={v} value={v}>
                Last {v}
              </option>
            ))}
          </select>
        </CardContent>
      </Card>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Waktu</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Tipe / Severity</TableHead>
              <TableHead>Pesan</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Aksi</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-24 text-center text-sm text-muted-foreground">
                  Memuat alerts...
                </TableCell>
              </TableRow>
            ) : filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-24 text-center text-sm text-muted-foreground">
                  Tidak ada alert ditemukan.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((a) => (
                <TableRow key={a.id} className={!a.is_read ? "bg-primary/[0.03]" : undefined}>
                  <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                    {fmtTime(a.created_at)}
                  </TableCell>
                  <TableCell>
                    {a.customer_id ? (
                      <Link href={`/customers/${a.customer_id}`} className="font-medium hover:underline">
                        {a.customer_name || a.customer_code || `#${a.customer_id}`}
                      </Link>
                    ) : (
                      <span>{a.customer_name || "-"}</span>
                    )}
                    {a.customer_code ? (
                      <p className="font-mono text-[11px] text-muted-foreground">{a.customer_code}</p>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className={severityBadge(a.severity, a.alert_type)}>
                        {a.severity || "INFO"}
                      </Badge>
                      {a.alert_type ? (
                        <Badge variant="secondary" className="text-[10px]">
                          {a.alert_type}
                        </Badge>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    <p className="text-sm font-medium">{a.title || "-"}</p>
                    <p className="text-xs text-muted-foreground">{a.message || "-"}</p>
                  </TableCell>
                  <TableCell>
                    {a.is_read ? (
                      <Badge variant="outline" className="text-xs text-muted-foreground">
                        Read
                      </Badge>
                    ) : (
                      <Badge
                        variant="outline"
                        className="border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400"
                      >
                        Unread
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {!a.is_read ? (
                      <Button variant="ghost" size="sm" onClick={() => markRead(a.id)}>
                        Tandai dibaca
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
