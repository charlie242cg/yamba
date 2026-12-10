import "server-only";
import {
  baseAttributionDepuisRpc,
  baseBotDepuisRpc,
  creerAttribution,
  creerBotLivreur,
  creerRouteur,
  lireParametresArgent,
  lireParametresAttribution,
  lireParametresBot,
  lireParametresCanaux,
  type Attribution,
  type Fournisseur,
} from "@yamba/coeur";
import { accesCanauxSupabase } from "./acces-canaux-supabase";
import { accesDevisSupabase } from "./acces-devis-supabase";
import { exiger } from "./env";
import { rpcSupabase } from "./rpc-supabase";
import { fournisseurTelegram } from "./telegram";

/** WhatsApp et SMS ne sont pas encore branchés (étape 8 et passerelle SMS) : leur envoi échoue proprement. */
const nonConfigure = (nom: string): Fournisseur => ({
  envoyer: async () => ({ ok: false, erreur: `${nom} n'est pas encore configuré` }),
});

/**
 * Monte le bot livreur et l'attribution avec les vrais services (base Supabase, Telegram). Les paramètres sont relus
 * à chaque appel : modifier un tarif ou un délai dans la table `parametres` s'applique tout de suite.
 */
export async function assembler() {
  const telegram = fournisseurTelegram(exiger("TELEGRAM_BOT_TOKEN"));
  const valeurs = (await accesDevisSupabase().lireParametres()).valeurs;
  const rpc = rpcSupabase();
  const routeur = creerRouteur({
    acces: accesCanauxSupabase(),
    fournisseurs: { telegram, whatsapp: nonConfigure("WhatsApp"), sms: nonConfigure("Le SMS") },
    parametres: lireParametresCanaux(valeurs),
  });

  // Le bot et l'attribution se servent l'un l'autre : le bot demande l'heure estimée et le recalcul du score,
  // l'attribution demande au bot d'envoyer les propositions.
  const attributionPrete: { courante?: Attribution } = {};
  const bot = creerBotLivreur({
    base: baseBotDepuisRpc(rpc),
    routeur,
    parametres: lireParametresBot(valeurs),
    telegram,
    apresAcceptation: (course, livreur) => attributionPrete.courante!.fixerHeureEstimee(course, livreur),
    apresLivraison: (livreur) => attributionPrete.courante!.recalculerLivreur(livreur),
  });
  const attribution = creerAttribution({
    base: baseAttributionDepuisRpc(rpc),
    bot,
    routeur,
    parametres: lireParametresAttribution(valeurs),
    argent: lireParametresArgent(valeurs),
    alerter: (texte) => bot.alerterAdmins(texte),
  });
  attributionPrete.courante = attribution;
  return { telegram, bot, attribution, routeur };
}
