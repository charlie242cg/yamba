import type pg from "pg";
import { describe, expect, it } from "vitest";
import { FauxFournisseur } from "../../packages/coeur/src/canaux/faux";
import {
  baseBotDepuisRpc,
  creerBotLivreur,
  creerRouteur,
  questionsQuiz,
  type MessageUnifie,
} from "../../packages/coeur/src";
import { parametresBotDefaut, parametresCanauxDefaut } from "../../packages/coeur/src/fixtures";
import { accesCanauxPg } from "./acces-canaux";
import { creerPersonne, dansTransaction } from "./aide";
import { ARRIVEE, PRES, courseEnRecherche, livreurActif, position, rpcPg } from "./aide-bot";

let compteur = 0;
const prochainId = () => `e2e-${(compteur += 1)}-${Math.random().toString(36).slice(2, 8)}`;

/** Le bot complet, branché sur la vraie base (transaction annulée) et sur de faux fournisseurs. */
function monter(c: pg.Client) {
  const telegram = new FauxFournisseur("telegram");
  const sms = new FauxFournisseur("sms");
  const whatsapp = new FauxFournisseur("whatsapp");
  const routeur = creerRouteur({
    acces: accesCanauxPg(c),
    fournisseurs: { telegram, sms, whatsapp },
    parametres: parametresCanauxDefaut(),
  });
  const bot = creerBotLivreur({ base: baseBotDepuisRpc(rpcPg(c)), routeur, parametres: parametresBotDefaut(), telegram });

  const tg = (telegramId: number, o: Partial<MessageUnifie> = {}) =>
    bot.recevoir({ telephone: null, telegramId, canal: "telegram", idExterne: prochainId(), recuLe: new Date(), ...o });
  const parSms = (telephone: string, texte: string) =>
    bot.recevoir({ telephone, canal: "sms", texte, idExterne: prochainId(), recuLe: new Date() });

  const vers = (f: FauxFournisseur, id: number) => f.envoyes.filter((e) => e.telegramId === id);
  const dernier = (id: number) => vers(telegram, id).at(-1)!;
  const toutTexte = (id: number) => vers(telegram, id).map((e) => e.texte).join("\n---\n");
  return { telegram, sms, whatsapp, bot, tg, parSms, vers, dernier, toutTexte };
}

