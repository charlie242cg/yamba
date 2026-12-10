import "server-only";
import { BOUTONS_MENU, type EnvoiFournisseur, type Fournisseur, type ResultatFournisseur } from "@yamba/coeur";

type Appel = typeof fetch;

/** Clavier de réponse Telegram demandé par le cœur : numéro, menu du livreur, ou rien. */
function clavierTelegram(envoi: EnvoiFournisseur): Record<string, unknown> | undefined {
  // Des boutons sous le message : chacun sur sa ligne. Un bouton « lien » ouvre l'itinéraire, les autres renvoient leur identifiant.
  if (envoi.boutons && envoi.boutons.length > 0) {
    return {
      inline_keyboard: envoi.boutons.map((b) => [b.url ? { text: b.libelle, url: b.url } : { text: b.libelle, callback_data: b.id }]),
    };
  }
  if (envoi.clavier === "contact") {
    return {
      keyboard: [[{ text: "📱 Partager mon numéro", request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    };
  }
  if (envoi.clavier === "menu") {
    const lignes: { text: string }[][] = [];
    for (let i = 0; i < BOUTONS_MENU.length; i += 2) lignes.push(BOUTONS_MENU.slice(i, i + 2).map((b) => ({ text: b.libelle })));
    return { keyboard: lignes, resize_keyboard: true };
  }
  if (envoi.clavier === "retirer") return { remove_keyboard: true };
  return undefined;
}

export interface FournisseurTelegram extends Fournisseur {
  /** Retire le sablier du bouton touché. Sans importance si cela échoue. */
  acquitterBouton(callbackQueryId: string): Promise<void>;
}

/**
 * Envoi par l'API Bot de Telegram. `appel` est injectable pour les tests : aucun test n'appelle le vrai Telegram.
 * Le jeton n'est jamais écrit dans un message d'erreur.
 */
export function fournisseurTelegram(jeton: string, appel: Appel = fetch): FournisseurTelegram {
  const url = (methode: string) => `https://api.telegram.org/bot${jeton}/${methode}`;
  const post = (methode: string, corps: Record<string, unknown>) =>
    appel(url(methode), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corps) });

  return {
    async envoyer(envoi): Promise<ResultatFournisseur> {
      if (envoi.telegramId === null) return { ok: false, erreur: "pas de compte Telegram pour ce destinataire" };
      const markup = clavierTelegram(envoi);
      try {
        const r = await post("sendMessage", {
          chat_id: envoi.telegramId,
          text: envoi.texte,
          ...(markup ? { reply_markup: markup } : {}),
        });
        const j = (await r.json().catch(() => null)) as { ok?: boolean; description?: string; result?: { message_id?: number } } | null;
        if (r.ok && j?.ok) return { ok: true, idExterne: String(j.result?.message_id ?? ""), cout: 0 };
        return { ok: false, erreur: `Telegram : ${j?.description ?? `HTTP ${r.status}`}` };
      } catch (e) {
        return { ok: false, erreur: `Telegram injoignable : ${e instanceof Error ? e.message.replaceAll(jeton, "***") : "erreur"}` };
      }
    },

    async acquitterBouton(callbackQueryId) {
      try {
        await post("answerCallbackQuery", { callback_query_id: callbackQueryId });
      } catch {
        /* sans importance */
      }
    },
  };
}
