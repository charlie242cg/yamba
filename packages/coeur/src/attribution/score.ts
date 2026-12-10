import type { StatutLivreur } from "../argent/commission";
import type { ParametresAttribution } from "./parametres";

/** Mesures de la base sur les 50 dernières courses d'un livreur (voir `livreur_statistiques`). */
export interface StatsLivreur {
  /** Toutes les courses livrées depuis son inscription. */
  nbLivreesTotal: number;
  /** Moyenne des notes des clients (1 à 5), `null` sans note. */
  noteMoyenne: number | null;
  ponctuelles: number;
  /** Courses livrées pour lesquelles une heure estimée existait. */
  ponctualiteTotal: number;
  /** Propositions auxquelles il a répondu ou qui ont expiré. */
  propositions: number;
  acceptees: number;
  /** Courses abandonnées après acceptation. */
  abandons: number;
  /** Plaintes fondées, argent non rendu, colis ouvert, démarchage. */
  incidentsGraves: number;
}

/**
 * Section 7.2 : `score = 40 × (note / 5) + 25 × ponctualité + 20 × acceptation + 15 × (1 − annulation)`.
 *
 * - Un nouveau livreur (moins de 20 courses) a un score fixe de 70.
 * - Un incident grave retire 30 points, y compris à un nouveau.
 * - Un indicateur sans mesure (aucune note, aucune course chronométrée…) compte pour 70 % de son poids, comme le
 *   score de départ : on ne punit ni ne récompense l'absence de données. (Choix de Claude, à confirmer.)
 */
export function calculerScore(s: StatsLivreur, p: ParametresAttribution): number {
  const neutre = p.scoreDepart / 100;
  let base: number;
  if (s.nbLivreesTotal < p.nbCoursesNouveau) {
    base = p.scoreDepart;
  } else {
    const w = p.scorePoids;
    const note = s.noteMoyenne !== null ? s.noteMoyenne / 5 : neutre;
    const ponctualite = s.ponctualiteTotal > 0 ? s.ponctuelles / s.ponctualiteTotal : neutre;
    const acceptation = s.propositions > 0 ? s.acceptees / s.propositions : neutre;
    const nonAnnulation = s.acceptees > 0 ? 1 - s.abandons / s.acceptees : neutre;
    base = w.note * note + w.ponctualite * ponctualite + w.acceptation * acceptation + w.annulation * nonAnnulation;
  }
  const score = Math.min(100, Math.max(0, base - s.incidentsGraves * p.incidentGravePoints));
  return Math.round(score * 100) / 100;
}

const NIVEAUX_AUTOMATIQUES: readonly StatutLivreur[] = ["nouveau", "confirme", "premium", "surveillance"];

/**
 * Section 7.3 :
 * - score sous 50 : sous surveillance (moins de propositions grâce au rang ; suspension seulement par décision humaine) ;
 * - moins de 20 courses : nouveau ;
 * - score d'au moins 85 sur 50 courses : premium ;
 * - sinon confirmé.
 * Les livreurs en attente, suspendus ou exclus ne changent jamais ici.
 */
export function niveauApres(statut: StatutLivreur, nbLivreesTotal: number, score: number, p: ParametresAttribution): StatutLivreur {
  if (!NIVEAUX_AUTOMATIQUES.includes(statut)) return statut;
  if (score < p.seuilSurveillance) return "surveillance";
  if (nbLivreesTotal < p.nbCoursesNouveau) return "nouveau";
  if (score >= p.seuilPremium && nbLivreesTotal >= p.nbCoursesPremium) return "premium";
  return "confirme";
}
