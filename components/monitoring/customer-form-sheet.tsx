"use client"

import { useState } from "react"
import { AlertCircle, ChevronDown, Loader2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { FEATURE_ICONS } from "@/components/monitoring/feature-icons"
import { api } from "@/lib/monitoring-api"

export type CustomerRecord = {
  id: number
  customer_code?: string
  customer_name: string
  ip_address: string
  latitude: number
  longitude: number
  vpn_id?: number | null
  vpn_name?: string
  icon?: string
  description?: string
  monitoring_enabled: boolean
  ping_interval: number
  timeout_ms: number
  retry_count: number
  status: string
  latency_ms?: number | null
  last_check?: string | null
  last_online?: string | null
  last_offline?: string | null
  consecutive_failures?: number
  total_checks?: number
  uptime_percentage?: number
  modem_web_user?: string
  modem_web_port?: number
  modem_web_https?: boolean
  modem_telnet_user?: string
  modem_telnet_port?: number
  created_at?: string
}

export type VpnOption = {
  id: number
  name: string
  status?: string
}

export type SavedCustomerMeta = {
  id?: number
  isNew: boolean
  latitude: number
  longitude: number
  customer?: {
    id: number
    customer_code?: string
    customer_name: string
    ip_address: string
    status: string
    latitude: number
    longitude: number
    vpn_name?: string
    icon?: string
    latency_ms?: number | null
  }
}

type FormState = {
  customer_code: string
  customer_name: string
  ip_address: string
  latitude: string
  longitude: string
  vpn_id: string
  icon: string
  description: string
  monitoring_enabled: boolean
  ping_interval: string
  timeout_ms: string
  retry_count: string
  modem_web_user: string
  modem_web_pass: string
  modem_web_port: string
  modem_web_https: boolean
  modem_telnet_user: string
  modem_telnet_pass: string
  modem_telnet_port: string
}

function makeInitialState(customer: CustomerRecord | null): FormState {
  if (!customer) {
    return {
      customer_code: "",
      customer_name: "",
      ip_address: "",
      latitude: "-7.55",
      longitude: "110.82",
      vpn_id: "",
      icon: "customer",
      description: "",
      monitoring_enabled: true,
      ping_interval: "10",
      timeout_ms: "2000",
      retry_count: "2",
      modem_web_user: "",
      modem_web_pass: "",
      modem_web_port: "80",
      modem_web_https: false,
      modem_telnet_user: "",
      modem_telnet_pass: "",
      modem_telnet_port: "23",
    }
  }
  return {
    customer_code: customer.customer_code || "",
    customer_name: customer.customer_name || "",
    ip_address: customer.ip_address || "",
    latitude: String(customer.latitude ?? 0),
    longitude: String(customer.longitude ?? 0),
    vpn_id: customer.vpn_id != null ? String(customer.vpn_id) : "",
    icon: customer.icon || "customer",
    description: customer.description || "",
    monitoring_enabled: customer.monitoring_enabled ?? true,
    ping_interval: String(customer.ping_interval || 10),
    timeout_ms: String(customer.timeout_ms || 2000),
    retry_count: String(customer.retry_count || 2),
    modem_web_user: customer.modem_web_user || "",
    modem_web_pass: "",
    modem_web_port: String(customer.modem_web_port || 80),
    modem_web_https: Boolean(customer.modem_web_https),
    modem_telnet_user: customer.modem_telnet_user || "",
    modem_telnet_pass: "",
    modem_telnet_port: String(customer.modem_telnet_port || 23),
  }
}

export function CustomerFormSheet({
  open,
  onOpenChange,
  customer,
  vpns,
  onSaved,
  initialLatLng,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  customer: CustomerRecord | null
  vpns: VpnOption[]
  onSaved: (saved?: SavedCustomerMeta) => void | Promise<void>
  initialLatLng?: { lat: number; lng: number }
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="z-[1200] w-full overflow-y-auto sm:max-w-lg">
        <CustomerFormBody
          key={`${open ? "open" : "closed"}-${customer?.id ?? "new"}-${initialLatLng?.lat ?? 0}-${initialLatLng?.lng ?? 0}`}
          customer={customer}
          vpns={vpns}
          onClose={() => onOpenChange(false)}
          onSaved={onSaved}
          initialLatLng={initialLatLng}
        />
      </SheetContent>
    </Sheet>
  )
}

function CustomerFormBody({
  customer,
  vpns,
  onClose,
  onSaved,
  initialLatLng,
}: {
  customer: CustomerRecord | null
  vpns: VpnOption[]
  onClose: () => void
  onSaved: (saved?: SavedCustomerMeta) => void | Promise<void>
  initialLatLng?: { lat: number; lng: number }
}) {
  const [form, setForm] = useState<FormState>(() => {
    const base = makeInitialState(customer)
    // Jika form baru (bukan edit) dan ada koordinat dari klik peta, pakai itu
    if (!customer && initialLatLng) {
      base.latitude  = String(parseFloat(initialLatLng.lat.toFixed(6)))
      base.longitude = String(parseFloat(initialLatLng.lng.toFixed(6)))
    }
    return base
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [showModem, setShowModem] = useState(
    Boolean(customer?.modem_web_user || customer?.modem_telnet_user),
  )

  const update = <K extends keyof FormState>(key: K, val: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: val }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError("")

    if (!form.customer_name.trim() || !form.ip_address.trim()) {
      setError("Nama pelanggan dan IP Address wajib diisi.")
      return
    }
    const lat = Number(form.latitude)
    const lng = Number(form.longitude)
    if (Number.isNaN(lat) || Number.isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      setError("Koordinat Latitude (-90..90) dan Longitude (-180..180) tidak valid.")
      return
    }

    const customerCode = form.customer_code.trim() || (customer?.customer_code || "")

    const payload: Record<string, unknown> = {
      customer_code: customerCode,
      customer_name: form.customer_name.trim(),
      ip_address: form.ip_address.trim(),
      latitude: lat,
      longitude: lng,
      vpn_id: form.vpn_id ? Number(form.vpn_id) : null,
      icon: form.icon || "customer",
      description: form.description.trim(),
      monitoring_enabled: form.monitoring_enabled,
      ping_interval: Math.max(5, Number(form.ping_interval) || 10),
      timeout_ms: Math.max(500, Number(form.timeout_ms) || 2000),
      retry_count: Math.max(1, Number(form.retry_count) || 2),
      modem_web_port: Number(form.modem_web_port) || 80,
      modem_web_https: form.modem_web_https,
      modem_telnet_port: Number(form.modem_telnet_port) || 23,
    }

    if (form.modem_web_user.trim()) payload.modem_web_user = form.modem_web_user.trim()
    if (form.modem_web_pass.trim()) payload.modem_web_pass = form.modem_web_pass
    if (form.modem_telnet_user.trim()) payload.modem_telnet_user = form.modem_telnet_user.trim()
    if (form.modem_telnet_pass.trim()) payload.modem_telnet_pass = form.modem_telnet_pass

    setSaving(true)
    try {
      let savedId = customer?.id
      let resolvedCode = customerCode
      if (customer) {
        await api.put(`/api/customers/${customer.id}`, payload)
      } else {
        const res = await api.post<{ id?: number; customer_code?: string }>("/api/customers", payload)
        if (res?.id) savedId = res.id
        if (res?.customer_code) resolvedCode = res.customer_code
      }
      const selectedVpnName = form.vpn_id
        ? vpns.find((v) => String(v.id) === form.vpn_id)?.name
        : undefined
      onClose()
      await onSaved({
        id: savedId,
        isNew: !customer,
        latitude: lat,
        longitude: lng,
        customer: savedId
          ? {
              id: savedId,
              customer_code: resolvedCode || undefined,
              customer_name: form.customer_name.trim(),
              ip_address: form.ip_address.trim(),
              status: customer?.status || "OFFLINE",
              latitude: lat,
              longitude: lng,
              vpn_name: selectedVpnName,
              icon: form.icon || "customer",
              latency_ms: customer?.latency_ms ?? null,
            }
          : undefined,
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan pelanggan.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <SheetHeader>
        <SheetTitle>{customer ? "Edit Pelanggan" : "Tambah Pelanggan"}</SheetTitle>
        <SheetDescription>
          {customer
            ? `Perbarui data monitoring untuk ${customer.customer_name}.`
            : "Daftarkan endpoint pelanggan baru ke sistem monitoring."}
        </SheetDescription>
      </SheetHeader>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-4 px-4 pb-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="cust-code">Nomer ID / Kode Pelanggan</Label>
              <Input
                id="cust-code"
                value={form.customer_code}
                onChange={(e) => update("customer_code", e.target.value)}
                placeholder="Auto jika kosong (mis. CO-001)"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cust-ip">IP Address *</Label>
              <Input
                id="cust-ip"
                value={form.ip_address}
                onChange={(e) => update("ip_address", e.target.value)}
                placeholder="10.10.10.2"
                className="font-mono text-xs"
                required
              />
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="cust-name">Nama Pelanggan *</Label>
            <Input
              id="cust-name"
              value={form.customer_name}
              onChange={(e) => update("customer_name", e.target.value)}
              placeholder="Nama atau lokasi pelanggan"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="cust-lat">Latitude *</Label>
              <Input
                id="cust-lat"
                type="number"
                step="any"
                value={form.latitude}
                onChange={(e) => update("latitude", e.target.value)}
                required
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cust-lng">Longitude *</Label>
              <Input
                id="cust-lng"
                type="number"
                step="any"
                value={form.longitude}
                onChange={(e) => update("longitude", e.target.value)}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="cust-vpn">VPN Connection</Label>
              <select
                id="cust-vpn"
                value={form.vpn_id}
                onChange={(e) => update("vpn_id", e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                <option value="">Tanpa VPN (Direct)</option>
                {vpns.map((v) => (
                  <option key={v.id} value={String(v.id)}>
                    {v.name}{v.status ? ` (${v.status})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cust-icon">Ikon Peta</Label>
              <select
                id="cust-icon"
                value={form.icon}
                onChange={(e) => update("icon", e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                {FEATURE_ICONS.map((icon) => (
                  <option key={icon.value} value={icon.value}>
                    {icon.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="cust-interval">Interval (s)</Label>
              <Input
                id="cust-interval"
                type="number"
                min={5}
                value={form.ping_interval}
                onChange={(e) => update("ping_interval", e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cust-timeout">Timeout (ms)</Label>
              <Input
                id="cust-timeout"
                type="number"
                min={500}
                value={form.timeout_ms}
                onChange={(e) => update("timeout_ms", e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cust-retry">Retry</Label>
              <Input
                id="cust-retry"
                type="number"
                min={1}
                value={form.retry_count}
                onChange={(e) => update("retry_count", e.target.value)}
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border px-3 py-2.5">
            <div>
              <p className="text-sm font-medium">Monitoring Aktif</p>
              <p className="text-xs text-muted-foreground">Ping pelanggan secara berkala</p>
            </div>
            <Switch
              checked={form.monitoring_enabled}
              onCheckedChange={(v) => update("monitoring_enabled", v)}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="cust-desc">Alamat / Catatan</Label>
            <Textarea
              id="cust-desc"
              value={form.description}
              onChange={(e) => update("description", e.target.value)}
              rows={2}
              placeholder="Alamat atau catatan perangkat"
            />
          </div>

          {/* Collapsible Modem Access */}
          <div className="rounded-lg border">
            <button
              type="button"
              onClick={() => setShowModem((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-medium hover:bg-muted/40"
            >
              <span>Kredensial Modem Web / Telnet (Opsional)</span>
              <ChevronDown className={`size-4 transition-transform ${showModem ? "rotate-180" : ""}`} />
            </button>
            {showModem ? (
              <div className="grid gap-3 border-t p-3">
                <div className="grid grid-cols-3 gap-2">
                  <div className="grid gap-1">
                    <Label htmlFor="m-web-user" className="text-xs">Web User</Label>
                    <Input
                      id="m-web-user"
                      value={form.modem_web_user}
                      onChange={(e) => update("modem_web_user", e.target.value)}
                      placeholder="admin"
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="m-web-pass" className="text-xs">Web Pass</Label>
                    <Input
                      id="m-web-pass"
                      type="password"
                      value={form.modem_web_pass}
                      onChange={(e) => update("modem_web_pass", e.target.value)}
                      placeholder={customer ? "(tidak diubah)" : ""}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="m-web-port" className="text-xs">Web Port</Label>
                    <Input
                      id="m-web-port"
                      type="number"
                      value={form.modem_web_port}
                      onChange={(e) => update("modem_web_port", e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="grid gap-1">
                    <Label htmlFor="m-tel-user" className="text-xs">Telnet User</Label>
                    <Input
                      id="m-tel-user"
                      value={form.modem_telnet_user}
                      onChange={(e) => update("modem_telnet_user", e.target.value)}
                      placeholder="root"
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="m-tel-pass" className="text-xs">Telnet Pass</Label>
                    <Input
                      id="m-tel-pass"
                      type="password"
                      value={form.modem_telnet_pass}
                      onChange={(e) => update("modem_telnet_pass", e.target.value)}
                      placeholder={customer ? "(tidak diubah)" : ""}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="m-tel-port" className="text-xs">Telnet Port</Label>
                    <Input
                      id="m-tel-port"
                      type="number"
                      value={form.modem_telnet_port}
                      onChange={(e) => update("modem_telnet_port", e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-muted-foreground">Gunakan HTTPS untuk Web UI modem</Label>
                  <Switch
                    checked={form.modem_web_https}
                    onCheckedChange={(v) => update("modem_web_https", v)}
                  />
                </div>
              </div>
            ) : null}
          </div>

          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          <SheetFooter className="px-0 pt-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Batal
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
              {customer ? "Simpan Perubahan" : "Tambah Pelanggan"}
            </Button>
          </SheetFooter>
        </form>
    </>
  )
}
