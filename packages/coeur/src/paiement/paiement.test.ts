import { createHmac } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { intentionDeNotification, verifierSignatureNotification } from "./signature";
import { creerYabetoo, normaliserStatut, versMsisdnCongo } from "./yabetoo";

const reponse = (corps: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => corps }) as unknown as Response;

function yabetooEnregistre(reponses: Record<string, unknown> = {}) {
  const appels: Array<{ methode: string; chemin: string; entetes: Record<string, string>; corps: any }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const chemin = new URL(url).pathname;
    appels.push({ methode: String(init.method), chemin, entetes: init.headers as Record<string, string>, corps: init.body ? JSON.parse(String(init.body)) : undefined });
    return reponse(reponses[`${init.method} ${chemin}`] ?? {});
  }) as unknown as typeof fetch;
  const y = creerYabetoo({ cleSecrete: "sk_test_secrete", urlBase: "https://pay.exemple.test/", emailRecu: "paiements@exemple.test", fetchImpl });
  return { y, appels };
}

describe("client Yabetoo : ce qu'il envoie", () => {
  it("création : montant en chaîne, devise en minuscules, clé en en-tête, aucune donnée du payeur", async () => {
    const { y, appels } = yabetooEnregistre({ "POST /v1/payment-intents": { id: "pi_abc", clientSecret: "pi_abc_secret_1" } });
    const r = await y.creerIntention({ montant: 1700, description: "Yamba - course YB-000001", metadata: { paiement_id: "p1" } });
    expect(r).toEqual({ ok: true, id: "pi_abc", clientSecret: "pi_abc_secret_1" });
    expect(appels).toHaveLength(1);
    expect(appels[0]).toMatchObject({ methode: "POST", chemin: "/v1/payment-intents" });
    expect(appels[0]!.entetes.authorization).toBe("Bearer sk_test_secrete");
    expect(appels[0]!.corps).toEqual({ amount: "1700", currency: "xaf", description: "Yamba - course YB-000001", metadata: { paiement_id: "p1" } });
  });

  it("création : un montant nul, négatif ou à virgule n'est jamais envoyé", async () => {
    const { y, appels } = yabetooEnregistre();
    for (const montant of [0, -500, 1700.5, Number.NaN]) expect(await y.creerIntention({ montant })).toMatchObject({ ok: false });
    expect(appels).toHaveLength(0);
  });

  it("création : une réponse sans identifiant d'intention ou sans secret est refusée", async () => {
    for (const corps of [{}, { id: "ch_1", clientSecret: "x" }, { id: "pi_1" }]) {
      const { y } = yabetooEnregistre({ "POST /v1/payment-intents": corps });
      expect(await y.creerIntention({ montant: 1000 })).toMatchObject({ ok: false });
    }
  });

  it("confirmation : numéro « 242 » + local avec son 0, opérateur, pays, reçu ; le secret de l'intention accompagne", async () => {
    const { y, appels } = yabetooEnregistre({
      "POST /v1/payment-intents/pi_abc/confirm": { status: "succeeded", charges: [{ id: "ch_9" }] },
    });
    const r = await y.confirmer({ intentId: "pi_abc", clientSecret: "pi_abc_secret_1", msisdn: "242065607120", operateur: "mtn" });
    expect(r).toEqual({ ok: true, statut: "succeeded", chargeId: "ch_9" });
    expect(appels[0]!.corps).toEqual({
      client_secret: "pi_abc_secret_1",
      first_name: "Client",
      last_name: "Yamba",
      receipt_email: "paiements@exemple.test",
      payment_method_data: { type: "momo", momo: { country: "cg", msisdn: "242065607120", operator_name: "mtn" } },
    });
  });

  it("confirmation : un échec est transmis avec son message ; une erreur HTTP ou réseau n'est PAS un échec de paiement", async () => {
    const a = creerYabetoo({
      cleSecrete: "k", urlBase: "https://x.test", emailRecu: "a@b.c",
      fetchImpl: (async () => reponse({ status: "failed", failure_message: "Solde insuffisant" })) as unknown as typeof fetch,
    });
    expect(await a.confirmer({ intentId: "pi_1", clientSecret: "s", msisdn: "242065607120", operateur: "airtel" })).toEqual({
      ok: true, statut: "failed", messageEchec: "Solde insuffisant",
    });
    const b = creerYabetoo({ cleSecrete: "k", urlBase: "https://x.test", emailRecu: "a@b.c", fetchImpl: (async () => reponse({ message: "boom" }, 500)) as unknown as typeof fetch });
    expect(await b.confirmer({ intentId: "pi_1", clientSecret: "s", msisdn: "242065607120", operateur: "mtn" })).toMatchObject({ ok: false });
    const c = creerYabetoo({ cleSecrete: "k", urlBase: "https://x.test", emailRecu: "a@b.c", fetchImpl: (async () => { throw new Error("coupé"); }) as unknown as typeof fetch });
    expect(await c.confirmer({ intentId: "pi_1", clientSecret: "s", msisdn: "242065607120", operateur: "mtn" })).toMatchObject({ ok: false });
  });

  it("l'identifiant d'intention est contrôlé avant d'entrer dans une adresse (aucune injection de chemin)", async () => {
    const { y, appels } = yabetooEnregistre();
    for (const id of ["../refunds", "pi_1/../../payouts", "ch_1", "", "pi_ 1", "pi_1?x=1"]) {
      expect(await y.lire(id)).toMatchObject({ ok: false });
      expect(await y.confirmer({ intentId: id, clientSecret: "s", msisdn: "242065607120", operateur: "mtn" })).toMatchObject({ ok: false });
    }
    expect(appels).toHaveLength(0);
  });

  it("relecture : les deux formes de réponse (camelCase à plat, snake_case imbriqué) et le montant en chaîne", async () => {
    const plat = yabetooEnregistre({ "GET /v1/payment-intents/pi_1": { status: "succeeded", amount: "1700", chargeId: "ch_1" } });
    expect(await plat.y.lire("pi_1")).toEqual({ ok: true, statut: "succeeded", chargeId: "ch_1", montant: 1700 });
    const imbrique = yabetooEnregistre({ "GET /v1/payment-intents/pi_2": { status: "SUCCEEDED", amount: 2500, charges: { data: [{ id: "ch_2" }] } } });
    expect(await imbrique.y.lire("pi_2")).toEqual({ ok: true, statut: "succeeded", chargeId: "ch_2", montant: 2500 });
    const sansMontant = yabetooEnregistre({ "GET /v1/payment-intents/pi_3": { status: "requires_action" } });
    expect(await sansMontant.y.lire("pi_3")).toEqual({ ok: true, statut: "pending" });
  });

  it("statuts : seuls « réussi » et « échoué » concluent ; tout le reste attend", () => {
    for (const s of ["succeeded", "success", "completed", "paid", "SUCCEEDED"]) expect(normaliserStatut(s)).toBe("succeeded");
    for (const s of ["failed", "canceled", "cancelled", "declined", "rejected"]) expect(normaliserStatut(s)).toBe("failed");
    for (const s of ["pending", "processing", "requires_action", "", undefined, null, 42]) expect(normaliserStatut(s)).toBe("pending");
  });

  it("numéro Yabetoo : « 242 » + numéro local avec le 0 ; tout autre format est refusé", () => {
    expect(versMsisdnCongo("+242065607120")).toBe("242065607120");
    expect(versMsisdnCongo("+242066123456")).toBe("242066123456");
    for (const faux of ["065607120", "+33612345678", "+24265607120", "+2420656071200", "+242 06 560 7120", "", "+242abc"]) {
      expect(versMsisdnCongo(faux), faux).toBeNull();
    }
  });
});

