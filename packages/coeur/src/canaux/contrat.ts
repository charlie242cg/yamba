// Scénarios du routeur, joués contre les deux versions de l'accès aux données (mémoire et Postgres).
// Jamais importé par le code de production.
import { describe, expect, it } from "vitest";
import { parametresCanauxDefaut } from "../fixtures";
import { FauxFournisseur } from "./faux";
import { creerRouteur, type AccesCanaux } from "./routeur";
import type { MessageUnifie, PersonneRoutage } from "./types";

export interface LigneMessage {
  canal: string;
  sens: string;
  contenu: string | null;
  media: Record<string, any> | null;
  statutEnvoi: string | null;
}

export interface ContexteContrat {
  acces: AccesCanaux;
  ajouterPersonne(p: Partial<PersonneRoutage>): Promise<PersonneRoutage>;
  messagesDe(personneId: string): Promise<LigneMessage[]>;
  personne(id: string): Promise<PersonneRoutage>;
}

export type Avec = (corps: (ctx: ContexteContrat) => Promise<void>) => Promise<void>;

/** Instant « présent » des scénarios. */
const MAINTENANT = new Date("2026-12-10T12:00:00Z");
const HEURE = 3_600_000;
const avant = (heures: number) => new Date(MAINTENANT.getTime() - heures * HEURE);
/** Une réponse reçue « après » tout message sorti pendant le test, quelle que soit l'horloge de la base. */
const apresMaintenant = () => new Date(Date.now() + 60_000);

function monter(ctx: ContexteContrat) {
  const whatsapp = new FauxFournisseur("whatsapp");
  const telegram = new FauxFournisseur("telegram");
  const sms = new FauxFournisseur("sms");
  const routeur = creerRouteur({
    acces: ctx.acces,
    fournisseurs: { whatsapp, telegram, sms },
    parametres: parametresCanauxDefaut(),
    maintenant: () => MAINTENANT,
  });
  return { routeur, whatsapp, telegram, sms };
}

let compteur = 0;
export function telephoneUnique(): string {
  compteur += 1;
  return `+2420${String(6_000_000 + compteur * 37 + Math.floor(Math.random() * 30)).padStart(8, "0")}`.slice(0, 13);
}

const entrant = (m: Partial<MessageUnifie> & { idExterne: string; canal: MessageUnifie["canal"] }): MessageUnifie => ({
  telephone: null,
  recuLe: MAINTENANT,
  ...m,
});

