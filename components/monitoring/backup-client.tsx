"use client"

import { useCallback, useEffect, useState } from "react"
import {
  AlertCircle,
  Archive,
  CalendarClock,
  CheckCircle2,
  Database,
  Download,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { api, downloadFile, getCurrentUser } from "@/lib/monitoring-api"

type BackupEntry = {
  file: string
  size: number
  created_at: string
}

type BackupInfo = {
  enabled: boolean
  interval_hours: number
  retention: number
  dir: string
  pg_dump_available: boolean
  last_backup?: string
  next_scheduled?: string
  count: number
  total_size: number
}

function formatBytes(bytes: number) {
  if (!bytes) return "0 B"
  const units = ["B", "KB", "MB", "GB"]
  let val = bytes
  let idx = 0
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024
    idx += 1
  }
  return `${val.toFixed(idx >= 2 ? 2 : 0)} ${units[idx]}`
}

function fmtTime(t?: string) {
  if (!t) return "-"
  const d = new Date(t)
  if (Number.isNaN(d.getTime())) return "-"
  return d.toLocaleString("id-ID")
}

export function BackupClient() {
  const [items, setItems] = useState<BackupEntry[]>([])
  const [info, setInfo] = useState<BackupInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [downloading, setDownloading] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<BackupEntry | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get<{ data?: BackupEntry[]; info?: BackupInfo }>("/api/backups")
      setItems(res?.data || [])
      setInfo(res?.info || null)
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "Gagal memuat daftar backup.",
      })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const local = getCurrentUser()
    const id = window.setTimeout(() => {
      if (local?.role === "ADMIN") setIsAdmin(true)
    }, 0)
    api
      .get<{ role?: string }>("/api/auth/me")
      .then((me) => {
        const admin = me?.role === "ADMIN"
        setIsAdmin(admin)
        if (admin) void load()
        else setLoading(false)
      })
      .catch(() => {
        void load()
      })
    return () => window.clearTimeout(id)
  }, [load])

  async function createBackup() {
    setCreating(true)
    setNotice(null)
    try {
      const res = await api.post<{ file: string; size: number }>("/api/backups")
      setNotice({
        type: "ok",
        text: `Backup berhasil dibuat: ${res.file} (${formatBytes(res.size)})`,
      })
      await load()
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "Gagal membuat backup.",
      })
    } finally {
      setCreating(false)
    }
  }

  async function handleDownload(entry: BackupEntry) {
    setDownloading(entry.file)
    try {
      await downloadFile(`/api/backups/${encodeURIComponent(entry.file)}`, entry.file)
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "Gagal mengunduh file backup.",
      })
    } finally {
      setDownloading(null)
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await api.del(`/api/backups/${encodeURIComponent(deleteTarget.file)}`)
      setNotice({ type: "ok", text: `Backup ${deleteTarget.file} dihapus.` })
      setDeleteTarget(null)
      await load()
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "Gagal menghapus backup.",
      })
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold tracking-tight">Backup &amp; Restore</h2>
          <p className="text-sm text-muted-foreground">
            Kelola backup otomatis &amp; manual database PostgreSQL via pg_dump.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="gap-1.5" onClick={load} disabled={loading || !isAdmin}>
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          {isAdmin ? (
            <Button
              size="sm"
              className="gap-1.5"
              onClick={createBackup}
              disabled={creating || (info !== null && !info.pg_dump_available)}
            >
              {creating ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              {creating ? "Membuat Backup..." : "Backup Sekarang"}
            </Button>
          ) : null}
        </div>
      </div>

      {!isAdmin && !loading ? (
        <Card>
          <CardContent className="flex items-center gap-3 py-6 text-sm text-muted-foreground">
            <ShieldAlert className="size-5 text-amber-500" />
            <span>Halaman Backup &amp; Restore hanya dapat diakses oleh pengguna dengan role ADMIN.</span>
          </CardContent>
        </Card>
      ) : null}

      {notice ? (
        <div
          role="alert"
          className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm ${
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
      ) : null}

      {isAdmin ? (
        <>
          <div className="grid grid-cols-12 gap-4">
            {[
              {
                title: "Auto Backup",
                value: info?.enabled ? "Enabled" : "Disabled",
                meta: info ? `Tiap ${info.interval_hours} jam · retensi ${info.retention}` : "-",
                icon: CalendarClock,
                iconBg: "bg-gradient-to-br from-emerald-500 to-teal-600",
              },
              {
                title: "Total Files",
                value: info?.count ?? items.length,
                meta: info?.dir || ".data/backups",
                icon: Archive,
                iconBg: "bg-gradient-to-br from-cyan-500 to-blue-600",
              },
              {
                title: "Storage Used",
                value: formatBytes(info?.total_size ?? 0),
                meta: `Last: ${fmtTime(info?.last_backup)}`,
                icon: HardDrive,
                iconBg: "bg-gradient-to-br from-violet-500 to-purple-600",
              },
              {
                title: "pg_dump Engine",
                value: info?.pg_dump_available ? "Available" : "Missing",
                meta: info?.next_scheduled ? `Next: ${fmtTime(info.next_scheduled)}` : "Manual only",
                icon: Database,
                iconBg: info?.pg_dump_available
                  ? "bg-gradient-to-br from-indigo-500 to-blue-600"
                  : "bg-gradient-to-br from-rose-500 to-red-600",
              },
            ].map((kpi) => {
              const Icon = kpi.icon
              return (
                <Card
                  key={kpi.title}
                  className="relative col-span-12 overflow-hidden bg-card/80 backdrop-blur-sm bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] dark:bg-[radial-gradient(#1f2937_1px,transparent_1px)] [background-size:16px_16px] sm:col-span-6 xl:col-span-3"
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
                    <p className="mt-1.5 truncate text-xs text-muted-foreground">{kpi.meta}</p>
                  </CardContent>
                </Card>
              )
            })}
          </div>

          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Nama File</TableHead>
                  <TableHead>Ukuran</TableHead>
                  <TableHead>Dibuat</TableHead>
                  <TableHead className="text-right">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={4} className="h-24 text-center text-sm text-muted-foreground">
                      Memuat daftar file backup...
                    </TableCell>
                  </TableRow>
                ) : items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="h-24 text-center text-sm text-muted-foreground">
                      Belum ada file backup (.sql).
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((entry) => (
                    <TableRow key={entry.file}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="font-mono text-[10px]">
                            SQL
                          </Badge>
                          <span className="font-mono text-xs font-medium">{entry.file}</span>
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {formatBytes(entry.size)}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {fmtTime(entry.created_at)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 px-2.5 text-xs"
                            disabled={downloading === entry.file}
                            onClick={() => handleDownload(entry)}
                          >
                            {downloading === entry.file ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Download className="size-3.5" />
                            )}
                            Unduh
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2 text-xs text-destructive hover:text-destructive"
                            onClick={() => setDeleteTarget(entry)}
                          >
                            <Trash2 className="size-3.5" />
                            Hapus
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </>
      ) : null}

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus file backup?</AlertDialogTitle>
            <AlertDialogDescription>
              File <strong>{deleteTarget?.file}</strong> akan dihapus permanen dari server.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Batal</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmDelete} disabled={deleting}>
              {deleting ? "Menghapus..." : "Hapus"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
