import type { MessageUnifie } from "../types";
import { normaliserTelephone } from "../telephone";

/**
 * Adaptateur d'entrée WhatsApp (Zernio). SEUL fichier qui connaît Zernio : changer de fournisseur WhatsApp ne
 * touche que lui.
 *
 * Format tiré de la fiche technique d'un projet qui l'utilise en production (relue le 2026-12-11) :
 *   { "event": "message.received", "accountId": "...",
 *     "message": { "id", "platform": "whatsapp", "direction": "incoming", "text", "sender": { "phoneNumber", "id", "name" },
 *                  "attachments": [{ "type": "audio" | "image" | ..., "url" }] },
 *     "conversation": { "id" }, "metadata": { "standby" } }
 *
 * Ce qui est CONFIRMÉ par cette fiche : l'enveloppe, le texte, le numéro, l'identifiant du message.
 * Ce qui est RECONSTRUIT (jamais vu sur une vraie notification) : la forme des pièces jointes et de la position.
 * Elle est lue de façon tolérante ; il faudra la confirmer avec une vraie notification (voir le journal ci-dessous).
 * Zernio n'envoie pas de réponse à un bouton dans ce que nous savons : un message WhatsApp n'a donc jamais de `bouton`.
 */

/** En-tête qui porte la signature (HMAC-SHA256 hexadécimal du corps brut, avec le secret du webhook). */
export const ENTETE_SIGNATURE_WHATSAPP = "x-zernio-signature";

export const EVENEMENTS_IGNORES_SANS_ERREUR = ["message.sent", "call.received"] as const;

/** Cherche une paire de coordonnées à n'importe quelle profondeur (le format de la position n'est pas confirmé). */
function chercherPosition(objet: unknown, profondeur = 0): { lat: number; lon: number } | null {
  if (!objet || typeof objet !== "object" || profondeur > 5) return null;
  const o = objet as Record<string, unknown>;
  const lat = o.latitude ?? o.lat;
  const lon = o.longitude ?? o.lng ?? o.lon;
  if (typeof lat === "number" && typeof lon === "number" && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
  for (const valeur of Object.values(o)) {
    const trouve = chercherPosition(valeur, profondeur + 1);
    if (trouve) return trouve;
  }
  return null;
}

const TYPES_MEDIA: Record<string, string> = { audio: "audio", voice: "audio", image: "image", sticker: "image", video: "video", document: "document" };

export function depuisWhatsApp(payload: unknown): MessageUnifie[] {
  const p = payload as any;
  if (!p || typeof p !== "object" || p.event !== "message.received") return [];
  const m = p.message;
  if (!m || typeof m.id !== "string") return [];
  if (m.platform !== undefined && m.platform !== "whatsapp") return [];
  if (m.direction !== undefined && m.direction !== "incoming") return [];
  // Un autre système répond sur ce fil : ce n'est pas à nous.
  if (p.metadata?.standby) return [];

  const brut = String(m.sender?.phoneNumber ?? m.sender?.id ?? "").trim();
  const chiffres = brut.replace(/[^\d+]/g, "");
  const telephone = chiffres ? normaliserTelephone(chiffres.startsWith("+") ? chiffres : `+${chiffres}`) : null;
  if (!telephone) return [];

  const message: MessageUnifie = { telephone, canal: "whatsapp", idExterne: m.id, recuLe: new Date() };
  if (typeof m.text === "string" && m.text.trim() !== "") message.texte = m.text;

  const pieces: any[] = Array.isArray(m.attachments) ? m.attachments : [];
  for (const piece of pieces) {
    const type = TYPES_MEDIA[String(piece?.type ?? "").toLowerCase()];
    const url = piece?.url ?? piece?.mediaUrl;
    if (!type || typeof url !== "string") continue;
    message.media = { type, url, idFournisseur: typeof piece.id === "string" ? piece.id : url };
    break;
  }
  const position = chercherPosition(m);
  if (position) message.position = position;
  return [message];
}
