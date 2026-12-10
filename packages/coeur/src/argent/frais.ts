import { pourcentage } from "./commission";
import type { ParametresArgent } from "./parametres";
import { fcfaPositif } from "./types";

/**
 * Frais d'annulation quand le livreur est déjà en route (section 8.2) :
 * 50 % de la course, minimum 500 FCFA, sans jamais dépasser ce que le client a payé.
 * `prixPaye` est le prix de la course après promotion, c'est-à-dire ce que le client doit.
 */
export function fraisAnnulation(prixPaye: number, p: ParametresArgent): number {
  fcfaPositif(prixPaye, "prixPaye");
  return Math.min(prixPaye, Math.max(pourcentage(prixPaye, p.fraisAnnulationTaux), p.fraisAnnulationMinimum));
}

/** Prix du retour à l'expéditeur : 50 % de la course (section 8.1). */
export function fraisRetour(prixPaye: number, p: ParametresArgent): number {
  fcfaPositif(prixPaye, "prixPaye");
  return pourcentage(prixPaye, p.prixRetourTaux);
}

/**
 * Supplément d'attente : 50 FCFA par minute au-delà de l'attente gratuite
 * (10 min pour un colis, 5 min pour un repas).
 */
export function fraisAttente(minutesAttendues: number, repas: boolean, p: ParametresArgent): number {
  fcfaPositif(minutesAttendues, "minutesAttendues");
  const gratuites = repas ? p.attenteGratuiteRepasMin : p.attenteGratuiteColisMin;
  return Math.max(0, minutesAttendues - gratuites) * p.attentePrixMinute;
}
