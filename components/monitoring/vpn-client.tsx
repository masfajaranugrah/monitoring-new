"use client"

import { useCallback, useEffect, useState } from "react"
import { useSearchParams } from "next/navigation"
import {
  Activity,
  AlertCircle,
  Cable,
  CheckCircle2,
  Loader2,
  Network,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Server,
  Trash2,
  Wifi,
  WifiOff,
  XCircle,
} from "lucide-react"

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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { api, getCurrentUser, getToken, wsUrl } from "@/lib/monitoring-api"

type Vpn = {
  id: number
  name: string
  vpn_type: string
  server_address: string
  username: string
  local_ip?: string
  interface_name?: string
  is_active: boolean
  status: string
  latency_ms?: number | null
  last_connected_at?: string | null
  customer_count?: number
  description?: string
}

type FormState = {
  name: string
  vpn_type: string
  server_address: string
  username: string
  password: string
  local_ip: string
  interface_name: string
  is_active: boolean
  description: string
}

const VPN_TYPES = ["L2TP", "SSTP", "PPTP", "OPENVPN", "WIREGUARD"] as const

const emptyForm = (): FormState => ({
  name: "",
  vpn_type: "L2TP",
  server_address: "",
  username: "",
  password: "",
  local_ip: "",
  interface_name: "",
  is_active: true,
  description: "",
})

const statusClass = (status: string) => {
  const s = (status || "").toUpperCase()
  if (s === "CONNECTED") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
  }
  if (s === "CONNECTING") {
    return "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-400"
  }
  if (s === "ERROR" || s === "DISCONNECTED") {
    return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400"
  }
  return "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400"
}

