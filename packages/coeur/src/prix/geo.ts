export interface Point {
  /** Latitude en degrés (Brazzaville : environ -4,3 ; Pointe-Noire : environ -4,8). */
  lat: number;
  /** Longitude en degrés. */
  lon: number;
}

const RAYON_TERRE_KM = 6371;
const enRadians = (degres: number) => (degres * Math.PI) / 180;

/** Distance à vol d'oiseau entre deux points, en km (formule de haversine). */
export function haversineKm(a: Point, b: Point): number {
  const dLat = enRadians(b.lat - a.lat);
  const dLon = enRadians(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(enRadians(a.lat)) * Math.cos(enRadians(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * RAYON_TERRE_KM * Math.asin(Math.sqrt(h));
}

export function pointValide(p: Point): boolean {
  return Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
}