describe("notification de paiement : une notification forgée est rejetée", () => {
  const secret = "whsec_test";
  const corps = '{"data":{"object":{"id":"pi_abc"}}}';
  const maintenant = new Date("2026-12-10T10:00:00Z");
  const ts = String(Math.floor(maintenant.getTime() / 1000));
  const signer = (c: string, t: string, s = secret) => createHmac("sha256", s).update(`${t}.${c}`).digest("hex");
  const verifier = (o: Partial<Parameters<typeof verifierSignatureNotification>[0]> = {}) =>
    verifierSignatureNotification({ corps, signature: `v1=${signer(corps, ts)}`, horodatage: ts, secret, maintenant, ...o });

  it("une signature correcte est acceptée (formes « v1=… » et « t=…,v1=… »)", () => {
    expect(verifier()).toBe(true);
    expect(verifier({ signature: `t=${ts},v1=${signer(corps, ts)}` })).toBe(true);
    expect(verifier({ horodatage: `${ts}000`, signature: `v1=${signer(corps, `${ts}000`)}` })).toBe(true); // millisecondes
  });

  it("corps modifié d'un seul caractère, mauvais secret, signature fabriquée : rejetés", () => {
    expect(verifier({ corps: corps.replace("abc", "abd") })).toBe(false);
    expect(verifier({ secret: "autre" })).toBe(false);
    expect(verifier({ signature: `v1=${signer(corps, ts, "pirate")}` })).toBe(false);
    expect(verifier({ signature: "v1=" + "0".repeat(64) })).toBe(false);
  });

  it("en-têtes absents, vides ou mal formés : rejetés", () => {
    for (const signature of [null, undefined, "", "v1=", "v1=zz", "n'importe quoi", `v1=${signer(corps, ts).slice(0, 30)}`]) {
      expect(verifier({ signature }), String(signature)).toBe(false);
    }
    for (const horodatage of [null, undefined, "", "abc", "12"]) expect(verifier({ horodatage }), String(horodatage)).toBe(false);
    expect(verifier({ secret: "" })).toBe(false);
  });

  it("rejeu : une notification vieille de plus de 5 minutes (ou datée du futur) est rejetée", () => {
    const vieux = String(Math.floor(maintenant.getTime() / 1000) - 301);
    expect(verifier({ horodatage: vieux, signature: `v1=${signer(corps, vieux)}` })).toBe(false);
    const juste = String(Math.floor(maintenant.getTime() / 1000) - 299);
    expect(verifier({ horodatage: juste, signature: `v1=${signer(corps, juste)}` })).toBe(true);
    const futur = String(Math.floor(maintenant.getTime() / 1000) + 400);
    expect(verifier({ horodatage: futur, signature: `v1=${signer(corps, futur)}` })).toBe(false);
  });

  it("une bonne signature copiée sur un autre horodatage ne passe pas", () => {
    expect(verifier({ horodatage: String(Number(ts) + 1) })).toBe(false);
  });

  it("l'identifiant d'intention est cherché à plusieurs endroits, et seulement s'il commence par « pi_ »", () => {
    expect(intentionDeNotification({ data: { object: { id: "pi_1" } } })).toBe("pi_1");
    expect(intentionDeNotification({ data: { id: "pi_2" } })).toBe("pi_2");
    expect(intentionDeNotification({ intentId: "pi_3" })).toBe("pi_3");
    expect(intentionDeNotification({ intent_id: "pi_4" })).toBe("pi_4");
    expect(intentionDeNotification({ id: "pi_5" })).toBe("pi_5");
    for (const autre of [{ data: { object: { id: "ch_1" } } }, { id: "evt_1" }, {}, null, "texte", 12, []]) {
      expect(intentionDeNotification(autre)).toBeNull();
    }
  });
});