export function VpnClient() {
  const searchParams = useSearchParams()
  const [items, setItems] = useState<Vpn[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null)

  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Vpn | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm())
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState("")
  const [deleteTarget, setDeleteTarget] = useState<Vpn | null>(null)

  const load = useCallback(async (background = false) => {
    if (background) setRefreshing(true)
    try {
      const d = await api.get<{ data: Vpn[] } | Vpn[]>("/api/vpn")
      setItems(Array.isArray(d) ? d : d.data || [])
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Gagal memuat VPN." })
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    const stored = getCurrentUser()
    const t = window.setTimeout(() => {
      if (stored?.role === "ADMIN") setIsAdmin(true)
      void load()
    }, 0)
    api
      .get<{ role?: string }>("/api/auth/me")
      .then((me) => setIsAdmin(me?.role === "ADMIN"))
      .catch(() => {})
    return () => window.clearTimeout(t)
  }, [load])

  useEffect(() => {
    if (searchParams.get("action") === "new") {
      const t = window.setTimeout(() => {
        setEditing(null)
        setForm(emptyForm())
        setFormError("")
        setOpen(true)
      }, 0)
      return () => window.clearTimeout(t)
    }
  }, [searchParams])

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
          if (msg?.event === "vpn:update" && msg.data) {
            setItems((prev) =>
              prev.map((v) =>
                v.id === msg.data.id || v.id === msg.data.vpn_id ? { ...v, ...msg.data } : v,
              ),
            )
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

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  function openCreate() {
    setEditing(null)
    setForm(emptyForm())
    setFormError("")
    setOpen(true)
  }

  function openEdit(v: Vpn) {
    setEditing(v)
    setForm({
      name: v.name || "",
      vpn_type: v.vpn_type || "L2TP",
      server_address: v.server_address || "",
      username: v.username || "",
      password: "",
      local_ip: v.local_ip || "",
      interface_name: v.interface_name || "",
      is_active: v.is_active,
      description: v.description || "",
    })
    setFormError("")
    setOpen(true)
  }

  async function refreshAll() {
    setRefreshing(true)
    setNotice(null)
    try {
      if (isAdmin) {
        await api.post("/api/vpn/refresh")
      }
      await load(true)
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Gagal menyegarkan status VPN." })
      setRefreshing(false)
    }
  }

  async function save() {
    setFormError("")
    if (!form.name.trim() || !form.server_address.trim() || !form.username.trim() || !form.password.trim()) {
      setFormError("Nama, server, username, dan password wajib diisi.")
      return
    }
    setSaving(true)
    try {
      if (editing) {
        await api.put(`/api/vpn/${editing.id}`, form)
        setNotice({ type: "ok", text: `VPN "${form.name}" berhasil diperbarui.` })
      } else {
        await api.post("/api/vpn", form)
        setNotice({ type: "ok", text: `VPN "${form.name}" berhasil ditambahkan.` })
      }
      setOpen(false)
      await load(true)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Gagal menyimpan VPN.")
    } finally {
      setSaving(false)
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    setBusyId(deleteTarget.id)
    setNotice(null)
    try {
      await api.del(`/api/vpn/${deleteTarget.id}`)
      setNotice({ type: "ok", text: `VPN "${deleteTarget.name}" dihapus.` })
      setDeleteTarget(null)
      await load(true)
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Gagal menghapus VPN." })
    } finally {
      setBusyId(null)
    }
  }

  async function action(v: Vpn, kind: "connect" | "disconnect" | "test") {
    setBusyId(v.id)
    setNotice(null)
    try {
      const res = await api.post<{ message?: string; status?: string }>(`/api/vpn/${v.id}/${kind}`)
      setNotice({
        type: "ok",
        text:
          res?.message ||
          `${kind === "test" ? "Tes" : kind === "connect" ? "Koneksi" : "Disconnect"} ${v.name} selesai.`,
      })
      await load(true)
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Aksi VPN gagal." })
    } finally {
      setBusyId(null)
    }
  }

  async function toggleActive(v: Vpn) {
    setBusyId(v.id)
    setNotice(null)
    try {
      await api.patch(`/api/vpn/${v.id}/active`, { is_active: !v.is_active })
      await load(true)
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Gagal mengubah status VPN." })
    } finally {
      setBusyId(null)
    }
  }

  const connectedCount = items.filter((v) => (v.status || "").toUpperCase() === "CONNECTED").length
  const offlineCount = items.length - connectedCount
  const routedCustomers = items.reduce((acc, v) => acc + (v.customer_count || 0), 0)

  const kpis = [
    {
      title: "Total Tunnels",
      value: items.length,
      badge: "Configured",
      icon: Network,
      iconBg: "bg-gradient-to-br from-violet-500 to-purple-600",
      badgeClass: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-400",
    },
    {
      title: "Connected",
      value: connectedCount,
      badge: "Up",
      icon: CheckCircle2,
      iconBg: "bg-gradient-to-br from-emerald-500 to-teal-600",
      badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400",
    },
    {
      title: "Disconnected / Error",
      value: offlineCount,
      badge: "Down",
      icon: XCircle,
      iconBg: "bg-gradient-to-br from-rose-500 to-red-600",
      badgeClass: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400",
    },
    {
      title: "Routed Customers",
      value: routedCustomers,
      badge: "Endpoints",
      icon: Server,
      iconBg: "bg-gradient-to-br from-cyan-500 to-blue-600",
      badgeClass: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-400",
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold tracking-tight">VPN Connections</h2>
          <p className="text-sm text-muted-foreground">
            Manage L2TP, SSTP, PPTP, OpenVPN, and WireGuard tunnels for customer routing.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="gap-1.5" onClick={refreshAll} disabled={refreshing}>
            <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
            Refresh Status
          </Button>
          {isAdmin ? (
            <Button size="sm" className="gap-1.5" onClick={openCreate}>
              <Plus className="size-4" />
              Tambah VPN
            </Button>
          ) : null}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-12 gap-4">
        {kpis.map((kpi) => {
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
                <Badge variant="outline" className={`mt-2 rounded-md px-2 py-0.5 text-[11px] font-medium ${kpi.badgeClass}`}>
                  {kpi.badge}
                </Badge>
              </CardContent>
            </Card>
          )
        })}
      </div>

      {notice ? (
        <div
          role="alert"
          className={`rounded-xl border px-3.5 py-2.5 text-sm ${
            notice.type === "err"
              ? "border-destructive/20 bg-destructive/5 text-destructive"
              : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {loading ? (
        <div className="flex items-center gap-2 rounded-xl border bg-card px-4 py-8 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Memuat daftar VPN...
        </div>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-sm text-muted-foreground">
            <Cable className="size-8" />
            <p>Belum ada koneksi VPN terdaftar.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((v) => {
            const busy = busyId === v.id
            const connected = (v.status || "").toUpperCase() === "CONNECTED"
            return (
              <Card key={v.id} className="overflow-hidden">
                <CardContent className="flex h-full flex-col gap-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold">{v.name}</h3>
                      <span className="mt-1 inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
                        <Server className="size-3" />
                        {v.vpn_type}
                      </span>
                    </div>
                    <Badge variant="outline" className={statusClass(v.status)}>
                      {v.status || "UNKNOWN"}
                    </Badge>
                  </div>

                  <dl className="grid grid-cols-[92px_1fr] gap-x-2 gap-y-1.5 text-xs">
                    <dt className="text-muted-foreground">Server</dt>
                    <dd className="truncate font-mono">{v.server_address || "-"}</dd>
                    <dt className="text-muted-foreground">Username</dt>
                    <dd className="truncate font-mono">{v.username || "-"}</dd>
                    <dt className="text-muted-foreground">Local IP</dt>
                    <dd className="truncate font-mono">{v.local_ip || "-"}</dd>
                    <dt className="text-muted-foreground">Interface</dt>
                    <dd className="truncate font-mono">{v.interface_name || "-"}</dd>
                    <dt className="text-muted-foreground">Customers</dt>
                    <dd>{v.customer_count ?? 0}</dd>
                    <dt className="text-muted-foreground">Latency</dt>
                    <dd>{v.latency_ms != null ? `${v.latency_ms} ms` : "-"}</dd>
                    <dt className="text-muted-foreground">Active</dt>
                    <dd>{v.is_active ? "Enabled" : "Disabled"}</dd>
                  </dl>

                  {v.description ? <p className="text-xs text-muted-foreground">{v.description}</p> : null}

                  <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t pt-3">
                    {isAdmin ? (
                      connected ? (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          disabled={busy}
                          onClick={() => action(v, "disconnect")}
                        >
                          <WifiOff className="size-3.5" /> Disconnect
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          disabled={busy || !v.is_active}
                          onClick={() => action(v, "connect")}
                        >
                          <Wifi className="size-3.5" /> Connect
                        </Button>
                      )
                    ) : null}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs"
                      disabled={busy}
                      onClick={() => action(v, "test")}
                    >
                      <Activity className="size-3.5" /> Test
                    </Button>
                    {isAdmin ? (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          disabled={busy}
                          onClick={() => openEdit(v)}
                        >
                          <Pencil className="size-3.5" /> Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs"
                          disabled={busy}
                          onClick={() => toggleActive(v)}
                        >
                          <Power className="size-3.5" /> {v.is_active ? "Disable" : "Enable"}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-xs text-destructive hover:text-destructive"
                          disabled={busy}
                          onClick={() => setDeleteTarget(v)}
                        >
                          <Trash2 className="size-3.5" /> Hapus
                        </Button>
                      </>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit VPN Connection" : "Tambah VPN Connection"}</DialogTitle>
            <DialogDescription>
              {editing
                ? "Perbarui konfigurasi tunnel VPN. Masukkan password VPN untuk menyimpan."
                : "Daftarkan koneksi VPN baru untuk routing monitoring pelanggan."}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="vpn-name">Nama *</Label>
              <Input
                id="vpn-name"
                value={form.name}
                onChange={(e) => update("name", e.target.value)}
                placeholder="Contoh: VPN Boyolali"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="vpn-type">Tipe *</Label>
                <select
                  id="vpn-type"
                  value={form.vpn_type}
                  onChange={(e) => update("vpn_type", e.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                >
                  {VPN_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="vpn-interface">Interface (opsional)</Label>
                <Input
                  id="vpn-interface"
                  value={form.interface_name}
                  onChange={(e) => update("interface_name", e.target.value)}
                  placeholder="l2tp / sstp"
                />
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="vpn-server">Server Address *</Label>
              <Input
                id="vpn-server"
                value={form.server_address}
                onChange={(e) => update("server_address", e.target.value)}
                placeholder="vpn.example.com atau IP"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="vpn-username">Username *</Label>
                <Input
                  id="vpn-username"
                  value={form.username}
                  onChange={(e) => update("username", e.target.value)}
                  autoComplete="off"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="vpn-password">Password *</Label>
                <Input
                  id="vpn-password"
                  type="password"
                  value={form.password}
                  onChange={(e) => update("password", e.target.value)}
                  autoComplete="new-password"
                />
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="vpn-local-ip">Local IP (opsional)</Label>
              <Input
                id="vpn-local-ip"
                value={form.local_ip}
                onChange={(e) => update("local_ip", e.target.value)}
                placeholder="10.0.0.2"
              />
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="vpn-desc">Deskripsi (opsional)</Label>
              <Textarea
                id="vpn-desc"
                value={form.description}
                onChange={(e) => update("description", e.target.value)}
                rows={2}
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <Label className="text-sm">Aktifkan VPN ini</Label>
              <Switch checked={form.is_active} onCheckedChange={(v) => update("is_active", v)} />
            </div>

            {formError ? (
              <div
                className="flex items-start gap-2 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive"
                role="alert"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <span>{formError}</span>
              </div>
            ) : null}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              Batal
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
              Simpan VPN
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus koneksi VPN?</AlertDialogTitle>
            <AlertDialogDescription>
              VPN <strong>{deleteTarget?.name}</strong> ({deleteTarget?.server_address}) akan dihapus. Pastikan tidak ada pelanggan aktif yang masih terikat.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmDelete}>
              Hapus VPN
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