export function contratRouteur(nom: string, avec: Avec): void {
  describe(`routeur de canaux (${nom})`, () => {
    describe("entrée", () => {
      it("crée la personne, enregistre le message et ignore un identifiant déjà vu", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const tel = telephoneUnique();
          const m = entrant({ canal: "whatsapp", telephone: tel, texte: "Bonjour", idExterne: "wamid.1" });
          const a = await routeur.recevoir(m);
          expect(a.statut).toBe("recu");
          if (a.statut !== "recu") return;
          expect(a.personneId).not.toBeNull();
          const b = await routeur.recevoir(m);
          expect(b.statut).toBe("doublon");
          const lignes = (await ctx.messagesDe(a.personneId!)).filter((x) => x.sens === "entrant");
          expect(lignes).toHaveLength(1);
          expect(lignes[0]!.contenu).toBe("Bonjour");
        });
      });

      it("le même identifiant sur deux canaux différents n'est pas un doublon", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const tel = telephoneUnique();
          expect((await routeur.recevoir(entrant({ canal: "whatsapp", telephone: tel, texte: "a", idExterne: "X1" }))).statut).toBe("recu");
          expect((await routeur.recevoir(entrant({ canal: "sms", telephone: tel, texte: "a", idExterne: "X1" }))).statut).toBe("recu");
        });
      });

      it("un utilisateur Telegram inconnu, sans numéro, est enregistré sans personne", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const r = await routeur.recevoir(entrant({ canal: "telegram", telegramId: 987654321, texte: "/start", idExterne: `tg:${telephoneUnique()}` }));
          expect(r.statut).toBe("recu");
          if (r.statut === "recu") expect(r.personneId).toBeNull();
        });
      });

      it("partager son numéro lie le compte Telegram à la personne", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const tel = telephoneUnique();
          const tgId = 5_000_000_000 + compteur;
          const r = await routeur.recevoir(entrant({ canal: "telegram", telegramId: tgId, telephone: tel, idExterne: `tg:${tgId}:1` }));
          if (r.statut !== "recu") throw new Error("message non reçu");
          expect((await ctx.personne(r.personneId!)).telegramId).toBe(tgId);
          // Un message suivant, sans numéro, retrouve la même personne.
          const suite = await routeur.recevoir(entrant({ canal: "telegram", telegramId: tgId, texte: "dispo", idExterne: `tg:${tgId}:2` }));
          if (suite.statut === "recu") expect(suite.personneId).toBe(r.personneId);
        });
      });
    });

    describe("règle des 24 h WhatsApp", () => {
      it("un message WhatsApp reçu ouvre la fenêtre : la réponse part par WhatsApp", async () => {
        await avec(async (ctx) => {
          const { routeur, whatsapp, sms } = monter(ctx);
          const r = await routeur.recevoir(entrant({ canal: "whatsapp", telephone: telephoneUnique(), texte: "Salut", idExterne: "w1", recuLe: avant(1) }));
          if (r.statut !== "recu") throw new Error("message non reçu");
          const e = await routeur.envoyer({ personneId: r.personneId!, modele: "course_livree" });
          expect(e).toMatchObject({ statut: "envoye", canal: "whatsapp" });
          expect(whatsapp.envoyes).toHaveLength(1);
          expect(sms.envoyes).toHaveLength(0);
        });
      });

      it("hors fenêtre (25 h) : le message part par SMS, WhatsApp n'est pas appelé", async () => {
        await avec(async (ctx) => {
          const { routeur, whatsapp, sms } = monter(ctx);
          const r = await routeur.recevoir(entrant({ canal: "whatsapp", telephone: telephoneUnique(), texte: "Salut", idExterne: "w2", recuLe: avant(25) }));
          if (r.statut !== "recu") throw new Error("message non reçu");
          const e = await routeur.envoyer({ personneId: r.personneId!, modele: "course_livree" });
          expect(e).toMatchObject({ statut: "envoye", canal: "sms" });
          expect(whatsapp.envoyes).toHaveLength(0);
          expect(sms.envoyes).toHaveLength(1);
        });
      });

      it("23 h 59 : ouvert ; 24 h pile : fermé", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const a = await ctx.ajouterPersonne({ telephone: telephoneUnique(), waDerniereEntreeLe: new Date(MAINTENANT.getTime() - 24 * HEURE + 60_000) });
          const b = await ctx.ajouterPersonne({ telephone: telephoneUnique(), waDerniereEntreeLe: avant(24) });
          expect(await routeur.envoyer({ personneId: a.id, modele: "course_livree" })).toMatchObject({ canal: "whatsapp" });
          expect(await routeur.envoyer({ personneId: b.id, modele: "course_livree" })).toMatchObject({ canal: "sms" });
        });
      });

      it("jamais écrit sur WhatsApp : SMS", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const p = await ctx.ajouterPersonne({ telephone: telephoneUnique() });
          expect(await routeur.envoyer({ personneId: p.id, modele: "course_livree" })).toMatchObject({ canal: "sms" });
        });
      });

      it("conversation venue d'une publicité : 7 jours ; sinon 24 h", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const pub = await routeur.recevoir(
            entrant({ canal: "whatsapp", telephone: telephoneUnique(), texte: "pub", idExterne: "w3", recuLe: avant(72), depuisPublicite: true }),
          );
          const nor = await routeur.recevoir(entrant({ canal: "whatsapp", telephone: telephoneUnique(), texte: "normal", idExterne: "w4", recuLe: avant(72) }));
          if (pub.statut !== "recu" || nor.statut !== "recu") throw new Error("message non reçu");
          expect(await routeur.envoyer({ personneId: pub.personneId!, modele: "course_livree" })).toMatchObject({ canal: "whatsapp" });
          expect(await routeur.envoyer({ personneId: nor.personneId!, modele: "course_livree" })).toMatchObject({ canal: "sms" });
        });
      });

      it("à 8 jours, même une conversation venue d'une publicité est fermée", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const r = await routeur.recevoir(
            entrant({ canal: "whatsapp", telephone: telephoneUnique(), texte: "pub", idExterne: "w5", recuLe: avant(8 * 24), depuisPublicite: true }),
          );
          if (r.statut !== "recu") throw new Error("message non reçu");
          expect(await routeur.envoyer({ personneId: r.personneId!, modele: "course_livree" })).toMatchObject({ canal: "sms" });
        });
      });

      it("un message reçu en retard (plus ancien) ne referme ni ne rétrécit la fenêtre", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const tel = telephoneUnique();
          await routeur.recevoir(entrant({ canal: "whatsapp", telephone: tel, texte: "récent", idExterne: "w6", recuLe: avant(1) }));
          const vieux = await routeur.recevoir(entrant({ canal: "whatsapp", telephone: tel, texte: "ancien", idExterne: "w7", recuLe: avant(30) }));
          if (vieux.statut !== "recu") throw new Error("message non reçu");
          expect(await routeur.envoyer({ personneId: vieux.personneId!, modele: "course_livree" })).toMatchObject({ canal: "whatsapp" });
        });
      });

      it("un SMS ou un message Telegram reçu n'ouvre pas la fenêtre WhatsApp", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const r = await routeur.recevoir(entrant({ canal: "sms", telephone: telephoneUnique(), texte: "salut", idExterne: "s1", recuLe: avant(1) }));
          if (r.statut !== "recu") throw new Error("message non reçu");
          expect(await routeur.envoyer({ personneId: r.personneId!, modele: "course_livree" })).toMatchObject({ canal: "sms" });
        });
      });
    });

    describe("secours et repli", () => {
      it("hors fenêtre et sans SMS : rien ne part, l'information reste sur la page de suivi", async () => {
        await avec(async (ctx) => {
          const { routeur, whatsapp, sms, telegram } = monter(ctx);
          const p = await ctx.ajouterPersonne({ telephone: telephoneUnique(), smsOk: false });
          expect(await routeur.envoyer({ personneId: p.id, modele: "course_livree" })).toMatchObject({ statut: "suivi_seulement" });
          expect(whatsapp.envoyes.length + sms.envoyes.length + telegram.envoyes.length).toBe(0);
        });
      });

      it("WhatsApp en panne : le SMS prend le relais, et l'échec est gardé", async () => {
        await avec(async (ctx) => {
          const { routeur, whatsapp, sms } = monter(ctx);
          whatsapp.enPanne = true;
          const p = await ctx.ajouterPersonne({ telephone: telephoneUnique(), waDerniereEntreeLe: avant(1) });
          expect(await routeur.envoyer({ personneId: p.id, modele: "course_livree" })).toMatchObject({ statut: "envoye", canal: "sms" });
          expect(sms.envoyes).toHaveLength(1);
          const sortants = (await ctx.messagesDe(p.id)).filter((m) => m.sens === "sortant");
          expect(sortants.map((m) => `${m.canal}:${m.statutEnvoi}`).sort()).toEqual(["sms:envoye", "whatsapp:echec"]);
        });
      });

      it("tous les canaux en panne : page de suivi", async () => {
        await avec(async (ctx) => {
          const { routeur, whatsapp, sms } = monter(ctx);
          whatsapp.enPanne = true;
          sms.enPanne = true;
          const p = await ctx.ajouterPersonne({ telephone: telephoneUnique(), waDerniereEntreeLe: avant(1) });
          expect(await routeur.envoyer({ personneId: p.id, modele: "course_livree" })).toMatchObject({ statut: "suivi_seulement" });
        });
      });

      it("livreur : Telegram ; sans Telegram, SMS", async () => {
        await avec(async (ctx) => {
          const { routeur, telegram, sms } = monter(ctx);
          const avecTg = await ctx.ajouterPersonne({ telephone: telephoneUnique(), roles: ["livreur"], telegramId: 7_000_000_001 + compteur });
          const sansTg = await ctx.ajouterPersonne({ telephone: telephoneUnique(), roles: ["livreur"] });
          expect(await routeur.envoyer({ personneId: avecTg.id, modele: "versement_prevu", variables: { jour: "jeudi", montant: "12 400" } })).toMatchObject({ canal: "telegram" });
          expect(await routeur.envoyer({ personneId: sansTg.id, modele: "versement_prevu", variables: { jour: "jeudi", montant: "12 400" } })).toMatchObject({ canal: "sms" });
          expect(telegram.envoyes).toHaveLength(1);
          expect(sms.envoyes[0]!.texte).toBe("Versement prévu jeudi : 12 400 FCFA.");
        });
      });

      it("administrateur : Telegram", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const admin = await ctx.ajouterPersonne({ telephone: telephoneUnique(), roles: ["admin"], telegramId: 7_100_000_001 + compteur });
          expect(await routeur.envoyer({ personneId: admin.id, modele: "alerte_admin", variables: { detail: "Paiement non rapproché" } })).toMatchObject({ canal: "telegram" });
        });
      });

      it("proposition à un livreur : Telegram, puis SMS si aucune réponse (liste numérotée)", async () => {
        await avec(async (ctx) => {
          const { routeur, telegram, sms } = monter(ctx);
          const l = await ctx.ajouterPersonne({ telephone: telephoneUnique(), roles: ["livreur"], telegramId: 7_200_000_001 + compteur });
          const e = await routeur.envoyer({
            personneId: l.id,
            modele: "proposition_course",
            variables: { depart: "Poto-Poto", approche: 1.2, arrivee: "Moungali", distance: 3.1, gain: 1105, especes: 0, delai: 60 },
            priorite: "proposition",
          });
          expect(e).toMatchObject({ statut: "envoye", canal: "telegram", secoursPrevu: true });
          if (e.statut !== "envoye") return;
          expect(telegram.envoyes[0]!.boutons?.map((b) => b.id)).toEqual(["accepter", "refuser"]);

          expect(await routeur.executerSecours(e.messageId)).toBe("envoye");
          expect(sms.envoyes).toHaveLength(1);
          expect(sms.envoyes[0]!.texte).toBe("📦 Nouvelle course. Départ : Poto-Poto (1.2 km de vous). Arrivée : Moungali, 3.1 km. Vous gagnez 1105 FCFA. Espèces à encaisser : 0 FCFA. Répondez dans les 60 s.\n1. Accepter\n2. Refuser\nRépondez 1 ou 2");
          // Rejouer le secours n'envoie pas un deuxième SMS.
          expect(await routeur.executerSecours(e.messageId)).toBe("deja_traite");
          expect(sms.envoyes).toHaveLength(1);
        });
      });

      it("proposition à un livreur qui répond à temps : pas de SMS", async () => {
        await avec(async (ctx) => {
          const { routeur, sms } = monter(ctx);
          const tgId = 7_300_000_001 + compteur;
          const l = await ctx.ajouterPersonne({ telephone: telephoneUnique(), roles: ["livreur"], telegramId: tgId });
          const e = await routeur.envoyer({
            personneId: l.id,
            modele: "proposition_course",
            variables: { depart: "A", approche: 1, arrivee: "B", distance: 2, gain: 850, especes: 0, delai: 60 },
            priorite: "proposition",
          });
          if (e.statut !== "envoye") throw new Error("envoi échoué");
          await routeur.recevoir(entrant({ canal: "telegram", telegramId: tgId, bouton: "accepter", idExterne: `tg:rep:${tgId}`, recuLe: apresMaintenant() }));
          expect(await routeur.executerSecours(e.messageId)).toBe("inutile");
          expect(sms.envoyes).toHaveLength(0);
        });
      });

      it("une information simple à un livreur n'a pas de secours SMS", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const l = await ctx.ajouterPersonne({ telephone: telephoneUnique(), roles: ["livreur"], telegramId: 7_400_000_001 + compteur });
          const e = await routeur.envoyer({ personneId: l.id, modele: "versement_prevu", variables: { jour: "lundi", montant: 5000 } });
          expect(e).toMatchObject({ statut: "envoye", secoursPrevu: false });
          if (e.statut === "envoye") expect(await routeur.executerSecours(e.messageId)).toBe("inutile");
        });
      });
    });

    describe("boutons et SMS", () => {
      it("un message à boutons devient une liste numérotée, et « 3 » est rattaché à la dernière question", async () => {
        await avec(async (ctx) => {
          const { routeur, sms } = monter(ctx);
          const tel = telephoneUnique();
          const p = await ctx.ajouterPersonne({ telephone: tel });
          const q = await routeur.envoyer({ personneId: p.id, modele: "demande_note" });
          expect(q).toMatchObject({ canal: "sms" });
          expect(sms.envoyes[0]!.texte).toBe(
            "Comment s'est passée la livraison ? Donnez une note de 1 à 5.\n1. 1\n2. 2\n3. 3\n4. 4\n5. 5\nRépondez 1, 2, 3, 4 ou 5",
          );
          const r = await routeur.recevoir(entrant({ canal: "sms", telephone: tel, texte: "3", idExterne: "sms-1", recuLe: apresMaintenant() }));
          expect(r.statut).toBe("recu");
          if (r.statut === "recu") expect(r.message.bouton).toBe("note_3");
        });
      });

      it("la réponse n'est rattachée qu'une fois ; un texte libre n'est jamais deviné", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const tel = telephoneUnique();
          const p = await ctx.ajouterPersonne({ telephone: tel });
          await routeur.envoyer({ personneId: p.id, modele: "demande_note" });
          const libre = await routeur.recevoir(entrant({ canal: "sms", telephone: tel, texte: "3 merci", idExterne: "sms-2", recuLe: apresMaintenant() }));
          if (libre.statut === "recu") expect(libre.message.bouton).toBeUndefined();
          const hors = await routeur.recevoir(entrant({ canal: "sms", telephone: tel, texte: "9", idExterne: "sms-3", recuLe: apresMaintenant() }));
          if (hors.statut === "recu") expect(hors.message.bouton).toBeUndefined();
          const bon = await routeur.recevoir(entrant({ canal: "sms", telephone: tel, texte: "4", idExterne: "sms-4", recuLe: apresMaintenant() }));
          if (bon.statut === "recu") expect(bon.message.bouton).toBe("note_4");
          const encore = await routeur.recevoir(entrant({ canal: "sms", telephone: tel, texte: "5", idExterne: "sms-5", recuLe: apresMaintenant() }));
          if (encore.statut === "recu") expect(encore.message.bouton).toBeUndefined();
        });
      });

      it("sans question posée, « 1 » reste un simple message", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const r = await routeur.recevoir(entrant({ canal: "sms", telephone: telephoneUnique(), texte: "1", idExterne: "sms-6" }));
          if (r.statut === "recu") expect(r.message.bouton).toBeUndefined();
        });
      });

      it("la réponse va à la question de ce numéro, pas à celle d'un autre", async () => {
        await avec(async (ctx) => {
          const { routeur } = monter(ctx);
          const telA = telephoneUnique();
          const telB = telephoneUnique();
          const a = await ctx.ajouterPersonne({ telephone: telA });
          await ctx.ajouterPersonne({ telephone: telB });
          await routeur.envoyer({ personneId: a.id, modele: "demande_note" });
          const r = await routeur.recevoir(entrant({ canal: "sms", telephone: telB, texte: "2", idExterne: "sms-7", recuLe: apresMaintenant() }));
          if (r.statut === "recu") expect(r.message.bouton).toBeUndefined();
        });
      });
    });
  });
}
