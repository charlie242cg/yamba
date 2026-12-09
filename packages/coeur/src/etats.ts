/**
 * États d'une course (cahier des charges, section 13).
 * Doit rester identique à l'enum Postgres `statut_course` : un test (tests/db) le vérifie.
 * Les transitions autorisées sont ajoutées à l'étape 3.
 */
export const ETATS_COURSE = [
  "brouillon",
  "devis",
  "attente_paiement",
  "recherche",
  "acceptee",
  "au_depart",
  "recuperee",
  "a_destination",
  "livree",
  "annulee",
  "sans_livreur",
  "retour",
  "retournee",
  "incident",
] as const;

export type EtatCourse = (typeof ETATS_COURSE)[number];
