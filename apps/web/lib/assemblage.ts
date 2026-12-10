import "server-only";
import {
  baseAttributionDepuisRpc,
  baseBotDepuisRpc,
  baseClientDepuisRpc,
  creerAttribution,
  creerBotClient,
  creerBotLivreur,
  creerRouteur,
  creerServiceIA,
  lireParametresArgent,
  lireParametresAttribution,
  lireParametresBot,
  lireParametresCanaux,
  lireParametresClient,
  type Attribution,
  type Fournisseur,
  type FournisseurIA,
} from "@yamba/coeur";
import { accesCanauxSupabase } from "./acces-canaux-supabase";
import { accesDevisSupabase } from "./acces-devis-supabase";
import { exiger } from "./env";
import { fournisseurIAHttp } from "./ia-http";
import { rpcSupabase } from "./rpc-supabase";
import { fournisseurTelegram } from "./telegram";

/**
 * L'envoi réel par WhatsApp et par la passerelle SMS n'est pas encore écrit : je n'ai pas la documentation des fournisseurs
 * (cahier, section 17). Leur envoi échoue proprement, et le routeur bascule sur l'autre canal ou la page de suivi.
 */
const nonConfigure = (nom: string): Fournisseur => ({
  envoyer: async () => ({ ok: false, erreur: `${nom} n'est pas encore configuré` }),
});

/** IA non configurée : chaque appel échoue, et le bot passe en mode dégradé (mots-clés et boutons, section 8.6). */
const iaNonConfiguree: FournisseurIA = {
  modele: "non-configure",
  comprendre: async () => {
    throw new Error("IA non configurée");
  },
  repondre: async () => {
    throw new Error("IA non configurée");
  },
  transcrire: async () => {
    throw new Error("IA non configurée");
  },
};

function fournisseurIA(): FournisseurIA {
  const url = process.env.IA_API_URL;
  const cle = process.env.IA_API_KEY;
  const modele = process.env.IA_MODELE;
  if (!url || !cle || !modele) return iaNonConfiguree;
  const cout = Number(process.env.IA_COUT_FCFA_PAR_MILLION_JETONS);
  return fournisseurIAHttp({ url, cle, modele, ...(Number.isFinite(cout) && cout > 0 ? { fcfaParMillionJetons: cout } : {}) });
}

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

  // Parcours client (WhatsApp, SMS) : l'IA comprend, le code décide. Pas de passerelle de paiement avant l'étape 9 :
  // le bot dit alors que le paiement en ligne est indisponible et propose les espèces aux clients fiables.
  const baseClient = baseClientDepuisRpc(rpc);
  const botClient = creerBotClient({
    base: baseClient,
    routeur,
    ia: creerServiceIA({
      fournisseur: fournisseurIA(),
      journal: {
        enregistrer: (l) =>
          baseClient.journaliserIA({
            tache: l.tache,
            modele: l.modele,
            entree: l.entree,
            sortie: { ...(l.sortie as object), degrade: l.degrade },
            dureeMs: l.dureeMs,
            cout: l.coutFcfa,
          }),
      },
    }),
    devis: accesDevisSupabase(),
    parametres: lireParametresClient(valeurs),
    argent: lireParametresArgent(valeurs),
    lienSuivi: (jeton) => `${exiger("APP_URL").replace(/\/$/, "")}/suivi/${jeton}`,
    apresNote: (livreur) => attribution.recalculerLivreur(livreur),
  });
  const baseBot = baseBotDepuisRpc(rpc);
  const estLivreur = async (telephone: string) => (await baseBot.trouverPersonne(telephone))?.livreur_statut != null;

  return { telegram, bot, botLivreur: bot, botClient, attribution, routeur, estLivreur };
}