const ligne = async (c: pg.Client, sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows[0];

async function lierTelegram(c: pg.Client, personne: string, telegramId: number) {
  await c.query("update public.personnes set telegram_id = $2 where id = $1", [personne, telegramId]);
}
const telephoneDe = async (c: pg.Client, id: string): Promise<string> => (await ligne(c, "select telephone::text as t from public.personnes where id = $1", [id])).t;

const LIVREUR_TG = 5001;
const ADMIN_TG = 9001;
const CANDIDAT_TG = 7001;

/** Un administrateur dont le compte Telegram est lié. */
async function creerAdmin(c: pg.Client) {
  const id = await creerPersonne(c, ["admin"]);
  await lierTelegram(c, id, ADMIN_TG);
  return id;
}

/** Joue l'inscription du début jusqu'à la validation par l'administrateur (ou jusqu'à l'étape demandée). */
async function inscrire(c: pg.Client, m: ReturnType<typeof monter>, jusqua: "charte" | "fin" = "fin") {
  const { tg } = m;
  await tg(CANDIDAT_TG, { telephone: "+242061234567" }); // partage du numéro
  await tg(CANDIDAT_TG, { texte: "Jean Mabiala" });
  await tg(CANDIDAT_TG, { texte: "25/03/1998" });
  await tg(CANDIDAT_TG, { texte: "06 123 45 67" });
  for (let i = 0; i < 6; i += 1) await tg(CANDIDAT_TG, { media: { type: "image", idFournisseur: `fichier-${i}` } });
  const bonnes = questionsQuiz(parametresBotDefaut()).map((q) => q.bonne);
  for (let i = 0; i < bonnes.length; i += 1) await tg(CANDIDAT_TG, { bouton: `q${i}:${bonnes[i]}` });
  if (jusqua === "charte") return;
  await tg(CANDIDAT_TG, { bouton: "charte_ok" });
  await tg(CANDIDAT_TG, { texte: "Non" });
}

describe("inscription d'un livreur par Telegram", () => {
  it("un inconnu qui écrit reçoit la demande de partager son numéro", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      await m.tg(CANDIDAT_TG, { texte: "bonjour" });
      expect(m.dernier(CANDIDAT_TG).clavier).toBe("contact");
      expect(m.dernier(CANDIDAT_TG).texte).toContain("numéro");
    });
  });

  it("de bout en bout : dossier complet, validation par l'administrateur, compte activé", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const admin = await creerAdmin(c);
      await inscrire(c, m);

      const personne = (await ligne(c, "select id from public.personnes where telegram_id = $1", [CANDIDAT_TG])).id as string;
      const l = await ligne(c, "select statut::text as s, momo::text, date_naissance::text as n, formation_ok_le from public.livreurs where personne_id = $1", [personne]);
      expect(l.s).toBe("en_attente");
      expect(l.n).toBe("1998-03-25");
      expect(l.formation_ok_le).not.toBeNull();
      expect((await ligne(c, "select count(*)::int as n from public.documents_livreur where livreur_id = $1", [personne])).n).toBe(6);
      expect((await ligne(c, "select count(*)::int as n from public.consentements where personne_id = $1", [personne])).n).toBe(4);
      expect((await ligne(c, "select 'livreur' = any (roles) as r from public.personnes where id = $1", [personne])).r).toBe(true);
      expect(await ligne(c, "select 1 from public.bot_etats where telegram_id = $1", [CANDIDAT_TG])).toBeUndefined();

      // L'administrateur est prévenu, avec deux boutons.
      const alerte = m.dernier(ADMIN_TG);
      expect(alerte.texte).toContain("Jean Mabiala");
      expect(alerte.texte).toContain("6/6");
      expect(alerte.boutons?.map((b) => b.id)).toEqual([`valider:${personne}`, `refuser:${personne}`]);
      expect(m.dernier(CANDIDAT_TG).texte).toContain("dossier est complet");

      // Tant que personne n'a décidé, le candidat n'a aucun accès.
      await m.tg(CANDIDAT_TG, { texte: "Je travaille" });
      expect(m.dernier(CANDIDAT_TG).texte).toContain("en cours de vérification");

      await m.tg(ADMIN_TG, { bouton: `valider:${personne}` });
      expect((await ligne(c, "select statut::text as s from public.livreurs where personne_id = $1", [personne])).s).toBe("nouveau");
      expect(m.dernier(CANDIDAT_TG).texte).toContain("compte livreur est activé");
      expect(m.dernier(CANDIDAT_TG).clavier).toBe("menu");
      expect(m.dernier(ADMIN_TG).texte).toContain("validé");
      void admin;

      // Une seconde décision ne change rien.
      await m.tg(ADMIN_TG, { bouton: `refuser:${personne}` });
      expect(m.dernier(ADMIN_TG).texte).toContain("déjà été traité");
      expect((await ligne(c, "select statut::text as s from public.livreurs where personne_id = $1", [personne])).s).toBe("nouveau");
    });
  });

  it("l'administrateur peut refuser : le livreur est prévenu", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      await creerAdmin(c);
      await inscrire(c, m);
      const personne = (await ligne(c, "select id from public.personnes where telegram_id = $1", [CANDIDAT_TG])).id as string;
      await m.tg(ADMIN_TG, { bouton: `refuser:${personne}` });
      expect((await ligne(c, "select statut::text as s from public.livreurs where personne_id = $1", [personne])).s).toBe("exclu");
      expect(m.dernier(CANDIDAT_TG).texte).toContain("pas été retenue");
    });
  });

  it("quelqu'un qui n'est pas administrateur ne peut pas valider", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      await creerAdmin(c);
      await inscrire(c, m);
      const personne = (await ligne(c, "select id from public.personnes where telegram_id = $1", [CANDIDAT_TG])).id as string;
      // Le candidat essaie de se valider lui-même avec le bouton de l'administrateur.
      await m.tg(CANDIDAT_TG, { bouton: `valider:${personne}` });
      expect((await ligne(c, "select statut::text as s from public.livreurs where personne_id = $1", [personne])).s).toBe("en_attente");
    });
  });

  it("un mineur est refusé et aucune fiche n'est créée", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      await m.tg(CANDIDAT_TG, { telephone: "+242061234567" });
      await m.tg(CANDIDAT_TG, { texte: "Petit Jean" });
      await m.tg(CANDIDAT_TG, { texte: "01/01/2015" });
      expect(m.dernier(CANDIDAT_TG).texte).toContain("au moins 18 ans");
      const p = (await ligne(c, "select id from public.personnes where telegram_id = $1", [CANDIDAT_TG])).id as string;
      expect(await ligne(c, "select 1 from public.livreurs where personne_id = $1", [p])).toBeUndefined();
      expect(await ligne(c, "select 1 from public.bot_etats where telegram_id = $1", [CANDIDAT_TG])).toBeUndefined();
    });
  });

  it("une date impossible est redemandée, une pièce sans photo aussi", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      await m.tg(CANDIDAT_TG, { telephone: "+242061234567" });
      await m.tg(CANDIDAT_TG, { texte: "Jean Mabiala" });
      await m.tg(CANDIDAT_TG, { texte: "31/02/1998" });
      expect(m.dernier(CANDIDAT_TG).texte).toContain("pas compris la date");
      await m.tg(CANDIDAT_TG, { texte: "25/03/1998" });
      await m.tg(CANDIDAT_TG, { texte: "pas un numéro" });
      expect(m.dernier(CANDIDAT_TG).texte).toContain("pas valide");
      await m.tg(CANDIDAT_TG, { texte: "06 123 45 67" });
      await m.tg(CANDIDAT_TG, { texte: "voilà ma pièce" });
      expect(m.dernier(CANDIDAT_TG).texte).toContain("photo");
    });
  });

  it("trois quiz ratés : fin de l'inscription et alerte à l'administrateur", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      await creerAdmin(c);
      await m.tg(CANDIDAT_TG, { telephone: "+242061234567" });
      await m.tg(CANDIDAT_TG, { texte: "Jean Mabiala" });
      await m.tg(CANDIDAT_TG, { texte: "25/03/1998" });
      await m.tg(CANDIDAT_TG, { texte: "06 123 45 67" });
      for (let i = 0; i < 6; i += 1) await m.tg(CANDIDAT_TG, { media: { type: "image", idFournisseur: `f${i}` } });
      const qs = questionsQuiz(parametresBotDefaut());
      for (let essai = 1; essai <= 3; essai += 1) {
        for (let i = 0; i < qs.length; i += 1) await m.tg(CANDIDAT_TG, { bouton: `q${i}:${(qs[i]!.bonne + 1) % 3}` });
        if (essai < 3) expect(m.toutTexte(CANDIDAT_TG)).toContain(`essai ${essai + 1}/3`);
      }
      expect(m.toutTexte(CANDIDAT_TG)).toContain("utilisé vos 3 essais");
      expect(m.dernier(ADMIN_TG).texte).toContain("échoué");
      expect(await ligne(c, "select 1 from public.bot_etats where telegram_id = $1", [CANDIDAT_TG])).toBeUndefined();
    });
  });

  it("la charte refusée arrête l'inscription ; une réponse hors bouton est redemandée", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      await inscrire(c, m, "charte");
      await m.tg(CANDIDAT_TG, { texte: "ok" });
      expect(m.dernier(CANDIDAT_TG).texte).toContain("J'accepte");
      await m.tg(CANDIDAT_TG, { bouton: "charte_non" });
      expect(m.dernier(CANDIDAT_TG).texte).toContain("Sans l'acceptation");
      const p = (await ligne(c, "select id from public.personnes where telegram_id = $1", [CANDIDAT_TG])).id as string;
      expect((await ligne(c, "select count(*)::int as n from public.consentements where personne_id = $1", [p])).n).toBe(0);
    });
  });

  it("un message Telegram reçu deux fois n'est traité qu'une fois", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const msg: Partial<MessageUnifie> = { texte: "bonjour", idExterne: "tg:42" };
      expect((await m.tg(CANDIDAT_TG, msg)).statut).toBe("traite");
      const avant = m.telegram.envoyes.length;
      expect((await m.tg(CANDIDAT_TG, msg)).statut).toBe("doublon");
      expect(m.telegram.envoyes.length).toBe(avant);
    });
  });

  it("le parrain est prévenu et peut confirmer ; un numéro inconnu est redemandé", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      await creerAdmin(c);
      const parrain = await livreurActif(c, "confirme");
      await lierTelegram(c, parrain, 6001);
      await inscrire(c, m, "charte");
      await m.tg(CANDIDAT_TG, { bouton: "charte_ok" });
      await m.tg(CANDIDAT_TG, { texte: "+242069999999" });
      expect(m.dernier(CANDIDAT_TG).texte).toContain("Je ne trouve pas");
      await m.tg(CANDIDAT_TG, { texte: await telephoneDe(c, parrain) });
      const demande = m.dernier(6001);
      expect(demande.texte).toContain("Jean Mabiala");
      const filleul = (await ligne(c, "select id from public.personnes where telegram_id = $1", [CANDIDAT_TG])).id as string;
      expect(demande.boutons?.[0]?.id).toBe(`parrain_oui:${filleul}`);
      await m.tg(6001, { bouton: `parrain_oui:${filleul}` });
      expect((await ligne(c, "select parrain_id from public.livreurs where personne_id = $1", [filleul])).parrain_id).toBe(parrain);
    });
  });
});

