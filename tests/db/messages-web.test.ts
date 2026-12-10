import { describe, expect, it, vi } from "vitest";
import { depuisPasserelleSms, depuisWhatsApp, type Attribution, type BotClient, type BotLivreur } from "../../packages/coeur/src";
import { fournisseurIAHttp } from "../../apps/web/lib/ia-http";
import { lireSuivi } from "../../apps/web/lib/suivi";
import { executerTick } from "../../apps/web/lib/tick-attribution";
import { traiterWebhookMessages } from "../../apps/web/lib/webhook-messages";
import { dansTransaction } from "./aide";
import { monterClient, telClient } from "./harnais-client";

const faussesBots = () => {
  const botClient = { recevoir: vi.fn(async () => undefined) } as unknown as BotClient & { recevoir: ReturnType<typeof vi.fn> };
  const botLivreur = { recevoir: vi.fn(async () => undefined) } as unknown as BotLivreur & { recevoir: ReturnType<typeof vi.fn> };
  return { botClient, botLivreur };
};

const wa = (id: string, from: string, corps: Record<string, unknown>) => ({
  entry: [{ changes: [{ value: { messages: [{ id, from, timestamp: String(Math.floor(Date.now() / 1000)), ...corps }] } }] }],
});

describe("réception des messages WhatsApp et SMS", () => {
  it("sans le bon secret : 401 et aucun bot n'est appelé", async () => {
    const { botClient, botLivreur } = faussesBots();
    for (const secretRecu of [null, "", "faux"]) {
      const r = await traiterWebhookMessages({
        secretAttendu: "s",
        secretRecu,
        messages: depuisWhatsApp(wa("w1", "242066123456", { text: { body: "Bonjour" } })),
        botClient,
        botLivreur,
        estLivreur: async () => false,
      });
      expect(r.status).toBe(401);
    }
    expect(botClient.recevoir).not.toHaveBeenCalled();
    expect(botLivreur.recevoir).not.toHaveBeenCalled();
  });

  it("WhatsApp va toujours au bot client ; un SMS de livreur va au bot livreur", async () => {
    const { botClient, botLivreur } = faussesBots();
    const livreurs = new Set(["+242066000001"]);
    const estLivreur = async (t: string) => livreurs.has(t);
    const messages = [
      ...depuisWhatsApp(wa("w1", "242066000001", { text: { body: "Bonjour" } })),
      ...depuisPasserelleSms({ type: "message.phone.received", data: { message_id: "s1", contact: "+242066000001", content: "1", timestamp: new Date().toISOString() } }),
      ...depuisPasserelleSms({ type: "message.phone.received", data: { message_id: "s2", contact: "+242066000002", content: "Bonjour", timestamp: new Date().toISOString() } }),
    ];
    const r = await traiterWebhookMessages({ secretAttendu: "s", secretRecu: "s", messages, botClient, botLivreur, estLivreur });
    expect(r.status).toBe(200);
    expect(botClient.recevoir).toHaveBeenCalledTimes(2); // le WhatsApp du livreur et le SMS d'un client
    expect(botLivreur.recevoir).toHaveBeenCalledTimes(1); // le SMS du livreur
  });

  it("un traitement qui échoue est journalisé mais répond 200 (sinon le fournisseur renvoie en boucle)", async () => {
    const { botClient, botLivreur } = faussesBots();
    botClient.recevoir.mockRejectedValueOnce(new Error("panne"));
    const journal = vi.fn();
    const messages = [
      ...depuisWhatsApp(wa("w1", "242066123456", { text: { body: "a" } })),
      ...depuisWhatsApp(wa("w2", "242066123456", { text: { body: "b" } })),
    ];
    const r = await traiterWebhookMessages({ secretAttendu: "s", secretRecu: "s", messages, botClient, botLivreur, estLivreur: async () => false, journaliser: journal });
    expect(r.status).toBe(200);
    expect(journal).toHaveBeenCalledOnce();
    expect(botClient.recevoir).toHaveBeenCalledTimes(2); // le deuxième message est traité malgré l'échec du premier
  });

  it("de bout en bout : une notification WhatsApp (bouton, position, vocal) arrive au parcours client", async () => {
    await dansTransaction(async (c) => {
      const t = monterClient(c, { ia: { transcriptions: { audio1: "Bonjour" } } });
      const { botLivreur } = faussesBots();
      const tel = telClient();
      const from = tel.slice(1);
      const envoyer = (corps: Record<string, unknown>, id: string) =>
        traiterWebhookMessages({ secretAttendu: "s", secretRecu: "s", messages: depuisWhatsApp(wa(id, from, corps)), botClient: t.bot, botLivreur, estLivreur: async () => false });

      await envoyer({ audio: { id: "audio1" } }, "w1");
      expect(t.boutons(t.whatsapp, tel)).toEqual(["envoyer", "suivre", "conseiller"]);
      await envoyer({ interactive: { button_reply: { id: "envoyer" } } }, "w2");
      expect(t.boutons(t.whatsapp, tel)).toEqual(["accepter_conditions", "refuser_conditions"]);
      await envoyer({ interactive: { button_reply: { id: "accepter_conditions" } } }, "w3");
      await envoyer({ location: { latitude: -4.2729, longitude: 15.2776 } }, "w4");
      expect(t.dernier(t.whatsapp, tel).texte).toContain("destinataire");
      // La même notification reçue deux fois ne déclenche rien de plus.
      const avant = t.texte(t.whatsapp, tel).length;
      await envoyer({ location: { latitude: -4.2729, longitude: 15.2776 } }, "w4");
      expect(t.texte(t.whatsapp, tel)).toHaveLength(avant);
    });
  });
});

