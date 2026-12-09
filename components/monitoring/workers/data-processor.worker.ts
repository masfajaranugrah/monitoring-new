// Web Worker for offloading data processing from main thread
// Handles: customer status updates, feature parsing, clustering prep, filtering

import * as msgpackr from "msgpackr";

type WorkerMessage =
  | { type: "INIT"; payload: { customers: MapCustomer[]; features: MapFeature[] } }
  | { type: "UPDATE_CUSTOMERS"; payload: MapCustomer[] }
  | { type: "UPDATE_FEATURES"; payload: MapFeature[] }
  | { type: "DELTA_UPDATE"; payload: CustomerDelta[] }
  | { type: "FILTER"; payload: { query: string; statusFilter: string; vpnFilter: string } }
  | { type: "GET_VISIBLE"; payload: { bbox: [number, number, number, number]; zoom: number } }
  | { type: "CLUSTER"; payload: { points: MapCustomer[]; zoom: number } };

type WorkerResponse =
  | { type: "READY" }
  | { type: "CUSTOMERS_RESULT"; payload: MapCustomer[] }
  | { type: "FEATURES_RESULT"; payload: MapFeature[] }
  | { type: "FILTERED_RESULT"; payload: MapCustomer[] }
  | { type: "VISIBLE_RESULT"; payload: MapCustomer[] }
  | { type: "CLUSTER_RESULT"; payload: ClusterResult }
  | { type: "ERROR"; payload: string };

interface MapCustomer {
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
}

interface MapFeature {
  id: number;
  name: string;
  feature_type: "point" | "line" | "polygon" | string;
  icon: string;
  color: string;
  description?: string;
  geometry: GeoJSON.Geometry | null;
  properties?: Record<string, unknown>;
}

interface CustomerDelta {
  id: number;
  status?: string;
  latency_ms?: number | null;
  last_check?: string | null;
}

interface ClusterResult {
  clusters: Array<{
    x: number;
    y: number;
    point_count: number;
    status_online: number;
    status_offline: number;
    status_warning: number;
  }>;
  unclustered: MapCustomer[];
}

// Simple Supercluster implementation for worker
class SimpleSupercluster {
  private points: MapCustomer[] = [];
  private maxZoom = 16;
  private radius = 60;

  load(points: MapCustomer[]) {
    this.points = points.filter(p => p.latitude != null && p.longitude != null);
  }

  getClusters(bbox: [number, number, number, number], zoom: number) {
    if (zoom >= this.maxZoom) {
      return { clusters: [], unclustered: this.getPointsInBBox(bbox) };
    }

    const [minLng, minLat, maxLng, maxLat] = bbox;
    const pointsInBBox = this.points.filter(p =>
      p.longitude! >= minLng && p.longitude! <= maxLng &&
      p.latitude! >= minLat && p.latitude! <= maxLat
    );

    if (pointsInBBox.length === 0) return { clusters: [], unclustered: [] };

    // Simple grid-based clustering
    const cellSize = this.radius / Math.pow(2, zoom - 10) * 0.0001; // rough degrees per pixel
    const clusters = new Map<string, MapCustomer[]>();

    for (const p of pointsInBBox) {
      const cellX = Math.floor(p.longitude! / cellSize);
      const cellY = Math.floor(p.latitude! / cellSize);
      const key = `${cellX},${cellY}`;
      if (!clusters.has(key)) clusters.set(key, []);
      clusters.get(key)!.push(p);
    }

    const result: ClusterResult["clusters"] = [];
    const unclustered: MapCustomer[] = [];

    for (const [, pts] of clusters) {
      if (pts.length === 1) {
        unclustered.push(pts[0]);
      } else {
        const avgLng = pts.reduce((s, p) => s + p.longitude!, 0) / pts.length;
        const avgLat = pts.reduce((s, p) => s + p.latitude!, 0) / pts.length;
        const online = pts.filter(p => p.status === "ONLINE").length;
        const offline = pts.filter(p => p.status === "OFFLINE").length;
        const warning = pts.filter(p => p.status === "WARNING").length;
        result.push({
          x: avgLng,
          y: avgLat,
          point_count: pts.length,
          status_online: online,
          status_offline: offline,
          status_warning: warning,
        });
      }
    }

    return { clusters: result, unclustered };
  }

