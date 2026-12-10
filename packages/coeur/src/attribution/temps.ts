import type { ParametresAttribution } from "./parametres";

export interface MesuresTemps {
  /** Distance du livreur au départ, `null` si on ne connaît pas sa position. */
  approcheKm: number | null;
  /** Distance estimée de la course. */
  distanceKm: number;
  /** Courses livrées sur ce couple (zone de départ, zone d'arrivée) pendant les 30 derniers jours. */
  trajetNb: number;
  trajetMedianeMin: number | null;
}

/**
 * Section 7.4 : `temps estimé = temps d'approche + temps de trajet + 3 min de retrait`.
 * Le temps de trajet est la médiane des 30 derniers jours sur le même couple de zones, ou, avec moins de
 * 10 courses sur ce couple, `distance / 18 km/h`.
 */
export function tempsEstimeMin(m: MesuresTemps, p: ParametresAttribution): number {
  const approche = ((m.approcheKm ?? 0) / p.vitesseMotoKmh) * 60;
  const mediane = m.trajetNb >= p.trajetMinCourses && m.trajetMedianeMin !== null;
  const trajet = mediane ? (m.trajetMedianeMin as number) : (m.distanceKm / p.trajetVitesseDefautKmh) * 60;
  return approche + trajet + p.retraitMin;
}

const CINQ_MIN_MS = 5 * 60_000;

/** Heure estimée de livraison, arrondie aux 5 minutes qui suivent (« vers 14 h 35 »). */
export function heureEstimee(depuis: Date, minutes: number): Date {
  const brut = depuis.getTime() + minutes * 60_000;
  return new Date(Math.ceil(brut / CINQ_MIN_MS) * CINQ_MIN_MS);
}