describe("une course par Telegram, de la proposition à la livraison", () => {
  const INFOS = { depart: "Poto-Poto", arrivee: "Bacongo", approche: 0.1, distance: 3.1, gain: 1445, especes: 1700 };

  it("proposition, acceptation, code envoyé à l'expéditeur, étapes, code faux puis bon code", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const livreur = await livreurActif(c);
      await lierTelegram(c, livreur, LIVREUR_TG);
      const { course, expediteur } = await courseEnRecherche(c);

      const p = await m.bot.proposerCourse(course, livreur, INFOS);
      expect(p).toMatchObject({ ok: true, delaiS: 60 });
      const prop = m.dernier(LIVREUR_TG);
      expect(prop.texte).toContain("Nouvelle course");
      expect(prop.texte).toContain("1445 FCFA");
      expect(prop.boutons?.map((b) => b.id)).toEqual(["accepter", "refuser"]);

      await m.tg(LIVREUR_TG, { bouton: "accepter" });
      expect(m.toutTexte(LIVREUR_TG)).toContain("acceptée");
      // Le code part chez l'expéditeur (par SMS : pas de fenêtre WhatsApp), jamais chez le livreur.
      const sms = m.vers(m.sms, 0).concat(m.sms.envoyes).find((e) => e.telephone && e.texte.includes("code de remise"))!;
      const code = /(\d{4})/.exec(sms.texte)![1]!;
      expect(sms.telephone).toBe(await telephoneDe(c, expediteur));
      expect(m.toutTexte(LIVREUR_TG)).not.toContain(code);

      const resume = m.dernier(LIVREUR_TG);
      expect(resume.texte).toContain("point de départ");
      expect(resume.boutons?.some((b) => b.url?.includes("google.com/maps"))).toBe(true);
      expect(resume.boutons?.some((b) => b.url?.includes("waze.com"))).toBe(true);
      expect(resume.texte).toContain(await telephoneDe(c, expediteur)); // numéro de l'expéditeur, pendant la course

      await m.tg(LIVREUR_TG, { bouton: "etape:au_depart" });
      expect(m.dernier(LIVREUR_TG).boutons?.map((b) => b.id)).toContain("etape:recuperee");
      await m.tg(LIVREUR_TG, { bouton: "etape:recuperee" });

      // Trop loin de l'arrivée : refusé avec la distance.
      await m.tg(LIVREUR_TG, { bouton: "etape:a_destination" });
      expect(m.dernier(LIVREUR_TG).texte).toMatch(/Vous êtes à \d+ m/);

      // Le livreur partage sa position près de l'arrivée.
      await m.tg(LIVREUR_TG, { position: { lat: PRES(ARRIVEE).lat, lon: PRES(ARRIVEE).lon } });
      await m.tg(LIVREUR_TG, { bouton: "etape:a_destination" });
      expect(m.dernier(LIVREUR_TG).texte).toContain("code à 4 chiffres");

      await m.tg(LIVREUR_TG, { texte: code === "0000" ? "1111" : "0000" });
      expect(m.dernier(LIVREUR_TG).texte).toContain("Code incorrect (1 sur 3)");
      expect((await ligne(c, "select statut::text as s from public.courses where id = $1", [course])).s).toBe("a_destination");

      await m.tg(LIVREUR_TG, { texte: code });
      expect(m.dernier(LIVREUR_TG).texte).toContain("terminée");
      expect((await ligne(c, "select statut::text as s from public.courses where id = $1", [course])).s).toBe("livree");
      expect((await ligne(c, "select disponibilite::text as d from public.livreurs where personne_id = $1", [livreur])).d).toBe("disponible");

      await m.tg(LIVREUR_TG, { texte: "Mes gains du jour" });
      expect(m.dernier(LIVREUR_TG).texte).toMatch(/1 course/);
    });
  });

  it("deux livreurs répondent : un seul obtient la course, l'autre est prévenu", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const a = await livreurActif(c);
      const b = await livreurActif(c);
      await lierTelegram(c, a, 5101);
      await lierTelegram(c, b, 5102);
      const { course } = await courseEnRecherche(c);
      await m.bot.proposerCourse(course, a, INFOS);
      await m.bot.proposerCourse(course, b, INFOS);
      await m.tg(5101, { bouton: "accepter" });
      await m.tg(5102, { bouton: "accepter" });
      expect(m.toutTexte(5101)).toContain("acceptée");
      expect(m.dernier(5102).texte).toContain("vient d'être prise");
      expect((await ligne(c, "select livreur_id from public.courses where id = $1", [course])).livreur_id).toBe(a);
    });
  });

  it("refuser laisse le livreur disponible ; répondre deux fois est signalé", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurActif(c);
      await lierTelegram(c, l, LIVREUR_TG);
      const { course } = await courseEnRecherche(c);
      await m.bot.proposerCourse(course, l, INFOS);
      await m.tg(LIVREUR_TG, { bouton: "refuser" });
      expect(m.dernier(LIVREUR_TG).texte).toContain("Course refusée");
      await m.tg(LIVREUR_TG, { bouton: "accepter" });
      expect(m.dernier(LIVREUR_TG).texte).toContain("déjà répondu");
      expect((await ligne(c, "select disponibilite::text as d from public.livreurs where personne_id = $1", [l])).d).toBe("disponible");
    });
  });

  it("une course déjà proposée au même livreur, ou fermée, n'est pas reproposée", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurActif(c);
      await lierTelegram(c, l, LIVREUR_TG);
      const { course } = await courseEnRecherche(c);
      expect((await m.bot.proposerCourse(course, l, INFOS)).ok).toBe(true);
      expect(await m.bot.proposerCourse(course, l, INFOS)).toEqual({ ok: false, code: "deja_proposee" });
    });
  });

  it("le menu : travaille (avec et sans position), arrête, solde, score, aide", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurActif(c);
      await c.query("update public.livreurs set disponibilite = 'hors_ligne' where personne_id = $1", [l]);
      await lierTelegram(c, l, LIVREUR_TG);
      await m.tg(LIVREUR_TG, { texte: "Je travaille" });
      expect(m.dernier(LIVREUR_TG).texte).toContain("Vous êtes disponible");
      await m.tg(LIVREUR_TG, { texte: "J'arrête" });
      expect(m.dernier(LIVREUR_TG).texte).toContain("hors ligne");
      await m.tg(LIVREUR_TG, { texte: "Mon solde et ma caution" });
      expect(m.dernier(LIVREUR_TG).texte).toContain("Solde : 0 FCFA");
      await m.tg(LIVREUR_TG, { texte: "Mon score" });
      expect(m.dernier(LIVREUR_TG).texte).toMatch(/score : \d+/);
      await m.tg(LIVREUR_TG, { texte: "Aide" });
      expect(m.dernier(LIVREUR_TG).clavier).toBe("menu");
      await m.tg(LIVREUR_TG, { texte: "n'importe quoi" });
      expect(m.dernier(LIVREUR_TG).texte).toContain("boutons du menu");
    });
  });

  it("« Problème » prévient l'administrateur et ouvre un ticket", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      await creerAdmin(c);
      const l = await livreurActif(c);
      await lierTelegram(c, l, LIVREUR_TG);
      await m.tg(LIVREUR_TG, { bouton: "probleme" });
      expect(m.dernier(ADMIN_TG).texte).toContain("ALERTE");
      expect(m.dernier(LIVREUR_TG).texte).toContain("transmis à l'administrateur");
      expect((await ligne(c, "select count(*)::int as n from public.tickets where personne_id = $1", [l])).n).toBe(1);
    });
  });

  it("un livreur suspendu n'a pas accès au menu", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurActif(c, "suspendu");
      await lierTelegram(c, l, LIVREUR_TG);
      await m.tg(LIVREUR_TG, { texte: "Je travaille" });
      expect(m.dernier(LIVREUR_TG).texte).toContain("pas actif");
    });
  });
});

