// Zustand store for monitoring data - avoids React re-renders for real-time updates
// Uses selectors for granular subscriptions

import { create } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import type { MapCustomer, MapFeature, VpnItem } from "@/components/monitoring/maplibre-view";

export interface DashboardStats {
  total_customers: number;
  online_count: number;
  offline_count: number;
  warning_count: number;
  active_vpns: number;
  total_vpns: number;
  avg_latency?: number | null;
}

interface MonitoringState {
  // Data
  customers: MapCustomer[];
  features: MapFeature[];
  vpns: VpnItem[];
  stats: DashboardStats | null;

  // UI state
  wsConnected: boolean;
  sseConnected: boolean;
  expanded: boolean;
  query: string;
  statusFilter: "ALL" | "ONLINE" | "OFFLINE" | "WARNING";
  vpnFilter: string;
  drawOpen: boolean;
  drawMode: "point" | "line" | "polygon" | "";
  pointPreset: { key: string; color: string };
  draftGeometry: GeoJSON.Geometry | null;
  draftType: "point" | "line" | "polygon";
  editingFeature: MapFeature | null;
  editingCustomer: MapCustomer | null;
  dialogOpen: boolean;
  saving: boolean;
  form: {
    name: string;
    ip: string;
    icon: string;
    color: string;
    description: string;
  };

  // Audio
  audioUp: HTMLAudioElement | null;
  audioDown: HTMLAudioElement | null;
  prevStatus: Record<number, string>;

  // Actions
  setCustomers: (customers: MapCustomer[]) => void;
  applyCustomerDelta: (deltas: Array<{ id: number; status?: string; latency_ms?: number | null; last_check?: string | null }>) => void;
  setFeatures: (features: MapFeature[]) => void;
  setVpns: (vpns: VpnItem[]) => void;
  setStats: (stats: DashboardStats) => void;
  setWsConnected: (connected: boolean) => void;
  setSseConnected: (connected: boolean) => void;
  setExpanded: (expanded: boolean) => void;
  setQuery: (query: string) => void;
  setStatusFilter: (filter: "ALL" | "ONLINE" | "OFFLINE" | "WARNING") => void;
  setVpnFilter: (filter: string) => void;
  setDrawOpen: (open: boolean) => void;
  setDrawMode: (mode: "point" | "line" | "polygon" | "") => void;
  setPointPreset: (preset: { key: string; color: string }) => void;
  setDraftGeometry: (geom: GeoJSON.Geometry | null) => void;
  setDraftType: (type: "point" | "line" | "polygon") => void;
  setEditingFeature: (feature: MapFeature | null) => void;
  setEditingCustomer: (customer: MapCustomer | null) => void;
  setDialogOpen: (open: boolean) => void;
  setSaving: (saving: boolean) => void;
  setForm: (form: Partial<MonitoringState["form"]>) => void;
  resetForm: () => void;
  setAudioUp: (audio: HTMLAudioElement) => void;
  setAudioDown: (audio: HTMLAudioElement) => void;
  updatePrevStatus: (id: number, status: string) => void;
  reset: () => void;
}

const defaultForm = {
  name: "",
  ip: "",
  icon: "dot",
  color: "#3b82f6",
  description: "",
};

