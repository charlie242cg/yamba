// Données de test partagées (jamais importées par le code de production).
import { lireParametresPrix, type ParametresPrix } from "./prix/parametres";
import type { Point } from "./prix/geo";
import { lireParametresArgent, type ParametresArgent } from "./argent/parametres";
import { lireParametresCanaux, type ParametresCanaux } from "./canaux/parametres";
import { lireParametresBot, type ParametresBot } from "./bot-livreur/parametres";
import { lireParametresAttribution, type ParametresAttribution } from "./attribution/parametres";
import { lireParametresClient, type ParametresClient } from "./client/parametres";

/** Valeurs de la section 14, telles que la migration les insère dans la table `parametres`. */
export const VALEURS_DEFAUT: Record<string, unknown> = {
  "prix.moto.prise_en_charge": 500,
  "prix.moto.prix_km": 250,
  "prix.moto.minimum": 1000,
  "prix.moto.plancher": 800,
  "prix.voiture.prise_en_charge": 1000,
  "prix.voiture.prix_km": 450,
  "prix.voiture.minimum": 2500,
  "prix.voiture.plancher": 2000,
  "prix.camionnette.prise_en_charge": 3000,
  "prix.camionnette.prix_km": 800,
  "prix.camionnette.minimum": 7000,
  "prix.camionnette.plancher": 6000,
  "prix.coef_distance": 1.3,
  "prix.arrondi": 100,
  "prix.supplement_nuit": 300,
  "prix.supplement_lourd": 500,
  "prix.supplement_zone_eloignee": 300,
  "prix.nuit_debut_h": 22,
  "prix.nuit_fin_h": 6,
  "prix.coef_pointe": 1.2,
  "prix.pointe_actif": false,
  "prix.devis_validite_min": 15,
  "prix.valeur_declaree_seuil": 25000,
  "prix.valeur_declaree_taux": 0.02,
  "prix.option_envoi_direct": 50,
  "prix.vehicules_actifs": ["moto"],
  "prix.attente_gratuite_colis_min": 10,
  "prix.attente_gratuite_repas_min": 5,
  "prix.attente_prix_minute": 50,
  // Argent (sections 6, 8 et 14)
  "argent.commission_taux": 0.15,
  "argent.commission_premium_taux": 0.13,
  "argent.commission_nouveau_taux": 0,
  "argent.commission_nouveau_jours": 30,
  "argent.part_reserve": 0.05,
  "argent.caution_max": 20000,
  "argent.plafond_confiance.nouveau": 3000,
  "argent.plafond_confiance.apres_20_courses": 5000,
  "argent.plafond_confiance.confirme": 10000,
  "argent.plafond_confiance.premium": 20000,
  "argent.plafond_confirme_jours": 60,
  "argent.plafond_reduction_nuit": 0.5,
  "argent.garantie_parrain_max": 10000,
  "argent.bonus_parrain_par_course": 100,
  "argent.bonus_parrain_nb_courses": 50,
  "argent.bonus_credit": 200,
  "argent.creneaux_paiement": { jours: ["lundi", "jeudi"], heure: "10:00", liste_veille_heure: "20:00" },
  "annulation.gratuite_apres_acceptation_min": 2,
  "annulation.frais_livreur_taux": 0.5,
  "annulation.frais_livreur_minimum": 500,
  "annulation.prix_retour_taux": 0.5,
  "livraison.bonus_relais": 300,
  "litiges.dedommagement_max": 25000,
  "litiges.part_recuperee_livreur_max": 0.5,
  // Canaux (sections 2 et 3)
  "canaux.wa_fenetre_h": 24,
  "canaux.wa_fenetre_pub_h": 168,
  "attribution.relais_sms_s": 20,
  // Bot livreur (section 11)
  "attribution.delai_proposition_s": 60,
  "livraison.rayon_arrive_m": 150,
  "livraison.code_erreurs_max": 3,
  "livraison.code_blocage_min": 10,
  "livreur.age_minimum": 18,
  "livreur.quiz_bonnes_reponses": 8,
  "livreur.quiz_essais": 3,
  "livreur.documents_requis": ["piece_recto", "piece_verso", "permis", "carte_grise", "selfie_moto", "plaque"],
  // Attribution (section 7)
  "attribution.rayons_km": [3, 5, 8],
  "attribution.propositions_avant_alerte": 3,
  "attribution.delai_avant_choix_client_min": 15,
  "attribution.metres_par_point_score": 40,
  "attribution.position_max_age_min": 5,
  "attribution.vitesse_moto_kmh": 25,
  "attribution.retrait_min": 3,
  "attribution.trajet_vitesse_defaut_kmh": 18,
  "attribution.trajet_min_courses": 10,
  "livreur.score_depart": 70,
  "livreur.nb_courses_nouveau": 20,
  "livreur.nb_courses_premium": 50,
  "livreur.seuil_premium": 85,
  "livreur.seuil_surveillance": 50,
  "livreur.score_poids": { note: 40, ponctualite: 25, acceptation: 20, annulation: 15 },
  "livreur.incident_grave_points": 30,
  "client.choix_sans_livreur_min": 30,
  "client.rayon_verification_km": 8,
  "client.attente_livreur_h": 24,
  "client.etat_conversation_h": 2,
  "ia.alerte_cout_par_course": 20,
};

export function parametresClientDefaut(surcharges: Record<string, unknown> = {}): ParametresClient {
  return lireParametresClient({ ...VALEURS_DEFAUT, ...surcharges });
}

export function parametresAttributionDefaut(surcharges: Record<string, unknown> = {}): ParametresAttribution {
  return lireParametresAttribution({ ...VALEURS_DEFAUT, ...surcharges });
}

export function parametresBotDefaut(surcharges: Record<string, unknown> = {}): ParametresBot {
  return lireParametresBot({ ...VALEURS_DEFAUT, ...surcharges });
}

export function parametresCanauxDefaut(surcharges: Record<string, unknown> = {}): ParametresCanaux {
  return lireParametresCanaux({ ...VALEURS_DEFAUT, ...surcharges });
}

export function parametresArgentDefaut(surcharges: Record<string, unknown> = {}): ParametresArgent {
  return lireParametresArgent({ ...VALEURS_DEFAUT, ...surcharges });
}

export function parametresDefaut(surcharges: Record<string, unknown> = {}): ParametresPrix {
  return lireParametresPrix({ ...VALEURS_DEFAUT, ...surcharges });
}

/** Instant correspondant à une heure locale de Brazzaville (UTC+1, sans heure d'été). */
export function heureBrazza(heure: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 11, 9, heure - 1, minute));
}

// Coordonnées fixes des 4 exemples de la section 5. Les distances à vol d'oiseau sont celles du
// cahier des charges (haversine) : 2,30 ; 3,69 ; 7,69 et 0,50 km.
export const POTO_POTO: Point = { lat: -4.2729, lon: 15.2776 };
export const VERS_MOUNGALI: Point = { lat: -4.26256, lon: 15.25964 }; // 2,30 km
export const VERS_BACONGO: Point = { lat: -4.30408, lon: 15.26622 }; // 3,69 km
export const CENTRE_VILLE: Point = { lat: -4.265, lon: 15.283 };
export const VERS_TALANGAI: Point = { lat: -4.20511, lon: 15.24833 }; // 7,69 km
export const TRAJET_COURT: Point = { lat: -4.2729, lon: 15.28211 }; // 0,50 km depuis Poto-Poto
