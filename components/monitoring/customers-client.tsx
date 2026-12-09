"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import {
  AlertCircle,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Loader2,
  MapPin,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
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
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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
import {
  CustomerFormSheet,
  type CustomerRecord,
  type VpnOption,
} from "@/components/monitoring/customer-form-sheet"
import { api, downloadFile, getCurrentUser, getToken } from "@/lib/monitoring-api"

type ListResponse = {
  data?: CustomerRecord[]
  total?: number
  page?: number
  page_size?: number
  pages?: number
}

type ImportJob = {
  id: string
  status: string
  imported: number
  updated: number
  skipped: number
  detail?: string
  error?: string
}

type Notice = { type: "info" | "success" | "error"; text: string }

const statusClass = (status: string) => {
  if (status === "ONLINE") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
  }
  if (status === "OFFLINE") {
    return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-400"
  }
  return "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-400"
}

export function CustomersClient() {
  const searchParams = useSearchParams()
  const [items, setItems] = useState<CustomerRecord[]>([])
  const [vpns, setVpns] = useState<VpnOption[]>([])
  const [isAdmin, setIsAdmin] = useState(false)

  const [q, setQ] = useState("")
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("")
  const [vpnFilter, setVpnFilter] = useState("")
  const [monFilter, setMonFilter] = useState("")
  const [sortBy, setSortBy] = useState("customer_code")
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc")

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [total, setTotal] = useState(0)
  const [pages, setPages] = useState(1)
  const [reloadKey, setReloadKey] = useState(0)
  const requestRef = useRef(0)

  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [respreading, setRespreading] = useState(false)
  const [downloading, setDownloading] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [jobId, setJobId] = useState<string | null>(null)
  const [skipped, setSkipped] = useState(0)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editing, setEditing] = useState<CustomerRecord | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<CustomerRecord | null>(null)
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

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
      .catch(() => setVpns([]))
    return () => window.clearTimeout(t)
  }, [])

  useEffect(() => {
    if (searchParams.get("action") === "new") {
      const t = window.setTimeout(() => {
        setEditing(null)
        setSheetOpen(true)
      }, 0)
      return () => window.clearTimeout(t)
    }
  }, [searchParams])

  useEffect(() => {
    const timer = setTimeout(() => setSearch(q.trim()), 300)
    return () => clearTimeout(timer)
  }, [q])

  const load = useCallback(async () => {
    const requestId = ++requestRef.current
    setLoading(true)
    try {
      const params = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
        sort_by: sortBy,
        sort_order: sortOrder,
      })
      if (search) params.set("search", search)
      if (statusFilter) params.set("status", statusFilter)
      if (vpnFilter) params.set("vpn_id", vpnFilter)
      if (monFilter) params.set("monitoring", monFilter)

      const d = await api.get<ListResponse>(`/api/customers?${params.toString()}`)
      if (requestId !== requestRef.current) return
      const list = Array.isArray(d) ? d : d.data || []
      setItems(list)
      setSelectedIds([])
      setTotal(typeof d?.total === "number" ? d.total : list.length)
      const nextPages = typeof d?.pages === "number" && d.pages > 0 ? d.pages : 1
      setPages(nextPages)
      if (page > nextPages) setPage(nextPages)
    } catch (err) {
      if (requestId !== requestRef.current) return
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Gagal memuat pelanggan.",
      })
    } finally {
      if (requestId === requestRef.current) setLoading(false)
    }
  }, [page, pageSize, search, statusFilter, vpnFilter, monFilter, sortBy, sortOrder])

  useEffect(() => {
    const t = window.setTimeout(() => {
      void load()
    }, 0)
    return () => window.clearTimeout(t)
  }, [load, reloadKey])

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"))
    } else {
      setSortBy(col)
      setSortOrder("asc")
    }
    setPage(1)
  }

  const allOnPageSelected = items.length > 0 && items.every((c) => selectedIds.includes(c.id))
  const toggleAllOnPage = () => {
    if (allOnPageSelected) setSelectedIds([])
    else setSelectedIds(items.map((c) => c.id))
  }
  const toggleRow = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const pollImport = useCallback(async (id: string) => {
    for (let attempt = 0; attempt < 800; attempt += 1) {
      await new Promise((r) => setTimeout(r, 1500))
      let job: ImportJob
      try {
        job = await api.get<ImportJob>(`/api/customers/import/${id}`)
      } catch (err) {
        setNotice({
          type: "error",
          text: err instanceof Error ? err.message : "Gagal membaca status impor.",
        })
        return
      }
      if (job.status === "running") {
        setNotice({ type: "info", text: `Mengimpor... ${job.imported || 0} pelanggan diproses.` })
        continue
      }
      setSkipped(job.skipped || 0)
      if (job.error) {
        setNotice({ type: "error", text: job.error })
      } else {
        let text = `Berhasil: ${job.imported || 0} diimpor`
        if (job.updated) text += `, ${job.updated} diperbarui`
        if (job.skipped) text += `, ${job.skipped} dilewati`
        setNotice({ type: "success", text: job.detail ? `${text}. ${job.detail}` : text })
      }
      setPage(1)
      setReloadKey((k) => k + 1)
      return
    }
    setNotice({
      type: "error",
      text: "Impor memakan waktu terlalu lama. Periksa kembali daftar pelanggan.",
    })
  }, [])

  async function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    if (!/\.xlsx$/i.test(file.name)) {
      setNotice({ type: "error", text: "Hanya file .xlsx yang didukung." })
      return
    }
    setImporting(true)
    setJobId(null)
    setSkipped(0)
    setNotice({ type: "info", text: `Mengunggah ${file.name}...` })
    try {
      const fd = new FormData()
      fd.append("file", file)
      const res = await api.post<{ job_id: string }>("/api/customers/import", fd)
      setJobId(res.job_id)
      await pollImport(res.job_id)
    } catch (err) {
      setNotice({ type: "error", text: err instanceof Error ? err.message : "Gagal mengimpor file." })
    } finally {
      setImporting(false)
    }
  }

  async function handleDownload(path: string, filename: string, key: string) {
    setDownloading(key)
    try {
      await downloadFile(path, filename)
    } catch (err) {
      setNotice({ type: "error", text: err instanceof Error ? err.message : "Gagal mengunduh file." })
    } finally {
      setDownloading(null)
    }
  }

  async function handleToggleMonitoring(c: CustomerRecord, nextVal: boolean) {
    setItems((prev) =>
      prev.map((row) => (row.id === c.id ? { ...row, monitoring_enabled: nextVal } : row)),
    )
    try {
      await api.patch(`/api/customers/${c.id}/monitoring`, { monitoring_enabled: nextVal })
    } catch (err) {
      setItems((prev) =>
        prev.map((row) => (row.id === c.id ? { ...row, monitoring_enabled: !nextVal } : row)),
      )
      setNotice({ type: "error", text: err instanceof Error ? err.message : "Gagal mengubah status monitoring." })
    }
  }

  async function confirmDeleteSingle() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await api.del(`/api/customers/${deleteTarget.id}`)
      setNotice({ type: "success", text: `Pelanggan "${deleteTarget.customer_name}" dihapus.` })
      setDeleteTarget(null)
      setReloadKey((k) => k + 1)
    } catch (err) {
      setNotice({ type: "error", text: err instanceof Error ? err.message : "Gagal menghapus pelanggan." })
    } finally {
      setDeleting(false)
    }
  }

  async function confirmBulkDelete() {
    if (selectedIds.length === 0) return
    setDeleting(true)
    try {
      const res = await fetch("/api/customers/bulk", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
        },
        body: JSON.stringify({ ids: selectedIds }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || "Gagal menghapus pelanggan terpilih.")
      setNotice({ type: "success", text: `${data?.deleted ?? selectedIds.length} pelanggan berhasil dihapus.` })
      setBulkDeleteOpen(false)
      setSelectedIds([])
      setReloadKey((k) => k + 1)
    } catch (err) {
      setNotice({ type: "error", text: err instanceof Error ? err.message : "Gagal menghapus massal." })
    } finally {
      setDeleting(false)
    }
  }

  async function handleRespread() {
    setRespreading(true)
    try {
      const res = await api.post<{ updated?: number; message?: string }>("/api/customers/respread-anchors")
      setNotice({
        type: "success",
        text: res?.message || `${res?.updated ?? 0} koordinat pelanggan berhasil dirapikan.`,
      })
    } catch (err) {
      setNotice({ type: "error", text: err instanceof Error ? err.message : "Gagal merapikan koordinat." })
    } finally {
      setRespreading(false)
    }
  }

  function openModemWeb(c: CustomerRecord) {
    const token = getToken() || ""
    window.open(`/api/modem/proxy/${c.id}/?token=${encodeURIComponent(token)}`, "_blank", "noopener,noreferrer")
  }

  const today = new Date().toISOString().slice(0, 10)
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1
  const end = Math.min(page * pageSize, total)

  return (
    <div className="space-y-4">
      {/* Header matching Nexora ContactsHeader */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold tracking-tight">Customers</h2>
          <p className="text-sm text-muted-foreground">
            Manage monitored customer endpoints, VPN routes, and modem access.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => handleDownload("/api/customers/template", "template_import_pelanggan.xlsx", "template")}
            disabled={downloading !== null}
          >
            {downloading === "template" ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            Template
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => handleDownload("/api/customers/export", `pelanggan_${today}.xlsx`, "export")}
            disabled={downloading !== null}
          >
            {downloading === "export" ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheet className="size-4" />}
            Export
          </Button>
          {isAdmin ? (
            <>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={handleRespread}
                disabled={respreading}
                title="Rapikan titik alamat anchor yang bertumpuk"
              >
                {respreading ? <Loader2 className="size-4 animate-spin" /> : <MapPin className="size-4" />}
                Rapikan Titik
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => fileRef.current?.click()}
                disabled={importing}
              >
                {importing ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
                Import
              </Button>
              <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={onFileChange} />
            </>
          ) : null}
          <Button
            size="sm"
            className="gap-1.5"
            onClick={() => {
              setEditing(null)
              setSheetOpen(true)
            }}
          >
            <Plus className="size-4" />
            Add Customer
          </Button>
        </div>
      </div>

      {notice ? (
        <div
          role="alert"
          className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-sm ${
            notice.type === "error"
              ? "border-destructive/20 bg-destructive/5 text-destructive"
              : notice.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-400"
                : "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-400"
          }`}
        >
          {notice.type === "error" ? (
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
          ) : notice.type === "success" ? (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          ) : (
            <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" />
          )}
          <span className="flex-1">{notice.text}</span>
          {skipped > 0 && jobId ? (
            <button
              type="button"
              onClick={() => handleDownload(`/api/customers/import/${jobId}/skipped`, `data-terlewat_${today}.xlsx`, "skipped")}
              className="shrink-0 font-medium underline underline-offset-2"
            >
              Unduh {skipped} baris terlewat
            </button>
          ) : null}
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 opacity-70 hover:opacity-100" aria-label="Tutup">
            <X className="size-4" />
          </button>
        </div>
      ) : null}

      {/* Toolbar matching Nexora */}
      <Card className="py-0">
        <CardContent className="flex flex-wrap items-center gap-2.5 p-3">
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => {
                setQ(e.target.value)
                setPage(1)
              }}
              placeholder="Cari kode, nama, atau IP..."
              className="h-9 pl-8"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value)
              setPage(1)
            }}
            aria-label="Filter status"
            className="h-9 rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <option value="">All Status</option>
            <option value="ONLINE">ONLINE</option>
            <option value="OFFLINE">OFFLINE</option>
            <option value="WARNING">WARNING</option>
          </select>

          <select
            value={vpnFilter}
            onChange={(e) => {
              setVpnFilter(e.target.value)
              setPage(1)
            }}
            aria-label="Filter VPN"
            className="h-9 rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <option value="">All VPNs</option>
            {vpns.map((v) => (
              <option key={v.id} value={String(v.id)}>
                {v.name}
              </option>
            ))}
          </select>

          <select
            value={monFilter}
            onChange={(e) => {
              setMonFilter(e.target.value)
              setPage(1)
            }}
            aria-label="Filter monitoring"
            className="h-9 rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <option value="">All Monitoring</option>
            <option value="1">Enabled</option>
            <option value="0">Disabled</option>
          </select>

          <div className="ml-auto flex items-center gap-2">
            {isAdmin && selectedIds.length > 0 ? (
              <Button
                variant="destructive"
                size="sm"
                className="gap-1.5"
                onClick={() => setBulkDeleteOpen(true)}
              >
                <Trash2 className="size-4" />
                Delete ({selectedIds.length})
              </Button>
            ) : null}

            <Button
              variant="outline"
              size="icon-sm"
              className="size-9"
              onClick={() => setReloadKey((k) => k + 1)}
              disabled={loading}
              title="Refresh"
            >
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Table matching Nexora ContactsTable */}
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {isAdmin ? (
                <TableHead className="w-10">
                  <Checkbox checked={allOnPageSelected} onCheckedChange={toggleAllOnPage} aria-label="Select all" />
                </TableHead>
              ) : null}
              <TableHead>
                <button type="button" onClick={() => toggleSort("customer_code")} className="inline-flex items-center gap-1 font-medium hover:text-foreground">
                  Kode <ArrowUpDown className="size-3.5 opacity-60" />
                </button>
              </TableHead>
              <TableHead>
                <button type="button" onClick={() => toggleSort("customer_name")} className="inline-flex items-center gap-1 font-medium hover:text-foreground">
                  Customer <ArrowUpDown className="size-3.5 opacity-60" />
                </button>
              </TableHead>
              <TableHead>IP Address</TableHead>
              <TableHead>
                <button type="button" onClick={() => toggleSort("vpn_name")} className="inline-flex items-center gap-1 font-medium hover:text-foreground">
                  VPN <ArrowUpDown className="size-3.5 opacity-60" />
                </button>
              </TableHead>
              <TableHead>
                <button type="button" onClick={() => toggleSort("latency")} className="inline-flex items-center gap-1 font-medium hover:text-foreground">
                  Latency <ArrowUpDown className="size-3.5 opacity-60" />
                </button>
              </TableHead>
              <TableHead>
                <button type="button" onClick={() => toggleSort("status")} className="inline-flex items-center gap-1 font-medium hover:text-foreground">
                  Status <ArrowUpDown className="size-3.5 opacity-60" />
                </button>
              </TableHead>
              <TableHead>Monitor</TableHead>
              <TableHead className="w-12 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={isAdmin ? 9 : 8} className="h-24 text-center text-sm text-muted-foreground">
                  Memuat data pelanggan...
                </TableCell>
              </TableRow>
            ) : items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={isAdmin ? 9 : 8} className="h-24 text-center text-sm text-muted-foreground">
                  Tidak ada pelanggan ditemukan.
                </TableCell>
              </TableRow>
            ) : (
              items.map((c) => (
                <TableRow key={c.id}>
                  {isAdmin ? (
                    <TableCell>
                      <Checkbox
                        checked={selectedIds.includes(c.id)}
                        onCheckedChange={() => toggleRow(c.id)}
                        aria-label={`Select ${c.customer_name}`}
                      />
                    </TableCell>
                  ) : null}
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {c.customer_code || "-"}
                  </TableCell>
                  <TableCell>
                    <Link href={`/customers/${c.id}`} className="font-medium hover:underline">
                      {c.customer_name}
                    </Link>
                    {c.uptime_percentage != null ? (
                      <p className="text-[11px] text-muted-foreground">Uptime {c.uptime_percentage}%</p>
                    ) : null}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{c.ip_address}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{c.vpn_name || "-"}</TableCell>
                  <TableCell className="font-mono text-xs">
                    {c.latency_ms != null ? `${c.latency_ms} ms` : "-"}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={`rounded-md px-2 py-0.5 text-xs font-medium ${statusClass(c.status)}`}>
                      {c.status}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={Boolean(c.monitoring_enabled)}
                      onCheckedChange={(v) => handleToggleMonitoring(c, v)}
                      aria-label={`Toggle monitoring for ${c.customer_name}`}
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={<Button variant="ghost" size="icon-sm" aria-label="Actions" />}
                      >
                        <MoreHorizontal className="size-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMenuItem render={<Link href={`/customers/${c.id}`} />} className="gap-2">
                          <Eye className="size-4" />
                          <span>Detail &amp; Modem</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          className="gap-2"
                          onClick={() => {
                            setEditing(c)
                            setSheetOpen(true)
                          }}
                        >
                          <Pencil className="size-4" />
                          <span>Edit Customer</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem className="gap-2" onClick={() => openModemWeb(c)}>
                          <ExternalLink className="size-4" />
                          <span>Modem Web UI</span>
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          className="gap-2"
                          onClick={() => setDeleteTarget(c)}
                        >
                          <Trash2 className="size-4" />
                          <span>Delete</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>

        {/* Pagination Footer matching Nexora */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
          <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
            <span>
              {loading ? "Loading..." : total === 0 ? "0 rows" : `Showing ${start}–${end} of ${total}`}
            </span>
            {isAdmin && selectedIds.length > 0 ? (
              <span>{selectedIds.length} selected</span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <span>Rows per page</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value))
                  setPage(1)
                }}
                className="h-8 rounded-md border border-border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                {[10, 25, 50, 100].map((size) => (
                  <option key={size} value={size}>{size}</option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon-sm" onClick={() => setPage(1)} disabled={page <= 1 || loading}>
                <ChevronsLeft className="size-4" />
              </Button>
              <Button variant="outline" size="icon-sm" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1 || loading}>
                <ChevronLeft className="size-4" />
              </Button>
              <span className="min-w-[84px] text-center text-xs text-muted-foreground">
                Page {page} / {pages}
              </span>
              <Button variant="outline" size="icon-sm" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages || loading}>
                <ChevronRight className="size-4" />
              </Button>
              <Button variant="outline" size="icon-sm" onClick={() => setPage(pages)} disabled={page >= pages || loading}>
                <ChevronsRight className="size-4" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      <CustomerFormSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        customer={editing}
        vpns={vpns}
        onSaved={() => {
          setNotice({
            type: "success",
            text: editing ? "Data pelanggan diperbarui." : "Pelanggan baru berhasil ditambahkan.",
          })
          setReloadKey((k) => k + 1)
        }}
      />

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus pelanggan?</AlertDialogTitle>
            <AlertDialogDescription>
              Pelanggan <strong>{deleteTarget?.customer_name}</strong> ({deleteTarget?.ip_address}) dan riwayat pingnya akan dihapus permanen.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Batal</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmDeleteSingle} disabled={deleting}>
              {deleting ? "Menghapus..." : "Hapus"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus {selectedIds.length} pelanggan terpilih?</AlertDialogTitle>
            <AlertDialogDescription>
              Tindakan ini tidak dapat dibatalkan. Semua pelanggan yang dipilih akan dihapus dari monitoring.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Batal</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmBulkDelete} disabled={deleting}>
              {deleting ? "Menghapus..." : "Hapus Semua"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
