"use client"

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Cpu,
  HardDrive,
  KeyRound,
  Loader2,
  LogOut,
  MemoryStick,
  Pause,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserPlus,
  Volume2,
  Zap,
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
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
import { Progress } from "@/components/ui/progress"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { api, clearToken, getCurrentUser } from "@/lib/monitoring-api"

type MonSettings = {
  enabled: boolean
  interval_seconds: number
  timeout_ms: number
  retries: number
  concurrency: number
  jitter_seconds: number
  history_retention_days: number
  sound_up_url: string
  sound_down_url: string
}

type RuntimeStatus = {
  running: boolean
  paused?: boolean
  mode?: "raw_icmp" | "system_ping" | string
  monitored_customers: number
  total_customers?: number
  workers: number
  effective_interval: number
  pass_running?: boolean
  last_pass_at?: string
  last_pass_duration_ms?: number
  last_pass_count?: number
}

type UserRow = {
  id: number
  username: string
  full_name: string
  role: "ADMIN" | "OPERATOR" | string
  is_active: boolean
  last_login?: string
  created_at?: string
}

type SystemStats = {
  cpu_percent: number
  mem_total: number
  mem_used: number
  mem_percent: number
  disk_total: number
  disk_used: number
  disk_percent: number
  hostname: string
}

const DEFAULT_UP = "/audio/up.wav"
const DEFAULT_DOWN = "/audio/down.wav"

const DEFAULT_PING_SETTINGS: Omit<MonSettings, "sound_up_url" | "sound_down_url"> = {
  enabled: true,
  interval_seconds: 5,
  timeout_ms: 1000,
  retries: 2,
  concurrency: 20,
  jitter_seconds: 0,
  history_retention_days: 7,
}

const RECOMMENDED_10K_PING_SETTINGS: Omit<MonSettings, "sound_up_url" | "sound_down_url"> = {
  enabled: true,
  interval_seconds: 15,
  timeout_ms: 1500,
  retries: 2,
  concurrency: 500,
  jitter_seconds: 2,
  history_retention_days: 3,
}

