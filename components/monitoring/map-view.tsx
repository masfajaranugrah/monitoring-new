"use client";

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  forwardRef,
} from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import Supercluster, { type PointFeature } from "supercluster";
import { featureIconSvg } from "@/components/monitoring/feature-icons";
import {
  formatDistance,
  geometryLengthMeters,
  lineMidpoint,
  pathLengthMeters,
} from "@/components/monitoring/geo";

// ─── Types ───────────────────────────────────────────────────────────────────

export type MapCustomer = {
  id: number;
  customer_code?: string;
  customer_name: string;
  ip_address: string;
  status: "ONLINE" | "OFFLINE" | "WARNING" | string;
  latitude?: number | null;
  longitude?: number | null;
  vpn_name?: string;
  icon?: string;
  latency_ms?: number | null;
  last_check?: string | null;
};

export type GeoJSONGeometry = {
  type: string;
  coordinates: unknown;
};

export type MapFeature = {
  id: number;
  name: string;
  feature_type: "point" | "line" | "polygon" | string;
  icon: string;
  color: string;
  description?: string;
  geometry: GeoJSONGeometry | null;
  properties?: unknown;
  source?: string;
  created_at?: string;
  updated_at?: string;
};

export type DrawMode = "line" | "polygon" | "point" | "odp" | "cable" | "";

export type DrawResult =
  | { type: "point"; latlng: { lat: number; lng: number } }
  | { type: "line" | "polygon"; latlngs: { lat: number; lng: number }[] };

export type DrawProgress = {
  mode: "line" | "polygon";
  points: number;
  lengthMeters: number;
};

export type MoveTarget =
  | { kind: "customer"; id: number }
  | { kind: "feature"; id: number };

export type MapViewHandle = {
  focusCustomer: (c: MapCustomer) => void;
  flyTo: (lat: number, lng: number, zoom?: number) => void;
  getView: () => { lat: number; lng: number; zoom: number } | null;
  invalidateSize: () => void;
  finishDraw: () => void;
  revertMarkerPosition: (target: MoveTarget) => void;
};

type Props = {
  customers: MapCustomer[];
  features?: MapFeature[];
  drawMode?: DrawMode;
  moveMode?: boolean;
  movingTarget?: MoveTarget | null;
  onOpenDetail?: (c: MapCustomer) => void;
  onMapClick?: (pt: { lat: number; lng: number }) => void;
  onDrawComplete?: (result: DrawResult) => void;
  onDrawCancel?: () => void;
  onDrawProgress?: (progress: DrawProgress | null) => void;
  onFeatureEdit?: (feature: MapFeature) => void;
  onFeatureDelete?: (feature: MapFeature) => void;
  onCustomerEdit?: (customer: MapCustomer) => void;
  onCustomerMove?: (customer: MapCustomer, latlng: { lat: number; lng: number }) => void;
  onFeatureMove?: (feature: MapFeature, latlng: { lat: number; lng: number }) => void;
  onCustomerMoveRequest?: (customer: MapCustomer) => void;
  onFeatureMoveRequest?: (feature: MapFeature) => void;
  onMoveCancel?: () => void;
  clickToAdd?: boolean;
  onCableToggle?: (feature: MapFeature, status: "connected" | "broken") => void;
};

// ─── Constants ───────────────────────────────────────────────────────────────

const STATUS_COLOR: Record<string, string> = {
  ONLINE: "#10b981",
  OFFLINE: "#ef4444",
  WARNING: "#f59e0b",
};

