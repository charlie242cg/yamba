import "server-only";
import type { BotClient, BotLivreur, MessageUnifie } from "@yamba/coeur";
import { memeSecret } from "./secret";

export interface ReponseWebhook {
  status: number;
  corps: string;
}

/**
 * Messages reçus par WhatsApp ou par la passerelle SMS. Mêmes règles que pour Telegram :
 * - secret incorrect : 401 ; sinon toujours 200, même si un traitement échoue (le fournisseur renverrait la
 *   notification en boucle) ; l'erreur est journalisée côté serveur ;
 * - un message déjà reçu est ignoré par le routeur.
 *
 * Qui répond ? WhatsApp = toujours le bot client. Un SMS venant d'un livreur (inscrit ou en cours d'inscription) va
 * au bot livreur (SMS de secours) ; tout autre SMS va au bot client.
 */
export async function traiterWebhookMessages(opts: {
  /** Secret partagé (SMS). Inutile quand la notification a déjà été authentifiée par une signature. */
  secretAttendu?: string;
  secretRecu?: string | null;
  /** La route a déjà vérifié la signature du fournisseur (WhatsApp) : plus de secret à comparer. */
  authentifie?: boolean;
  messages: MessageUnifie[];
  botClient: BotClient;
  botLivreur: BotLivreur;
  estLivreur: (telephone: string) => Promise<boolean>;
  journaliser?: (message: string) => void;
}): Promise<ReponseWebhook> {
  if (!opts.authentifie && !memeSecret(opts.secretRecu, opts.secretAttendu ?? "")) return { status: 401, corps: "interdit" };
  const journal = opts.journaliser ?? ((m: string) => console.error(m));
  for (const m of opts.messages) {
    try {
      const livreur = m.canal === "sms" && m.telephone ? await opts.estLivreur(m.telephone) : false;
      if (livreur) await opts.botLivreur.recevoir(m);
      else await opts.botClient.recevoir(m);
    } catch (e) {
      journal(`Webhook ${m.canal} : traitement impossible (${m.idExterne}) : ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { status: 200, corps: "ok" };
}