function formatDateTime(iso?: string) {
  if (!iso) return "-"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "-"
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

function NoticeBanner({ notice }: { notice: { type: "ok" | "err"; text: string } | null }) {
  if (!notice) return null
  return (
    <div
      role="alert"
      className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
        notice.type === "err"
          ? "border-destructive/20 bg-destructive/5 text-destructive"
          : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
      }`}
    >
      {notice.type === "err" ? (
        <AlertCircle className="size-4 shrink-0" />
      ) : (
        <CheckCircle2 className="size-4 shrink-0" />
      )}
      <span>{notice.text}</span>
    </div>
  )
}

export function AccountSettingsSection() {
  const router = useRouter()
  const [me, setMe] = useState<{
    id?: number
    username?: string
    full_name?: string
    role?: string
    last_login?: string
  } | null>(null)
  const [fullName, setFullName] = useState("")
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileNotice, setProfileNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null)

  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null)

  useEffect(() => {
    const local = getCurrentUser()
    const t = window.setTimeout(() => {
      if (local) {
        setMe(local)
        setFullName(local.full_name || "")
      }
    }, 0)
    api
      .get<{ id?: number; username?: string; full_name?: string; role?: string; last_login?: string }>(
        "/api/auth/me",
      )
      .then((res) => {
        setMe(res)
        setFullName(res.full_name || local?.full_name || "")
      })
      .catch(() => {})
    return () => window.clearTimeout(t)
  }, [])

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault()
    setProfileNotice(null)
    setSavingProfile(true)
    try {
      const trimmed = fullName.trim()
      const res = await api.patch<{ message?: string; full_name?: string }>("/api/auth/me", {
        full_name: trimmed,
      })
      const nextName = res.full_name ?? trimmed
      setMe((prev) => (prev ? { ...prev, full_name: nextName } : prev))
      try {
        const local = getCurrentUser()
        if (local) {
          localStorage.setItem("user", JSON.stringify({ ...local, full_name: nextName }))
        }
      } catch {
        // Ignore storage error
      }
      window.dispatchEvent(new CustomEvent("nexora:user-updated"))
      setProfileNotice({ type: "ok", text: res.message || "Profil berhasil diperbarui." })
    } catch (err) {
      setProfileNotice({
        type: "err",
        text: err instanceof Error ? err.message : "Gagal memperbarui profil.",
      })
    } finally {
      setSavingProfile(false)
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault()
    setNotice(null)
    if (newPassword.length < 8) {
      setNotice({ type: "err", text: "Password baru minimal 8 karakter." })
      return
    }
    if (newPassword !== confirmPassword) {
      setNotice({ type: "err", text: "Konfirmasi password baru tidak cocok." })
      return
    }
    setSaving(true)
    try {
      await api.post("/api/auth/change-password", {
        current_password: currentPassword,
        new_password: newPassword,
      })
      setCurrentPassword("")
      setNewPassword("")
      setConfirmPassword("")
      setNotice({ type: "ok", text: "Password berhasil diperbarui." })
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "Gagal mengganti password.",
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <UserCheck className="size-4" /> Profil Akun
          </CardTitle>
          <CardDescription>Informasi sesi login aktif dan nama tampilan operator.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Username</p>
              <p className="mt-1 font-mono text-sm font-medium">{me?.username || "-"}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Role</p>
              <div className="mt-1">
                <Badge variant="outline">{me?.role || "OPERATOR"}</Badge>
              </div>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Login Terakhir</p>
              <p className="mt-1 text-sm font-medium">{formatDateTime(me?.last_login)}</p>
            </div>
          </div>

          <form onSubmit={handleSaveProfile} className="max-w-md space-y-3 pt-1">
            <div className="grid gap-1.5">
              <Label htmlFor="profile-fullname">Nama Lengkap</Label>
              <Input
                id="profile-fullname"
                placeholder="Nama tampilan di sidebar"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </div>
            <NoticeBanner notice={profileNotice} />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={savingProfile}>
                {savingProfile ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}
                Simpan Profil
              </Button>
              <Button
                type="button"
                variant="outline"
                className="gap-1.5"
                onClick={() => {
                  clearToken()
                  localStorage.removeItem("user")
                  router.push("/auth/login")
                }}
              >
                <LogOut className="size-4" />
                Logout dari Sesi Ini
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <KeyRound className="size-4" /> Ganti Password
          </CardTitle>
          <CardDescription>Gunakan minimal 8 karakter untuk keamanan akun.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleChangePassword} className="max-w-md space-y-3">
            <div className="grid gap-1.5">
              <Label htmlFor="cur-pass">Password Saat Ini</Label>
              <Input
                id="cur-pass"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="new-pass">Password Baru</Label>
              <Input
                id="new-pass"
                type="password"
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="confirm-pass">Konfirmasi Password Baru</Label>
              <Input
                id="confirm-pass"
                type="password"
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </div>
            <NoticeBanner notice={notice} />
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
              Update Password
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}

export function MonitoringSettingsSection() {
  const [settings, setSettings] = useState<MonSettings | null>(null)
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [saving, setSaving] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null)

  const [testIp, setTestIp] = useState("8.8.8.8")
  const [testingPing, setTestingPing] = useState(false)
  const [testResult, setTestResult] = useState<{
    ip: string
    success: boolean
    latency_ms: number
    message: string
  } | null>(null)
  const [testError, setTestError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const r = await api.get<{ settings: MonSettings; runtime?: RuntimeStatus }>("/api/settings/monitoring")
      setSettings(r.settings)
      setRuntime(r.runtime || null)
    } catch {
      setNotice({ type: "err", text: "Gagal memuat pengaturan monitoring." })
    }
  }, [])

  useEffect(() => {
    const local = getCurrentUser()
    const t = window.setTimeout(() => {
      if (local?.role === "ADMIN") setIsAdmin(true)
      void load()
    }, 0)
    api
      .get<{ role?: string }>("/api/auth/me")
      .then((me) => setIsAdmin(me?.role === "ADMIN"))
      .catch(() => {})
    return () => window.clearTimeout(t)
  }, [load])

  function validateClient(s: MonSettings): string | null {
    if (s.interval_seconds < 0 || s.interval_seconds > 3600) {
      return "Interval siklus harus 0–3600 detik."
    }
    if (s.timeout_ms < 0 || s.timeout_ms > 60000) {
      return "Timeout probe harus 0–60000 ms."
    }
    if (s.retries < 0 || s.retries > 10) {
      return "Retries harus 0–10."
    }
    if (s.concurrency < 0 || s.concurrency > 1000) {
      return "Concurrency harus 0–1000 workers."
    }
    if (s.jitter_seconds < 0 || s.jitter_seconds > 300) {
      return "Jitter harus 0–300 detik."
    }
    if (s.interval_seconds > 0 && s.jitter_seconds >= s.interval_seconds) {
      return "Jitter harus lebih kecil dari interval siklus."
    }
    if (s.history_retention_days < 1 || s.history_retention_days > 365) {
      return "Retensi riwayat ping harus 1–365 hari."
    }
    return null
  }

  async function save() {
    if (!settings) return
    const validationErr = validateClient(settings)
    if (validationErr) {
      setNotice({ type: "err", text: validationErr })
      return
    }
    setSaving(true)
    setNotice(null)
    try {
      const r = await api.patch<{ settings: MonSettings; message?: string }>(
        "/api/settings/monitoring",
        settings,
      )
      setSettings(r.settings)
      setNotice({ type: "ok", text: r.message || "Pengaturan monitoring disimpan." })
      await load()
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Gagal menyimpan pengaturan." })
    } finally {
      setSaving(false)
    }
  }

  async function toggleEngine() {
    if (!settings || !isAdmin) return
    setToggling(true)
    setNotice(null)
    const nextEnabled = !settings.enabled
    try {
      const r = await api.patch<{ settings: MonSettings; message?: string }>(
        "/api/settings/monitoring",
        { enabled: nextEnabled },
      )
      setSettings(r.settings)
      setNotice({
        type: "ok",
        text: nextEnabled ? "Ping Engine diaktifkan kembali." : "Ping Engine dijeda sementara.",
      })
      await load()
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Gagal mengubah status engine." })
    } finally {
      setToggling(false)
    }
  }

  async function triggerReload() {
    if (!isAdmin) return
    setReloading(true)
    setNotice(null)
    try {
      const r = await api.post<{ message?: string; runtime?: RuntimeStatus }>(
        "/api/settings/monitoring/reload",
      )
      if (r.runtime) setRuntime(r.runtime)
      setNotice({ type: "ok", text: r.message || "Engine dimuat ulang." })
      window.setTimeout(() => void load(), 800)
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Gagal memuat ulang engine." })
    } finally {
      setReloading(false)
    }
  }

  function applyDefaults() {
    if (!settings) return
    setSettings({
      ...settings,
      ...DEFAULT_PING_SETTINGS,
    })
    setNotice(null)
  }

  function apply10kPreset() {
    if (!settings) return
    setSettings({
      ...settings,
      ...RECOMMENDED_10K_PING_SETTINGS,
    })
    setNotice({
      type: "ok",
      text: "Preset optimal 10.000 node diisi ke form. Klik Simpan Pengaturan untuk menerapkan.",
    })
  }

  async function runTestPing(e: FormEvent) {
    e.preventDefault()
    const target = testIp.trim()
    if (!target) return
    setTestingPing(true)
    setTestError(null)
    setTestResult(null)
    try {
      const res = await api.post<{
        ip: string
        success: boolean
        latency_ms: number
        message: string
      }>("/api/settings/monitoring/test-ping", {
        ip: target,
        timeout_ms: settings?.timeout_ms && settings.timeout_ms > 0 ? settings.timeout_ms : 1500,
      })
      setTestResult(res)
    } catch (err) {
      setTestError(err instanceof Error ? err.message : "Gagal melakukan test ping.")
    } finally {
      setTestingPing(false)
    }
  }

  function setNumField(field: keyof MonSettings, raw: string) {
    if (!settings) return
    const parsed = raw === "" ? 0 : Math.max(0, Math.trunc(Number(raw)))
    if (Number.isNaN(parsed)) return
    setSettings({ ...settings, [field]: parsed })
  }

  const isPaused = runtime?.paused ?? (settings ? !settings.enabled : false)
  const engineStateLabel = !runtime?.running
    ? "Stopped"
    : isPaused
      ? "Paused"
      : runtime.pass_running
        ? "Probing"
        : "Active"

  const engineBadgeClass = !runtime?.running
    ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400"
    : isPaused
      ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400"
      : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Activity className="size-4" /> Runtime Monitor Engine
            </CardTitle>
            <CardDescription>
              Status mesin ping ICMP yang sedang berjalan di backend Go.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && settings ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={toggleEngine}
                  disabled={toggling}
                >
                  {toggling ? (
                    <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                  ) : settings.enabled ? (
                    <Pause className="mr-1.5 size-3.5" />
                  ) : (
                    <Play className="mr-1.5 size-3.5" />
                  )}
                  {settings.enabled ? "Pause Engine" : "Resume Engine"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={triggerReload}
                  disabled={reloading}
                >
                  {reloading ? (
                    <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                  ) : (
                    <Zap className="mr-1.5 size-3.5" />
                  )}
                  Run Cycle Now
                </Button>
              </>
            ) : null}
            <Button type="button" variant="outline" size="icon-sm" onClick={load} title="Refresh status">
              <RefreshCw className="size-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Status Engine</p>
              <div className="mt-1 flex items-center gap-1.5">
                <Badge variant="outline" className={engineBadgeClass}>
                  {engineStateLabel}
                </Badge>
              </div>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">ICMP Mode</p>
              <p className="mt-1 text-sm font-semibold">
                {runtime?.mode === "raw_icmp" ? "Raw ICMP Socket" : "System Ping"}
              </p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Monitored Nodes</p>
              <p className="mt-1 text-lg font-semibold">
                {runtime?.monitored_customers ?? "-"}
                {runtime?.total_customers !== undefined ? (
                  <span className="text-xs font-normal text-muted-foreground">
                    {" "}
                    / {runtime.total_customers}
                  </span>
                ) : null}
              </p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Workers</p>
              <p className="mt-1 text-lg font-semibold">
                {runtime?.mode === "raw_icmp" ? "Parallel" : (runtime?.workers ?? "-")}
              </p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Effective Cycle</p>
              <p className="mt-1 text-lg font-semibold">
                {runtime
                  ? runtime.effective_interval === 0
                    ? "Per-customer"
                    : `${runtime.effective_interval}s`
                  : "-"}
              </p>
            </div>
          </div>

          {runtime?.last_pass_at ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <span>
                Siklus terakhir: <strong className="text-foreground">{formatDateTime(runtime.last_pass_at)}</strong>
              </span>
              <span>
                Durasi:{" "}
                <strong className="text-foreground">{runtime.last_pass_duration_ms ?? 0} ms</strong> (
                {runtime.last_pass_count ?? 0} IP)
              </span>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="text-base">Konfigurasi Ping Global</CardTitle>
            <CardDescription>
              Perubahan langsung diterapkan ke monitor engine tanpa restart server.
            </CardDescription>
          </div>
          {isAdmin && settings ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={apply10kPreset}>
                <Zap className="mr-1.5 size-3.5" />
                Preset 10k Node
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={applyDefaults}>
                <RotateCcw className="mr-1.5 size-3.5" />
                Reset Defaults
              </Button>
            </div>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-4">
          {!settings ? (
            <p className="text-sm text-muted-foreground">Memuat konfigurasi...</p>
          ) : (
            <>
              <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-950 dark:border-blue-900/70 dark:bg-blue-950/30 dark:text-blue-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">Rekomendasi Setting untuk 10.000 Pelanggan (10k Node)</p>
                  <Badge variant="outline" className="border-blue-300 bg-white/80 text-[10px] text-blue-800 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200">
                    {runtime?.mode === "raw_icmp" ? "Raw ICMP Socket Aktif" : "System Ping Fallback"}
                  </Badge>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
                  <span>Interval: <strong>15 detik</strong> (hemat DB: 30s)</span>
                  <span>Timeout: <strong>1500 ms</strong></span>
                  <span>Retries: <strong>2</strong> (3 paket)</span>
                  <span>Concurrency: <strong>500 worker</strong></span>
                  <span>Jitter: <strong>2 detik</strong></span>
                  <span>Retensi: <strong>3 hari</strong></span>
                </div>
                <p className="mt-1.5 text-[11px] text-blue-800/90 dark:text-blue-200/80">
                  Mode <strong>Raw ICMP Socket</strong> mem-ping 10k node secara paralel dalam ~1,5–4 detik termasuk batch simpan DB; interval 15 detik memberi jeda aman agar DB &amp; WebSocket dashboard tetap ringan.
                </p>
              </div>
              <div className="flex items-center justify-between rounded-lg border px-3 py-2.5">
                <div>
                  <p className="text-sm font-medium">Monitoring Ping Aktif</p>
                  <p className="text-xs text-muted-foreground">
                    Aktifkan atau jeda seluruh siklus ping background
                  </p>
                </div>
                <Switch
                  checked={settings.enabled}
                  disabled={!isAdmin}
                  onCheckedChange={(v) => setSettings({ ...settings, enabled: v })}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="ping-interval">Interval Siklus (detik)</Label>
                  <Input
                    id="ping-interval"
                    type="number"
                    min={0}
                    max={3600}
                    disabled={!isAdmin}
                    value={settings.interval_seconds}
                    onChange={(e) => setNumField("interval_seconds", e.target.value)}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    0 = ikuti interval per pelanggan (maks 3600 detik).
                  </p>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="ping-timeout">Timeout Probe (ms)</Label>
                  <Input
                    id="ping-timeout"
                    type="number"
                    min={0}
                    max={60000}
                    disabled={!isAdmin}
                    value={settings.timeout_ms}
                    onChange={(e) => setNumField("timeout_ms", e.target.value)}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    0 = ikuti timeout per pelanggan (maks 60000 ms).
                  </p>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="ping-retries">Retries</Label>
                  <Input
                    id="ping-retries"
                    type="number"
                    min={0}
                    max={10}
                    disabled={!isAdmin}
                    value={settings.retries}
                    onChange={(e) => setNumField("retries", e.target.value)}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    0 = ikuti retry per pelanggan (0–10 percobaan ulang).
                  </p>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="ping-concurrency">Concurrency (workers)</Label>
                  <Input
                    id="ping-concurrency"
                    type="number"
                    min={0}
                    max={1000}
                    disabled={!isAdmin}
                    value={settings.concurrency}
                    onChange={(e) => setNumField("concurrency", e.target.value)}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Dipakai pada mode System Ping; 0 = default 20 worker.
                  </p>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="ping-jitter">Jitter (detik)</Label>
                  <Input
                    id="ping-jitter"
                    type="number"
                    min={0}
                    max={300}
                    disabled={!isAdmin}
                    value={settings.jitter_seconds}
                    onChange={(e) => setNumField("jitter_seconds", e.target.value)}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Jeda acak antar siklus (harus &lt; interval jika interval &gt; 0).
                  </p>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="ping-retention">Retensi Riwayat Ping (hari)</Label>
                  <Input
                    id="ping-retention"
                    type="number"
                    min={1}
                    max={365}
                    disabled={!isAdmin}
                    value={settings.history_retention_days}
                    onChange={(e) => setNumField("history_retention_days", e.target.value)}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Lama penyimpanan log riwayat ping (1–365 hari).
                  </p>
                </div>
              </div>

              <NoticeBanner notice={notice} />

              {isAdmin ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" onClick={save} disabled={saving}>
                    {saving ? (
                      <Loader2 className="mr-2 size-4 animate-spin" />
                    ) : (
                      <Save className="mr-2 size-4" />
                    )}
                    Simpan Pengaturan
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Hanya ADMIN yang dapat mengubah konfigurasi global.
                </p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Radio className="size-4" /> Test Ping Diagnostic
          </CardTitle>
          <CardDescription>
            Uji langsung konektivitas ICMP dari server backend menggunakan konfigurasi pinger saat ini.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form onSubmit={runTestPing} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              placeholder="Contoh: 8.8.8.8 atau 192.168.1.1"
              value={testIp}
              onChange={(e) => setTestIp(e.target.value)}
              className="sm:max-w-xs font-mono text-sm"
              required
            />
            <Button type="submit" variant="secondary" disabled={testingPing}>
              {testingPing ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : (
                <Activity className="mr-2 size-4" />
              )}
              Test Ping
            </Button>
          </form>

          {testError ? (
            <NoticeBanner notice={{ type: "err", text: testError }} />
          ) : null}

          {testResult ? (
            <div
              className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-sm ${
                testResult.success
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
                  : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400"
              }`}
            >
              <div className="flex items-center gap-2">
                {testResult.success ? (
                  <CheckCircle2 className="size-4 shrink-0" />
                ) : (
                  <AlertCircle className="size-4 shrink-0" />
                )}
                <span className="font-mono font-medium">{testResult.ip}</span>
                <span>— {testResult.message || (testResult.success ? "Reachable" : "Timeout")}</span>
              </div>
              {testResult.success ? (
                <Badge variant="outline" className="font-mono">
                  {testResult.latency_ms} ms
                </Badge>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}

export function SoundSettingsSection() {
  const [soundUp, setSoundUp] = useState(DEFAULT_UP)
  const [soundDown, setSoundDown] = useState(DEFAULT_DOWN)
  const [isAdmin, setIsAdmin] = useState(false)
  const [uploading, setUploading] = useState<"up" | "down" | null>(null)
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null)
  const upAudioRef = useRef<HTMLAudioElement | null>(null)
  const downAudioRef = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    const local = getCurrentUser()
    const t = window.setTimeout(() => {
      if (local?.role === "ADMIN") setIsAdmin(true)
    }, 0)
    api
      .get<{ role?: string }>("/api/auth/me")
      .then((me) => setIsAdmin(me?.role === "ADMIN"))
      .catch(() => {})
    api
      .get<{ settings: MonSettings }>("/api/settings/monitoring")
      .then((r) => {
        setSoundUp(r.settings.sound_up_url || DEFAULT_UP)
        setSoundDown(r.settings.sound_down_url || DEFAULT_DOWN)
      })
      .catch(() => {})
    return () => window.clearTimeout(t)
  }, [])

  async function handleUpload(kind: "up" | "down", file: File | null) {
    if (!file) return
    const validExt = /\.(mp3|wav|ogg|m4a|aac|webm|flac)$/i.test(file.name)
    if (!file.type.startsWith("audio/") && !validExt) {
      setNotice({ type: "err", text: "File harus berupa audio (mp3/wav/ogg/m4a)." })
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      setNotice({ type: "err", text: "Ukuran file maksimal 2 MB." })
      return
    }
    const fd = new FormData()
    fd.append("file", file)
    setNotice(null)
    setUploading(kind)
    try {
      const res = await api.post<{ url: string }>(`/api/settings/monitoring/sound/${kind}`, fd)
      if (kind === "up") setSoundUp(res.url)
      else setSoundDown(res.url)
      window.dispatchEvent(new CustomEvent("nexora:sounds-updated"))
      setNotice({ type: "ok", text: `Suara ${kind.toUpperCase()} diperbarui.` })
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Gagal mengunggah suara." })
    } finally {
      setUploading(null)
    }
  }

  async function resetSound(kind: "up" | "down") {
    const url = kind === "up" ? DEFAULT_UP : DEFAULT_DOWN
    setNotice(null)
    try {
      await api.patch("/api/settings/monitoring", kind === "up" ? { sound_up_url: url } : { sound_down_url: url })
      if (kind === "up") setSoundUp(url)
      else setSoundDown(url)
      window.dispatchEvent(new CustomEvent("nexora:sounds-updated"))
      setNotice({ type: "ok", text: `Suara ${kind.toUpperCase()} dikembalikan ke default.` })
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Gagal mereset suara." })
    }
  }

  function playPreview(kind: "up" | "down") {
    setNotice(null)
    const src = kind === "up" ? soundUp : soundDown
    const ref = kind === "up" ? upAudioRef : downAudioRef
    if (!ref.current) ref.current = new Audio(src)
    else {
      ref.current.pause()
      ref.current.currentTime = 0
      ref.current.src = src
    }
    ref.current.play().catch((err) => {
      setNotice({
        type: "err",
        text: err instanceof Error ? `Gagal memutar audio: ${err.message}` : "Browser memblokir pemutaran audio.",
      })
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Volume2 className="size-4" /> Suara Notifikasi Real-time
        </CardTitle>
        <CardDescription>
          Diputar otomatis pada dashboard saat status pelanggan berubah menjadi ONLINE atau OFFLINE (maks 2 MB).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {(["up", "down"] as const).map((kind) => {
          const src = kind === "up" ? soundUp : soundDown
          const isBusy = uploading === kind
          return (
            <div key={kind} className="space-y-2.5 rounded-xl border p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    Status {kind === "up" ? "ONLINE (UP)" : "OFFLINE (DOWN)"}
                  </p>
                  <p className="truncate font-mono text-xs text-muted-foreground">{src}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button type="button" size="sm" variant="outline" onClick={() => playPreview(kind)}>
                    <Volume2 className="mr-1.5 size-3.5" /> Putar
                  </Button>
                  {isAdmin ? (
                    <Button type="button" size="sm" variant="ghost" onClick={() => resetSound(kind)} disabled={isBusy}>
                      <RotateCcw className="mr-1.5 size-3.5" /> Reset
                    </Button>
                  ) : null}
                </div>
              </div>
              {isAdmin ? (
                <div className="flex items-center gap-2">
                  <Input
                    type="file"
                    accept="audio/*"
                    disabled={isBusy}
                    onChange={(e) => {
                      const file = e.target.files?.[0] || null
                      void handleUpload(kind, file)
                      e.target.value = ""
                    }}
                  />
                  {isBusy ? <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" /> : null}
                </div>
              ) : null}
            </div>
          )
        })}
        <NoticeBanner notice={notice} />
      </CardContent>
    </Card>
  )
}

export function UsersSettingsSection() {
  const [users, setUsers] = useState<UserRow[]>([])
  const [myId, setMyId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [isAdmin, setIsAdmin] = useState(false)
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<UserRow | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<UserRow | null>(null)
  const [saving, setSaving] = useState(false)

  const [username, setUsername] = useState("")
  const [fullName, setFullName] = useState("")
  const [password, setPassword] = useState("")
  const [role, setRole] = useState<"OPERATOR" | "ADMIN">("OPERATOR")

  const [editFullName, setEditFullName] = useState("")
  const [editRole, setEditRole] = useState<"OPERATOR" | "ADMIN">("OPERATOR")
  const [editPassword, setEditPassword] = useState("")
  const [editActive, setEditActive] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get<{ data?: UserRow[] }>("/api/auth/users")
      setUsers(res?.data || [])
    } catch {
      setUsers([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const local = getCurrentUser()
    const t = window.setTimeout(() => {
      if (local?.role === "ADMIN") setIsAdmin(true)
      if (local?.id) setMyId(local.id)
    }, 0)
    api
      .get<{ id?: number; role?: string }>("/api/auth/me")
      .then((me) => {
        const admin = me?.role === "ADMIN"
        setIsAdmin(admin)
        if (me?.id) setMyId(me.id)
        if (admin) void load()
        else setLoading(false)
      })
      .catch(() => setLoading(false))
    return () => window.clearTimeout(t)
  }, [load])

  async function createUser(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setNotice(null)
    try {
      await api.post("/api/auth/users", {
        username: username.trim(),
        full_name: fullName.trim(),
        password,
        role,
        is_active: true,
      })
      setCreateOpen(false)
      setUsername("")
      setFullName("")
      setPassword("")
      setRole("OPERATOR")
      setNotice({ type: "ok", text: "User baru berhasil dibuat." })
      await load()
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Gagal membuat user." })
    } finally {
      setSaving(false)
    }
  }

  function openEdit(u: UserRow) {
    setEditTarget(u)
    setEditFullName(u.full_name || "")
    setEditRole(u.role === "ADMIN" ? "ADMIN" : "OPERATOR")
    setEditActive(u.is_active)
    setEditPassword("")
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault()
    if (!editTarget) return
    if (editPassword && editPassword.length < 8) {
      setNotice({ type: "err", text: "Password baru minimal 8 karakter." })
      return
    }
    setSaving(true)
    setNotice(null)
    try {
      const payload: {
        full_name: string
        role: "OPERATOR" | "ADMIN"
        is_active: boolean
        password?: string
      } = {
        full_name: editFullName.trim(),
        role: editRole,
        is_active: editActive,
      }
      if (editPassword) payload.password = editPassword

      await api.patch(`/api/auth/users/${editTarget.id}`, payload)
      setEditTarget(null)
      setEditPassword("")
      setNotice({ type: "ok", text: `User ${editTarget.username} berhasil diperbarui.` })
      await load()
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Gagal memperbarui user." })
    } finally {
      setSaving(false)
    }
  }

  async function toggleActive(u: UserRow) {
    setNotice(null)
    try {
      await api.patch(`/api/auth/users/${u.id}/active`, { is_active: !u.is_active })
      await load()
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Gagal mengubah status user." })
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    setNotice(null)
    try {
      await api.del(`/api/auth/users/${deleteTarget.id}`)
      setDeleteTarget(null)
      setNotice({ type: "ok", text: "User berhasil dihapus." })
      await load()
    } catch (err) {
      setDeleteTarget(null)
      setNotice({ type: "err", text: err instanceof Error ? err.message : "Gagal menghapus user." })
    }
  }

  if (!isAdmin && !loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-3 py-6 text-sm text-muted-foreground">
          <ShieldAlert className="size-5 text-amber-500" />
          <span>Manajemen user hanya tersedia untuk role ADMIN.</span>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <UserPlus className="size-4" /> Manajemen Pengguna
            </CardTitle>
            <CardDescription>Kelola akun ADMIN dan OPERATOR untuk mengakses dashboard.</CardDescription>
          </div>
          <Button type="button" size="sm" className="gap-1.5" onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" /> Tambah User
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <NoticeBanner notice={notice} />
          <div className="overflow-hidden rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Username</TableHead>
                  <TableHead>Nama Lengkap</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Login Terakhir</TableHead>
                  <TableHead>Aktif</TableHead>
                  <TableHead className="text-right">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={6} className="h-20 text-center text-sm text-muted-foreground">
                      Memuat users...
                    </TableCell>
                  </TableRow>
                ) : users.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="h-20 text-center text-sm text-muted-foreground">
                      Tidak ada user.
                    </TableCell>
                  </TableRow>
                ) : (
                  users.map((u) => {
                    const isSelf = myId !== null && u.id === myId
                    return (
                      <TableRow key={u.id}>
                        <TableCell className="font-mono text-xs font-medium">
                          {u.username}
                          {isSelf ? (
                            <span className="ml-1.5 text-[10px] font-sans text-muted-foreground">(Anda)</span>
                          ) : null}
                        </TableCell>
                        <TableCell>{u.full_name || "-"}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{u.role}</Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {formatDateTime(u.last_login)}
                        </TableCell>
                        <TableCell>
                          <Switch
                            checked={u.is_active}
                            disabled={isSelf}
                            onCheckedChange={() => toggleActive(u)}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => openEdit(u)}
                              title="Edit user"
                            >
                              <Pencil className="size-4" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={isSelf}
                              className="text-destructive hover:text-destructive"
                              onClick={() => setDeleteTarget(u)}
                              title={isSelf ? "Tidak dapat menghapus akun sendiri" : "Hapus user"}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Tambah User Baru</DialogTitle>
            <DialogDescription>Buat akun operator atau administrator baru.</DialogDescription>
          </DialogHeader>
          <form onSubmit={createUser} className="grid gap-3">
            <div className="grid gap-1.5">
              <Label>Username *</Label>
              <Input value={username} onChange={(e) => setUsername(e.target.value)} required />
            </div>
            <div className="grid gap-1.5">
              <Label>Nama Lengkap</Label>
              <Input value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label>Password * (min 8 karakter)</Label>
              <Input
                type="password"
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-1.5">
              <Label>Role</Label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as "OPERATOR" | "ADMIN")}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
              >
                <option value="OPERATOR">OPERATOR</option>
                <option value="ADMIN">ADMIN</option>
              </select>
            </div>
            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
                Simpan User
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editTarget)} onOpenChange={(o) => !o && setEditTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit User {editTarget?.username}</DialogTitle>
            <DialogDescription>
              Perbarui nama lengkap, role, status aktif, atau reset password user.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveEdit} className="grid gap-3">
            <div className="grid gap-1.5">
              <Label>Nama Lengkap</Label>
              <Input value={editFullName} onChange={(e) => setEditFullName(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label>Role</Label>
              <select
                value={editRole}
                disabled={myId !== null && editTarget?.id === myId}
                onChange={(e) => setEditRole(e.target.value as "OPERATOR" | "ADMIN")}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground disabled:opacity-50"
              >
                <option value="OPERATOR">OPERATOR</option>
                <option value="ADMIN">ADMIN</option>
              </select>
            </div>
            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <Label htmlFor="edit-active" className="cursor-pointer">
                Akun Aktif
              </Label>
              <Switch
                id="edit-active"
                checked={editActive}
                disabled={myId !== null && editTarget?.id === myId}
                onCheckedChange={setEditActive}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>Reset Password (opsional, min 8 karakter)</Label>
              <Input
                type="password"
                minLength={8}
                placeholder="Kosongkan jika tidak diganti"
                value={editPassword}
                onChange={(e) => setEditPassword(e.target.value)}
              />
            </div>
            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => setEditTarget(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
                Simpan Perubahan
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus user {deleteTarget?.username}?</AlertDialogTitle>
            <AlertDialogDescription>
              Akun ini akan dihapus permanen. Minimal satu ADMIN aktif harus tetap tersedia.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmDelete}>
              Hapus User
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function fmtBytes(bytes: number) {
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

export function SystemHealthSettingsSection() {
  const [stats, setStats] = useState<SystemStats | null>(null)
  const [health, setHealth] = useState<{ status?: string; version?: string; monitor?: boolean; time?: string } | null>(
    null,
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [autoRefresh, setAutoRefresh] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const [s, h] = await Promise.allSettled([
      api.get<SystemStats>("/api/system/stats"),
      api.get<{ status?: string; version?: string; monitor?: boolean; time?: string }>("/health"),
    ])
    if (s.status === "fulfilled") {
      setStats(s.value)
    } else {
      setError("Gagal memuat statistik resource server.")
    }
    if (h.status === "fulfilled") setHealth(h.value)
    setLoading(false)
  }, [])

  useEffect(() => {
    const t = window.setTimeout(() => {
      void load()
    }, 0)
    return () => window.clearTimeout(t)
  }, [load])

  useEffect(() => {
    if (!autoRefresh) return
    const timer = window.setInterval(() => {
      void load()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [autoRefresh, load])

  const cpuPct = stats && stats.cpu_percent >= 0 ? Math.min(100, stats.cpu_percent) : 0

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Server className="size-4" /> Host &amp; Backend Status
          </CardTitle>
          <CardDescription>
            {stats?.hostname ? `Host: ${stats.hostname}` : "Server resource utilization"}
            {health?.version ? ` · Backend v${health.version}` : ""}
          </CardDescription>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Switch checked={autoRefresh} onCheckedChange={setAutoRefresh} />
            Auto 5s
          </label>
          <Button type="button" variant="outline" size="icon-sm" onClick={load} disabled={loading}>
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {health ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">API Health</p>
              <Badge
                variant="outline"
                className="mt-1 border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
              >
                {health.status || "ok"}
              </Badge>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Monitor Loop</p>
              <Badge variant="outline" className="mt-1">
                {health.monitor ? "Online" : "Offline"}
              </Badge>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Backend Time</p>
              <p className="mt-1 text-xs font-medium">{formatDateTime(health.time)}</p>
            </div>
          </div>
        ) : null}

        {error ? <NoticeBanner notice={{ type: "err", text: error }} /> : null}

        {!stats ? (
          !error ? <p className="text-sm text-muted-foreground">Memuat statistik host...</p> : null
        ) : (
          <>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium">
                  <Cpu className="size-3.5 text-muted-foreground" /> CPU Usage
                </span>
                <span className="font-mono text-muted-foreground">
                  {stats.cpu_percent >= 0 ? `${stats.cpu_percent.toFixed(1)}%` : "N/A"}
                </span>
              </div>
              <Progress value={cpuPct} />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium">
                  <MemoryStick className="size-3.5 text-muted-foreground" /> Memory
                </span>
                <span className="font-mono text-muted-foreground">
                  {fmtBytes(stats.mem_used)} / {fmtBytes(stats.mem_total)} ({stats.mem_percent.toFixed(1)}%)
                </span>
              </div>
              <Progress value={Math.min(100, stats.mem_percent)} />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium">
                  <HardDrive className="size-3.5 text-muted-foreground" /> Disk
                </span>
                <span className="font-mono text-muted-foreground">
                  {fmtBytes(stats.disk_used)} / {fmtBytes(stats.disk_total)} ({stats.disk_percent.toFixed(1)}%)
                </span>
              </div>
              <Progress value={Math.min(100, stats.disk_percent)} />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
