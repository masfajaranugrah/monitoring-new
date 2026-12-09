"use client";

import { useEffect, useRef, useCallback, useImperativeHandle, forwardRef, useMemo } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { GeoJSONGeometry } from "@/components/monitoring/map-view";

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

export type MapFeature = {
  id: number;
  name: string;
  feature_type: "point" | "line" | "polygon" | string;
  icon: string;
  color: string;
  description?: string;
  geometry: GeoJSONGeometry | null;
  properties?: Record<string, unknown>;
};

export type MapViewHandle = {
  fitBounds: (customers: MapCustomer[]) => void;
  setDrawMode: (mode: "point" | "line" | "polygon" | "") => void;
  finishDraw: () => void;
  cancelDraw: () => void;
};

type BBox = [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]

const CLUSTER_SOURCE_ID = "customers-cluster";
const CUSTOMER_SOURCE_ID = "customers-unclustered";
const FEATURE_SOURCE_ID = "map-features";
const DRAW_SOURCE_ID = "draw-temp";

const STATUS_COLORS: Record<string, string> = {
  ONLINE: "#22c55e",
  OFFLINE: "#ef4444",
  WARNING: "#f59e0b",
};

const ICON_MAP: Record<string, string> = {
  dot: "circle",
  customer: "user",
  wifi: "wifi",
  jb: "database",
  router: "server",
};

