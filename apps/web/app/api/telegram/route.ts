import "server-only";
import { baseBotDepuisRpc, creerBotLivreur, creerRouteur, lireParametresBot, lireParametresCanaux, type Fournisseur } from "@yamba/coeur";
import { accesCanauxSupabase } from "@/lib/acces-canaux-supabase";
import { accesDevisSupabase } from "@/lib/acces-devis-supabase";
import { exiger } from "@/lib/env";
import { rpcSupabase } from "@/lib/rpc-supabase";
import { fournisseurTelegram } from "@/lib/telegram";
import { traiterWebhookTelegram } from "@/lib/webhook-telegram";

export const dynamic = "force-dynamic";

/** WhatsApp et SMS ne sont pas encore branchés (étape 8 et passerelle SMS) : leur envoi échoue proprement. */
const nonConfigure = (nom: string): Fournisseur => ({
  envoyer: async () => ({ ok: false, erreur: `${nom} n'est pas encore configuré` }),
});

export async function POST(requete: Request): Promise<Response> {
  const secret = exiger("TELEGRAM_WEBHOOK_SECRET");
  let corps: unknown = null;
  try {
    corps = await requete.json();
  } catch {
    /* corps illisible : traité comme une notification vide */
  }

  const telegram = fournisseurTelegram(exiger("TELEGRAM_BOT_TOKEN"));
  const valeurs = (await accesDevisSupabase().lireParametres()).valeurs;
  const routeur = creerRouteur({
    acces: accesCanauxSupabase(),
    fournisseurs: { telegram, whatsapp: nonConfigure("WhatsApp"), sms: nonConfigure("Le SMS") },
    parametres: lireParametresCanaux(valeurs),
  });
  const bot = creerBotLivreur({
    base: baseBotDepuisRpc(rpcSupabase()),
    routeur,
    parametres: lireParametresBot(valeurs),
    telegram,
  });

  const r = await traiterWebhookTelegram({
    secretAttendu: secret,
    secretRecu: requete.headers.get("x-telegram-bot-api-secret-token"),
    corps,
    bot,
    acquitter: (id) => telegram.acquitterBouton(id),
  });
  return new Response(r.corps, { status: r.status });
}
