import type { MessageUnifie } from "../types";
import { normaliserTelephone } from "../telephone";

/**
 * Adaptateur d'entrée Telegram (Bot API, objet « Update »). Seul fichier qui connaît la forme d'une notification
 * Telegram. Renvoie un tableau (vide si la notification n'est pas un message utile).
 *
 * Pris en compte : message texte, position (y compris les mises à jour de position en direct, qui arrivent comme
 * « edited_message »), contact partagé (c'est ainsi qu'un livreur lie son numéro), touche d'un bouton (callback_query).
 */
export function depuisTelegram(update: unknown): MessageUnifie[] {
  const u = update as Record<string, any> | null;
  if (!u || typeof u.update_id !== "number") return [];
  const idExterne = `tg:${u.update_id}`;

  if (u.callback_query) {
    const q = u.callback_query;
    if (typeof q.from?.id !== "number" || typeof q.data !== "string") return [];
    return [{ telephone: null, telegramId: q.from.id, canal: "telegram", bouton: q.data, idExterne, recuLe: new Date() }];
  }

  const m = u.message ?? u.edited_message;
  if (!m || typeof m.from?.id !== "number" || typeof m.date !== "number") return [];
  const recuLe = new Date(m.date * 1000);
  const base: MessageUnifie = { telephone: null, telegramId: m.from.id, canal: "telegram", idExterne, recuLe };

  // Un contact n'identifie le livreur que s'il partage SON propre numéro (pas celui d'un tiers).
  if (m.contact && typeof m.contact.phone_number === "string" && m.contact.user_id === m.from.id) {
    base.telephone = normaliserTelephone(m.contact.phone_number);
  }
  if (typeof m.text === "string") base.texte = m.text;
  if (m.location && typeof m.location.latitude === "number" && typeof m.location.longitude === "number") {
    base.position = { lat: m.location.latitude, lon: m.location.longitude };
  }
  if (Array.isArray(m.photo) && m.photo.length > 0) {
    base.media = { type: "image", idFournisseur: m.photo[m.photo.length - 1].file_id };
  } else if (m.voice) base.media = { type: "audio", idFournisseur: m.voice.file_id };
  if (base.texte === undefined && !base.position && !base.media && base.telephone === null) return [];
  return [base];
}
