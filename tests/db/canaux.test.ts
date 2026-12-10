import { describe, expect, it } from "vitest";
import { VALEURS_DEFAUT } from "../../packages/coeur/src/fixtures";
import { contratRouteur, telephoneUnique } from "../../packages/coeur/src/canaux/contrat";
import { accesPg } from "./acces-pg";
import { accesCanauxPg, contexteContratPg } from "./acces-canaux";
import { attendreErreur, commeRole, commeRoleEnErreur, dansTransaction } from "./aide";

// Les scénarios du routeur, exactement les mêmes que contre la version en mémoire, mais sur la vraie base.
contratRouteur("Postgres", (corps) => dansTransaction(async (c) => corps(contexteContratPg(c))));

const dateIso = (d: Date) => d.toISOString();

describe("fonctions SQL du routeur", () => {
  it("un message reçu deux fois n'existe qu'une fois, même par deux appels directs", async () => {
    await dansTransaction(async (c) => {
      const acces = accesCanauxPg(c);
      const tel = telephoneUnique();
      const m = { canal: "sms" as const, telephone: tel, texte: "a", idExterne: "direct-1", recuLe: new Date("2026-12-10T10:00:00Z") };
      expect((await acces.enregistrerEntrant(m)).doublon).toBe(false);
      expect((await acces.enregistrerEntrant(m)).doublon).toBe(true);
      const n = await c.query("select count(*)::int as n from public.messages where id_externe = 'direct-1'");
      expect(n.rows[0].n).toBe(1);
    });
  });

  it("un doublon ne touche pas à la fenêtre WhatsApp", async () => {
    await dansTransaction(async (c) => {
      const acces = accesCanauxPg(c);
      const tel = telephoneUnique();
      const a = await acces.enregistrerEntrant({ canal: "whatsapp", telephone: tel, texte: "a", idExterne: "w-d", recuLe: new Date("2026-12-10T10:00:00Z") });
      // Même identifiant rejoué plus tard : ignoré, la fenêtre ne bouge pas.
      await acces.enregistrerEntrant({ canal: "whatsapp", telephone: tel, texte: "a", idExterne: "w-d", recuLe: new Date("2026-12-12T10:00:00Z") });
      const p = await acces.personne(a.personneId!);
      expect(dateIso(p!.waDerniereEntreeLe!)).toBe("2026-12-10T10:00:00.000Z");
    });
  });

  it("l'indicateur « publicité » suit le message le plus récent, pas le dernier arrivé", async () => {
    await dansTransaction(async (c) => {
      const acces = accesCanauxPg(c);
      const tel = telephoneUnique();
      const recent = await acces.enregistrerEntrant({ canal: "whatsapp", telephone: tel, idExterne: "pub-1", recuLe: new Date("2026-12-10T10:00:00Z"), depuisPublicite: false });
      await acces.enregistrerEntrant({ canal: "whatsapp", telephone: tel, idExterne: "pub-2", recuLe: new Date("2026-12-09T10:00:00Z"), depuisPublicite: true });
      const p = await acces.personne(recent.personneId!);
      expect(p!.waDepuisPublicite).toBe(false);
      expect(dateIso(p!.waDerniereEntreeLe!)).toBe("2026-12-10T10:00:00.000Z");
    });
  });

  it("refuse un message reçu sans identifiant externe", async () => {
    await dansTransaction(async (c) => {
      await attendreErreur(
        c,
        "select * from public.canaux_enregistrer_entrant('sms', $1, null, 'x', null, '', now(), false)",
        [telephoneUnique()],
      );
    });
  });

  it("un numéro mal écrit est refusé par la base", async () => {
    await dansTransaction(async (c) => {
      await attendreErreur(c, "select * from public.canaux_enregistrer_entrant('sms', '0612345', null, 'x', null, 'mal-1', now(), false)");
    });
  });

  it("un compte Telegram déjà lié à quelqu'un n'est pas volé par un autre numéro", async () => {
    await dansTransaction(async (c) => {
      const acces = accesCanauxPg(c);
      const tgId = 8_000_000_123;
      const a = await acces.enregistrerEntrant({ canal: "telegram", telephone: telephoneUnique(), telegramId: tgId, idExterne: "tg-a", recuLe: new Date() });
      const b = await acces.enregistrerEntrant({ canal: "telegram", telephone: telephoneUnique(), telegramId: tgId, idExterne: "tg-b", recuLe: new Date() });
      expect((await acces.personne(a.personneId!))!.telegramId).toBe(tgId);
      expect((await acces.personne(b.personneId!))!.telegramId).toBeNull();
    });
  });

  it("marquer l'envoi d'un message inconnu est une erreur", async () => {
    await dansTransaction(async (c) => {
      await attendreErreur(c, "select public.canaux_marquer_envoi(gen_random_uuid(), 'envoye', null, null)");
      await attendreErreur(c, "select public.canaux_marquer_envoi(gen_random_uuid(), 'bizarre', null, null)");
    });
  });
});

describe("sécurité du routeur", () => {
  const fonctions = [
    "select * from public.canaux_enregistrer_entrant('sms', '+242061234567', null, 'x', null, 'sec-1', now(), false)",
    "select public.canaux_enregistrer_sortant(gen_random_uuid(), 'sms', 'x', null)",
    "select public.canaux_marquer_envoi(gen_random_uuid(), 'envoye', null, null)",
    "select public.canaux_fusionner_media(gen_random_uuid(), '{}')",
    "select * from public.canaux_derniere_question(gen_random_uuid())",
    "select public.canaux_a_repondu_depuis(gen_random_uuid(), now())",
    "select * from public.canaux_lire_message(gen_random_uuid())",
    "select * from public.canaux_personne(gen_random_uuid())",
  ];

  it("visiteurs anonymes et connectés : aucune fonction, aucune lecture des messages", async () => {
    await dansTransaction(async (c) => {
      for (const role of ["anon", "authenticated"]) {
        for (const sql of fonctions) await commeRoleEnErreur(c, role, sql);
        await commeRoleEnErreur(c, role, "select * from public.messages");
      }
    });
  });

  it("le serveur peut les utiliser", async () => {
    await dansTransaction(async (c) => {
      const r = await commeRole(c, "service_role", fonctions[0]!);
      expect(r.rows[0].doublon).toBe(false);
    });
  });
});

describe("paramètres du routeur", () => {
  it("la base contient les valeurs attendues par le code", async () => {
    await dansTransaction(async (c) => {
      const { valeurs } = await accesPg(c).lireParametres();
      for (const cle of ["canaux.wa_fenetre_h", "canaux.wa_fenetre_pub_h", "attribution.relais_sms_s"]) {
        expect(valeurs[cle], cle).toEqual(VALEURS_DEFAUT[cle]);
      }
    });
  });
});
