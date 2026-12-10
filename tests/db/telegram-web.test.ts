import { describe, expect, it, vi } from "vitest";
import type { BotLivreur } from "../../packages/coeur/src";
import { fournisseurTelegram } from "../../apps/web/lib/telegram";
import { traiterWebhookTelegram } from "../../apps/web/lib/webhook-telegram";

const JETON = "123456:SECRET-TOKEN";

function fauxFetch(reponse: { status?: number; json?: unknown } | Error = {}) {
  const appels: { url: string; corps: any }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    appels.push({ url, corps: JSON.parse(String(init.body)) });
    if (reponse instanceof Error) throw reponse;
    const status = reponse.status ?? 200;
    return new Response(JSON.stringify(reponse.json ?? { ok: true, result: { message_id: 77 } }), { status });
  }) as unknown as typeof fetch;
  return { f, appels };
}

describe("envoi par Telegram", () => {
  it("envoie le texte au bon compte et renvoie l'identifiant du message", async () => {
    const { f, appels } = fauxFetch();
    const r = await fournisseurTelegram(JETON, f).envoyer({ telephone: null, telegramId: 42, texte: "Bonjour" });
    expect(r).toEqual({ ok: true, idExterne: "77", cout: 0 });
    expect(appels[0]!.url).toBe(`https://api.telegram.org/bot${JETON}/sendMessage`);
    expect(appels[0]!.corps).toEqual({ chat_id: 42, text: "Bonjour" });
  });

  it("boutons sous le message : un bouton de réponse renvoie son identifiant, un lien ouvre l'adresse", async () => {
    const { f, appels } = fauxFetch();
    await fournisseurTelegram(JETON, f).envoyer({
      telephone: null,
      telegramId: 42,
      texte: "Course",
      boutons: [
        { id: "accepter", libelle: "Accepter" },
        { id: "maps", libelle: "Google Maps", url: "https://maps.example/x" },
      ],
    });
    expect(appels[0]!.corps.reply_markup).toEqual({
      inline_keyboard: [[{ text: "Accepter", callback_data: "accepter" }], [{ text: "Google Maps", url: "https://maps.example/x" }]],
    });
  });

  it("claviers : demande du numéro, menu du livreur, retrait", async () => {
    const { f, appels } = fauxFetch();
    const t = fournisseurTelegram(JETON, f);
    await t.envoyer({ telephone: null, telegramId: 1, texte: "a", clavier: "contact" });
    await t.envoyer({ telephone: null, telegramId: 1, texte: "b", clavier: "menu" });
    await t.envoyer({ telephone: null, telegramId: 1, texte: "c", clavier: "retirer" });
    expect(appels[0]!.corps.reply_markup.keyboard[0][0].request_contact).toBe(true);
    const menu = appels[1]!.corps.reply_markup.keyboard.flat().map((b: { text: string }) => b.text);
    expect(menu).toEqual(["Je travaille", "J'arrête", "Mes gains du jour", "Mon solde et ma caution", "Mon score", "Aide"]);
    expect(appels[2]!.corps.reply_markup).toEqual({ remove_keyboard: true });
  });

  it("des boutons l'emportent sur un clavier", async () => {
    const { f, appels } = fauxFetch();
    await fournisseurTelegram(JETON, f).envoyer({ telephone: null, telegramId: 1, texte: "a", clavier: "menu", boutons: [{ id: "x", libelle: "X" }] });
    expect(Object.keys(appels[0]!.corps.reply_markup)).toEqual(["inline_keyboard"]);
  });

  it("sans compte Telegram : échec sans appel réseau", async () => {
    const { f, appels } = fauxFetch();
    const r = await fournisseurTelegram(JETON, f).envoyer({ telephone: "+242061234567", telegramId: null, texte: "a" });
    expect(r.ok).toBe(false);
    expect(appels).toHaveLength(0);
  });

  it("refus de Telegram : échec clair, sans exception", async () => {
    const { f } = fauxFetch({ status: 403, json: { ok: false, description: "Forbidden: bot was blocked by the user" } });
    const r = await fournisseurTelegram(JETON, f).envoyer({ telephone: null, telegramId: 1, texte: "a" });
    expect(r).toEqual({ ok: false, erreur: "Telegram : Forbidden: bot was blocked by the user" });
  });

  it("panne réseau : échec, et le jeton n'apparaît jamais dans l'erreur", async () => {
    const { f } = fauxFetch(new Error(`connect ECONNREFUSED https://api.telegram.org/bot${JETON}/sendMessage`));
    const r = await fournisseurTelegram(JETON, f).envoyer({ telephone: null, telegramId: 1, texte: "a" });
    expect(r.ok).toBe(false);
    expect(r.erreur).not.toContain(JETON);
    expect(r.erreur).toContain("***");
  });
});

