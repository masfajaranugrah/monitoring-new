"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, forwardRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { featureIconSvg } from "@/components/monitoring/feature-icons";
import { formatDistance, geometryLengthMeters, lineMidpoint, pathLengthMeters } from "@/components/monitoring/geo";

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

export type DrawMode = "line" | "polygon" | "point" | "";

export type DrawResult =
  | { type: "point"; latlng: { lat: number; lng: number } }
  | { type: "line" | "polygon"; latlngs: { lat: number; lng: number }[] };

export type DrawProgress = {
  mode: "line" | "polygon";
  points: number;
  lengthMeters: number;
};

export type MapViewHandle = {
  focusCustomer: (c: MapCustomer) => void;
  flyTo: (lat: number, lng: number, zoom?: number) => void;
  getView: () => { lat: number; lng: number; zoom: number } | null;
  invalidateSize: () => void;
  finishDraw: () => void;
};

type Props = {
  customers: MapCustomer[];
  features?: MapFeature[];
  drawMode?: DrawMode;
  onOpenDetail?: (c: MapCustomer) => void;
  onMapClick?: (pt: { lat: number; lng: number }) => void;
  onDrawComplete?: (result: DrawResult) => void;
  onDrawCancel?: () => void;
  onDrawProgress?: (progress: DrawProgress | null) => void;
  onFeatureEdit?: (feature: MapFeature) => void;
  onFeatureDelete?: (feature: MapFeature) => void;
  onCustomerEdit?: (customer: MapCustomer) => void;
  clickToAdd?: boolean;
};

const statusColor: Record<string, string> = {
  ONLINE: "#10b981",
  OFFLINE: "#ef4444",
  WARNING: "#f59e0b",
};

const featureTypeLabel: Record<string, string> = {
  point: "Titik",
  line: "Jalur",
  polygon: "Area",
};

function customerMarkerIcon(customer: MapCustomer) {
  const status = statusColor[customer.status] || "#64748b";
  const icon = customer.icon || "customer";
  const html = `<div class="fm-icon fm-icon--customer" style="--fm-color:${status}">${featureIconSvg(icon)}<span class="fm-icon__status" style="background:${status}"></span></div>`;
  return L.divIcon({ className: "fm-icon-wrap", html, iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -16] });
}

function featureDivIcon(f: MapFeature) {
  const color = f.color || "#3b82f6";
  const isDot = !f.icon || f.icon === "dot";
  const html = `<div class="fm-icon${isDot ? " fm-icon--dot" : ""}" style="--fm-color:${color}">${featureIconSvg(f.icon)}</div>`;
  return L.divIcon({ className: "fm-icon-wrap", html, iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -16] });
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m] || m));
}

function featurePopupHtml(f: MapFeature) {
  const color = escapeHtml(f.color || "#3b82f6");
  const label = featureTypeLabel[f.feature_type] || "Fitur";
  const props =
    f.properties && typeof f.properties === "object" && !Array.isArray(f.properties)
      ? (f.properties as Record<string, unknown>)
      : {};
  const ip = typeof props.ip === "string" ? props.ip.trim() : "";
  const ipRow =
    ip
      ? `<div style="display:flex;align-items:center;gap:6px;font-size:11px;color:#334155;margin-bottom:8px">
          <span style="color:#64748b">IP</span>
          <b style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px">${escapeHtml(ip)}</b>
        </div>`
      : "";
  const length = geometryLengthMeters(f.geometry);
  const lengthRow =
    length != null
      ? `<div style="display:flex;align-items:center;gap:6px;font-size:11px;color:#334155;margin-bottom:8px">
          <span style="color:#64748b">Panjang</span>
          <b style="font-size:12px;color:${color}">${formatDistance(length)}</b>
        </div>`
      : "";
  const desc = f.description
    ? `<div style="font-size:11px;color:#64748b;margin-bottom:8px">${escapeHtml(f.description)}</div>`
    : "";
  return `<div style="font-family:Inter,system-ui,sans-serif;min-width:180px">
      <div style="display:flex;align-items:center;gap:7px;margin-bottom:2px">
        <span style="display:inline-block;width:10px;height:10px;border-radius:999px;background:${color}"></span>
        <b style="font-size:13px">${escapeHtml(f.name || label)}</b>
      </div>
      <div style="font-size:11px;color:#64748b;margin-bottom:${length != null || ip ? "4" : "8"}px">${label}</div>
      ${ipRow}
      ${lengthRow}
      ${desc}
      <div style="display:flex;gap:6px">
        <button data-feature-edit style="font-size:11px;padding:4px 8px;border:1px solid #e5e7eb;border-radius:6px;background:#fff;cursor:pointer">Edit</button>
        <button data-feature-delete style="font-size:11px;padding:4px 8px;border:1px solid #fecaca;border-radius:6px;background:#fff;color:#dc2626;cursor:pointer">Hapus</button>
      </div>
    </div>`;
}

