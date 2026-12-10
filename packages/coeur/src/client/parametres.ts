import { nombre, type Valeurs } from "../parametres-base";

export interface ParametresClient {
  /** Sans réponse après cette durée, la somme d'une course sans livreur passe en crédit Yamba (30 min). */
  choixSansLivreurMin: number;
  /** Rayon dans lequel un livreur doit être en ligne avant de demander un paiement (8 km). */
  rayonVerificationKm: number;
  /** Durée de validité de « Me prévenir » (24 h). */
  attenteLivreurH: number;
  /** Une commande abandonnée en cours de route est oubliée après ce délai (2 h). */
  etatConversationH: number;
  /** Bonus du crédit Yamba quand le client le choisit (200 FCFA). */
  bonusCredit: number;
  /** Nuit : de `nuitDebutH` à `nuitFinH` (22 h à 6 h), pour le délai promis par un conseiller. */
  nuitDebutH: number;
  nuitFinH: number;
  /** Pour la durée estimée affichée avec le devis. */
  vitesseTrajetKmh: number;
  retraitMin: number;
  /** Coût moyen de l'IA par course livrée au-delà duquel l'administrateur est alerté (20 FCFA). */
  alerteCoutIaParCourse: number;
  devisValiditeMin: number;
}

export function lireParametresClient(v: Valeurs): ParametresClient {
  return {
    choixSansLivreurMin: nombre(v, "client.choix_sans_livreur_min", { min: 1 }),
    rayonVerificationKm: nombre(v, "client.rayon_verification_km", { min: 1 }),
    attenteLivreurH: nombre(v, "client.attente_livreur_h", { min: 1 }),
    etatConversationH: nombre(v, "client.etat_conversation_h", { min: 1 }),
    bonusCredit: nombre(v, "argent.bonus_credit"),
    nuitDebutH: nombre(v, "prix.nuit_debut_h"),
    nuitFinH: nombre(v, "prix.nuit_fin_h"),
    vitesseTrajetKmh: nombre(v, "attribution.trajet_vitesse_defaut_kmh", { min: 1 }),
    retraitMin: nombre(v, "attribution.retrait_min"),
    alerteCoutIaParCourse: nombre(v, "ia.alerte_cout_par_course"),
    devisValiditeMin: nombre(v, "prix.devis_validite_min", { min: 1 }),
  };
}
