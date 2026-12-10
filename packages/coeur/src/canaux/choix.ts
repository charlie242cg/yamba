import type { ParametresCanaux } from "./parametres";
import type { PersonneRoutage, Priorite } from "./types";

const HEURE_MS = 3_600_000;

/**
 * Yamba ne prend jamais l'initiative sur WhatsApp : un message sortant n'est permis que dans les 24 h
 * qui suivent le dernier message reçu (7 jours si la conversation vient d'une publicité), section 2.
 */
export function fenetreWhatsAppOuverte(p: PersonneRoutage, maintenant: Date, params: ParametresCanaux): boolean {
  if (!p.waDerniereEntreeLe) return false;
  const duree = (p.waDepuisPublicite ? params.waFenetrePubH : params.waFenetreH) * HEURE_MS;
  const ecoule = maintenant.getTime() - p.waDerniereEntreeLe.getTime();
  // Strictement moins que la durée ; une horloge en retard (écoulé négatif) ne rouvre rien d'anormal.
  return ecoule >= 0 && ecoule < duree;
}

/** Cette personne peut-elle recevoir un message sur ce canal en ce moment ? */
export function canalUtilisable(p: PersonneRoutage, canal: "whatsapp" | "sms" | "telegram", maintenant: Date, params: ParametresCanaux): boolean {
  if (canal === "sms") return p.smsOk;
  if (canal === "telegram") return p.telegramId !== null;
  return fenetreWhatsAppOuverte(p, maintenant, params);
}

export interface ChoixCanal {
  /** `suivi` : aucun canal possible, l'information reste sur la page de suivi. */
  canal: "whatsapp" | "sms" | "telegram" | "suivi";
  /** Envoyer aussi un SMS si personne ne répond à temps (propositions aux livreurs). */
  secoursSms: boolean;
}

/**
 * Section 3 : administrateur et livreur → Telegram ; client et commerçant → WhatsApp si la fenêtre est ouverte,
 * sinon SMS ; si le numéro n'accepte pas les SMS, l'information reste sur la page de suivi.
 */
export function choisirCanal(p: PersonneRoutage, priorite: Priorite, maintenant: Date, params: ParametresCanaux): ChoixCanal {
  const sms = p.smsOk ? "sms" : "suivi";
  if (p.roles.includes("admin") || p.roles.includes("livreur")) {
    if (p.telegramId !== null) {
      return { canal: "telegram", secoursSms: priorite === "proposition" && p.roles.includes("livreur") && p.smsOk };
    }
    return { canal: sms, secoursSms: false };
  }
  if (fenetreWhatsAppOuverte(p, maintenant, params)) return { canal: "whatsapp", secoursSms: false };
  return { canal: sms, secoursSms: false };
}
