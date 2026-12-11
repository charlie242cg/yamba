import type { EnvoiFournisseur, Fournisseur, MessageUnifie, ResultatFournisseur } from "../types";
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
  if (typeof p.conversation?.id === "string" && p.conversation.id !== "") message.conversationExterne = p.conversation.id;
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

// ─── Envoi ─────────────────────────────────────────────────────────────────────────────────────────────────────

const URL_API = "https://zernio.com/api/v1";
const DELAI_ENVOI_MS = 15_000;

export interface OptionsEnvoiWhatsApp {
  /** Clé API du compte (commence par « sk_ »). Serveur uniquement. */
  cle: string;
  /** Identifiant du compte WhatsApp chez le fournisseur (« acc_… »). */
  compteId: string;
  /** Retrouve la conversation ouverte par ce client (retenue à la réception de son dernier message). */
  lireConversation: (telephone: string) => Promise<string | null>;
  fetchImpl?: typeof fetch;
  /** Attentes avant les nouveaux essais (1 s puis 3 s par défaut). */
  attentesMs?: readonly number[];
}

/** Un nouvel essai a un sens pour une surcharge (429), une panne (5xx) ou une coupure ; jamais pour un refus (clé, fenêtre fermée). */
const passager = (status: number) => status === 429 || status >= 500;

/**
 * Envoi d'un texte dans la conversation que le client a lui-même ouverte (fenêtre de 24 h). Pas de boutons : le routeur
 * les a déjà transformés en liste numérotée. Pas de message à l'initiative de Yamba hors fenêtre : le routeur choisit
 * alors un autre canal, et l'absence de conversation connue fait échouer cet envoi proprement (le SMS prend le relais).
 *
 * Trois essais au plus (1 s puis 3 s), UNIQUEMENT parce que la clé d'idempotence évite un doublon, et seulement sur
 * 429, 5xx ou coupure. Un refus 4xx n'est jamais retenté.
 */
export function fournisseurWhatsApp(o: OptionsEnvoiWhatsApp): Fournisseur {
  const f = o.fetchImpl ?? fetch;
  const attentes = o.attentesMs ?? [1000, 3000];
  return {
    async envoyer(envoi: EnvoiFournisseur): Promise<ResultatFournisseur> {
      if (!envoi.telephone) return { ok: false, erreur: "WhatsApp : pas de numéro" };
      const conversation = await o.lireConversation(envoi.telephone);
      if (!conversation) return { ok: false, erreur: "WhatsApp : aucune conversation ouverte avec ce numéro" };
      const entetes: Record<string, string> = { "content-type": "application/json", authorization: `Bearer ${o.cle}` };
      if (envoi.cle) entetes["idempotency-key"] = `yamba-${envoi.cle}`;
      const corps = JSON.stringify({ accountId: o.compteId, message: envoi.texte, linkPreview: false });
      const url = `${URL_API}/inbox/conversations/${encodeURIComponent(conversation)}/messages`;

      let derniere = "WhatsApp : envoi impossible";
      for (let essai = 0; essai <= (envoi.cle ? attentes.length : 0); essai += 1) {
        if (essai > 0) await new Promise((ok) => setTimeout(ok, attentes[essai - 1]));
        let r: Response;
        try {
          r = await f(url, { method: "POST", headers: entetes, body: corps, signal: AbortSignal.timeout(DELAI_ENVOI_MS) });
        } catch (e) {
          derniere = `WhatsApp : ${e instanceof Error ? e.message : "coupure"}`;
          continue; // coupure ou délai dépassé : passager
        }
        const donnees = (await r.json().catch(() => null)) as { data?: { messageId?: string }; error?: { message?: string }; message?: string } | null;
        if (r.ok) return { ok: true, ...(donnees?.data?.messageId ? { idExterne: donnees.data.messageId } : {}) };
        derniere = `WhatsApp : ${donnees?.error?.message ?? donnees?.message ?? `HTTP ${r.status}`}`;
        if (!passager(r.status)) break; // refus définitif
      }
      return { ok: false, erreur: derniere };
    },
  };
}
