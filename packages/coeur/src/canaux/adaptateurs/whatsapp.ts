import type { MessageUnifie } from "../types";
import { normaliserTelephone } from "../telephone";

/**
 * Adaptateur d'entrée WhatsApp (Zernio). SEUL fichier qui connaît Zernio : changer de fournisseur WhatsApp ne
 * touche que lui.
 *
 * ⚠ À VÉRIFIER avec la documentation de Zernio. Je n'y ai pas accès : j'ai supposé que Zernio transmet les messages
 * dans la forme de l'API WhatsApp Cloud (`entry[].changes[].value.messages[]`, champs `from`, `id`, `timestamp`,
 * `type`, `text.body`, `interactive.button_reply.id`, `location`, `image`, `audio`, `referral`). Si l'enveloppe de
 * Zernio diffère, seule la fonction `messagesDe` ci-dessous change.
 */
function messagesDe(payload: any): any[] {
  if (Array.isArray(payload?.entry)) {
    return payload.entry.flatMap((e: any) => (e?.changes ?? []).flatMap((c: any) => c?.value?.messages ?? []));
  }
  if (Array.isArray(payload?.messages)) return payload.messages;
  return payload && typeof payload === "object" && payload.id && payload.from ? [payload] : [];
}

export function depuisWhatsApp(payload: unknown): MessageUnifie[] {
  const sortie: MessageUnifie[] = [];
  for (const m of messagesDe(payload)) {
    if (typeof m?.id !== "string" || typeof m?.from !== "string") continue;
    const telephone = normaliserTelephone(m.from.startsWith("+") ? m.from : `+${m.from}`);
    if (!telephone) continue;
    const secondes = Number(m.timestamp);
    const message: MessageUnifie = {
      telephone,
      canal: "whatsapp",
      idExterne: m.id,
      recuLe: Number.isFinite(secondes) && secondes > 0 ? new Date(secondes * 1000) : new Date(),
    };
    if (typeof m.text?.body === "string") message.texte = m.text.body;
    const reponse = m.interactive?.button_reply ?? m.interactive?.list_reply;
    if (reponse && typeof reponse.id === "string") message.bouton = reponse.id;
    if (m.location && typeof m.location.latitude === "number" && typeof m.location.longitude === "number") {
      message.position = { lat: m.location.latitude, lon: m.location.longitude };
    }
    for (const type of ["image", "audio", "video", "document"] as const) {
      if (m[type]) message.media = { type, idFournisseur: m[type].id, ...(m[type].url ? { url: m[type].url } : {}) };
    }
    if (m.referral) message.depuisPublicite = true;
    sortie.push(message);
  }
  return sortie;
}
