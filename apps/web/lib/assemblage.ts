import "server-only";
import { after } from "next/server";
import {
  baseAdministrationDepuisRpc,
  baseAttributionDepuisRpc,
  basePaiementDepuisRpc,
  baseBotDepuisRpc,
  baseClientDepuisRpc,
  creerAttribution,
  creerServiceAdministration,
  creerBotClient,
  creerBotLivreur,
  creerRouteur,
  creerServiceIA,
  creerServicePaiement,
  creerYabetoo,
  fournisseurWhatsApp,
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
  type ServiceAdministration,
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

/**
 * WhatsApp n'est ouvert que si la clé API ET l'identifiant du compte sont configurés (variables du serveur en ligne).
 * Sinon l'envoi échoue proprement et le routeur bascule sur le SMS ou la page de suivi.
 */
function fournisseurWhatsAppConfigure(lireConversation: (telephone: string) => Promise<string | null>): Fournisseur {
  const cle = process.env.WHATSAPP_API_KEY;
  const compteId = process.env.WHATSAPP_COMPTE_ID;
  if (!cle || !compteId) return nonConfigure("WhatsApp");
  return fournisseurWhatsApp({ cle, compteId, lireConversation });
}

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
    fournisseurs: {
      telegram,
      whatsapp: fournisseurWhatsAppConfigure(async (tel) => ((await rpc("wa_conversation_lire", { p_telephone: tel })) as string | null) ?? null),
      sms: nonConfigure("Le SMS"),
    },
    parametres: lireParametresCanaux(valeurs),
    // WhatsApp sans boutons : « Répondez 1, 2 ou 3 », et un « 1 » reçu est rattaché à la dernière question.
    whatsappEnListe: true,
  });

  // Le bot et l'attribution se servent l'un l'autre : le bot demande l'heure estimée et le recalcul du score,
  // l'attribution demande au bot d'envoyer les propositions.
  const attributionPrete: { courante?: Attribution } = {};
  const administrationPrete: { courante?: ServiceAdministration } = {};
  const bot = creerBotLivreur({
    base: baseBotDepuisRpc(rpc),
    routeur,
    parametres: lireParametresBot(valeurs),
    telegram,
    apresAcceptation: (course, livreur) => attributionPrete.courante!.fixerHeureEstimee(course, livreur),
    apresLivraison: async (livreur, course) => {
      // L'argent d'abord : si le score échoue, la course est quand même inscrite (le suivi de chaque minute rattrape le reste).
      await administrationPrete.courante!.comptabiliser(course);
      await attributionPrete.courante!.recalculerLivreur(livreur);
    },
    administration: (texte, adminId) => administrationPrete.courante!.commande(texte, adminId),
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

  // Administration (étape 10) : grand livre à la livraison, règlement du soir, réconciliation, rapport, commandes /.
  const baseAdmin = baseAdministrationDepuisRpc(rpc);
  const baseBotAdmin = baseBotDepuisRpc(rpc);
  const baseLivraison = basePaiementDepuisRpc(rpc);
  const administration = creerServiceAdministration({
    testerIA: async () => {
      const ia = fournisseurIA();
      const debut = Date.now();
      try {
        const r = await ia.comprendre({ texte: "Je veux envoyer un colis de Poto-Poto à Bacongo", contexte: { etape: "accueil", canal: "telegram" } });
        const v = r.valeur as { intention?: unknown; depart?: unknown; arrivee?: unknown } | null;
        return `✅ L'IA répond (${ia.modele}, ${Date.now() - debut} ms).\nIntention comprise : ${String(v?.intention ?? "?")}\nDépart : ${String(v?.depart ?? "?")} · Arrivée : ${String(v?.arrivee ?? "?")}${r.coutFcfa !== undefined ? `\nCoût de l'essai : ${r.coutFcfa.toFixed(2)} FCFA` : ""}`;
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        const aide = /non configur/i.test(m) ? "Les trois variables IA_API_KEY, IA_API_URL et IA_MODELE doivent être dans Vercel, puis il faut redéployer." : /401|403/.test(m) ? "La clé est refusée : vérifiez-la." : /402/.test(m) ? "Crédit épuisé chez le fournisseur." : /404/.test(m) ? "Adresse ou modèle introuvable : vérifiez IA_API_URL et IA_MODELE." : "";
        return `⛔ L'IA ne répond pas : ${m}.${aide ? `\n${aide}` : ""}\nLe bot reste en mode dégradé (mots-clés et boutons).`;
      }
    },
    base: baseAdmin,
    paiements: baseLivraison,
    parametres: async () => lireParametresArgent((await accesDevisSupabase().lireParametres()).valeurs),
    avertirAdmins: async (texte) => {
      for (const id of await baseBotAdmin.admins()) {
        await routeur.envoyer({ personneId: id, modele: "bot_reponse", variables: { texte }, repondreSur: "telegram" });
      }
    },
    avertirLivreur: async (livreur, texte) => {
      await routeur.envoyer({ personneId: livreur, modele: "bot_reponse", variables: { texte } });
    },
  });
  administrationPrete.courante = administration;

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

  const memoriserConversation = async (telephone: string, conversation: string) => {
    await rpc("wa_conversation_memoriser", { p_telephone: telephone, p_conversation: conversation });
  };

  return { telegram, bot, botLivreur: bot, botClient, paiements, attribution, administration, routeur, estLivreur, memoriserConversation };
}