export const MapView = forwardRef<MapViewHandle, Props>(function MapView(
  {
    customers,
    features,
    drawMode = "",
    onOpenDetail,
    onMapClick,
    onDrawComplete,
    onDrawCancel,
    onDrawProgress,
    onFeatureEdit,
    onFeatureDelete,
    onCustomerEdit,
    clickToAdd,
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const featureLayerRef = useRef<L.LayerGroup | null>(null);
  const drawPreviewRef = useRef<L.LayerGroup | null>(null);
  const drawVertsRef = useRef<L.LatLng[]>([]);
  const drawModeRef = useRef<DrawMode>(drawMode);
  const suppressClicksUntilRef = useRef(0);

  const onMapClickRef = useRef(onMapClick);
  const onOpenDetailRef = useRef(onOpenDetail);
  const onDrawCompleteRef = useRef(onDrawComplete);
  const onDrawCancelRef = useRef(onDrawCancel);
  const onDrawProgressRef = useRef(onDrawProgress);
  const onFeatureEditRef = useRef(onFeatureEdit);
  const onFeatureDeleteRef = useRef(onFeatureDelete);
  const onCustomerEditRef = useRef(onCustomerEdit);
  const fittedRef = useRef(false);

  onMapClickRef.current = onMapClick;
  onOpenDetailRef.current = onOpenDetail;
  onDrawCompleteRef.current = onDrawComplete;
  onDrawCancelRef.current = onDrawCancel;
  onDrawProgressRef.current = onDrawProgress;
  onFeatureEditRef.current = onFeatureEdit;
  onFeatureDeleteRef.current = onFeatureDelete;
  onCustomerEditRef.current = onCustomerEdit;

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
        group.addLayer(
          L.polyline(shape, {
            color: "#f43f5e",
            weight: 3,
            opacity: 0.95,
            dashArray: "6 6",
          }),
        );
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
          L.tooltip({
            permanent: true,
            direction: "center",
            className: "fm-length-live",
            offset: [0, -12],
          })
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

    if (mode === "line" && distinct.length >= 2) {
      onDrawCompleteRef.current?.({
        type: "line",
        latlngs: distinct.map((p) => ({ lat: p.lat, lng: p.lng })),
      });
    } else if (mode === "polygon" && distinct.length >= 3) {
      onDrawCompleteRef.current?.({
        type: "polygon",
        latlngs: distinct.map((p) => ({ lat: p.lat, lng: p.lng })),
      });
    } else {
      // Not enough points: stop drawing instead of leaving a half-finished shape.
      onDrawCancelRef.current?.();
    }

    suppressClicksUntilRef.current = Date.now() + 350;
    drawVertsRef.current = [];
    onDrawProgressRef.current?.(null);
    removeDrawPreview();
  }, [removeDrawPreview]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    fittedRef.current = false;
    const map = L.map(containerRef.current, { zoomControl: false }).setView([-6.9, 110.7], 10);
    // Zoom sits bottom-right so the top-left drawing toolbar is never covered.
    L.control.zoom({ position: "bottomright" }).addTo(map);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap",
      maxZoom: 20,
    }).addTo(map);

    // Features sit below customer markers so live status pins stay visible.
    featureLayerRef.current = L.layerGroup().addTo(map);
    markersRef.current = L.layerGroup().addTo(map);

    const handleClick = (e: L.LeafletMouseEvent) => {
      if (Date.now() < suppressClicksUntilRef.current) return;
      const mode = drawModeRef.current;
      if (mode === "point") {
        onDrawCompleteRef.current?.({ type: "point", latlng: { lat: e.latlng.lat, lng: e.latlng.lng } });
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
      onMapClickRef.current?.({ lat: e.latlng.lat, lng: e.latlng.lng });
    };

    const handleDblClick = (e: L.LeafletMouseEvent) => {
      const mode = drawModeRef.current;
      if (mode === "line" || mode === "polygon") {
        e.originalEvent?.preventDefault?.();
        finishDraw();
      }
    };

    const handleContextMenu = (e: L.LeafletMouseEvent) => {
      const mode = drawModeRef.current;
      if (mode === "line" || mode === "polygon") {
        e.originalEvent?.preventDefault?.();
        finishDraw();
      }
    };

    const handleMouseMove = (e: L.LeafletMouseEvent) => {
      const mode = drawModeRef.current;
      if ((mode !== "line" && mode !== "polygon") || !drawVertsRef.current.length) return;
      renderDrawPreview(e.latlng);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && drawModeRef.current) {
        onDrawCancelRef.current?.();
      }
    };

    map.on("click", handleClick);
    map.on("dblclick", handleDblClick);
    map.on("contextmenu", handleContextMenu);
    map.on("mousemove", handleMouseMove);
    document.addEventListener("keydown", handleKeyDown);

    mapRef.current = map;
    const invalidate = () => map.invalidateSize();
    const t1 = setTimeout(invalidate, 0);
    const t2 = setTimeout(invalidate, 250);
    const ro = new ResizeObserver(invalidate);
    ro.observe(containerRef.current);
    window.addEventListener("resize", invalidate);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      ro.disconnect();
      window.removeEventListener("resize", invalidate);
      document.removeEventListener("keydown", handleKeyDown);
      map.remove();
      mapRef.current = null;
      markersRef.current = null;
      featureLayerRef.current = null;
      drawPreviewRef.current = null;
    };
  }, [finishDraw, renderDrawPreview]);

  useEffect(() => {
    const map = mapRef.current;
    const layer = markersRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const bounds: L.LatLngExpression[] = [];
    for (const c of customers) {
      const lat = Number(c.latitude);
      const lng = Number(c.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;
      const m = L.marker([lat, lng], { icon: customerMarkerIcon(c) });
      const latency = c.latency_ms != null ? `${c.latency_ms} ms` : "-";
      m.bindPopup(
        `<div style="font-family:Inter,system-ui,sans-serif;min-width:180px">
          <div style="font-weight:600;font-size:13px;margin-bottom:2px">${escapeHtml(c.customer_name || "-")}</div>
          <div style="font-size:11px;color:#64748b;margin-bottom:6px">${escapeHtml(c.ip_address || "-")}</div>
          <div style="display:flex;gap:8px;font-size:11px;margin-bottom:8px">
            <span>Status: <b style="color:${statusColor[c.status] || "#64748b"}">${escapeHtml(c.status || "-")}</b></span>
            <span>Latency: ${latency}</span>
          </div>
          <div style="display:flex;gap:6px">
            <button data-detail="${c.id}" style="font-size:11px;padding:4px 8px;border:1px solid #e5e7eb;border-radius:6px;background:#fff;cursor:pointer">Detail</button>
            <button data-customer-edit="${c.id}" style="font-size:11px;padding:4px 8px;border:1px solid #bfdbfe;border-radius:6px;background:#eff6ff;color:#1d4ed8;cursor:pointer">Edit</button>
          </div>
        </div>`,
      );
      m.on("popupopen", () => {
        const el = m.getPopup()?.getElement();
        const btn = el?.querySelector(`[data-detail="${c.id}"]`) as HTMLButtonElement | null;
        if (btn) btn.onclick = () => onOpenDetailRef.current?.(c);
        const editBtn = el?.querySelector(`[data-customer-edit="${c.id}"]`) as HTMLButtonElement | null;
        if (editBtn) editBtn.onclick = () => onCustomerEditRef.current?.(c);
      });
      m.addTo(layer);
      bounds.push([lat, lng]);
    }
    if (bounds.length && !fittedRef.current) {
      map.fitBounds(L.latLngBounds(bounds as L.LatLngTuple[]), { padding: [30, 30], maxZoom: 14 });
      fittedRef.current = true;
    }
  }, [customers]);

  useEffect(() => {
    const layer = featureLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const bindActions = (el: HTMLElement | null | undefined, feature: MapFeature) => {
      if (!el) return;
      const editBtn = el.querySelector("[data-feature-edit]") as HTMLButtonElement | null;
      if (editBtn) editBtn.onclick = () => onFeatureEditRef.current?.(feature);
      const delBtn = el.querySelector("[data-feature-delete]") as HTMLButtonElement | null;
      if (delBtn) delBtn.onclick = () => onFeatureDeleteRef.current?.(feature);
    };

    for (const f of features || []) {
      if (!f.geometry || !f.geometry.type) continue;

      const isPoint =
        f.feature_type === "point" || f.geometry.type === "Point" || f.geometry.type === "MultiPoint";
      if (isPoint) {
        const coords = Array.isArray(f.geometry.coordinates) ? (f.geometry.coordinates as unknown[]) : [];
        const pair = (f.geometry.type === "MultiPoint" ? coords[0] : coords) as unknown;
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const lng = Number(pair[0]);
        const lat = Number(pair[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const marker = L.marker([lat, lng], { icon: featureDivIcon(f) });
        marker.bindPopup(featurePopupHtml(f));
        marker.on("popupopen", () => bindActions(marker.getPopup()?.getElement(), f));
        marker.addTo(layer);
        continue;
      }

      const geoLayer = L.geoJSON(f.geometry as unknown as GeoJSON.GeoJsonObject, {
        style: {
          color: f.color || "#3b82f6",
          weight: 2.5,
          opacity: 0.9,
          fillColor: f.color || "#3b82f6",
          fillOpacity: 0.12,
        },
      });
      geoLayer.eachLayer((l) => {
        l.bindPopup(featurePopupHtml(f));
        l.on("popupopen", () => bindActions(l.getPopup()?.getElement(), f));
      });

      // Show the route distance directly on the map, not only inside the popup.
      const length = geometryLengthMeters(f.geometry);
      const mid = lineMidpoint(f.geometry);
      if (length != null && mid) {
        layer.addLayer(
          L.tooltip({
            permanent: true,
            direction: "center",
            className: "fm-length-label",
          })
            .setLatLng([mid.lat, mid.lng])
            .setContent(formatDistance(length)),
        );
      }

      geoLayer.addTo(layer);
    }
  }, [features]);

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
    if (container) container.style.cursor = drawMode || clickToAdd ? "crosshair" : "";
  }, [drawMode, clickToAdd, removeDrawPreview]);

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
  }));

  return (
    <div className="absolute inset-0 overflow-hidden">
      <div ref={containerRef} className="h-full w-full" />
      <style jsx global>{`
        .fm-icon-wrap { background: transparent; border: 0; }
        .leaflet-container { font-family: inherit; background: #eef2f7; }
        .fm-icon {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 34px;
          height: 34px;
          border-radius: 999px;
          background: #ffffff;
          border: 2px solid var(--fm-color, #3b82f6);
          box-shadow: 0 6px 14px rgba(15, 23, 42, 0.28);
        }
        .fm-icon svg { width: 20px; height: 20px; }
        .fm-icon--dot { background: var(--fm-color, #3b82f6); border-color: #ffffff; }
        .fm-icon--dot svg { width: 14px; height: 14px; }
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
      `}</style>
    </div>
  );
});
