"use client"

import Link from "next/link"
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCircle2,
  Cpu,
  Gauge,
  HardDrive,
  MemoryStick,
  Network,
  Server,
  Users,
} from "lucide-react"
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import type { MapCustomer } from "@/components/monitoring/map-view"

export type DashboardStatsData = {
  total_customers?: number
  online_count?: number
  offline_count?: number
  warning_count?: number
  active_vpns?: number
  total_vpns?: number
  avg_latency?: number | null
}

export type DashboardVpnItem = {
  id: number
  name: string
  vpn_type?: string
  status?: string
  latency_ms?: number | null
  customer_count?: number
  is_active?: boolean
}

export type DashboardAlertItem = {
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

export type SystemStatsData = {
  cpu_percent: number
  mem_total: number
  mem_used: number
  mem_percent: number
  disk_total: number
  disk_used: number
  disk_percent: number
  hostname: string
}

function formatBytes(bytes: number) {
  if (!bytes) return "0 B"
  const units = ["B", "KB", "MB", "GB", "TB"]
  let val = bytes
  let idx = 0
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024
    idx += 1
  }
  return `${val.toFixed(idx >= 2 ? 1 : 0)} ${units[idx]}`
}

function formatRelative(iso?: string) {
  if (!iso) return "-"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "-"
  const sec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000))
  if (sec < 60) return "Just now"
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`
  return date.toLocaleDateString("id-ID")
}

export function MonitoringKpiGrid({ stats }: { stats: DashboardStatsData }) {
  const total = stats.total_customers || 0
  const online = stats.online_count || 0
  const offline = stats.offline_count || 0
  const warning = stats.warning_count || 0
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0)

  const cards = [
    {
      title: "Total Customers",
      value: total.toLocaleString("id-ID"),
      badge: `${total} nodes`,
      description: "Registered endpoints",
      icon: Users,
      iconBg: "bg-gradient-to-br from-cyan-500 to-blue-600 dark:from-cyan-400 dark:to-blue-500",
      badgeClass:
        "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-400",
    },
    {
      title: "Online",
      value: online.toLocaleString("id-ID"),
      badge: `${pct(online)}%`,
      description: "of monitored total",
      icon: CheckCircle2,
      iconBg: "bg-gradient-to-br from-emerald-500 to-teal-600 dark:from-emerald-400 dark:to-teal-500",
      badgeClass:
        "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400",
    },
    {
      title: "Offline",
      value: offline.toLocaleString("id-ID"),
      badge: `${pct(offline)}%`,
      description: offline > 0 ? "Requires attention" : "All nodes healthy",
      icon: AlertCircle,
      iconBg: "bg-gradient-to-br from-rose-500 to-red-600 dark:from-rose-400 dark:to-red-500",
      badgeClass:
        "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400",
    },
    {
      title: "Warning",
      value: warning.toLocaleString("id-ID"),
      badge: `${pct(warning)}%`,
      description: "High latency / jitter",
      icon: AlertTriangle,
      iconBg: "bg-gradient-to-br from-amber-500 to-orange-600 dark:from-amber-400 dark:to-orange-500",
      badgeClass:
        "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400",
    },
    {
      title: "Active VPNs",
      value: `${stats.active_vpns || 0} / ${stats.total_vpns || 0}`,
      badge: "Tunnels",
      description: "Active tunnel routes",
      icon: Network,
      iconBg: "bg-gradient-to-br from-violet-500 to-purple-600 dark:from-violet-400 dark:to-purple-500",
      badgeClass:
        "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-400",
    },
    {
      title: "Avg Latency",
      value: stats.avg_latency != null ? `${stats.avg_latency} ms` : "-",
      badge: "ICMP",
      description: "Across online nodes",
      icon: Gauge,
      iconBg: "bg-gradient-to-br from-indigo-500 to-blue-600 dark:from-indigo-400 dark:to-blue-500",
      badgeClass:
        "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-400",
    },
  ]

  return (
    <div className="grid grid-cols-12 gap-4">
      {cards.map((kpi) => {
        const Icon = kpi.icon
        return (
          <Card
            key={kpi.title}
            className="relative col-span-12 overflow-hidden bg-card/80 backdrop-blur-sm bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] dark:bg-[radial-gradient(#1f2937_1px,transparent_1px)] [background-size:16px_16px] sm:col-span-6 lg:col-span-4 xl:col-span-2"
          >
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                {kpi.title}
              </CardTitle>
              <div className="flex size-9 items-center justify-center rounded-lg border border-border p-0.5 shadow-sm">
                <div className={`flex size-full items-center justify-center rounded-md text-white ${kpi.iconBg}`}>
                  <Icon className="size-4" />
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight">{kpi.value}</div>
              <div className="mt-2 flex items-center gap-1.5 text-xs">
                <Badge
                  variant="outline"
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${kpi.badgeClass}`}
                >
                  {kpi.badge}
                </Badge>
                <span className="truncate text-muted-foreground">{kpi.description}</span>
              </div>
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}

function StatusTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: { name: string; value: number }[]
}) {
  if (!active || !payload?.length) return null
  const item = payload[0]
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 shadow-md">
      <p className="text-xs font-medium">{item.name}</p>
      <p className="text-xs text-muted-foreground">{item.value} customers</p>
    </div>
  )
}

export function MonitoringAnalyticsGrid({
  stats,
  customers,
  vpns,
  alerts,
  system,
}: {
  stats: DashboardStatsData
  customers: MapCustomer[]
  vpns: DashboardVpnItem[]
  alerts: DashboardAlertItem[]
  system: SystemStatsData | null
}) {
  const online = stats.online_count || 0
  const offline = stats.offline_count || 0
  const warning = stats.warning_count || 0
  const total = online + offline + warning

  const chartData = [
    { name: "Online", value: online, color: "#10b981" },
    { name: "Offline", value: offline, color: "#ef4444" },
    { name: "Warning", value: warning, color: "#f59e0b" },
  ].filter((d) => d.value > 0)

  const attentionCustomers = customers
    .filter((c) => c.status === "OFFLINE" || c.status === "WARNING")
    .slice(0, 6)

  return (
    <div className="grid grid-cols-12 gap-4">
      {/* Status Distribution */}
      <Card className="col-span-12 lg:col-span-6 xl:col-span-4">
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <div>
            <CardTitle className="text-sm font-semibold">Status Distribution</CardTitle>
            <p className="text-xs text-muted-foreground">Live endpoint health breakdown</p>
          </div>
          <Activity className="size-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <div className="grid items-center gap-4 sm:grid-cols-[140px_1fr]">
            <div className="relative mx-auto size-36">
              {chartData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={chartData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={44}
                      outerRadius={62}
                      paddingAngle={3}
                      strokeWidth={0}
                    >
                      {chartData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip content={<StatusTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex size-full items-center justify-center rounded-full border border-dashed text-xs text-muted-foreground">
                  No data
                </div>
              )}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-lg font-semibold">{total}</span>
                <span className="text-[11px] text-muted-foreground">Total</span>
              </div>
            </div>

            <div className="space-y-2.5 text-xs">
              {[
                { label: "Online", val: online, dot: "bg-emerald-500" },
                { label: "Offline", val: offline, dot: "bg-rose-500" },
                { label: "Warning", val: warning, dot: "bg-amber-500" },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between rounded-lg border px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className={`size-2 rounded-full ${row.dot}`} />
                    <span className="font-medium">{row.label}</span>
                  </div>
                  <div className="font-mono text-muted-foreground">
                    {row.val} ({total ? Math.round((row.val / total) * 100) : 0}%)
                  </div>
                </div>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Attention List */}
      <Card className="col-span-12 lg:col-span-6 xl:col-span-4">
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <div>
            <CardTitle className="text-sm font-semibold">Attention Required</CardTitle>
            <p className="text-xs text-muted-foreground">Offline or warning customers</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            nativeButton={false}
            render={<Link href="/customers" />}
          >
            All <ArrowRight className="size-3.5" />
          </Button>
        </CardHeader>
        <CardContent>
          {attentionCustomers.length === 0 ? (
            <div className="flex h-36 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed text-center">
              <CheckCircle2 className="size-5 text-emerald-500" />
              <p className="text-sm font-medium">All customers online</p>
              <p className="text-xs text-muted-foreground">No offline or warning endpoints right now.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {attentionCustomers.map((c) => (
                <Link
                  key={c.id}
                  href={`/customers/${c.id}`}
                  className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 transition-colors hover:bg-muted/50"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{c.customer_name}</p>
                    <p className="truncate font-mono text-[11px] text-muted-foreground">
                      {c.ip_address}
                      {c.vpn_name ? ` · ${c.vpn_name}` : ""}
                    </p>
                  </div>
                  <Badge
                    variant="outline"
                    className={
                      c.status === "OFFLINE"
                        ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400"
                        : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400"
                    }
                  >
                    {c.status}
                  </Badge>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Server Health */}
      <Card className="col-span-12 xl:col-span-4">
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <div>
            <CardTitle className="text-sm font-semibold">Server Host Health</CardTitle>
            <p className="text-xs text-muted-foreground">
              {system?.hostname ? `Host: ${system.hostname}` : "Monitoring engine host"}
            </p>
          </div>
          <Server className="size-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          {!system ? (
            <div className="flex h-36 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">
              Waiting for system metrics...
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium">
                    <Cpu className="size-3.5 text-muted-foreground" /> CPU Load
                  </span>
                  <span className="font-mono text-muted-foreground">{system.cpu_percent.toFixed(1)}%</span>
                </div>
                <Progress value={Math.min(100, system.cpu_percent)} />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium">
                    <MemoryStick className="size-3.5 text-muted-foreground" /> Memory
                  </span>
                  <span className="font-mono text-muted-foreground">
                    {formatBytes(system.mem_used)} / {formatBytes(system.mem_total)} ({system.mem_percent.toFixed(1)}%)
                  </span>
                </div>
                <Progress value={Math.min(100, system.mem_percent)} />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium">
                    <HardDrive className="size-3.5 text-muted-foreground" /> Disk
                  </span>
                  <span className="font-mono text-muted-foreground">
                    {formatBytes(system.disk_used)} / {formatBytes(system.disk_total)} ({system.disk_percent.toFixed(1)}%)
                  </span>
                </div>
                <Progress value={Math.min(100, system.disk_percent)} />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* VPN Tunnels */}
      <Card className="col-span-12 lg:col-span-6">
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <div>
            <CardTitle className="text-sm font-semibold">VPN Tunnels</CardTitle>
            <p className="text-xs text-muted-foreground">Tunnel connectivity and customer routes</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            nativeButton={false}
            render={<Link href="/vpn" />}
          >
            Manage <ArrowRight className="size-3.5" />
          </Button>
        </CardHeader>
        <CardContent>
          {vpns.length === 0 ? (
            <div className="flex h-32 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">
              No VPN connections configured.
            </div>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {vpns.slice(0, 6).map((v) => {
                const connected = (v.status || "").toUpperCase() === "CONNECTED"
                return (
                  <div key={v.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{v.name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {v.vpn_type || "VPN"} · {v.customer_count ?? 0} customers
                        {v.latency_ms != null ? ` · ${v.latency_ms} ms` : ""}
                      </p>
                    </div>
                    <Badge
                      variant="outline"
                      className={
                        connected
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
                          : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400"
                      }
                    >
                      {v.status || "UNKNOWN"}
                    </Badge>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Recent Alerts */}
      <Card className="col-span-12 lg:col-span-6">
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <div>
            <CardTitle className="text-sm font-semibold">Recent Alerts</CardTitle>
            <p className="text-xs text-muted-foreground">Latest network status events</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            nativeButton={false}
            render={<Link href="/alerts" />}
          >
            View all <ArrowRight className="size-3.5" />
          </Button>
        </CardHeader>
        <CardContent>
          {alerts.length === 0 ? (
            <div className="flex h-32 flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-xs text-muted-foreground">
              <Bell className="size-4" />
              <span>No alerts recorded yet.</span>
            </div>
          ) : (
            <div className="space-y-2">
              {alerts
                .filter((a) => a.id != null)
                .filter((a, i, arr) => arr.findIndex((x) => x.id === a.id) === i)
                .slice(0, 5)
                .map((a, idx) => (
                <div key={`${a.id}-${idx}`} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-medium">
                        {a.title || a.customer_name || a.alert_type || "Alert"}
                      </p>
                      {!a.is_read ? <span className="size-1.5 shrink-0 rounded-full bg-rose-500" /> : null}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {a.message || a.customer_name || "-"}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <Badge variant="outline" className="text-[10px]">
                      {a.severity || a.alert_type || "INFO"}
                    </Badge>
                    <p className="mt-0.5 text-[10px] text-muted-foreground">
                      {formatRelative(a.created_at)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
