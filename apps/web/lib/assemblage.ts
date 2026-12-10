import "server-only";
import { after } from "next/server";
import {
  baseAttributionDepuisRpc,
  basePaiementDepuisRpc,
  baseBotDepuisRpc,
  baseClientDepuisRpc,
  creerAttribution,
  creerBotClient,
  creerBotLivreur,
  creerRouteur,
  creerServiceIA,
  creerServicePaiement,
  creerYabetoo,
  type BotClient,
  type PasserellePaiement,
  type ServicePaiement,
  type Yabetoo,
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
 * Yabetoo n'est ouvert que si la clé secrète ET l'adresse de reçu sont configurées (variables du serveur en ligne, jamais
 * dans le dépôt). Sinon le bot dit « paiement en ligne indisponible » et seuls les clients fiables paient en espèces.
 * Le bac à sable est l'adresse par défaut : la production se choisit en changeant YABETOO_BASE_URL.
 */
function fournisseurYabetoo(): Yabetoo | null {
  const cle = process.env.YABETOO_SECRET_KEY;
  const emailRecu = process.env.YABETOO_EMAIL_RECU;
  if (!cle || !emailRecu) return null;
  return creerYabetoo({ cleSecrete: cle, urlBase: process.env.YABETOO_BASE_URL ?? "https://pay.sandbox.yabetoopay.com", emailRecu });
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

  // Paiement en ligne (étape 9). Le service et le bot client se servent l'un l'autre : le bot demande le paiement, le service
  // lui dit le résultat (après avoir revérifié chez Yabetoo). La confirmation (30 à 60 s) tourne après la réponse au client.
  const yabetoo = fournisseurYabetoo();
  const botClientPret: { courant?: BotClient } = {};
  const paiements: ServicePaiement | null = yabetoo
    ? creerServicePaiement({
        base: basePaiementDepuisRpc(rpc),
        yabetoo,
        arrierePlan: (travail) => after(() => travail),
        surResultat: (issue, info) => botClientPret.courant!.paiementTermine(issue, info),
        alerter: (texte) => bot.alerterAdmins(texte),
      })
    : null;
  const passerelle: PasserellePaiement | null = paiements
    ? {
        demander: async (d) => {
          const r = await paiements.demander({ course: d.course, payeurTel: d.payeurTel, operateur: d.operateur });
          return r.ok ? { ok: true, demarrer: r.demarrer } : { ok: false, code: r.code };
        },
      }
    : null;

  // Parcours client (WhatsApp, SMS) : l'IA comprend, le code décide. Sans Yabetoo configuré, le bot dit que le paiement en
  // ligne est indisponible et propose les espèces aux clients fiables.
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
    ...(passerelle ? { paiement: passerelle } : {}),
    lienSuivi: (jeton) => `${exiger("APP_URL").replace(/\/$/, "")}/suivi/${jeton}`,
    apresNote: (livreur) => attribution.recalculerLivreur(livreur),
  });
  botClientPret.courant = botClient;
  const baseBot = baseBotDepuisRpc(rpc);
  const estLivreur = async (telephone: string) => (await baseBot.trouverPersonne(telephone))?.livreur_statut != null;

  return { telegram, bot, botLivreur: bot, botClient, paiements, attribution, routeur, estLivreur };
}
