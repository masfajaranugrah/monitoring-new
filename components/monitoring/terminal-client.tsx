"use client"

import { FormEvent, useCallback, useEffect, useRef, useState } from "react"
import {
  CircleAlert,
  CircleCheck,
  Eraser,
  Loader2,
  PlugZap,
  RotateCcw,
  Send,
  ShieldAlert,
  SquareTerminal,
  TerminalSquare,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { api, getCurrentUser, getToken, wsUrl } from "@/lib/monitoring-api"

type Customer = {
  id: number
  customer_code?: string
  customer_name: string
  ip_address: string
}

const decoder = new TextDecoder()

// Strip basic ANSI escape sequences so raw shell output stays readable in <pre>.
function cleanAnsi(text: string) {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\x1b\][^\x07]*\x07/g, "")
}

export function TerminalClient() {
  const socketRef = useRef<WebSocket | null>(null)
  const outputRef = useRef<HTMLPreElement | null>(null)
  const [status, setStatus] = useState<"connecting" | "connected" | "disconnected" | "error">("disconnected")
  const [output, setOutput] = useState("")
  const [command, setCommand] = useState("")
  const [customers, setCustomers] = useState<Customer[]>([])
  const [selectedCustomer, setSelectedCustomer] = useState("")
  const [loadingCustomers, setLoadingCustomers] = useState(true)
  const [isAdmin, setIsAdmin] = useState(true)

  const disconnect = useCallback(() => {
    socketRef.current?.close()
    socketRef.current = null
  }, [])

  const connect = useCallback(() => {
    disconnect()
    const token = getToken()
    if (!token) {
      setStatus("error")
      setOutput((cur) => `${cur}\n[Autentikasi tidak ditemukan. Silakan login kembali.]\n`)
      return
    }

    setStatus("connecting")
    const socket = new WebSocket(wsUrl(`/api/terminal/ws?token=${encodeURIComponent(token)}`))
    socket.binaryType = "arraybuffer"
    socketRef.current = socket

    socket.onopen = () => {
      setStatus("connected")
      setOutput((cur) => `${cur}\n[Terhubung ke terminal server]\n`)
      socket.send(JSON.stringify({ type: "resize", cols: 120, rows: 32 }))
    }
    socket.onmessage = (event: MessageEvent<ArrayBuffer | string>) => {
      const raw =
        typeof event.data === "string" ? event.data : decoder.decode(event.data, { stream: true })
      setOutput((cur) => cur + cleanAnsi(raw))
    }
    socket.onerror = () => setStatus("error")
    socket.onclose = () => {
      if (socketRef.current === socket) socketRef.current = null
      setStatus((cur) => (cur === "error" ? cur : "disconnected"))
    }
  }, [disconnect])

  const sendRaw = useCallback((text: string) => {
    if (socketRef.current?.readyState !== WebSocket.OPEN) return
    socketRef.current.send(text)
  }, [])

  const sendCommand = useCallback(
    (value: string) => {
      const trimmed = value.trim()
      if (!trimmed) return
      sendRaw(`${trimmed}\n`)
    },
    [sendRaw],
  )

  useEffect(() => {
    const local = getCurrentUser()
    const t = window.setTimeout(() => {
      if (local?.role && local.role !== "ADMIN") setIsAdmin(false)
    }, 0)
    api
      .get<{ role?: string }>("/api/auth/me")
      .then((me) => {
        const admin = me?.role === "ADMIN"
        setIsAdmin(admin)
        if (admin) connect()
      })
      .catch(() => {
        connect()
      })

    return () => {
      window.clearTimeout(t)
      disconnect()
    }
  }, [connect, disconnect])

  useEffect(() => {
    let active = true
    api
      .get<{ data?: Customer[] } | Customer[]>("/api/customers?page_size=500")
      .then((data) => {
        if (active) setCustomers(Array.isArray(data) ? data : data.data || [])
      })
      .catch(() => {
        if (active) setCustomers([])
      })
      .finally(() => {
        if (active) setLoadingCustomers(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    outputRef.current?.scrollTo({ top: outputRef.current.scrollHeight })
  }, [output])

  function submitCommand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    sendCommand(command)
    setCommand("")
  }

  function runCustomerDiagnostic(kind: "ping" | "traceroute") {
    const customer = customers.find((item) => String(item.id) === selectedCustomer)
    if (!customer) return
    if (kind === "ping") sendCommand(`ping -c 4 ${customer.ip_address}`)
    else sendCommand(`traceroute -n ${customer.ip_address}`)
  }

  const connected = status === "connected"
  const statusText =
    status === "connected"
      ? "Connected"
      : status === "connecting"
        ? "Connecting..."
        : status === "error"
          ? "Connection Error"
          : "Disconnected"

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold tracking-tight">Server Terminal</h2>
          <p className="text-sm text-muted-foreground">
            Interactive PTY shell executed on the monitoring backend host (Admin only).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Badge
            variant="outline"
            className={
              connected
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
                : status === "error"
                  ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400"
                  : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400"
            }
          >
            {connected ? (
              <CircleCheck className="mr-1.5 size-3.5" />
            ) : status === "connecting" ? (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <CircleAlert className="mr-1.5 size-3.5" />
            )}
            {statusText}
          </Badge>

          <Button variant="outline" size="sm" onClick={() => setOutput("")} className="gap-1.5">
            <Eraser className="size-4" />
            Clear
          </Button>
          <Button variant="outline" size="sm" onClick={connect} disabled={!isAdmin} className="gap-1.5">
            <RotateCcw className="size-4" />
            Reconnect
          </Button>
        </div>
      </div>

      {!isAdmin ? (
        <Card>
          <CardContent className="flex items-center gap-3 py-6 text-sm text-muted-foreground">
            <ShieldAlert className="size-5 text-amber-500" />
            <span>Terminal Server hanya tersedia untuk pengguna dengan role ADMIN.</span>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <TerminalSquare className="size-4" /> Interactive Shell &amp; Network Diagnostics
            </CardTitle>
            <CardDescription>
              Jalankan diagnosa langsung dari jaringan server (route VPN, ping, traceroute, interface check).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {/* Customer diagnostic bar */}
            <div className="grid gap-2 rounded-xl border bg-muted/20 p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
              <div className="grid gap-1.5">
                <Label htmlFor="terminal-customer" className="text-xs">
                  Quick Target Customer
                </Label>
                <select
                  id="terminal-customer"
                  value={selectedCustomer}
                  onChange={(e) => setSelectedCustomer(e.target.value)}
                  disabled={loadingCustomers || !connected}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  <option value="">
                    {loadingCustomers ? "Memuat pelanggan..." : "Pilih pelanggan untuk ping / traceroute..."}
                  </option>
                  {customers.map((customer) => (
                    <option key={customer.id} value={customer.id}>
                      {customer.customer_code || "-"} — {customer.customer_name} ({customer.ip_address})
                    </option>
                  ))}
                </select>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => runCustomerDiagnostic("ping")}
                disabled={!connected || !selectedCustomer}
                className="gap-1.5"
              >
                <PlugZap className="size-4" /> Ping (-c 4)
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => runCustomerDiagnostic("traceroute")}
                disabled={!connected || !selectedCustomer}
                className="gap-1.5"
              >
                <SquareTerminal className="size-4" /> Traceroute
              </Button>
            </div>

            {/* Quick commands */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs text-muted-foreground">Quick commands:</span>
              {["ip route", "ip addr", "wg show", "df -h", "uptime"].map((cmd) => (
                <Button
                  key={cmd}
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!connected}
                  className="h-7 px-2.5 font-mono text-xs"
                  onClick={() => sendCommand(cmd)}
                >
                  {cmd}
                </Button>
              ))}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!connected}
                className="ml-auto h-7 px-2.5 font-mono text-xs text-amber-600"
                onClick={() => sendRaw("\x03")}
              >
                Ctrl+C
              </Button>
            </div>

            {/* Terminal viewport */}
            <pre
              ref={outputRef}
              className="h-[440px] w-full overflow-auto rounded-xl border bg-zinc-950 p-4 font-mono text-xs leading-relaxed text-zinc-100 shadow-inner"
            >
              {output || "Waiting for shell prompt..."}
            </pre>

            {/* Command input */}
            <form onSubmit={submitCommand} className="flex gap-2">
              <Input
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder={connected ? "Ketik perintah shell lalu tekan Enter..." : "Terminal terputus"}
                disabled={!connected}
                className="font-mono text-xs"
                autoComplete="off"
              />
              <Button type="submit" disabled={!connected || !command.trim()} className="gap-1.5">
                <Send className="size-4" />
                Send
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