const update = (id = 1) => ({ update_id: id, message: { message_id: 1, date: 1_800_000_000, from: { id: 42 }, text: "bonjour" } });

function faussBot() {
  return { recevoir: vi.fn(async () => ({ statut: "traite" as const })), traiter: vi.fn(), proposerCourse: vi.fn() } as unknown as BotLivreur & { recevoir: ReturnType<typeof vi.fn> };
}

describe("webhook Telegram", () => {
  it("refuse (401) sans le bon secret, et ne traite rien", async () => {
    const bot = faussBot();
    for (const secretRecu of [null, "", "mauvais", "secret-attendu-et-plus"]) {
      const r = await traiterWebhookTelegram({ secretAttendu: "secret-attendu", secretRecu, corps: update(), bot });
      expect(r.status).toBe(401);
    }
    expect(bot.recevoir).not.toHaveBeenCalled();
  });

  it("avec le bon secret : 200 et le message est transmis au bot", async () => {
    const bot = faussBot();
    const r = await traiterWebhookTelegram({ secretAttendu: "s", secretRecu: "s", corps: update(5), bot });
    expect(r.status).toBe(200);
    expect(bot.recevoir).toHaveBeenCalledTimes(1);
    expect(bot.recevoir.mock.calls[0]![0]).toMatchObject({ telegramId: 42, texte: "bonjour", idExterne: "tg:5" });
  });

  it("si le traitement échoue : toujours 200 (sinon Telegram renvoie en boucle), erreur journalisée", async () => {
    const bot = faussBot();
    bot.recevoir.mockRejectedValueOnce(new Error("base indisponible"));
    const journal = vi.fn();
    const r = await traiterWebhookTelegram({ secretAttendu: "s", secretRecu: "s", corps: update(9), bot, journaliser: journal });
    expect(r.status).toBe(200);
    expect(journal.mock.calls[0]![0]).toContain("base indisponible");
    expect(journal.mock.calls[0]![0]).toContain("tg:9");
  });

  it("une notification sans message utile : 200, rien à faire ; un corps illisible aussi", async () => {
    const bot = faussBot();
    expect((await traiterWebhookTelegram({ secretAttendu: "s", secretRecu: "s", corps: { update_id: 3 }, bot })).status).toBe(200);
    expect((await traiterWebhookTelegram({ secretAttendu: "s", secretRecu: "s", corps: null, bot })).status).toBe(200);
    expect(bot.recevoir).not.toHaveBeenCalled();
  });

  it("un bouton touché est acquitté et transmis comme un bouton", async () => {
    const bot = faussBot();
    const acquitter = vi.fn(async () => undefined);
    const corps = { update_id: 11, callback_query: { id: "cb-1", from: { id: 42 }, data: "accepter" } };
    await traiterWebhookTelegram({ secretAttendu: "s", secretRecu: "s", corps, bot, acquitter });
    expect(acquitter).toHaveBeenCalledWith("cb-1");
    expect(bot.recevoir.mock.calls[0]![0]).toMatchObject({ bouton: "accepter", telegramId: 42 });
  });
});