  private getPointsInBBox(bbox: [number, number, number, number]) {
    const [minLng, minLat, maxLng, maxLat] = bbox;
    return this.points.filter(p =>
      p.longitude! >= minLng && p.longitude! <= maxLng &&
      p.latitude! >= minLat && p.latitude! <= maxLat
    );
  }
}

const supercluster = new SimpleSupercluster();
let customers: MapCustomer[] = [];
let features: MapFeature[] = [];

// MessagePack encoder/decoder for binary protocol
const encoder = new msgpackr.Encoder();
const decoder = new msgpackr.Decoder();

// Handle messages from main thread
self.onmessage = (e: MessageEvent) => {
  const data = e.data instanceof ArrayBuffer ? decoder.decode(new Uint8Array(e.data)) : e.data;
  const msg = data as WorkerMessage;

  try {
    switch (msg.type) {
      case "INIT": {
        customers = msg.payload.customers;
        features = msg.payload.features;
        supercluster.load(customers);
        postMessage({ type: "READY" });
        break;
      }

      case "UPDATE_CUSTOMERS": {
        // Merge updates efficiently
        const updateMap = new Map(msg.payload.map(c => [c.id, c]));
        customers = customers.map(c => updateMap.get(c.id) || c);
        // Add new customers
        for (const c of msg.payload) {
          if (!customers.find(ex => ex.id === c.id)) {
            customers.push(c);
          }
        }
        supercluster.load(customers);
        postMessage({ type: "CUSTOMERS_RESULT", payload: customers });
        break;
      }

      case "UPDATE_FEATURES": {
        features = msg.payload;
        postMessage({ type: "FEATURES_RESULT", payload: features });
        break;
      }

      case "DELTA_UPDATE": {
        // Apply delta updates (from WebSocket/SSE)
        const deltaMap = new Map(msg.payload.map(d => [d.id, d]));
        let changed = false;
        customers = customers.map(c => {
          const delta = deltaMap.get(c.id);
          if (delta) {
            changed = true;
            return { ...c, ...delta };
          }
          return c;
        });
        if (changed) {
          supercluster.load(customers);
        }
        postMessage({ type: "CUSTOMERS_RESULT", payload: customers });
        break;
      }

      case "FILTER": {
        const { query, statusFilter, vpnFilter } = msg.payload;
        const q = query.toLowerCase().trim();
        const filtered = customers.filter(c => {
          if (statusFilter !== "ALL" && c.status !== statusFilter) return false;
          if (vpnFilter !== "ALL" && (c.vpn_name || "") !== vpnFilter) return false;
          if (!q) return true;
          return (
            c.customer_name.toLowerCase().includes(q) ||
            c.customer_code?.toLowerCase().includes(q) ||
            c.ip_address.includes(q)
          );
        });
        postMessage({ type: "FILTERED_RESULT", payload: filtered });
        break;
      }

      case "GET_VISIBLE": {
        const { bbox, zoom } = msg.payload;
        const result = supercluster.getClusters(bbox, zoom);
        postMessage({ type: "VISIBLE_RESULT", payload: result.unclustered });
        break;
      }

      case "CLUSTER": {
        const result = supercluster.getClusters(
          [-180, -90, 180, 90], // world bbox
          msg.payload.zoom
        );
        postMessage({ type: "CLUSTER_RESULT", payload: result });
        break;
      }
    }
  } catch (err) {
    postMessage({ type: "ERROR", payload: String(err) });
  }
};

// Export types for TypeScript
export type { MapCustomer, MapFeature, CustomerDelta, ClusterResult };