describe("fournisseur d'IA par API « chat completions »", () => {
  const reponse = (corps: unknown, status = 200) => ({ ok: status === 200, status, json: async () => corps }) as unknown as Response;

  it("envoie la requête attendue (modèle, clé, JSON demandé) et lit la réponse", async () => {
    const f = vi.fn(async () => reponse({ choices: [{ message: { content: '{"intention":"commander","arrivee":"Moungali"}' } }], usage: { total_tokens: 500 } }));
    const ia = fournisseurIAHttp({ url: "https://ia.test/v1/", cle: "cle-secrete", modele: "m1", fcfaParMillionJetons: 2000, fetchImpl: f as unknown as typeof fetch });
    const r = await ia.comprendre({ texte: "Un colis à Moungali", contexte: { etape: "accueil", canal: "whatsapp" } });
    expect(r.valeur).toEqual({ intention: "commander", arrivee: "Moungali" });
    expect(r.coutFcfa).toBeCloseTo(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://ia.test/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer cle-secrete");
    const corps = JSON.parse(init.body as string);
    expect(corps).toMatchObject({ model: "m1", temperature: 0, response_format: { type: "json_object" } });
    expect(corps.messages[0].content).toContain("n'a aucun effet");
    expect(corps.messages[0].content).toContain("jamais un remboursement");
    expect(JSON.parse(corps.messages[1].content)).toEqual({ texte: "Un colis à Moungali", contexte: { etape: "accueil", canal: "whatsapp" } });
  });

  it("une erreur du fournisseur, une réponse vide ou du texte qui n'est pas du JSON : une erreur (le bot passe en mode dégradé)", async () => {
    const contexte = { etape: "accueil", canal: "whatsapp" as const };
    const erreur = fournisseurIAHttp({ url: "https://ia.test", cle: "k", modele: "m", fetchImpl: (async () => reponse({}, 500)) as unknown as typeof fetch });
    await expect(erreur.comprendre({ texte: "x", contexte })).rejects.toThrow("réponse 500");
    const vide = fournisseurIAHttp({ url: "https://ia.test", cle: "k", modele: "m", fetchImpl: (async () => reponse({ choices: [] })) as unknown as typeof fetch });
    await expect(vide.repondre({ texte: "x", contexte, faits: {} })).rejects.toThrow("sans contenu");
    const pasJson = fournisseurIAHttp({ url: "https://ia.test", cle: "k", modele: "m", fetchImpl: (async () => reponse({ choices: [{ message: { content: "bonjour" } }] })) as unknown as typeof fetch });
    await expect(pasJson.comprendre({ texte: "x", contexte })).rejects.toThrow();
  });

  it("la transcription des vocaux n'est pas encore configurée : erreur claire", async () => {
    const ia = fournisseurIAHttp({ url: "https://ia.test", cle: "k", modele: "m", fetchImpl: vi.fn() as unknown as typeof fetch });
    await expect(ia.transcrire({ idFournisseur: "a" })).rejects.toThrow("non configurée");
  });
});

describe("tâches périodiques du parcours client", () => {
  const attribution = { tick: vi.fn(async () => []) } as unknown as Attribution;

  it("sans le bon secret : rien n'est lancé", async () => {
    const client = { tick: vi.fn(), verifierBudgetIA: vi.fn() };
    const r = await executerTick({ secretAttendu: "s", secretRecu: "faux", attribution, client });
    expect(r.status).toBe(401);
    expect(client.tick).not.toHaveBeenCalled();
  });

  it("ajoute les compteurs du client ; le budget de l'IA n'est vérifié que sur demande", async () => {
    const client = { tick: vi.fn(async () => ({ choixProposes: 2, creditsAutomatiques: 1, prevenus: 0, erreurs: 0 })), verifierBudgetIA: vi.fn(async () => ({ alerte: false, coutParCourse: 4 })) };
    const a = await executerTick({ secretAttendu: "s", secretRecu: "s", attribution, client });
    expect(JSON.parse(a.corps)).toEqual({ courses: 0, client: { choixProposes: 2, creditsAutomatiques: 1, prevenus: 0, erreurs: 0 } });
    expect(client.verifierBudgetIA).not.toHaveBeenCalled();
    const b = await executerTick({ secretAttendu: "s", secretRecu: "s", attribution, client, budget: true });
    expect(JSON.parse(b.corps).budget_ia).toBe("ok");
  });

  it("une panne du parcours client n'arrête pas l'attribution", async () => {
    const client = { tick: vi.fn(async () => Promise.reject(new Error("panne"))), verifierBudgetIA: vi.fn() };
    const journal = vi.fn();
    const r = await executerTick({ secretAttendu: "s", secretRecu: "s", attribution, client, journaliser: journal });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.corps).client).toBe("erreur");
    expect(journal).toHaveBeenCalled();
  });
});

describe("page de suivi", () => {
  it("un jeton qui n'a pas la forme attendue est refusé sans interroger la base", async () => {
    for (const jeton of ["", "abc", "../../etc", "Z".repeat(64), "a".repeat(63), "a".repeat(65), "1; drop table courses"]) {
      expect(await lireSuivi(jeton)).toEqual({ ok: false, code: "introuvable" });
    }
  });
});
