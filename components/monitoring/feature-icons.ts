export type FeatureIconDef = {
  value: string;
  label: string;
  defaultColor: string;
};

// Icon keys must match the values accepted by the Go backend
// (allowedFeatureIcons: dot, customer, wifi, jb, router).
// ODP is rendered with the junction-box icon and OLT with the router icon.
export const FEATURE_ICONS: FeatureIconDef[] = [
  { value: "customer", label: "Pelanggan", defaultColor: "#22c55e" },
  { value: "jb", label: "ODP", defaultColor: "#f59e0b" },
  { value: "router", label: "OLT", defaultColor: "#a855f7" },
  { value: "wifi", label: "WiFi", defaultColor: "#06b6d4" },
  { value: "dot", label: "Titik", defaultColor: "#3b82f6" },
];

export const FEATURE_COLORS = [
  "#3b82f6",
  "#ef4444",
  "#22c55e",
  "#f59e0b",
  "#a855f7",
  "#06b6d4",
  "#f97316",
  "#84cc16",
  "#ec4899",
  "#6366f1",
  "#14b8a6",
  "#eab308",
];

export const FEATURE_ICON_LABELS: Record<string, string> = Object.fromEntries(
  FEATURE_ICONS.map((icon) => [icon.value, icon.label]),
);

export const FEATURE_ICON_SVGS: Record<string, string> = {
  dot: '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="6.2" fill="var(--fm-color)"/></svg>',
  customer:
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="8" r="4" fill="var(--fm-color)"/><path d="M4 21c0-4.2 3.6-6.5 8-6.5s8 2.3 8 6.5" fill="var(--fm-color)"/></svg>',
  wifi: '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="var(--fm-color)" stroke-width="2.2" stroke-linecap="round"><path d="M4.5 11.5a11 11 0 0 1 15 0"/><path d="M7.5 15.5a6.4 6.4 0 0 1 9 0"/><path d="M10.6 19.4a3 3 0 0 1 2.8 0"/></svg>',
  jb: '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M6 2.5h12v18.5l-6-4.2-6 4.2z" fill="var(--fm-color)"/><circle cx="12" cy="9" r="2.4" fill="#fff"/></svg>',
  router:
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><rect x="3" y="11" width="18" height="7.5" rx="2" fill="var(--fm-color)"/><rect x="5.5" y="7" width="13" height="4" rx="1" fill="var(--fm-color)" opacity=".55"/><path d="M7.5 15.2h.01M11 15.2h.01M16.6 7.4a6 6 0 0 1 0 3.4M19 6.5a9 9 0 0 1 0 5" stroke="var(--fm-color)" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>',
};

export function featureIconSvg(name?: string) {
  return FEATURE_ICON_SVGS[name || "dot"] || FEATURE_ICON_SVGS.dot;
}

export function featureIconLabel(name?: string) {
  return FEATURE_ICON_LABELS[name || "dot"] || "Titik";
}
