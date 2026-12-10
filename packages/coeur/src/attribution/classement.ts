import { couvreValeurDeclaree, peutPorterEspeces } from "../argent/plafond";
import type { StatutLivreur } from "../argent/commission";
import type { ParametresArgent } from "../argent/parametres";
import type { ParametresAttribution } from "./parametres";

/** Un livreur susceptible de recevoir la course, avec ce que la base sait de lui à cet instant. */
export interface Candidat {
  id: string;
  statut: StatutLivreur;
  disponibilite: "hors_ligne" | "disponible" | "en_course";
  vehicule: string;
  score: number;
  /** Solde du portefeuille : positif = caution, négatif = espèces qu'il porte (voir argent/plafond.ts). */
  solde: number;
  nbCourses: number;
  joursDepuisActivation: number;
  /** Distance en ligne droite entre sa dernière position et le départ. */
  distanceKm: number;
  agePositionMin: number;
  /** Garantie bloquée par un parrain (pas encore alimentée : 0). */
  garantieParrain?: number;
}

export interface CourseACouvrir {
  vehicule: string;
  /** Espèces que le livreur devra encaisser (course et/ou article), 0 si tout est payé en ligne. */
  especes: number;
  valeurDeclaree: number | null;
}

export type RaisonEcart = "statut" | "indisponible" | "vehicule" | "position_ancienne" | "especes" | "valeur_declaree" | "hors_rayon";

export interface Classe extends Candidat {
  /** `distance_km − score / 25` : le plus petit passe en premier. */
  rang: number;
}

export interface Classement {
  /** Rayon dans lequel on a trouvé des livreurs, ou `null` si personne. */
  rayonKm: number | null;
  /** Livreurs du rayon retenu, du premier au dernier à qui proposer. */
  classes: Classe[];
  /** Livreurs écartés et pourquoi (pour comprendre une course sans livreur). */
  ecartes: { id: string; raison: RaisonEcart }[];
}

const STATUTS_AUTORISES: readonly StatutLivreur[] = ["nouveau", "confirme", "premium", "surveillance"];

/**
 * Section 7.1, points 1 à 4.
 *
 *  1. Candidats : disponibles, position de moins de 5 min, bon véhicule, ni suspendus ni exclus.
 *  2. Argent : si la course comporte des espèces, `espèces portées + espèces de la course ≤ plafond` ;
 *     si une valeur est déclarée, la caution (avec la garantie) doit la couvrir.
 *  3. Rayon : d'abord 3 km autour du départ ; personne, alors 5 km ; personne, alors 8 km.
 *  4. Rang : `distance_km − score / 25` (un point de score vaut 40 m). Le plus petit rang passe en premier.
 *
 * Fonction pure : mêmes entrées, même ordre. En cas d'égalité de rang, le plus proche passe d'abord, puis l'identifiant.
 */
export function classerCandidats(
  candidats: readonly Candidat[],
  course: CourseACouvrir,
  p: ParametresAttribution,
  argent: ParametresArgent,
  /** Heure locale (0 à 23) : la nuit, le plafond de confiance est réduit. */
  heure: number,
): Classement {
  const ecartes: Classement["ecartes"] = [];
  const retenus: Candidat[] = [];

  for (const c of candidats) {
    const refus = ecarter(c, course, p, argent, heure);
    if (refus) ecartes.push({ id: c.id, raison: refus });
    else retenus.push(c);
  }

  for (const rayon of p.rayonsKm) {
    const dansLeRayon = retenus.filter((c) => c.distanceKm <= rayon);
    if (dansLeRayon.length === 0) continue;
    const classes = dansLeRayon
      .map((c): Classe => ({ ...c, rang: rang(c, p) }))
      .sort((a, b) => cle(a) - cle(b) || a.distanceKm - b.distanceKm || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const c of retenus) if (c.distanceKm > rayon) ecartes.push({ id: c.id, raison: "hors_rayon" });
    return { rayonKm: rayon, classes, ecartes };
  }
  for (const c of retenus) ecartes.push({ id: c.id, raison: "hors_rayon" });
  return { rayonKm: null, classes: [], ecartes };
}

function ecarter(c: Candidat, course: CourseACouvrir, p: ParametresAttribution, argent: ParametresArgent, heure: number): RaisonEcart | null {
  if (!STATUTS_AUTORISES.includes(c.statut)) return "statut";
  if (c.disponibilite !== "disponible") return "indisponible";
  if (c.vehicule !== course.vehicule) return "vehicule";
  if (!(c.agePositionMin < p.positionMaxAgeMin)) return "position_ancienne";
  const entree = {
    solde: c.solde,
    niveau: { statut: c.statut, nbCourses: c.nbCourses, joursDepuisActivation: c.joursDepuisActivation },
    heure,
    ...(c.garantieParrain !== undefined ? { garantieParrain: c.garantieParrain } : {}),
  };
  if (course.especes > 0 && !peutPorterEspeces(entree, course.especes, argent)) return "especes";
  if (course.valeurDeclaree !== null && course.valeurDeclaree > 0 && !couvreValeurDeclaree(entree, course.valeurDeclaree, argent)) {
    return "valeur_declaree";
  }
  return null;
}

/** Rang en kilomètres : `distance − score × 40 m` (40 m = un point de score). */
function rang(c: Candidat, p: ParametresAttribution): number {
  return c.distanceKm - (c.score * p.metresParPointScore) / 1000;
}

/** Clé de tri en centimètres : évite qu'une erreur de virgule flottante départage deux rangs égaux. */
function cle(c: Classe): number {
  return Math.round(c.rang * 100_000);
}
