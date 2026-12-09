"use client"

import * as React from "react"
import Link from "next/link"
import {
  AlertTriangleIcon,
  BellIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronRightIcon,
  WifiOffIcon,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ScrollArea } from "@/components/ui/scroll-area"
import { api, getToken, wsUrl } from "@/lib/monitoring-api"

type AlertItem = {
  id: number
  customer_id?: number
  alert_type?: string
  severity?: string
  title?: string
  message?: string
  is_read?: boolean
  created_at?: string
  customer_name?: string
  customer_code?: string
}

function formatRelativeTime(iso?: string) {
  if (!iso) return "-"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "-"
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000))
  if (diffSec < 60) return "Just now"
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  return date.toLocaleDateString("id-ID")
}

function alertVisual(alert: AlertItem) {
  const type = (alert.alert_type || "").toUpperCase()
  const severity = (alert.severity || "").toUpperCase()
  if (type.includes("OFFLINE") || severity === "CRITICAL") {
    return {
      icon: WifiOffIcon,
      className: "bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400",
    }
  }
  if (type.includes("ONLINE") || severity === "INFO") {
    return {
      icon: CheckCircle2Icon,
      className: "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400",
    }
  }
  return {
    icon: AlertTriangleIcon,
    className: "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400",
  }
}

export function HeaderNotifications() {
  const [alerts, setAlerts] = React.useState<AlertItem[]>([])
  const [loading, setLoading] = React.useState(true)

  const loadAlerts = React.useCallback(async () => {
    if (!getToken()) {
      setLoading(false)
      return
    }
    try {
      const res = await api.get<{ data?: AlertItem[] } | AlertItem[]>("/api/alerts?limit=12")
      const list = Array.isArray(res) ? res : res?.data || []
      setAlerts(list)
    } catch {
      // Ignore transient errors in header polling
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    const initTimer = window.setTimeout(() => {
      void loadAlerts()
    }, 0)
    const token = getToken()
    if (!token) return () => window.clearTimeout(initTimer)

    let ws: WebSocket | null = null
    let closed = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const connect = () => {
      if (closed) return
      ws = new WebSocket(wsUrl(`/api/events?token=${encodeURIComponent(token)}`))
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as {
            event?: string
            data?: AlertItem
            type?: string
            alert?: AlertItem
          }
          const nextAlert =
            msg.event === "alert:new" ? msg.data : msg.type === "alert" ? msg.alert : undefined
          if (nextAlert) {
            setAlerts((prev) =>
              [nextAlert, ...prev.filter((a) => a.id !== nextAlert.id)].slice(0, 15),
            )
          }
        } catch {
          // Ignore malformed WS frames
        }
      }
      ws.onclose = () => {
        if (!closed) timer = setTimeout(connect, 5000)
      }
    }

    connect()
    return () => {
      window.clearTimeout(initTimer)
      closed = true
      if (timer) clearTimeout(timer)
      ws?.close()
    }
  }, [loadAlerts])

  const unreadCount = alerts.filter((a) => !a.is_read).length

  const markRead = async (id: number) => {
    setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, is_read: true } : a)))
    try {
      await api.patch(`/api/alerts/${id}/read`)
    } catch {
      // Reload if failed
      loadAlerts()
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="relative size-8"
            aria-label="Alerts"
          >
            <BellIcon className="size-4" />
            {unreadCount > 0 && (
              <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-rose-500" />
            )}
          </Button>
        }
      />

      <DropdownMenuContent align="end" className="w-88 p-0" sideOffset={6}>
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center justify-between px-3 py-2.5">
            <span className="text-sm font-semibold">Alerts</span>
            {unreadCount > 0 ? (
              <Badge variant="outline" className="border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400">
                {unreadCount} unread
              </Badge>
            ) : null}
          </DropdownMenuLabel>
        </DropdownMenuGroup>

        <DropdownMenuSeparator className="m-0" />

        <ScrollArea className="h-[380px]">
          <div className="divide-y">
            {loading ? (
              <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                Memuat alert...
              </div>
            ) : alerts.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                Belum ada alert jaringan.
              </div>
            ) : (
              alerts.map((item) => {
                const visual = alertVisual(item)
                const Icon = visual.icon
                return (
                  <div
                    key={item.id}
                    className={cn(
                      "group relative flex items-start gap-3 px-3.5 py-3 transition-colors hover:bg-muted/50",
                      !item.is_read && "bg-primary/5",
                    )}
                  >
                    <div
                      className={cn(
                        "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full",
                        visual.className,
                      )}
                    >
                      <Icon className="size-4" />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-medium">
                          {item.title || item.customer_name || item.alert_type || "Alert"}
                        </p>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                        {item.message || item.customer_name || "-"}
                      </p>
                      <div className="mt-1.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                        <span>{formatRelativeTime(item.created_at)}</span>
                        {item.customer_id ? (
                          <Link
                            href={`/customers/${item.customer_id}`}
                            className="font-medium text-foreground underline-offset-2 hover:underline"
                          >
                            {item.customer_code || "Detail"}
                          </Link>
                        ) : null}
                      </div>
                    </div>

                    {!item.is_read && (
                      <div className="absolute right-2 top-2 hidden items-center gap-1 rounded-md border bg-background p-0.5 shadow-sm group-hover:flex">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-6"
                          aria-label="Tandai dibaca"
                          onClick={() => markRead(item.id)}
                        >
                          <CheckIcon className="size-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </ScrollArea>

        <DropdownMenuSeparator className="m-0" />

        <DropdownMenuGroup>
          <DropdownMenuItem
            render={<Link href="/alerts" />}
            className="justify-center gap-1.5 py-2.5 text-sm font-medium"
          >
            View all alerts
            <ChevronRightIcon className="size-3.5" />
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