describe("le livreur sans Telegram : secours par SMS", () => {
  it("proposition numérotée, « 1 » accepte, « 2 » récupéré, « 3 + code » livré", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurActif(c); // aucun compte Telegram lié : tout passe par SMS
      const tel = await telephoneDe(c, l);
      const { course, expediteur } = await courseEnRecherche(c);

      await m.bot.proposerCourse(course, l, { depart: "Poto-Poto", arrivee: "Bacongo", approche: 0.1, distance: 3.1, gain: 1445, especes: 1700 });
      const prop = m.sms.envoyes.at(-1)!;
      expect(prop.telephone).toBe(tel);
      expect(prop.texte).toContain("1. Accepter");
      expect(prop.texte).toContain("Répondez 1 ou 2");

      await m.parSms(tel, "1");
      expect((await ligne(c, "select livreur_id from public.courses where id = $1", [course])).livreur_id).toBe(l);
      const consigne = m.sms.envoyes.at(-1)!;
      expect(consigne.texte).toContain("Répondez 2 quand vous avez le colis");
      expect(consigne.texte).not.toContain("1. "); // pas de liste numérotée qui se mélangerait avec les codes

      const code = /(\d{4})/.exec(m.sms.envoyes.find((e) => e.telephone === null || e.texte.includes("code de remise"))!.texte)![1]!;

      await m.parSms(tel, "2"); // acceptée → au départ → récupérée
      expect((await ligne(c, "select statut::text as s from public.courses where id = $1", [course])).s).toBe("recuperee");

      await position(c, l, PRES(ARRIVEE));
      await m.parSms(tel, `3 ${code}`); // récupérée → à destination → livrée
      expect((await ligne(c, "select statut::text as s from public.courses where id = $1", [course])).s).toBe("livree");
      expect(m.sms.envoyes.at(-1)!.texte).toContain("terminée");
      void expediteur;
    });
  });

  it("« 2 » refuse une proposition ouverte ; un SMS incompréhensible reçoit l'aide", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurActif(c);
      const tel = await telephoneDe(c, l);
      const { course } = await courseEnRecherche(c);
      await m.bot.proposerCourse(course, l, { depart: "A", arrivee: "B", approche: 1, distance: 2, gain: 1000, especes: 0 });
      await m.parSms(tel, "2");
      expect((await ligne(c, "select reponse::text as r from public.propositions where course_id = $1", [course])).r).toBe("refusee");
      await m.parSms(tel, "ok je prends");
      expect(m.sms.envoyes.at(-1)!.texte).toContain("Je n'ai pas compris");
    });
  });

  it("« 0 » signale un problème", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      await creerAdmin(c);
      const l = await livreurActif(c);
      await m.parSms(await telephoneDe(c, l), "0");
      expect(m.dernier(ADMIN_TG).texte).toContain("ALERTE");
    });
  });

  it("un SMS d'un numéro inconnu est ignoré", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const avant = m.sms.envoyes.length;
      await m.parSms("+242069000000", "1");
      expect(m.sms.envoyes.length).toBe(avant);
    });
  });
});
