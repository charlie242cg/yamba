import "server-only";
import { depuisTelegram, type BotLivreur } from "@yamba/coeur";
import { timingSafeEqual } from "node:crypto";

export interface ReponseWebhook {
  status: number;
  corps: string;
}

function memeSecret(recu: string | null, attendu: string): boolean {
  if (!recu) return false;
  const a = Buffer.from(recu);
  const b = Buffer.from(attendu);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Notification de Telegram. Règles :
 * - le secret de l'en-tête doit correspondre (sinon 401 : n'importe qui peut deviner l'adresse du webhook) ;
 * - une fois le secret vérifié, on répond toujours 200, même si le traitement échoue : sinon Telegram renvoie
 *   la même notification en boucle. L'erreur est journalisée côté serveur ;
 * - un message déjà reçu est ignoré (le routeur le détecte par son identifiant).
 */
export async function traiterWebhookTelegram(opts: {
  secretAttendu: string;
  secretRecu: string | null;
  corps: unknown;
  bot: BotLivreur;
  acquitter?: (callbackQueryId: string) => Promise<void>;
  journaliser?: (message: string) => void;
}): Promise<ReponseWebhook> {
  if (!memeSecret(opts.secretRecu, opts.secretAttendu)) return { status: 401, corps: "interdit" };
  const journal = opts.journaliser ?? ((m: string) => console.error(m));

  const cb = (opts.corps as { callback_query?: { id?: unknown } } | null)?.callback_query?.id;
  if (typeof cb === "string" && opts.acquitter) void opts.acquitter(cb);

  for (const message of depuisTelegram(opts.corps)) {
    try {
      await opts.bot.recevoir(message);
    } catch (e) {
      journal(`Webhook Telegram : traitement impossible (${message.idExterne}) : ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { status: 200, corps: "ok" };
}