export const useMonitoringStore = create<MonitoringState>()(
  subscribeWithSelector((set, get) => ({
    // Initial state
    customers: [],
    features: [],
    vpns: [],
    stats: null,
    wsConnected: false,
    sseConnected: false,
    expanded: false,
    query: "",
    statusFilter: "ALL",
    vpnFilter: "ALL",
    drawOpen: false,
    drawMode: "",
    pointPreset: { key: "dot", color: "#3b82f6" },
    draftGeometry: null,
    draftType: "point",
    editingFeature: null,
    editingCustomer: null,
    dialogOpen: false,
    saving: false,
    form: defaultForm,
    audioUp: null,
    audioDown: null,
    prevStatus: {},

    // Actions
    setCustomers: (customers) => set({ customers }),
    applyCustomerDelta: (deltas) =>
      set((state) => {
        const deltaMap = new Map(deltas.map(d => [d.id, d]));
        const newCustomers = state.customers.map(c => {
          const delta = deltaMap.get(c.id);
          if (delta) {
            const newStatus = delta.status ?? c.status;
            const prev = state.prevStatus[c.id];
            if (prev && newStatus !== prev) {
              if (newStatus === "ONLINE") state.audioUp?.play().catch(() => {});
              else if (newStatus === "OFFLINE") state.audioDown?.play().catch(() => {});
            }
            return { ...c, ...delta, status: newStatus };
          }
          return c;
        });
        // Add new customers from delta
        for (const delta of deltas) {
          if (!state.customers.find(c => c.id === delta.id)) {
            newCustomers.push(delta as MapCustomer);
          }
        }
        return { customers: newCustomers };
      }),
    setFeatures: (features) => set({ features }),
    setVpns: (vpns) => set({ vpns }),
    setStats: (stats) => set({ stats }),
    setWsConnected: (wsConnected) => set({ wsConnected }),
    setSseConnected: (sseConnected) => set({ sseConnected }),
    setExpanded: (expanded) => set({ expanded }),
    setQuery: (query) => set({ query }),
    setStatusFilter: (statusFilter) => set({ statusFilter }),
    setVpnFilter: (vpnFilter) => set({ vpnFilter }),
    setDrawOpen: (drawOpen) => set({ drawOpen }),
    setDrawMode: (drawMode) => set({ drawMode }),
    setPointPreset: (pointPreset) => set({ pointPreset }),
    setDraftGeometry: (draftGeometry) => set({ draftGeometry }),
    setDraftType: (draftType) => set({ draftType }),
    setEditingFeature: (editingFeature) => set({ editingFeature }),
    setEditingCustomer: (editingCustomer) => set({ editingCustomer }),
    setDialogOpen: (dialogOpen) => set({ dialogOpen }),
    setSaving: (saving) => set({ saving }),
    setForm: (form) => set((state) => ({ form: { ...state.form, ...form } })),
    resetForm: () => set({ form: defaultForm, editingFeature: null, editingCustomer: null, draftGeometry: null }),
    setAudioUp: (audioUp) => set({ audioUp }),
    setAudioDown: (audioDown) => set({ audioDown }),
    updatePrevStatus: (id, status) => set((state) => ({ prevStatus: { ...state.prevStatus, [id]: status } })),
    reset: () => set({
      customers: [],
      features: [],
      vpns: [],
      stats: null,
      wsConnected: false,
      sseConnected: false,
      expanded: false,
      query: "",
      statusFilter: "ALL",
      vpnFilter: "ALL",
      drawOpen: false,
      drawMode: "",
      pointPreset: { key: "dot", color: "#3b82f6" },
      draftGeometry: null,
      draftType: "point",
      editingFeature: null,
      editingCustomer: null,
      dialogOpen: false,
      saving: false,
      form: defaultForm,
      audioUp: null,
      audioDown: null,
      prevStatus: {},
    }),
  }))
);

// Selectors for granular subscriptions (components only re-render when their slice changes)
export const useCustomers = () => useMonitoringStore((s) => s.customers);
export const useFeatures = () => useMonitoringStore((s) => s.features);
export const useVpns = () => useMonitoringStore((s) => s.vpns);
export const useStats = () => useMonitoringStore((s) => s.stats);
export const useWsConnected = () => useMonitoringStore((s) => s.wsConnected);
export const useSseConnected = () => useMonitoringStore((s) => s.sseConnected);
export const useExpanded = () => useMonitoringStore((s) => s.expanded);
export const useQuery = () => useMonitoringStore((s) => s.query);
export const useStatusFilter = () => useMonitoringStore((s) => s.statusFilter);
export const useVpnFilter = () => useMonitoringStore((s) => s.vpnFilter);
export const useDrawOpen = () => useMonitoringStore((s) => s.drawOpen);
export const useDrawMode = () => useMonitoringStore((s) => s.drawMode);
export const usePointPreset = () => useMonitoringStore((s) => s.pointPreset);
export const useDraftGeometry = () => useMonitoringStore((s) => s.draftGeometry);
export const useDraftType = () => useMonitoringStore((s) => s.draftType);
export const useEditingFeature = () => useMonitoringStore((s) => s.editingFeature);
export const useEditingCustomer = () => useMonitoringStore((s) => s.editingCustomer);
export const useDialogOpen = () => useMonitoringStore((s) => s.dialogOpen);
export const useSaving = () => useMonitoringStore((s) => s.saving);
export const useForm = () => useMonitoringStore((s) => s.form);
export const useAudioUp = () => useMonitoringStore((s) => s.audioUp);
export const useAudioDown = () => useMonitoringStore((s) => s.audioDown);
export const usePrevStatus = () => useMonitoringStore((s) => s.prevStatus);

// Computed selectors
export const useFilteredCustomers = () => useMonitoringStore((s) => {
  const { customers, query, statusFilter, vpnFilter } = s;
  const q = query.toLowerCase().trim();
  return customers.filter(c => {
    if (statusFilter !== "ALL" && c.status !== statusFilter) return false;
    if (vpnFilter !== "ALL" && (c.vpn_name || "") !== vpnFilter) return false;
    if (!q) return true;
    return (
      c.customer_name.toLowerCase().includes(q) ||
      c.customer_code?.toLowerCase().includes(q) ||
      c.ip_address.includes(q)
    );
  });
});

export const useOnlineCount = () => useMonitoringStore((s) => s.customers.filter(c => c.status === "ONLINE").length);
export const useOfflineCount = () => useMonitoringStore((s) => s.customers.filter(c => c.status === "OFFLINE").length);
export const useWarningCount = () => useMonitoringStore((s) => s.customers.filter(c => c.status === "WARNING").length);