export type LatLngPoint = { lat: number; lng: number };

type GeometryLike = { type: string; coordinates: unknown } | null | undefined;

const EARTH_RADIUS_M = 6_371_008.8;
const toRadians = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance between two WGS84 points, in meters. */
export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Total length of a polyline in meters. */
export function pathLengthMeters(points: readonly LatLngPoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += haversineMeters(points[i - 1], points[i]);
  }
  return total;
}

/** Human-friendly distance, e.g. "850 m" or "1,24 km". */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return "-";
  if (meters < 1_000) return `${Math.round(meters)} m`;
  const km = meters / 1_000;
  const digits = km < 10 ? 2 : 1;
  return `${km.toLocaleString("id-ID", { minimumFractionDigits: digits, maximumFractionDigits: digits })} km`;
}

function pairToPoint(pair: unknown): LatLngPoint | null {
  if (!Array.isArray(pair) || pair.length < 2) return null;
  const lng = Number(pair[0]);
  const lat = Number(pair[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function lineStringPoints(coords: unknown): LatLngPoint[] {
  if (!Array.isArray(coords)) return [];
  const points: LatLngPoint[] = [];
  for (const pair of coords) {
    const point = pairToPoint(pair);
    if (point) points.push(point);
  }
  return points;
}

/** A representative midpoint for a line, used to anchor the distance label. */
export function lineMidpoint(geometry: GeometryLike): LatLngPoint | null {
  if (!geometry) return null;
  let coords: unknown = geometry.coordinates;
  if (geometry.type === "MultiLineString") {
    if (!Array.isArray(coords) || !Array.isArray(coords[0])) return null;
    coords = coords[0];
  } else if (geometry.type !== "LineString") {
    return null;
  }
  const points = lineStringPoints(coords);
  if (!points.length) return null;
  return points[Math.floor(points.length / 2)];
}

/** Length in meters for LineString / MultiLineString geometries, otherwise null. */
export function geometryLengthMeters(geometry: GeometryLike): number | null {
  if (!geometry) return null;
  if (geometry.type === "LineString") {
    const points = lineStringPoints(geometry.coordinates);
    return points.length >= 2 ? pathLengthMeters(points) : null;
  }
  if (geometry.type === "MultiLineString") {
    if (!Array.isArray(geometry.coordinates)) return null;
    let total = 0;
    let found = false;
    for (const line of geometry.coordinates) {
      const points = lineStringPoints(line);
      if (points.length < 2) continue;
      total += pathLengthMeters(points);
      found = true;
    }
    return found ? total : null;
  }
  return null;
}
