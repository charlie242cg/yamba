import { createHmac } from "node:crypto";
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import type { Attribution, ServicePaiement } from "../../packages/coeur/src";
import { executerTick } from "../../apps/web/lib/tick-attribution";
import { traiterWebhookPaiement } from "../../apps/web/lib/webhook-paiement";
import { dansTransaction } from "./aide";
import { livreurActif } from "./aide-bot";
import { monterClient, telClient } from "./harnais-client";

const SECRET = "whsec_test";
const maintenant = new Date("2026-12-10T10:00:00Z");
const ts = String(Math.floor(maintenant.getTime() / 1000));
const signer = (corps: string, t = ts, secret = SECRET) => `v1=${createHmac("sha256", secret).update(`${t}.${corps}`).digest("hex")}`;

const notification = (id: string) => JSON.stringify({ type: "intent.completed", data: { object: { id } } });

const service = (traiter: ServicePaiement["traiterNotification"]) => ({ traiterNotification: vi.fn(traiter) });

describe("route de notification Yabetoo", () => {
  it("sans secret configuré, ou sans service de paiement : rien n'est accepté (503)", async () => {
    const corps = notification("pi_1");
    const s = service(async () => ({ trouve: true }));
    expect((await traiterWebhookPaiement({ secret: undefined, corps, signature: signer(corps), horodatage: ts, service: s, maintenant })).status).toBe(503);
    expect((await traiterWebhookPaiement({ secret: SECRET, corps, signature: signer(corps), horodatage: ts, service: null, maintenant })).status).toBe(503);
    expect(s.traiterNotification).not.toHaveBeenCalled();
  });

  it("notification forgée (sans signature, fausse signature, vieille, corps modifié) : 401 et le service n'est jamais appelé", async () => {
    const corps = notification("pi_1");
    const s = service(async () => ({ trouve: true }));
    const essais: Array<[string, { corps?: string; signature: string | null; horodatage: string | null }]> = [
      ["sans en-têtes", { signature: null, horodatage: null }],
      ["sans signature", { signature: null, horodatage: ts }],
      ["fausse signature", { signature: signer(corps, ts, "pirate"), horodatage: ts }],
      ["signature au hasard", { signature: `v1=${"ab".repeat(32)}`, horodatage: ts }],
      ["vieille de 10 minutes", { signature: signer(corps, String(Number(ts) - 600)), horodatage: String(Number(ts) - 600) }],
      ["corps modifié après signature", { corps: notification("pi_2"), signature: signer(corps), horodatage: ts }],
    ];
    for (const [nom, e] of essais) {
      const r = await traiterWebhookPaiement({ secret: SECRET, corps: e.corps ?? corps, signature: e.signature, horodatage: e.horodatage, service: s, maintenant });
      expect(r.status, nom).toBe(401);
    }
    expect(s.traiterNotification).not.toHaveBeenCalled();
  });

  it("notification signée : corps illisible = 400 ; autre événement = 200 sans effet ; intention inconnue = 404", async () => {
    const s = service(async (id) => ({ trouve: id === "pi_connu", resultat: { etat: "confirme" as const } }));
    const envoyer = (corps: string) => traiterWebhookPaiement({ secret: SECRET, corps, signature: signer(corps), horodatage: ts, service: s, maintenant });
    expect((await envoyer("pas du json")).status).toBe(400);
    const autre = await envoyer(JSON.stringify({ type: "disbursement.completed", data: { object: { id: "tr_1" } } }));
    expect(autre).toEqual({ status: 200, corps: JSON.stringify({ ignoree: true }) });
    expect(s.traiterNotification).not.toHaveBeenCalled();
    expect((await envoyer(notification("pi_inconnu"))).status).toBe(404);
    expect(await envoyer(notification("pi_connu"))).toEqual({ status: 200, corps: JSON.stringify({ etat: "confirme" }) });
  });

  it("une erreur interne renvoie 500 (Yabetoo réessaiera) et est journalisée", async () => {
    const corps = notification("pi_1");
    const journal = vi.fn();
    const r = await traiterWebhookPaiement({
      secret: SECRET, corps, signature: signer(corps), horodatage: ts, maintenant, journaliser: journal,
      service: service(async () => {
        throw new Error("base indisponible");
      }),
    });
    expect(r.status).toBe(500);
    expect(journal).toHaveBeenCalledWith(expect.stringContaining("base indisponible"));
  });

  describe("avec la vraie base et une fausse Yabetoo", () => {
    async function jusquaAttente(c: pg.Client) {
      const t = monterClient(c);
      await livreurActif(c);
      const tel = telClient();
      const p = await c.query("insert into public.personnes (telephone, nom, wa_derniere_entree_le) values ($1, 'Client', now()) returning id", [tel]);
      for (const x of ["cgu", "colis_interdits"]) {
        await c.query("insert into public.consentements (personne_id, texte, version, canal) values ($1, $2, 'v1-provisoire', 'whatsapp')", [p.rows[0].id, x]);
      }
      await t.wa(tel, { texte: "envoyer un colis de Poto-Poto à Bacongo, 06 612 34 56" });
      await t.wa(tel, { bouton: "payer" });
      t.yabetoo.confirmation = "pending";
      await t.wa(tel, { bouton: "op_mtn" });
      const intention = [...t.yabetoo.intentions.values()][0]!;
      const envoyer = (corps: string, date = maintenant) =>
        traiterWebhookPaiement({ secret: SECRET, corps, signature: signer(corps), horodatage: ts, service: t.paiements, maintenant: date });
      return { t, tel, intention, envoyer };
    }
    const etat = async (c: pg.Client) => ({
      paiement: (await c.query("select statut from public.paiements")).rows[0].statut as string,
      course: (await c.query("select statut from public.courses")).rows[0].statut as string,
    });

    it("notification SIGNÉE mais Yabetoo dit « pas payé » : le corps n'est pas cru, rien n'est validé", async () => {
      await dansTransaction(async (c) => {
        const { intention, envoyer } = await jusquaAttente(c);
        // Le corps prétend « payé » : il n'est jamais lu pour le statut, seul l'appel à Yabetoo compte.
        const corps = JSON.stringify({ type: "intent.completed", data: { object: { id: intention.id, status: "succeeded", amount: "1700" } } });
        const r = await envoyer(corps);
        expect(r).toEqual({ status: 200, corps: JSON.stringify({ etat: "en_attente" }) });
        expect(await etat(c)).toEqual({ paiement: "en_attente", course: "attente_paiement" });
      });
    });

    it("notification signée et Yabetoo confirme : paiement confirmé, recherche lancée ; rejouée, elle ne change rien", async () => {
      await dansTransaction(async (c) => {
        const { t, tel, intention, envoyer } = await jusquaAttente(c);
        t.yabetoo.valider(intention.id);
        expect(await envoyer(notification(intention.id))).toEqual({ status: 200, corps: JSON.stringify({ etat: "confirme" }) });
        expect(await etat(c)).toEqual({ paiement: "confirme", course: "recherche" });
        const messages = t.texte(t.whatsapp, tel).length;
        expect(await envoyer(notification(intention.id))).toEqual({ status: 200, corps: JSON.stringify({ etat: "deja_traite" }) });
        expect(t.texte(t.whatsapp, tel)).toHaveLength(messages);
        expect(Number((await c.query("select count(*) from public.paiements")).rows[0].count)).toBe(1);
      });
    });

    it("notification signée pour une intention qui n'est pas la nôtre : 404, rien ne bouge", async () => {
      await dansTransaction(async (c) => {
        const { envoyer } = await jusquaAttente(c);
        expect((await envoyer(notification("pi_pirate_999"))).status).toBe(404);
        expect(await etat(c)).toEqual({ paiement: "en_attente", course: "attente_paiement" });
      });
    });

    it("le passage périodique ajoute son compte rendu, sans nom ni numéro", async () => {
      await dansTransaction(async (c) => {
        const { t } = await jusquaAttente(c);
        const attribution = { tick: async () => [] } as unknown as Attribution;
        const r = await executerTick({ secretAttendu: "s", secretRecu: "s", attribution, paiement: t.paiements });
        expect(JSON.parse(r.corps)).toEqual({ courses: 0, paiement: { verifies: 0, confirmes: 0, echoues: 0, expires: 0, erreurs: 0 } });
      });
    });
  });
});