const FEATURE_TYPE_LABEL: Record<string, string> = {
  point: "Titik",
  line: "Jalur",
  polygon: "Area",
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function isPointFeature(f: MapFeature) {
  return (
    f.feature_type === "point" ||
    f.geometry?.type === "Point" ||
    f.geometry?.type === "MultiPoint"
  );
}

function syncMarkerMoveState(marker: L.Marker, draggable: boolean, highlighted: boolean) {
  marker.options.draggable = draggable;
  if (draggable) {
    marker.dragging?.enable();
  } else {
    marker.dragging?.disable();
  }
  const el = marker.getElement();
  if (el) {
    el.classList.toggle("fm-icon-wrap--draggable", draggable);
    el.classList.toggle("fm-icon-wrap--moving", highlighted);
  }
}

function escapeHtml(s: string) {
  return s.replace(
    /[&<>"']/g,
    (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m] ?? m),
  );
}

/** Original customer icon marker (white badge + icon + red/green status indicator). */
function customerMarkerIcon(c: MapCustomer) {
  const status = STATUS_COLOR[c.status] ?? "#64748b";
  const icon = c.icon || "customer";
  const html = `<div class="fm-icon fm-icon--customer" style="--fm-color:${status}">${featureIconSvg(icon)}<span class="fm-icon__status" style="background:${status}"></span></div>`;
  return L.divIcon({
    className: "fm-icon-wrap",
    html,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
    popupAnchor: [0, -14],
  });
}

/** Lightweight div-icon for feature points (not customer pins — count is small). */
function featureDivIcon(f: MapFeature) {
  const color = f.color || "#3b82f6";
  const isDot = !f.icon || f.icon === "dot";
  // jb / odp / router / wifi / titik = 16px (pelanggan 20px)
  const size = 16;
  const anchor = size / 2;
  const html = `<div class="fm-icon${isDot ? " fm-icon--dot" : ""}" style="--fm-color:${color};width:${size}px;height:${size}px">${featureIconSvg(f.icon)}</div>`;
  return L.divIcon({
    className: "fm-icon-wrap",
    html,
    iconSize: [size, size],
    iconAnchor: [anchor, anchor],
    popupAnchor: [0, -anchor - 4],
  });
}

/** Cluster bubble icon (plain divIcon, no image dependency). */
function clusterDivIcon(count: number, offline = 0, warning = 0) {
  const size = count < 10 ? 32 : count < 100 ? 38 : 44;
  const bg = offline > 0 ? "#ef4444" : warning > 0 ? "#f59e0b" : "#10b981";
  return L.divIcon({
    className: "",
    html: `<div class="fm-cluster" style="width:${size}px;height:${size}px;background:${bg}">${count}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function customerPopupHtml(c: MapCustomer) {
  const color = STATUS_COLOR[c.status] ?? "#64748b";
  const latency = c.latency_ms != null ? `${c.latency_ms} ms` : "-";
  const codeRow = c.customer_code
    ? `<div style="font-size:11px;font-family:ui-monospace,monospace;color:#475569;margin-bottom:2px">ID: ${escapeHtml(c.customer_code)}</div>`
    : "";
  const vpnRow = c.vpn_name
    ? `<div style="font-size:11px;color:#475569;margin-bottom:6px">VPN: <b>${escapeHtml(c.vpn_name)}</b></div>`
    : "";
  return `<div style="font-family:Inter,system-ui,sans-serif;min-width:190px">
    <div style="font-weight:600;font-size:13px;margin-bottom:2px">${escapeHtml(c.customer_name || "-")}</div>
    ${codeRow}
    <div style="font-size:11px;font-family:ui-monospace,monospace;color:#64748b;margin-bottom:${c.vpn_name ? "2" : "6"}px">${escapeHtml(c.ip_address || "-")}</div>
    ${vpnRow}
    <div style="display:flex;gap:8px;font-size:11px;margin-bottom:8px">
      <span>Status: <b style="color:${color}">${escapeHtml(c.status || "-")}</b></span>
      <span>Latency: ${latency}</span>
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      <button type="button" data-detail="${c.id}" style="font-size:11px;font-weight:600;padding:4px 10px;border:1px solid #0f172a;border-radius:6px;background:#0f172a;color:#fff;cursor:pointer">Detail</button>
      <button type="button" data-customer-edit="${c.id}" style="font-size:11px;padding:4px 10px;border:1px solid #bfdbfe;border-radius:6px;background:#eff6ff;color:#1d4ed8;cursor:pointer">Edit</button>
      <button type="button" data-customer-move="${c.id}" style="font-size:11px;padding:4px 10px;border:1px solid #fde68a;border-radius:6px;background:#fffbeb;color:#b45309;cursor:pointer">Pindah</button>
    </div>
  </div>`;
}

function featurePopupHtml(f: MapFeature) {
  const color = escapeHtml(f.color || "#3b82f6");
  const label = FEATURE_TYPE_LABEL[f.feature_type] || "Fitur";
  const props =
    f.properties && typeof f.properties === "object" && !Array.isArray(f.properties)
      ? (f.properties as Record<string, unknown>)
      : {};
  
  // Detect cable feature
  const isCable = f.feature_type === "line" && props.type === "cable";
  const cableStatus = (props.status as string) || "connected";
  const cableCode = (props.cable_code as string) || f.name;
  
  // Detect ODP feature
  const isODP = f.feature_type === "point" && props.type === "odp";
  const odpCode = (props.odp_code as string) || f.name;
  const capacity = typeof props.capacity === "number" ? props.capacity : 16;
  const portUsed = typeof props.port_used === "number" ? props.port_used : 0;

  const ip = typeof props.ip === "string" ? props.ip.trim() : "";
  const ipRow = ip
    ? `<div style="display:flex;align-items:center;gap:6px;font-size:11px;color:#334155;margin-bottom:8px">
        <span style="color:#64748b">IP</span>
        <b style="font-family:ui-monospace,monospace;font-size:11.5px">${escapeHtml(ip)}</b>
      </div>`
    : "";
  const length = geometryLengthMeters(f.geometry);
  const lengthRow =
    length != null && !isCable
      ? `<div style="display:flex;align-items:center;gap:6px;font-size:11px;color:#334155;margin-bottom:8px">
          <span style="color:#64748b">Panjang</span>
          <b style="font-size:12px;color:${color}">${formatDistance(length)}</b>
        </div>`
      : "";
  const desc = f.description
    ? `<div style="font-size:11px;color:#64748b;margin-bottom:8px">${escapeHtml(f.description)}</div>`
    : "";
  
  // Cable status row
  const cableStatusRow = isCable
    ? `<div style="display:flex;align-items:center;gap:6px;font-size:11px;color:#334155;margin-bottom:8px">
        <span style="color:#64748b">Status Kabel</span>
        <b style="font-size:12px;color:${cableStatus === 'broken' ? '#ef4444' : '#22c55e'}">${cableStatus === 'broken' ? 'PUTUS (MERAH)' : 'TERHUBUNG (HIJAU)'}</b>
      </div>`
    : "";
  
  // ODP info row
  const odpInfoRow = isODP
    ? `<div style="display:flex;align-items:center;gap:6px;font-size:11px;color:#334155;margin-bottom:8px">
        <span style="color:#64748b">Kapasitas</span>
        <b style="font-size:12px;color:${color}">${portUsed} / ${capacity} port</b>
      </div>`
    : "";

  const moveBtn = isPointFeature(f) && !isODP
    ? `<button type="button" data-feature-move="${f.id}" style="font-size:11px;padding:4px 8px;border:1px solid #fde68a;border-radius:6px;background:#fffbeb;color:#b45309;cursor:pointer">Pindah</button>`
    : "";
  
  // Cable toggle buttons
  const cableToggleBtns = isCable
    ? `<div style="display:flex;gap:4px;margin-bottom:6px">
        <button type="button" data-cable-toggle="${f.id}" data-status="connected" style="font-size:11px;padding:4px 8px;border:1px solid #bbf7d0;border-radius:6px;background:#f0fdf4;color:#166534;cursor:pointer${cableStatus === 'connected' ? ';font-weight:600' : ''}">Sambungkan</button>
        <button type="button" data-cable-toggle="${f.id}" data-status="broken" style="font-size:11px;padding:4px 8px;border:1px solid #fecaca;border-radius:6px;background:#fef2f2;color:#dc2626;cursor:pointer${cableStatus === 'broken' ? ';font-weight:600' : ''}">Putuskan</button>
      </div>`
    : "";

  return `<div style="font-family:Inter,system-ui,sans-serif;min-width:200px">
    <div style="display:flex;align-items:center;gap:7px;margin-bottom:2px">
      <span style="display:inline-block;width:10px;height:10px;border-radius:999px;background:${color}"></span>
      <b style="font-size:13px">${escapeHtml(f.name || label)}</b>
    </div>
    <div style="font-size:11px;color:#64748b;margin-bottom:${isCable || isODP || length != null || ip ? "4" : "8"}px">${isCable ? "Kabel Fiber" : isODP ? "ODP / Junction Box" : label}</div>
    ${isCable ? `<div style="font-size:11px;font-family:ui-monospace,monospace;color:#64748b;margin-bottom:4px">Kode: ${escapeHtml(cableCode)}</div>` : ""}
    ${isODP ? `<div style="font-size:11px;font-family:ui-monospace,monospace;color:#64748b;margin-bottom:4px">Kode ODP: ${escapeHtml(odpCode)}</div>` : ""}
    ${ipRow}${lengthRow}${cableStatusRow}${odpInfoRow}${desc}
    ${cableToggleBtns}
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      <button type="button" data-feature-edit="${f.id}" style="font-size:11px;padding:4px 8px;border:1px solid #e5e7eb;border-radius:6px;background:#fff;cursor:pointer">Edit</button>
      ${moveBtn}
      <button type="button" data-feature-delete="${f.id}" style="font-size:11px;padding:4px 8px;border:1px solid #fecaca;border-radius:6px;background:#fff;color:#dc2626;cursor:pointer">Hapus</button>
    </div>
  </div>`;
}

// ─── Component ───────────────────────────────────────────────────────────────

export const MapView = forwardRef<MapViewHandle, Props>(function MapView(
  {
    customers,
    features,
    drawMode = "",
    moveMode = false,
    movingTarget = null,
    onOpenDetail,
    onMapClick,
    onDrawComplete,
    onDrawCancel,
    onDrawProgress,
    onFeatureEdit,
    onFeatureDelete,
    onCustomerEdit,
    onCustomerMove,
    onFeatureMove,
    onCustomerMoveRequest,
    onFeatureMoveRequest,
    onMoveCancel,
    clickToAdd,
    onCableToggle,
  },
  ref,
) {
  // ── Map refs ──────────────────────────────────────────────────────────────
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  // Separate layer groups for each data type
  const clusterLayerRef = useRef<L.LayerGroup | null>(null);   // unclustered customer icon markers in viewport
  const clusterBubbleLayerRef = useRef<L.LayerGroup | null>(null); // cluster bubble markers (rebuilt each viewport change)
  const featureLayerRef = useRef<L.LayerGroup | null>(null);   // map features (points/lines/polygons)
  const drawPreviewRef = useRef<L.LayerGroup | null>(null);

  // Supercluster instance — rebuilt only when coordinates or status change
  const scRef = useRef<Supercluster<
    { customer_id: number; offline: number; warning: number },
    { offline: number; warning: number }
  > | null>(null);
  // O(1) lookup maps for customers & features
  const customerByIdRef = useRef<Map<number, MapCustomer>>(new Map());
  const featureByIdRef = useRef<Map<number, MapFeature>>(new Map());
  const prevCustomerStateRef = useRef<
    Map<number, { lat: number; lng: number; status: string; icon: string; popupSig: string }>
  >(new Map());
  // Map from customer id → Marker for diff-updates
  const markerMapRef = useRef<Map<number, L.Marker>>(new Map());
  // Map from feature id → Marker (for point features)
  const featureMarkerMapRef = useRef<Map<number, L.Marker>>(new Map());
  // Track last zoom/bounds to avoid re-rendering clusters when nothing changed
  const lastClusterKeyRef = useRef<string>("");

  // Drawing & moving state
  const drawVertsRef = useRef<L.LatLng[]>([]);
  const drawModeRef = useRef<DrawMode>(drawMode);
  const clickToAddRef = useRef<boolean>(Boolean(clickToAdd));
  const moveModeRef = useRef<boolean>(Boolean(moveMode));
  const movingTargetRef = useRef<MoveTarget | null>(movingTarget ?? null);
  const draggingCustomerIdRef = useRef<number | null>(null);
  const suppressClicksUntilRef = useRef(0);
  const fittedRef = useRef(false);

  // Stable callback refs — avoids recreating event handlers on every render
  const onMapClickRef = useRef(onMapClick);
  const onOpenDetailRef = useRef(onOpenDetail);
  const onDrawCompleteRef = useRef(onDrawComplete);
  const onDrawCancelRef = useRef(onDrawCancel);
  const onDrawProgressRef = useRef(onDrawProgress);
  const onFeatureEditRef = useRef(onFeatureEdit);
  const onFeatureDeleteRef = useRef(onFeatureDelete);
  const onCustomerEditRef = useRef(onCustomerEdit);
  const onCustomerMoveRef = useRef(onCustomerMove);
  const onFeatureMoveRef = useRef(onFeatureMove);
  const onCustomerMoveRequestRef = useRef(onCustomerMoveRequest);
  const onFeatureMoveRequestRef = useRef(onFeatureMoveRequest);
  const onMoveCancelRef = useRef(onMoveCancel);
  const onCableToggleRef = useRef<Props["onCableToggle"]>(null);

  // Keep refs in sync without re-creating effects
  onMapClickRef.current = onMapClick;
  onOpenDetailRef.current = onOpenDetail;
  onDrawCompleteRef.current = onDrawComplete;
  onDrawCancelRef.current = onDrawCancel;
  onDrawProgressRef.current = onDrawProgress;
  onFeatureEditRef.current = onFeatureEdit;
  onFeatureDeleteRef.current = onFeatureDelete;
  onCustomerEditRef.current = onCustomerEdit;
  onCustomerMoveRef.current = onCustomerMove;
  onFeatureMoveRef.current = onFeatureMove;
  onCustomerMoveRequestRef.current = onCustomerMoveRequest;
  onFeatureMoveRequestRef.current = onFeatureMoveRequest;
  onMoveCancelRef.current = onMoveCancel;
  onCableToggleRef.current = onCableToggle ?? null;
  clickToAddRef.current = Boolean(clickToAdd);
  moveModeRef.current = Boolean(moveMode);
  movingTargetRef.current = movingTarget ?? null;

  // ── Draw helpers ──────────────────────────────────────────────────────────

  const removeDrawPreview = useCallback(() => {
    const map = mapRef.current;
    if (drawPreviewRef.current) {
      if (map) map.removeLayer(drawPreviewRef.current);
      drawPreviewRef.current = null;
    }
  }, []);

  const renderDrawPreview = useCallback(
    (hover?: L.LatLng | null) => {
      const map = mapRef.current;
      if (!map) return;
      removeDrawPreview();
      const verts = drawVertsRef.current;
      if (!verts.length) return;

      const closing = drawModeRef.current === "polygon";
      const shape = closing && verts.length >= 2 ? [...verts, verts[0]] : verts;
      const group = L.layerGroup();

      if (shape.length >= 2) {
        group.addLayer(L.polyline(shape, { color: "#f43f5e", weight: 3, opacity: 0.95, dashArray: "6 6" }));
      }
      if (hover && drawModeRef.current !== "point") {
        group.addLayer(
          L.polyline([verts[verts.length - 1], hover], {
            color: "#f43f5e",
            weight: 2,
            opacity: 0.5,
            dashArray: "4 6",
          }),
        );
      }
      verts.forEach((v, i) => {
        group.addLayer(
          L.circleMarker(v, {
            radius: i === 0 && closing ? 6 : 5,
            color: "#fff",
            weight: 2,
            fillColor: "#f43f5e",
            fillOpacity: 1,
          }),
        );
      });
      if (drawModeRef.current === "line" && verts.length >= 2) {
        const meters = pathLengthMeters(verts.map((p) => ({ lat: p.lat, lng: p.lng })));
        group.addLayer(
          L.tooltip({ permanent: true, direction: "center", className: "fm-length-live", offset: [0, -12] })
            .setLatLng(verts[verts.length - 1])
            .setContent(formatDistance(meters)),
        );
      }
      group.addTo(map);
      drawPreviewRef.current = group;
    },
    [removeDrawPreview],
  );

  const finishDraw = useCallback(() => {
    const mode = drawModeRef.current;
    const distinct: L.LatLng[] = [];
    for (const v of drawVertsRef.current) {
      const last = distinct[distinct.length - 1];
      if (!last || last.lat !== v.lat || last.lng !== v.lng) distinct.push(v);
    }
    if ((mode === "line" || mode === "cable") && distinct.length >= 2) {
      onDrawCompleteRef.current?.({ type: "line", latlngs: distinct.map((p) => ({ lat: p.lat, lng: p.lng })) });
    } else if (mode === "polygon" && distinct.length >= 3) {
      onDrawCompleteRef.current?.({ type: "polygon", latlngs: distinct.map((p) => ({ lat: p.lat, lng: p.lng })) });
    } else {
      onDrawCancelRef.current?.();
    }
    suppressClicksUntilRef.current = Date.now() + 350;
    drawVertsRef.current = [];
    onDrawProgressRef.current?.(null);
    removeDrawPreview();
  }, [removeDrawPreview]);

  // ── Cluster render ────────────────────────────────────────────────────────
  /**
   * Re-renders cluster layer based on current map viewport.
   * Called on moveend/zoomend — NOT on every React render.
   * Uses diff: existing CircleMarkers are reused if the customer is the same.
   */
  const renderClusters = useCallback(() => {
    const map = mapRef.current;
    const sc = scRef.current;
    const layer = clusterLayerRef.current;
    const bubbleLayer = clusterBubbleLayerRef.current;
    if (!map || !sc || !layer || !bubbleLayer) return;

    const zoom = Math.round(map.getZoom());
    const bounds = map.getBounds();
    const bbox: [number, number, number, number] = [
      bounds.getWest(),
      bounds.getSouth(),
      bounds.getEast(),
      bounds.getNorth(),
    ];
    const key = `${zoom}:${bbox.map((n) => n.toFixed(4)).join(",")}`;
    if (key === lastClusterKeyRef.current) return;
    lastClusterKeyRef.current = key;

    const clusters = sc.getClusters(bbox, zoom);

    // Clear previous cluster bubbles (they change count/position on zoom)
    clusterBubbleLayerRef.current?.clearLayers();

    // Collect which customer ids are currently visible as individual pins
    const visibleIds = new Set<number>();
    for (const cl of clusters) {
      if (!("cluster" in cl.properties && cl.properties.cluster) && "customer_id" in cl.properties) {
        visibleIds.add(cl.properties.customer_id);
      }
    }

    // Remove markers that are no longer visible (now inside a cluster bubble)
    for (const [id, marker] of markerMapRef.current) {
      if (!visibleIds.has(id)) {
        layer.removeLayer(marker);
        markerMapRef.current.delete(id);
      }
    }

    // Add/update each cluster item
    for (const cl of clusters) {
      if ("cluster" in cl.properties && cl.properties.cluster) {
        // Cluster bubble — added to bubble layer (cleared each render)
        const count = cl.properties.point_count;
        const offline = Number(cl.properties.offline || 0);
        const warning = Number(cl.properties.warning || 0);
        const [lng, lat] = cl.geometry.coordinates as [number, number];
        const clusterId = cl.properties.cluster_id;
        const marker = L.marker([lat, lng], { icon: clusterDivIcon(count, offline, warning) });
        marker.on("click", () => {
          const expansionZoom = sc.getClusterExpansionZoom(clusterId);
          map.flyTo([lat, lng], Math.min(expansionZoom, 18), { duration: 0.45 });
        });
        clusterBubbleLayerRef.current?.addLayer(marker);
      } else if ("customer_id" in cl.properties) {
        // Individual customer pin — reuse existing marker if already rendered
        const id = cl.properties.customer_id;
        if (markerMapRef.current.has(id)) continue;

        const c = customerByIdRef.current.get(id);
        if (!c) continue;

        const isTarget =
          movingTargetRef.current?.kind === "customer" && movingTargetRef.current.id === id;
        const draggable = moveModeRef.current || isTarget;
        const m = L.marker([Number(c.latitude), Number(c.longitude)], {
          icon: customerMarkerIcon(c),
          draggable,
        });
        m.on("dragstart", () => {
          draggingCustomerIdRef.current = id;
          m.closePopup();
        });
        m.on("dragend", () => {
          draggingCustomerIdRef.current = null;
          suppressClicksUntilRef.current = Date.now() + 250;
          const pos = m.getLatLng();
          const latest = customerByIdRef.current.get(id) ?? c;
          onCustomerMoveRef.current?.(latest, { lat: pos.lat, lng: pos.lng });
        });
        // Lazy popup HTML: generated only when opened, never for closed markers
        m.bindPopup(
          () => customerPopupHtml(customerByIdRef.current.get(id) ?? c),
          { maxWidth: 260 },
        );
        m.addTo(layer);
        syncMarkerMoveState(m, draggable, isTarget);
        markerMapRef.current.set(id, m);
      }
    }
  }, []);

  // ── Map init ──────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    fittedRef.current = false;

    const map = L.map(containerRef.current, {
      zoomControl: false,
      preferCanvas: true,
    }).setView([-6.9, 110.7], 10);

    L.control.zoom({ position: "bottomright" }).addTo(map);

    // Google Maps Roadmap — ringan, nama jalan & bangunan jelas
    const roadmapLayer = L.tileLayer(
      "https://mt{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}",
      {
        subdomains: ["0", "1", "2", "3"],
        attribution: "&copy; Google Maps",
        maxZoom: 20,
        maxNativeZoom: 20,
        updateWhenIdle: true,
        updateWhenZooming: false,
        keepBuffer: 2,
      },
    ).addTo(map);

    // Google Maps Satellite — opsional, bisa switch
    const satelliteLayer = L.tileLayer(
      "https://mt{s}.google.com/vt/lyrs=s,h&x={x}&y={y}&z={z}",
      {
        subdomains: ["0", "1", "2", "3"],
        attribution: "&copy; Google Maps",
        maxZoom: 20,
        maxNativeZoom: 20,
        updateWhenIdle: true,
        updateWhenZooming: false,
        keepBuffer: 2,
      },
    );

    // Layer control switcher (kanan atas)
    L.control.layers(
      { "Peta (Default)": roadmapLayer, "Satelit": satelliteLayer },
      {},
      { position: "topright", collapsed: true },
    ).addTo(map);

    // ── Street View control ──────────────────────────────────────────────
    let streetViewActive = false;
    const StreetViewControl = L.Control.extend({
      onAdd(m: L.Map) {
        const btn = L.DomUtil.create("button", "fm-sv-btn");
        btn.type = "button";
        btn.title = "Street View — klik titik di peta";
        btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M6 20v-2a6 6 0 0 1 12 0v2"/></svg>`;
        L.DomEvent.on(btn, "click", (e) => {
          L.DomEvent.stopPropagation(e);
          streetViewActive = !streetViewActive;
          btn.classList.toggle("fm-sv-btn--active", streetViewActive);
          m.getContainer().style.cursor = streetViewActive ? "help" : "";
          if (drawModeRef.current) return; // skip if drawing
        });
        return btn;
      },
    });
    new StreetViewControl({ position: "topright" }).addTo(map);

    const handleStreetViewClick = (e: L.LeafletMouseEvent) => {
      if (!streetViewActive) return;
      streetViewActive = false;
      map.getContainer().style.cursor = "";
      const svBtn = map.getContainer().querySelector(".fm-sv-btn");
      svBtn?.classList.remove("fm-sv-btn--active");
      const { lat, lng } = e.latlng;
      const url = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lng.toFixed(6)}&heading=0&pitch=0&fov=90`;
      window.open(url, "_blank", "noopener,noreferrer");
    };
    map.on("click", handleStreetViewClick);
    // ── End Street View control ───────────────────────────────────────────

    const syncZoomClass = () => {
      containerRef.current?.classList.toggle("fm-zoom-low", map.getZoom() < 13);
    };
    syncZoomClass();
    map.on("zoomend", syncZoomClass);

    // Layer order: features → cluster bubbles → individual pins → draw preview
    featureLayerRef.current = L.layerGroup().addTo(map);
    clusterBubbleLayerRef.current = L.layerGroup().addTo(map);
    clusterLayerRef.current = L.layerGroup().addTo(map);

    // ── Map interaction ──────────────────────────────────────────────────
    const handleClick = (e: L.LeafletMouseEvent) => {
      if (Date.now() < suppressClicksUntilRef.current) return;
      const mode = drawModeRef.current;
      if (mode === "point") {
        onDrawCompleteRef.current?.({ type: "point", latlng: { lat: e.latlng.lat, lng: e.latlng.lng } });
        return;
      }
      if (mode === "odp") {
        // ODP mode: single click to place ODP point
        onDrawCompleteRef.current?.({ type: "point", latlng: { lat: e.latlng.lat, lng: e.latlng.lng } });
        return;
      }
      if (mode === "cable") {
        // Cable mode: two-click workflow - click ODP first, then click target
        const verts = [...drawVertsRef.current, e.latlng];
        drawVertsRef.current = verts;
        renderDrawPreview();
        if (verts.length >= 2) {
          onDrawCompleteRef.current?.({ type: "line", latlngs: verts.map((p) => ({ lat: p.lat, lng: p.lng })) });
        } else {
          onDrawProgressRef.current?.({
            mode: "line",
            points: verts.length,
            lengthMeters: pathLengthMeters(verts.map((p) => ({ lat: p.lat, lng: p.lng }))),
          });
        }
        return;
      }
      if (mode === "line" || mode === "polygon") {
        const next = [...drawVertsRef.current, e.latlng];
        drawVertsRef.current = next;
        renderDrawPreview();
        const points = next.map((p) => ({ lat: p.lat, lng: p.lng }));
        onDrawProgressRef.current?.({
          mode,
          points: points.length,
          lengthMeters: mode === "line" ? pathLengthMeters(points) : 0,
        });
        return;
      }
      if (movingTargetRef.current) {
        const target = movingTargetRef.current;
        if (target.kind === "customer") {
          const c = customerByIdRef.current.get(target.id);
          if (c) {
            onCustomerMoveRef.current?.(c, { lat: e.latlng.lat, lng: e.latlng.lng });
            return;
          }
        } else {
          const f = featureByIdRef.current.get(target.id);
          if (f) {
            onFeatureMoveRef.current?.(f, { lat: e.latlng.lat, lng: e.latlng.lng });
            return;
          }
        }
      }
      onMapClickRef.current?.({ lat: e.latlng.lat, lng: e.latlng.lng });
    };

    const handleDblClick = (e: L.LeafletMouseEvent) => {
      const mode = drawModeRef.current;
      if (mode === "line" || mode === "polygon" || mode === "cable") {
        e.originalEvent?.preventDefault?.();
        finishDraw();
      }
    };

    const handleContextMenu = (e: L.LeafletMouseEvent) => {
      const mode = drawModeRef.current;
      if (mode === "line" || mode === "polygon" || mode === "cable") {
        e.originalEvent?.preventDefault?.();
        finishDraw();
      }
    };

    const handleMouseMove = (e: L.LeafletMouseEvent) => {
      const mode = drawModeRef.current;
      if ((mode !== "line" && mode !== "polygon" && mode !== "cable") || !drawVertsRef.current.length) return;
      renderDrawPreview(e.latlng);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (drawModeRef.current) {
          onDrawCancelRef.current?.();
        } else if (moveModeRef.current || movingTargetRef.current) {
          onMoveCancelRef.current?.();
        }
      }
    };

    map.on("click", handleClick);
    map.on("dblclick", handleDblClick);
    map.on("contextmenu", handleContextMenu);
    map.on("mousemove", handleMouseMove);
    map.on("popupopen", (ev) => {
      if (drawModeRef.current || clickToAddRef.current || movingTargetRef.current) {
        map.closePopup(ev.popup);
      }
    });
    document.addEventListener("keydown", handleKeyDown);

    // Single delegated click listener on popupPane so live popup updates never break Detail/Edit buttons
    const popupPane = map.getPanes().popupPane;
    const handlePopupClick = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      const detailBtn = target.closest("[data-detail]") as HTMLElement | null;
      if (detailBtn) {
        const id = Number(detailBtn.getAttribute("data-detail"));
        const c = customerByIdRef.current.get(id);
        if (c) onOpenDetailRef.current?.(c);
        return;
      }
      const editCustBtn = target.closest("[data-customer-edit]") as HTMLElement | null;
      if (editCustBtn) {
        const id = Number(editCustBtn.getAttribute("data-customer-edit"));
        const c = customerByIdRef.current.get(id);
        if (c) onCustomerEditRef.current?.(c);
        return;
      }
      const moveCustBtn = target.closest("[data-customer-move]") as HTMLElement | null;
      if (moveCustBtn) {
        const id = Number(moveCustBtn.getAttribute("data-customer-move"));
        const c = customerByIdRef.current.get(id);
        map.closePopup();
        if (c) onCustomerMoveRequestRef.current?.(c);
        return;
      }
      const editFeatBtn = target.closest("[data-feature-edit]") as HTMLElement | null;
      if (editFeatBtn) {
        const id = Number(editFeatBtn.getAttribute("data-feature-edit"));
        const f = featureByIdRef.current.get(id);
        if (f) onFeatureEditRef.current?.(f);
        return;
      }
      const moveFeatBtn = target.closest("[data-feature-move]") as HTMLElement | null;
      if (moveFeatBtn) {
        const id = Number(moveFeatBtn.getAttribute("data-feature-move"));
        const f = featureByIdRef.current.get(id);
        map.closePopup();
        if (f) onFeatureMoveRequestRef.current?.(f);
        return;
      }
      const delFeatBtn = target.closest("[data-feature-delete]") as HTMLElement | null;
      if (delFeatBtn) {
        const id = Number(delFeatBtn.getAttribute("data-feature-delete"));
        const f = featureByIdRef.current.get(id);
        if (f) onFeatureDeleteRef.current?.(f);
      }
      const cableToggleBtn = target.closest("[data-cable-toggle]") as HTMLElement | null;
      if (cableToggleBtn) {
        const id = Number(cableToggleBtn.getAttribute("data-cable-toggle"));
        const status = cableToggleBtn.getAttribute("data-status") as "connected" | "broken" | null;
        const f = featureByIdRef.current.get(id);
        if (f && status && onCableToggleRef.current) {
          onCableToggleRef.current(f, status);
        }
        return;
      }
    };
    popupPane.addEventListener("click", handlePopupClick);

    // Re-render clusters whenever viewport changes (after animation settles)
    map.on("moveend", renderClusters);
    map.on("zoomend", renderClusters);

    mapRef.current = map;

    const invalidate = () => map.invalidateSize();
    const t1 = setTimeout(invalidate, 0);
    const t2 = setTimeout(invalidate, 250);
    const ro = new ResizeObserver(invalidate);
    ro.observe(containerRef.current);
    window.addEventListener("resize", invalidate);

    const markerMap = markerMapRef.current;
    const featureMarkerMap = featureMarkerMapRef.current;
    const customerById = customerByIdRef.current;
    const featureById = featureByIdRef.current;
    const prevCustomerState = prevCustomerStateRef.current;

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      ro.disconnect();
      window.removeEventListener("resize", invalidate);
      document.removeEventListener("keydown", handleKeyDown);
      popupPane.removeEventListener("click", handlePopupClick);
      map.remove();
      mapRef.current = null;
      clusterLayerRef.current = null;
      clusterBubbleLayerRef.current = null;
      featureLayerRef.current = null;
      drawPreviewRef.current = null;
      scRef.current = null;
      markerMap.clear();
      featureMarkerMap.clear();
      customerById.clear();
      featureById.clear();
      prevCustomerState.clear();
      lastClusterKeyRef.current = "";
    };
  }, [finishDraw, renderDrawPreview, renderClusters]);

  // ── Customer update ───────────────────────────────────────────────────────
  /**
   * Smart diff update:
   * - Updates O(1) lookup map and in-place CSS variables on status flips (zero DOM rebuild)
   * - Refreshes popup HTML ONLY if that marker's popup is currently open
   * - Rebuilds Supercluster index ONLY when IDs/coords or statuses change
   *   (latency-only updates skip Supercluster rebuilds completely!)
   */
  useEffect(() => {
    const map = mapRef.current;
    const layer = clusterLayerRef.current;
    if (!map || !layer) return;

    const prevState = prevCustomerStateRef.current;
    const nextById = new Map<number, MapCustomer>();
    const nextState = new Map<
      number,
      { lat: number; lng: number; status: string; icon: string; popupSig: string }
    >();
    const points: PointFeature<{ customer_id: number; offline: number; warning: number }>[] = [];
    const validCustomers: MapCustomer[] = [];

    let needsClusterRebuild = false;

    for (const c of customers) {
      const lat = Number(c.latitude);
      const lng = Number(c.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;

      const icon = c.icon || "customer";
      const popupSig = `${c.status}|${c.latency_ms ?? ""}|${c.customer_name}|${c.customer_code ?? ""}|${c.ip_address}|${c.vpn_name ?? ""}`;
      nextById.set(c.id, c);
      nextState.set(c.id, { lat, lng, status: c.status, icon, popupSig });

      const prev = prevState.get(c.id);
      if (!prev || prev.lat !== lat || prev.lng !== lng || prev.status !== c.status) {
        needsClusterRebuild = true;
      }

      const existing = markerMapRef.current.get(c.id);
      if (existing) {
        if (draggingCustomerIdRef.current !== c.id && (!prev || prev.lat !== lat || prev.lng !== lng)) {
          existing.setLatLng([lat, lng]);
        }
        let iconRebuilt = false;
        if (!prev || prev.icon !== icon) {
          existing.setIcon(customerMarkerIcon(c));
          iconRebuilt = true;
        } else if (prev.status !== c.status) {
          const newColor = STATUS_COLOR[c.status] ?? "#64748b";
          const box = existing.getElement()?.querySelector(".fm-icon") as HTMLElement | null;
          if (box) {
            box.style.setProperty("--fm-color", newColor);
            const dot = box.querySelector(".fm-icon__status") as HTMLElement | null;
            if (dot) dot.style.background = newColor;
          } else {
            existing.setIcon(customerMarkerIcon(c));
            iconRebuilt = true;
          }
        }
        if (iconRebuilt) {
          const isTarget =
            movingTargetRef.current?.kind === "customer" && movingTargetRef.current.id === c.id;
          syncMarkerMoveState(existing, moveModeRef.current || isTarget, isTarget);
        }
        if (existing.isPopupOpen() && (!prev || prev.popupSig !== popupSig)) {
          existing.setPopupContent(customerPopupHtml(c));
        }
      }

      points.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [lng, lat] },
        properties: {
          customer_id: c.id,
          offline: c.status === "OFFLINE" ? 1 : 0,
          warning: c.status === "WARNING" ? 1 : 0,
        },
      });
      validCustomers.push(c);
    }

    if (prevState.size !== nextState.size) {
      needsClusterRebuild = true;
    } else if (!needsClusterRebuild) {
      for (const id of prevState.keys()) {
        if (!nextState.has(id)) {
          needsClusterRebuild = true;
          break;
        }
      }
    }

    customerByIdRef.current = nextById;
    prevCustomerStateRef.current = nextState;

    if (!needsClusterRebuild && scRef.current) {
      return;
    }

    // Rebuild Supercluster index only when membership, coordinates, or statuses changed
    const sc = new Supercluster<
      { customer_id: number; offline: number; warning: number },
      { offline: number; warning: number }
    >({
      radius: 55,
      maxZoom: 16,
      minPoints: 3,
      map: (props) => ({
        offline: props.offline,
        warning: props.warning,
      }),
      reduce: (acc, props) => {
        acc.offline += props.offline;
        acc.warning += props.warning;
      },
    });
    sc.load(points);
    scRef.current = sc;

    // Remove markers for customers that no longer exist
    for (const [id, marker] of markerMapRef.current) {
      if (!nextState.has(id)) {
        layer.removeLayer(marker);
        markerMapRef.current.delete(id);
      }
    }

    // Auto-fit on first meaningful data load
    if (validCustomers.length && !fittedRef.current) {
      const bounds = L.latLngBounds(
        validCustomers.map((c) => [Number(c.latitude), Number(c.longitude)] as L.LatLngTuple),
      );
      map.fitBounds(bounds, { padding: [30, 30], maxZoom: 14 });
      fittedRef.current = true;
    }

    // Force cluster re-render with new index
    lastClusterKeyRef.current = "";
    requestAnimationFrame(() => renderClusters());
  }, [customers, renderClusters]);

  // ── Feature layer update ──────────────────────────────────────────────────
  /**
   * Features change rarely (user adds/edits them manually).
   * Full rebuild is acceptable here, but only runs when `features` reference changes.
   */
  useEffect(() => {
    const layer = featureLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    featureMarkerMapRef.current.clear();
    const nextFeatureMap = new Map<number, MapFeature>();

    for (const f of features || []) {
      nextFeatureMap.set(f.id, f);
      if (!f.geometry?.type) continue;

      if (isPointFeature(f)) {
        const coords = Array.isArray(f.geometry.coordinates) ? (f.geometry.coordinates as unknown[]) : [];
        const pair = (f.geometry.type === "MultiPoint" ? coords[0] : coords) as unknown;
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const lng = Number(pair[0]);
        const lat = Number(pair[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const isTarget =
          movingTargetRef.current?.kind === "feature" && movingTargetRef.current.id === f.id;
        const draggable = moveModeRef.current || isTarget;
        const marker = L.marker([lat, lng], {
          icon: featureDivIcon(f),
          draggable,
        });
        marker.on("dragstart", () => {
          marker.closePopup();
        });
        marker.on("dragend", () => {
          suppressClicksUntilRef.current = Date.now() + 250;
          const pos = marker.getLatLng();
          const latest = featureByIdRef.current.get(f.id) ?? f;
          onFeatureMoveRef.current?.(latest, { lat: pos.lat, lng: pos.lng });
        });
        marker.bindPopup(() => featurePopupHtml(featureByIdRef.current.get(f.id) ?? f));
        marker.addTo(layer);
        syncMarkerMoveState(marker, draggable, isTarget);
        featureMarkerMapRef.current.set(f.id, marker);
        continue;
      }

      // Detect cable feature: line with properties.type === "cable"
      const props = (f.properties as Record<string, unknown>) || {};
      const isCable = f.feature_type === "line" && props.type === "cable";
      const cableStatus = (props.status as string) || "connected";

      // Cable styling: green solid = connected, red dashed = broken
      let lineStyle: L.PathOptions;
      if (isCable) {
        if (cableStatus === "broken") {
          lineStyle = {
            color: "#ef4444",     // merah
            weight: 3,
            opacity: 0.95,
            dashArray: "8 6",     // putus-putus
            lineCap: "round",
          };
        } else {
          lineStyle = {
            color: "#22c55e",     // hijau
            weight: 2.5,
            opacity: 0.9,
            lineCap: "round",
          };
        }
      } else {
        lineStyle = {
          color: f.color || "#3b82f6",
          weight: 2.5,
          opacity: 0.9,
          fillColor: f.color || "#3b82f6",
          fillOpacity: 0.12,
        };
      }

      const geoLayer = L.geoJSON(f.geometry as unknown as GeoJSON.GeoJsonObject, {
        style: lineStyle,
      });
      geoLayer.eachLayer((l) => {
        l.bindPopup(() => featurePopupHtml(featureByIdRef.current.get(f.id) ?? f));
      });

      // Distance label on line midpoint (only for non-cable lines, cables show status in popup)
      if (!isCable) {
        const length = geometryLengthMeters(f.geometry);
        const mid = lineMidpoint(f.geometry);
        if (length != null && mid) {
          layer.addLayer(
            L.tooltip({ permanent: true, direction: "center", className: "fm-length-label" })
              .setLatLng([mid.lat, mid.lng])
              .setContent(formatDistance(length)),
          );
        }
      }

      geoLayer.addTo(layer);
    }
    featureByIdRef.current = nextFeatureMap;
  }, [features]);

  // ── Draw & move mode switch ───────────────────────────────────────────────

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    drawModeRef.current = drawMode;
    drawVertsRef.current = [];
    onDrawProgressRef.current?.(null);
    removeDrawPreview();

    if (drawMode === "line" || drawMode === "polygon") {
      map.doubleClickZoom?.disable();
    } else {
      map.doubleClickZoom?.enable();
    }

    const container = containerRef.current;
    if (container) {
      container.style.cursor = drawMode || clickToAdd || movingTarget ? "crosshair" : "";
      container.classList.toggle("fm-move-mode", Boolean(moveMode));
    }
  }, [drawMode, clickToAdd, moveMode, movingTarget, removeDrawPreview]);

  useEffect(() => {
    moveModeRef.current = Boolean(moveMode);
    movingTargetRef.current = movingTarget ?? null;

    for (const [id, marker] of markerMapRef.current) {
      const isTarget = movingTarget?.kind === "customer" && movingTarget.id === id;
      syncMarkerMoveState(marker, Boolean(moveMode) || isTarget, isTarget);
    }
    for (const [id, marker] of featureMarkerMapRef.current) {
      const isTarget = movingTarget?.kind === "feature" && movingTarget.id === id;
      syncMarkerMoveState(marker, Boolean(moveMode) || isTarget, isTarget);
    }
  }, [moveMode, movingTarget]);

  // ── Imperative handle ─────────────────────────────────────────────────────

  useImperativeHandle(ref, () => ({
    focusCustomer(c) {
      const map = mapRef.current;
      const lat = Number(c.latitude);
      const lng = Number(c.longitude);
      if (!map || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
      map.flyTo([lat, lng], 16, { duration: 0.8 });
    },
    flyTo(lat, lng, zoom = 14) {
      mapRef.current?.flyTo([lat, lng], zoom, { duration: 0.8 });
    },
    getView() {
      const map = mapRef.current;
      if (!map) return null;
      const c = map.getCenter();
      return { lat: c.lat, lng: c.lng, zoom: map.getZoom() };
    },
    invalidateSize() {
      mapRef.current?.invalidateSize();
    },
    finishDraw() {
      finishDraw();
    },
    revertMarkerPosition(target) {
      if (target.kind === "customer") {
        const marker = markerMapRef.current.get(target.id);
        const c = customerByIdRef.current.get(target.id);
        if (marker && c) {
          const lat = Number(c.latitude);
          const lng = Number(c.longitude);
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            marker.setLatLng([lat, lng]);
          }
        }
        return;
      }
      const marker = featureMarkerMapRef.current.get(target.id);
      const f = featureByIdRef.current.get(target.id);
      if (marker && f?.geometry) {
        const coords = Array.isArray(f.geometry.coordinates)
          ? (f.geometry.coordinates as unknown[])
          : [];
        const pair = (f.geometry.type === "MultiPoint" ? coords[0] : coords) as unknown;
        if (Array.isArray(pair) && pair.length >= 2) {
          const lng = Number(pair[0]);
          const lat = Number(pair[1]);
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            marker.setLatLng([lat, lng]);
          }
        }
      }
    },
  }));

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="absolute inset-0 overflow-hidden">
      <div ref={containerRef} className="h-full w-full" />
      <style jsx global>{`
        /* ── Cluster & icon markers ── */
        .fm-cluster {
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 999px;
          background: #10b981;
          color: #ffffff;
          font-size: 12px;
          font-weight: 700;
          border: 2.5px solid #ffffff;
          box-shadow: 0 4px 12px rgba(15, 23, 42, 0.3);
        }
        .fm-icon-wrap { background: transparent; border: 0; }
        .fm-icon-wrap--draggable .fm-icon {
          cursor: grab;
          box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.35), 0 4px 10px rgba(15, 23, 42, 0.25);
        }
        .fm-icon-wrap--draggable .fm-icon:active { cursor: grabbing; }
        .fm-icon-wrap--moving .fm-icon {
          cursor: grab;
          animation: fm-move-pulse 1.2s ease-in-out infinite;
        }
        @keyframes fm-move-pulse {
          0%, 100% { box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.8), 0 4px 12px rgba(15, 23, 42, 0.3); }
          50% { box-shadow: 0 0 0 8px rgba(245, 158, 11, 0.25), 0 4px 12px rgba(15, 23, 42, 0.3); }
        }
        .leaflet-container { font-family: inherit; background: #eef2f7; }
        .fm-icon {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 30px;
          height: 30px;
          border-radius: 999px;
          background: #ffffff;
          border: 2px solid var(--fm-color, #3b82f6);
          box-shadow: 0 4px 10px rgba(15, 23, 42, 0.25);
        }
        .fm-icon svg { width: 17px; height: 17px; }
        .fm-icon--dot { background: var(--fm-color, #3b82f6); border-color: #ffffff; }
        .fm-icon--dot svg { width: 12px; height: 12px; }
        .fm-icon--customer { position: relative; }
        .fm-icon__status {
          position: absolute;
          right: -2px;
          bottom: -2px;
          width: 10px;
          height: 10px;
          border: 2px solid #ffffff;
          border-radius: 999px;
          box-shadow: 0 1px 3px rgba(15, 23, 42, 0.3);
        }
        /* ── Distance labels ── */
        .fm-length-label,
        .fm-length-live {
          background: rgba(15, 23, 42, 0.88);
          color: #ffffff;
          border: 0;
          border-radius: 999px;
          padding: 2px 8px;
          font-size: 11px;
          font-weight: 600;
          line-height: 1.4;
          box-shadow: 0 2px 8px rgba(15, 23, 42, 0.25);
          white-space: nowrap;
        }
        .fm-length-live { background: rgba(225, 29, 72, 0.92); }
        .fm-length-label::before,
        .fm-length-live::before { display: none; }
        .fm-zoom-low .fm-length-label { display: none; }
        /* ── Street View control ── */
        .fm-sv-btn {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 34px;
          height: 34px;
          background: #ffffff;
          border: 2px solid rgba(0,0,0,0.2);
          border-radius: 4px;
          cursor: pointer;
          color: #374151;
          box-shadow: 0 1px 5px rgba(0,0,0,0.25);
          transition: background 0.15s, color 0.15s;
        }
        .fm-sv-btn:hover { background: #f3f4f6; }
        .fm-sv-btn--active {
          background: #2563eb;
          color: #ffffff;
          border-color: #1d4ed8;
        }
        .fm-sv-btn--active:hover { background: #1d4ed8; }
      `}</style>
    </div>
  );
});
