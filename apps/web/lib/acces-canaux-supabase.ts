import "server-only";
import { mediaEntrant, type AccesCanaux, type MessageStocke, type PersonneRoutage } from "@yamba/coeur";
import { supabaseServeur } from "./supabase-serveur";

function echec(action: string, error: { message: string } | null): void {
  if (error) throw new Error(`${action} impossible : ${error.message}`);
}

function personneDe(l: any): PersonneRoutage {
  return {
    id: l.id,
    telephone: l.telephone,
    roles: l.roles,
    waDerniereEntreeLe: l.wa_derniere_entree_le ? new Date(l.wa_derniere_entree_le) : null,
    waDepuisPublicite: l.wa_depuis_publicite,
    smsOk: l.sms_ok,
    telegramId: l.telegram_id === null ? null : Number(l.telegram_id),
  };
}

/**
 * Accès du routeur de canaux par l'API Supabase (clé de service, serveur uniquement).
 * Appelle les mêmes fonctions SQL que la version Postgres directe utilisée par les tests.
 */
export function accesCanauxSupabase(): AccesCanaux {
  const sb = supabaseServeur();

  return {
    async enregistrerEntrant(m) {
      const { data, error } = await sb.rpc("canaux_enregistrer_entrant", {
        p_canal: m.canal,
        p_telephone: m.telephone,
        p_telegram_id: m.telegramId ?? null,
        p_contenu: m.texte ?? null,
        p_media: mediaEntrant(m),
        p_id_externe: m.idExterne,
        p_recu_le: m.recuLe.toISOString(),
        p_depuis_pub: m.depuisPublicite ?? false,
      });
      echec("Enregistrement du message reçu", error);
      const l = data?.[0];
      if (!l) throw new Error("Enregistrement du message reçu : réponse vide");
      return { messageId: l.message_id, personneId: l.personne_id, doublon: l.doublon };
    },

    async personne(id) {
      const { data, error } = await sb.rpc("canaux_personne", { p_id: id });
      echec("Lecture de la personne", error);
      return data?.[0] ? personneDe(data[0]) : null;
    },

    async enregistrerSortant(s) {
      const { data, error } = await sb.rpc("canaux_enregistrer_sortant", {
        p_personne: s.personneId,
        p_canal: s.canal,
        p_contenu: s.contenu,
        p_media: s.media,
      });
      echec("Enregistrement du message sortant", error);
      return data as string;
    },

    async marquerEnvoi(id, r) {
      const { error } = await sb.rpc("canaux_marquer_envoi", {
        p_id: id,
        p_statut: r.statut,
        p_id_externe: r.idExterne ?? null,
        p_cout: r.cout ?? null,
      });
      echec("Mise à jour de l'envoi", error);
    },

    async derniereQuestionOuverte(personneId) {
      const { data, error } = await sb.rpc("canaux_derniere_question", { p_personne: personneId });
      echec("Lecture de la dernière question", error);
      return data?.[0] ? { messageId: data[0].message_id, boutons: data[0].boutons } : null;
    },

    async fusionnerMedia(id, patch) {
      const { error } = await sb.rpc("canaux_fusionner_media", { p_id: id, p_patch: patch });
      echec("Mise à jour du message", error);
    },

    async aReponduDepuis(personneId, depuis) {
      const { data, error } = await sb.rpc("canaux_a_repondu_depuis", { p_personne: personneId, p_depuis: depuis.toISOString() });
      echec("Recherche d'une réponse", error);
      return Boolean(data);
    },

    async lireMessage(id): Promise<MessageStocke | null> {
      const { data, error } = await sb.rpc("canaux_lire_message", { p_id: id });
      echec("Lecture du message", error);
      const l = data?.[0];
      return l ? { id: l.id, personneId: l.personne_id, canal: l.canal, contenu: l.contenu, media: l.media, creeLe: new Date(l.cree_le) } : null;
    },
  };
}