export const MapLibreView = forwardRef<MapViewHandle, {
  customers: MapCustomer[];
  features: MapFeature[];
  drawMode: "point" | "line" | "polygon" | "";
  onOpenDetail?: (customer: MapCustomer) => void;
  onDrawComplete?: (result: { type: "point" | "line" | "polygon"; latlng: { lat: number; lng: number } | { lat: number; lng: number }[] }) => void;
  onDrawCancel?: () => void;
  onFeatureEdit?: (feature: MapFeature) => void;
  onFeatureDelete?: (feature: MapFeature) => void;
  onCustomerEdit?: (customer: MapCustomer) => void;
}>((props, ref) => {
  const { customers, features, drawMode, onOpenDetail, onDrawComplete, onDrawCancel, onFeatureEdit, onFeatureDelete, onCustomerEdit } = props;
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const drawModeRef = useRef(drawMode);
  const customerSourceRef = useRef<maplibregl.GeoJSONSource | null>(null);
  const featureSourceRef = useRef<maplibregl.GeoJSONSource | null>(null);
  const drawSourceRef = useRef<maplibregl.GeoJSONSource | null>(null);
  const drawPointsRef = useRef<Array<{ lng: number; lat: number }>>([]);
  const drawTypeRef = useRef<"point" | "line" | "polygon">("point");
  const isDrawingRef = useRef(false);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const clusterClickZoomRef = useRef(false);

  drawModeRef.current = drawMode;

  // Initialize map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    // Set MapLibre token (using free Stadia Maps or OpenMapTiles)
    // For production, use your own tile server or a provider token
    maplibregl.config.API_URL = "https://api.maptiler.com/maps/";

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: "https://api.maptiler.com/maps/streets-v2/style.json?key=YOUR_MAPTILER_KEY", // Replace with your key or use OSM style
      center: [106.8456, -6.2088], // Jakarta default
      zoom: 10,
      attributionControl: true,
      preserveDrawingBuffer: true,
      antialias: true,
    });

    mapRef.current = map;

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");
    map.addControl(new maplibregl.FullscreenControl(), "top-right");

    map.on("load", () => {
      setupSourcesAndLayers(map);
      updateCustomerData(customers);
      updateFeatureData(features);
    });

    // Draw interaction
    let clickTimeout: ReturnType<typeof setTimeout>;
    map.on("click", (e) => {
      if (drawModeRef.current === "point" && !clusterClickZoomRef.current) {
        handlePointClick(e.lngLat.lng, e.lngLat.lat);
      } else if (["line", "polygon"].includes(drawModeRef.current)) {
        handleLinePolygonClick(e.lngLat.lng, e.lngLat.lat);
      }
    });

    map.on("dblclick", (e) => {
      if (drawModeRef.current === "polygon" && drawPointsRef.current.length >= 3) {
        finishPolygonDraw();
      }
    });

    map.on("mousemove", (e) => {
      if (["line", "polygon"].includes(drawModeRef.current) && drawPointsRef.current.length > 0) {
        updateDrawPreview(e.lngLat.lng, e.lngLat.lat);
      }
    });

    // Cluster click - zoom in
    map.on("click", `${CLUSTER_SOURCE_ID}-circles`, (e) => {
      clusterClickZoomRef.current = true;
      const features = map.queryRenderedFeatures(e.point, { layers: [`${CLUSTER_SOURCE_ID}-circles`] });
      if (features.length > 0 && features[0].properties?.cluster_id) {
        const clusterId = features[0].properties.cluster_id;
        if (customerSourceRef.current) {
          customerSourceRef.current.getClusterExpansionZoom(clusterId, (err, zoom) => {
            if (!err && zoom !== undefined) {
              map.easeTo({ center: e.lngLat, zoom: zoom + 1 });
            }
          });
        }
      }
      setTimeout(() => { clusterClickZoomRef.current = false; }, 100);
    });

    // Customer marker click
    map.on("click", `${CUSTOMER_SOURCE_ID}-points`, (e) => {
      const feature = e.features?.[0];
      if (feature?.properties?.customer_id && onOpenDetail) {
        const customer = customers.find(c => c.id === feature.properties.customer_id);
        if (customer) onOpenDetail(customer);
      }
    });

    // Feature click
    map.on("click", `${FEATURE_SOURCE_ID}-points`, (e) => {
      const feature = e.features?.[0];
      if (feature?.properties?.feature_id && onFeatureEdit) {
        const f = features.find(f => f.id === feature.properties.feature_id);
        if (f) onFeatureEdit(f);
      }
    });
    map.on("click", `${FEATURE_SOURCE_ID}-lines`, (e) => {
      const feature = e.features?.[0];
      if (feature?.properties?.feature_id && onFeatureEdit) {
        const f = features.find(f => f.id === feature.properties.feature_id);
        if (f) onFeatureEdit(f);
      }
    });
    map.on("click", `${FEATURE_SOURCE_ID}-polygons`, (e) => {
      const feature = e.features?.[0];
      if (feature?.properties?.feature_id && onFeatureEdit) {
        const f = features.find(f => f.id === feature.properties.feature_id);
        if (f) onFeatureEdit(f);
      }
    });

    // Right-click context menu for features
    map.on("contextmenu", `${FEATURE_SOURCE_ID}-points`, (e) => {
      e.preventDefault();
      const feature = e.features?.[0];
      if (feature?.properties?.feature_id && onFeatureDelete) {
        const f = features.find(f => f.id === feature.properties.feature_id);
        if (f && confirm(`Hapus fitur peta "${f.name}"?`)) onFeatureDelete(f);
      }
    });
    map.on("contextmenu", `${FEATURE_SOURCE_ID}-lines`, (e) => {
      e.preventDefault();
      const feature = e.features?.[0];
      if (feature?.properties?.feature_id && onFeatureDelete) {
        const f = features.find(f => f.id === feature.properties.feature_id);
        if (f && confirm(`Hapus fitur peta "${f.name}"?`)) onFeatureDelete(f);
      }
    });
    map.on("contextmenu", `${FEATURE_SOURCE_ID}-polygons`, (e) => {
      e.preventDefault();
      const feature = e.features?.[0];
      if (feature?.properties?.feature_id && onFeatureDelete) {
        const f = features.find(f => f.id === feature.properties.feature_id);
        if (f && confirm(`Hapus fitur peta "${f.name}"?`)) onFeatureDelete(f);
      }
    });

    // Customer context menu
    map.on("contextmenu", `${CUSTOMER_SOURCE_ID}-points`, (e) => {
      e.preventDefault();
      const feature = e.features?.[0];
      if (feature?.properties?.customer_id && onCustomerEdit) {
        const customer = customers.find(c => c.id === feature.properties.customer_id);
        if (customer) onCustomerEdit(customer);
      }
    });

    // Cursor styles
    map.on("mouseenter", `${CLUSTER_SOURCE_ID}-circles`, () => map.getCanvas().style.cursor = "pointer");
    map.on("mouseleave", `${CLUSTER_SOURCE_ID}-circles`, () => map.getCanvas().style.cursor = "");
    map.on("mouseenter", `${CUSTOMER_SOURCE_ID}-points`, () => map.getCanvas().style.cursor = "pointer");
    map.on("mouseleave", `${CUSTOMER_SOURCE_ID}-points`, () => map.getCanvas().style.cursor = "");
    map.on("mouseenter", `${FEATURE_SOURCE_ID}-points`, () => map.getCanvas().style.cursor = "pointer");
    map.on("mouseleave", `${FEATURE_SOURCE_ID}-points`, () => map.getCanvas().style.cursor = "");
    map.on("mouseenter", `${FEATURE_SOURCE_ID}-lines`, () => map.getCanvas().style.cursor = "pointer");
    map.on("mouseleave", `${FEATURE_SOURCE_ID}-lines`, () => map.getCanvas().style.cursor = "");
    map.on("mouseenter", `${FEATURE_SOURCE_ID}-polygons`, () => map.getCanvas().style.cursor = "pointer");
    map.on("mouseleave", `${FEATURE_SOURCE_ID}-polygons`, () => map.getCanvas().style.cursor = "");

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Setup sources and layers
  const setupSourcesAndLayers = useCallback((map: maplibregl.Map) => {
    // Customer cluster source (uses Supercluster via MapLibre built-in clustering)
    map.addSource(CLUSTER_SOURCE_ID, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      cluster: true,
      clusterMaxZoom: 14,
      clusterRadius: 50,
      clusterProperties: {
        count: ["+", ["get", "point_count"], 0],
        status: ["case",
          [">=", ["get", "status_online"], 1], "ONLINE",
          [">=", ["get", "status_offline"], 1], "OFFLINE",
          "WARNING"
        ],
      },
    });

    // Unclustered customer points
    map.addSource(CUSTOMER_SOURCE_ID, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });

    // Map features source
    map.addSource(FEATURE_SOURCE_ID, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });

    // Draw temporary source
    map.addSource(DRAW_SOURCE_ID, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });

    // Cluster circles layer
    map.addLayer({
      id: `${CLUSTER_SOURCE_ID}-circles`,
      type: "circle",
      source: CLUSTER_SOURCE_ID,
      filter: ["has", "point_count"],
      paint: {
        "circle-radius": [
          "step",
          ["get", "point_count"],
          20,
          10, 30,
          100, 40,
        ],
        "circle-color": [
          "step",
          ["get", "point_count"],
          "#3b82f6",
          10, "#f59e0b",
          100, "#ef4444",
        ],
        "circle-stroke-width": 2,
        "circle-stroke-color": "#ffffff",
        "circle-opacity": 0.8,
      },
    });

    // Cluster count labels
    map.addLayer({
      id: `${CLUSTER_SOURCE_ID}-labels`,
      type: "symbol",
      source: CLUSTER_SOURCE_ID,
      filter: ["has", "point_count"],
      layout: {
        "text-field": "{point_count_abbreviated}",
        "text-font": ["Open Sans Semibold", "Arial Unicode MS Bold"],
        "text-size": 12,
      },
      paint: {
        "text-color": "#ffffff",
        "text-halo-color": "#000000",
        "text-halo-width": 1,
      },
    });

    // Customer points (unclustered)
    map.addLayer({
      id: `${CUSTOMER_SOURCE_ID}-points`,
      type: "circle",
      source: CUSTOMER_SOURCE_ID,
      filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-radius": 8,
        "circle-color": [
          "match",
          ["get", "status"],
          "ONLINE", "#22c55e",
          "OFFLINE", "#ef4444",
          "WARNING", "#f59e0b",
          "#6b7280",
        ],
        "circle-stroke-width": 2,
        "circle-stroke-color": "#ffffff",
        "circle-opacity": 0.95,
      },
    });

    // Customer labels
    map.addLayer({
      id: `${CUSTOMER_SOURCE_ID}-labels`,
      type: "symbol",
      source: CUSTOMER_SOURCE_ID,
      filter: ["!", ["has", "point_count"]],
      layout: {
        "text-field": "{customer_name}",
        "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
        "text-size": 10,
        "text-offset": [0, 1.2],
        "text-anchor": "top",
        "text-allow-overlap": true,
      },
      paint: {
        "text-color": "#1f2937",
        "text-halo-color": "#ffffff",
        "text-halo-width": 2,
      },
      minzoom: 12,
    });

    // Feature points
    map.addLayer({
      id: `${FEATURE_SOURCE_ID}-points`,
      type: "circle",
      source: FEATURE_SOURCE_ID,
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": 8,
        "circle-color": ["get", "color"],
        "circle-stroke-width": 2,
        "circle-stroke-color": "#ffffff",
        "circle-opacity": 0.9,
      },
    });

    // Feature lines
    map.addLayer({
      id: `${FEATURE_SOURCE_ID}-lines`,
      type: "line",
      source: FEATURE_SOURCE_ID,
      filter: ["==", ["geometry-type"], "LineString"],
      paint: {
        "line-color": ["get", "color"],
        "line-width": 3,
        "line-opacity": 0.8,
      },
    });

    // Feature polygons
    map.addLayer({
      id: `${FEATURE_SOURCE_ID}-polygons`,
      type: "fill",
      source: FEATURE_SOURCE_ID,
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: {
        "fill-color": ["get", "color"],
        "fill-opacity": 0.2,
      },
    });

    // Feature polygon outlines
    map.addLayer({
      id: `${FEATURE_SOURCE_ID}-polygon-outlines`,
      type: "line",
      source: FEATURE_SOURCE_ID,
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: {
        "line-color": ["get", "color"],
        "line-width": 2,
        "line-opacity": 0.8,
      },
    });

    // Feature labels
    map.addLayer({
      id: `${FEATURE_SOURCE_ID}-labels`,
      type: "symbol",
      source: FEATURE_SOURCE_ID,
      layout: {
        "text-field": "{name}",
        "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
        "text-size": 11,
        "text-offset": [0, 1.2],
        "text-anchor": "top",
        "text-allow-overlap": true,
      },
      paint: {
        "text-color": "#1f2937",
        "text-halo-color": "#ffffff",
        "text-halo-width": 2,
      },
      minzoom: 11,
    });

    // Draw temporary layers
    map.addLayer({
      id: `${DRAW_SOURCE_ID}-points`,
      type: "circle",
      source: DRAW_SOURCE_ID,
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": 10,
        "circle-color": "#3b82f6",
        "circle-stroke-width": 3,
        "circle-stroke-color": "#ffffff",
      },
    });

    map.addLayer({
      id: `${DRAW_SOURCE_ID}-line`,
      type: "line",
      source: DRAW_SOURCE_ID,
      filter: ["==", ["geometry-type"], "LineString"],
      paint: {
        "line-color": "#3b82f6",
        "line-width": 3,
        "line-dasharray": [5, 5],
      },
    });

    map.addLayer({
      id: `${DRAW_SOURCE_ID}-polygon`,
      type: "fill",
      source: DRAW_SOURCE_ID,
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: {
        "fill-color": "#3b82f6",
        "fill-opacity": 0.15,
      },
    });

    map.addLayer({
      id: `${DRAW_SOURCE_ID}-polygon-outline`,
      type: "line",
      source: DRAW_SOURCE_ID,
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: {
        "line-color": "#3b82f6",
        "line-width": 3,
        "line-dasharray": [5, 5],
      },
    });

    // Store source references
    customerSourceRef.current = map.getSource(CLUSTER_SOURCE_ID) as maplibregl.GeoJSONSource;
    featureSourceRef.current = map.getSource(FEATURE_SOURCE_ID) as maplibregl.GeoJSONSource;
    drawSourceRef.current = map.getSource(DRAW_SOURCE_ID) as maplibregl.GeoJSONSource;
  }, []);

  // Update customer data - uses setData (no React re-render)
  const updateCustomerData = useCallback((customerList: MapCustomer[]) => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    const features = customerList
      .filter(c => c.latitude != null && c.longitude != null)
      .map(c => ({
        type: "Feature" as const,
        geometry: {
          type: "Point" as const,
          coordinates: [c.longitude!, c.latitude!],
        },
        properties: {
          customer_id: c.id,
          customer_code: c.customer_code || "",
          customer_name: c.customer_name,
          ip_address: c.ip_address,
          status: c.status,
          vpn_name: c.vpn_name || "",
          latency_ms: c.latency_ms,
          last_check: c.last_check,
          // For cluster aggregation
          status_online: c.status === "ONLINE" ? 1 : 0,
          status_offline: c.status === "OFFLINE" ? 1 : 0,
          status_warning: c.status === "WARNING" ? 1 : 0,
        },
      }));

    const geojson = { type: "FeatureCollection" as const, features };

    // Update cluster source (triggers re-clustering)
    if (customerSourceRef.current) {
      customerSourceRef.current.setData(geojson);
    }

    // Also update unclustered source for high zoom
    const unclusteredSource = map.getSource(CUSTOMER_SOURCE_ID) as maplibregl.GeoJSONSource;
    if (unclusteredSource) {
      unclusteredSource.setData(geojson);
    }
  }, []);

  // Update feature data
  const updateFeatureData = useCallback((featureList: MapFeature[]) => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    const features = featureList
      .filter(f => f.geometry && f.geometry.coordinates)
      .map(f => ({
        type: "Feature" as const,
        geometry: f.geometry as GeoJSON.Geometry,
        properties: {
          feature_id: f.id,
          name: f.name,
          feature_type: f.feature_type,
          icon: f.icon,
          color: f.color,
          description: f.description || "",
        },
      }));

    const geojson = { type: "FeatureCollection" as const, features };

    if (featureSourceRef.current) {
      featureSourceRef.current.setData(geojson);
    }
  }, []);

  // Update when props change (direct setData, no React state)
  useEffect(() => {
    updateCustomerData(customers);
  }, [customers, updateCustomerData]);

  useEffect(() => {
    updateFeatureData(features);
  }, [features, updateFeatureData]);

  // Drawing handlers
  const handlePointClick = useCallback((lng: number, lat: number) => {
    if (!onDrawComplete) return;
    onDrawComplete({ type: "point", latlng: { lat, lng } });
  }, [onDrawComplete]);

  const handleLinePolygonClick = useCallback((lng: number, lat: number) => {
    drawPointsRef.current.push({ lng, lat });
    updateDrawPreview(lng, lat);
  }, []);

  const updateDrawPreview = useCallback((lng: number, lat: number) => {
    const source = drawSourceRef.current;
    if (!source) return;

    const points = drawPointsRef.current;
    if (points.length === 0) return;

    let geometry: GeoJSON.Geometry;
    if (points.length === 1 && drawModeRef.current === "point") {
      geometry = { type: "Point", coordinates: [points[0].lng, points[0].lat] };
    } else if (drawModeRef.current === "line") {
      const coords = [...points.map(p => [p.lng, p.lat]), [lng, lat]];
      geometry = { type: "LineString", coordinates: coords };
    } else if (drawModeRef.current === "polygon") {
      const coords = [...points.map(p => [p.lng, p.lat]), [lng, lat]];
      geometry = { type: "LineString", coordinates: coords }; // Preview as line
    } else {
      return;
    }

    source.setData({ type: "FeatureCollection", features: [{ type: "Feature", geometry, properties: {} }] });
  }, []);

  const finishPolygonDraw = useCallback(() => {
    if (!onDrawComplete || drawPointsRef.current.length < 3) return;
    const coords = drawPointsRef.current.map(p => [p.lng, p.lat]);
    coords.push(coords[0]); // Close ring
    onDrawComplete({ type: "polygon", latlngs: drawPointsRef.current });
    cancelDraw();
  }, [onDrawComplete]);

  const cancelDraw = useCallback(() => {
    drawPointsRef.current = [];
    drawSourceRef.current?.setData({ type: "FeatureCollection", features: [] });
    if (onDrawCancel) onDrawCancel();
  }, [onDrawCancel]);

  // Imperial handle
  useImperativeHandle(ref, () => ({
    fitBounds: (customerList: MapCustomer[]) => {
      const map = mapRef.current;
      if (!map) return;
      const coords = customerList
        .filter(c => c.latitude != null && c.longitude != null)
        .map(c => [c.longitude!, c.latitude!] as [number, number]);
      if (coords.length === 0) return;
      const bounds = new maplibregl.LngLatBounds(coords[0], coords[0]);
      coords.forEach(c => bounds.extend(c));
      map.fitBounds(bounds, { padding: 50, maxZoom: 15 });
    },
    setDrawMode: (mode: "point" | "line" | "polygon" | "") => {
      drawModeRef.current = mode;
      if (mode === "") cancelDraw();
    },
    finishDraw: finishPolygonDraw,
    cancelDraw,
  }));

  return (
    <div
      ref={mapContainerRef}
      className="w-full h-full"
      style={{ width: "100%", height: "100%" }}
    />
  );
});

MapLibreView.displayName = "MapLibreView";