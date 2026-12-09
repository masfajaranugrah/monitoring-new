"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { useRef, useMemo, useCallback } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MapCustomer } from "@/components/monitoring/maplibre-view";
import { useMonitoringStore, useFilteredCustomers, useOnlineCount, useOfflineCount, useWarningCount } from "@/lib/monitoring-store";
import { Wifi, WifiOff, AlertTriangle, Users, Search, Filter, ChevronDown, ChevronUp } from "lucide-react";

const ROW_HEIGHT = 48;
const OVERSCAN = 5;

export function CustomerListVirtualized() {
  const parentRef = useRef<HTMLDivElement>(null);
  const customers = useFilteredCustomers();
  const onlineCount = useOnlineCount();
  const offlineCount = useOfflineCount();
  const warningCount = useWarningCount();
  const { query, setQuery, statusFilter, setStatusFilter, vpnFilter, setVpnFilter, vpns } = useMonitoringStore(
    (s) => ({
      query: s.query,
      setQuery: s.setQuery,
      statusFilter: s.statusFilter,
      setStatusFilter: s.setStatusFilter,
      vpnFilter: s.vpnFilter,
      setVpnFilter: s.setVpnFilter,
      vpns: s.vpns,
    })
  );

  const virtualizer = useVirtualizer({
    count: customers.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
  });

  const statusBadge = useCallback((status: string) => {
    switch (status) {
      case "ONLINE":
        return <Badge className="bg-emerald-100 text-emerald-800"><Wifi className="mr-1 h-3 w-3" />ONLINE</Badge>;
      case "OFFLINE":
        return <Badge className="bg-rose-100 text-rose-800"><WifiOff className="mr-1 h-3 w-3" />OFFLINE</Badge>;
      case "WARNING":
        return <Badge className="bg-amber-100 text-amber-800"><AlertTriangle className="mr-1 h-3 w-3" />WARNING</Badge>;
      default:
        return <Badge className="bg-gray-100 text-gray-800">{status}</Badge>;
    }
  }, []);

  return (
    <div className="flex flex-col h-full bg-card border border-border rounded-xl overflow-hidden">
      {/* Header with filters */}
      <div className="flex flex-wrap items-center gap-2 p-3 border-b border-border bg-background/50">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Cari nama, kode, atau IP..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-8 h-8 text-sm"
          />
        </div>

        <div className="flex items-center gap-1">
          {(["ALL", "ONLINE", "OFFLINE", "WARNING"] as const).map((s) => (
            <Button
              key={s}
              type="button"
              size="sm"
              variant={statusFilter === s ? "default" : "outline"}
              className="h-8 px-2.5 text-xs whitespace-nowrap"
              onClick={() => setStatusFilter(s)}
            >
              {s === "ONLINE" && <Wifi className="mr-1 h-3 w-3" />}
              {s === "OFFLINE" && <WifiOff className="mr-1 h-3 w-3" />}
              {s === "WARNING" && <AlertTriangle className="mr-1 h-3 w-3" />}
              {s !== "ALL" && <span className="hidden sm:inline">{s}</span>}
              {s === "ALL" && <Users className="h-3 w-3" />}
            </Button>
          ))}
        </div>

        {vpns.length > 0 && (
          <select
            value={vpnFilter}
            onChange={(e) => setVpnFilter(e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground min-w-[140px]"
          >
            <option value="ALL">Semua VPN</option>
            {vpns.map((v) => (
              <option key={v.id} value={v.name}>{v.name}</option>
            ))}
          </select>
        )}

        <Badge variant="outline" className="ml-auto">
          {customers.length} node
        </Badge>
      </div>

      {/* Virtualized list */}
      <div
        ref={parentRef}
        className="flex-1 overflow-auto"
        style={{ willChange: "transform" }}
      >
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: "100%",
            position: "relative",
          }}
        >
          {virtualizer.getVirtualItems().map((virtualRow) => (
            <div
              key={customers[virtualRow.index].id}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                height: `${virtualRow.size}px`,
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              <CustomerRow customer={customers[virtualRow.index]} statusBadge={statusBadge} />
            </div>
          ))}
        </div>
      </div>

      {/* Summary footer */}
      <div className="flex items-center gap-4 p-3 border-t border-border bg-background/50 text-xs text-muted-foreground">
        <span><Wifi className="inline h-3 w-3 text-emerald-600" /> Online: {onlineCount}</span>
        <span><WifiOff className="inline h-3 w-3 text-rose-600" /> Offline: {offlineCount}</span>
        <span><AlertTriangle className="inline h-3 w-3 text-amber-600" /> Warning: {warningCount}</span>
      </div>
    </div>
  );
}

function CustomerRow({ customer, statusBadge }: { customer: MapCustomer; statusBadge: (status: string) => React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-3 py-2 hover:bg-muted/50 transition-colors border-b border-border/50 last:border-0">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-medium truncate">{customer.customer_name}</span>
          {customer.customer_code && (
            <Badge variant="secondary" className="text-[10px] h-4 px-1.5">
              {customer.customer_code}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
          <span className="font-mono">{customer.ip_address}</span>
          {customer.vpn_name && (
            <span className="px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 text-[10px]">
              {customer.vpn_name}
            </span>
          )}
          {customer.latency_ms != null && (
            <span className="font-mono text-emerald-600">{customer.latency_ms} ms</span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {statusBadge(customer.status)}
      </div>
    </div>
  );
}