describe("le serveur n'envoie jamais d'argent (cahier, section 6.5)", () => {
  it("le client Yabetoo n'a que trois opérations : créer, confirmer, relire", () => {
    const { y } = yabetooEnregistre();
    expect(Object.keys(y).sort()).toEqual(["confirmer", "creerIntention", "lire"]);
  });

  it("tous les appels possibles ne visent que les trois adresses d'encaissement", async () => {
    const { y, appels } = yabetooEnregistre({
      "POST /v1/payment-intents": { id: "pi_x", clientSecret: "s" },
      "POST /v1/payment-intents/pi_x/confirm": { status: "pending" },
      "GET /v1/payment-intents/pi_x": { status: "pending" },
    });
    await y.creerIntention({ montant: 1000 });
    await y.confirmer({ intentId: "pi_x", clientSecret: "s", msisdn: "242065607120", operateur: "mtn" });
    await y.lire("pi_x");
    expect(appels.map((a) => `${a.methode} ${a.chemin}`)).toEqual([
      "POST /v1/payment-intents",
      "POST /v1/payment-intents/pi_x/confirm",
      "GET /v1/payment-intents/pi_x",
    ]);
  });

  it("aucun fichier du cœur ni du site ne contient d'appel de remboursement, de versement ou de transfert chez Yabetoo", () => {
    const racine = fileURLToPath(new URL("../../../../", import.meta.url));
    const fichiers: string[] = [];
    const parcourir = (dossier: string) => {
      for (const nom of readdirSync(dossier)) {
        if (nom === "node_modules" || nom === ".next") continue;
        const chemin = join(dossier, nom);
        if (statSync(chemin).isDirectory()) parcourir(chemin);
        else if (/\.(ts|tsx)$/.test(nom) && !/\.test\.ts$/.test(nom)) fichiers.push(chemin);
      }
    };
    parcourir(join(racine, "packages/coeur/src"));
    parcourir(join(racine, "apps/web"));
    expect(fichiers.length).toBeGreaterThan(40);
    // Mots anglais d'une API de sortie d'argent : adresses (/refunds, /payouts, /disbursements, /transfers) et fonctions.
    const interdit = /\b(refunds?|payouts?|disburse\w*|withdraw\w*|transfers?)\b|\/v1\/(?!payment-intents)/i;
    const fautifs = fichiers.filter((f) => interdit.test(readFileSync(f, "utf8"))).map((f) => f.replace(racine, ""));
    expect(fautifs).toEqual([]);
  });
});
