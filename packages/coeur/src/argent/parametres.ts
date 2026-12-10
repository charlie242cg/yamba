import { ErreurParametre, nombre, type Valeurs } from "../parametres-base";

export interface Creneaux {
  /** Jours de paiement, en français minuscule (« lundi », « jeudi »). */
  jours: string[];
  /** Heure du paiement, « HH:MM » (heure de Brazzaville / Pointe-Noire). */
  heure: string;
  /** Heure d'envoi de la liste à l'administrateur la veille, « HH:MM ». */
  listeVeilleHeure: string;
}

export interface ParametresArgent {
  commissionTaux: number;
  commissionPremiumTaux: number;
  commissionNouveauTaux: number;
  commissionNouveauJours: number;
  /** Part de chaque commission versée à la réserve. */
  partReserve: number;
  cautionMax: number;
  plafondConfiance: { nouveau: number; confirmeApres20: number; confirme: number; premium: number };
  plafondConfirmeJours: number;
  /** Réduction du plafond de confiance entre `nuitDebutH` et `nuitFinH` (0,5 = divisé par deux). */
  plafondReductionNuit: number;
  garantieParrainMax: number;
  bonusParrainParCourse: number;
  bonusParrainNbCourses: number;
  bonusCredit: number;
  annulationGratuiteMin: number;
  fraisAnnulationTaux: number;
  fraisAnnulationMinimum: number;
  prixRetourTaux: number;
  attentePrixMinute: number;
  attenteGratuiteColisMin: number;
  attenteGratuiteRepasMin: number;
  bonusRelais: number;
  nuitDebutH: number;
  nuitFinH: number;
  dedommagementMax: number;
  partRecupereeMax: number;
  creneaux: Creneaux;
}

function creneaux(valeurs: Valeurs, cle: string): Creneaux {
  if (!(cle in valeurs)) throw new ErreurParametre(cle, "absent");
  const v = valeurs[cle] as Record<string, unknown> | null;
  const jours = v?.jours;
  const heure = v?.heure;
  const veille = v?.liste_veille_heure;
  const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!Array.isArray(jours) || jours.length === 0 || !jours.every((j) => typeof j === "string")) {
    throw new ErreurParametre(cle, "« jours » doit être une liste de jours");
  }
  if (typeof heure !== "string" || !hhmm.test(heure)) throw new ErreurParametre(cle, "« heure » doit être au format HH:MM");
  if (typeof veille !== "string" || !hhmm.test(veille)) throw new ErreurParametre(cle, "« liste_veille_heure » doit être au format HH:MM");
  return { jours: jours as string[], heure, listeVeilleHeure: veille };
}

/** Transforme les valeurs de la table `parametres` en paramètres d'argent typés (sections 6, 7, 8 et 14). */
export function lireParametresArgent(v: Valeurs): ParametresArgent {
  return {
    commissionTaux: nombre(v, "argent.commission_taux"),
    commissionPremiumTaux: nombre(v, "argent.commission_premium_taux"),
    commissionNouveauTaux: nombre(v, "argent.commission_nouveau_taux"),
    commissionNouveauJours: nombre(v, "argent.commission_nouveau_jours"),
    partReserve: nombre(v, "argent.part_reserve"),
    cautionMax: nombre(v, "argent.caution_max"),
    plafondConfiance: {
      nouveau: nombre(v, "argent.plafond_confiance.nouveau"),
      confirmeApres20: nombre(v, "argent.plafond_confiance.apres_20_courses"),
      confirme: nombre(v, "argent.plafond_confiance.confirme"),
      premium: nombre(v, "argent.plafond_confiance.premium"),
    },
    plafondConfirmeJours: nombre(v, "argent.plafond_confirme_jours"),
    plafondReductionNuit: nombre(v, "argent.plafond_reduction_nuit"),
    garantieParrainMax: nombre(v, "argent.garantie_parrain_max"),
    bonusParrainParCourse: nombre(v, "argent.bonus_parrain_par_course"),
    bonusParrainNbCourses: nombre(v, "argent.bonus_parrain_nb_courses"),
    bonusCredit: nombre(v, "argent.bonus_credit"),
    annulationGratuiteMin: nombre(v, "annulation.gratuite_apres_acceptation_min"),
    fraisAnnulationTaux: nombre(v, "annulation.frais_livreur_taux"),
    fraisAnnulationMinimum: nombre(v, "annulation.frais_livreur_minimum"),
    prixRetourTaux: nombre(v, "annulation.prix_retour_taux"),
    attentePrixMinute: nombre(v, "prix.attente_prix_minute"),
    attenteGratuiteColisMin: nombre(v, "prix.attente_gratuite_colis_min"),
    attenteGratuiteRepasMin: nombre(v, "prix.attente_gratuite_repas_min"),
    bonusRelais: nombre(v, "livraison.bonus_relais"),
    nuitDebutH: nombre(v, "prix.nuit_debut_h"),
    nuitFinH: nombre(v, "prix.nuit_fin_h"),
    dedommagementMax: nombre(v, "litiges.dedommagement_max"),
    partRecupereeMax: nombre(v, "litiges.part_recuperee_livreur_max"),
    creneaux: creneaux(v, "argent.creneaux_paiement"),
  };
}
