import type pg from "pg";
import { mediaEntrant, type AccesCanaux, type MessageStocke, type PersonneRoutage } from "../../packages/coeur/src";
import type { ContexteContrat } from "../../packages/coeur/src/canaux/contrat";

function personneDe(l: any): PersonneRoutage {
  return {
    id: l.id,
    telephone: l.telephone,
    roles: l.roles,
    waDerniereEntreeLe: l.wa_derniere_entree_le,
    waDepuisPublicite: l.wa_depuis_publicite,
    smsOk: l.sms_ok,
    telegramId: l.telegram_id === null ? null : Number(l.telegram_id),
  };
}

/** Accès du routeur par une connexion Postgres directe : appelle les mêmes fonctions SQL que le serveur. */
export function accesCanauxPg(c: pg.Client): AccesCanaux {
  return {
    async enregistrerEntrant(m) {
      const r = await c.query(
        "select message_id, personne_id, doublon from public.canaux_enregistrer_entrant($1::public.canal, $2, $3::bigint, $4, $5::jsonb, $6, $7, $8)",
        [
          m.canal,
          m.telephone,
          m.telegramId ?? null,
          m.texte ?? null,
          JSON.stringify(mediaEntrant(m)),
          m.idExterne,
          m.recuLe,
          m.depuisPublicite ?? false,
        ],
      );
      const l = r.rows[0];
      return { messageId: l.message_id, personneId: l.personne_id, doublon: l.doublon };
    },
    async personne(id) {
      const r = await c.query("select * from public.canaux_personne($1)", [id]);
      return r.rows[0] ? personneDe(r.rows[0]) : null;
    },
    async enregistrerSortant(s) {
      const r = await c.query("select public.canaux_enregistrer_sortant($1, $2::public.canal, $3, $4::jsonb) as id", [
        s.personneId,
        s.canal,
        s.contenu,
        JSON.stringify(s.media),
      ]);
      return r.rows[0].id;
    },
    async marquerEnvoi(id, r) {
      await c.query("select public.canaux_marquer_envoi($1, $2, $3, $4)", [id, r.statut, r.idExterne ?? null, r.cout ?? null]);
    },
    async derniereQuestionOuverte(personneId) {
      const r = await c.query("select message_id, boutons from public.canaux_derniere_question($1)", [personneId]);
      return r.rows[0] ? { messageId: r.rows[0].message_id, boutons: r.rows[0].boutons } : null;
    },
    async fusionnerMedia(id, patch) {
      await c.query("select public.canaux_fusionner_media($1, $2::jsonb)", [id, JSON.stringify(patch)]);
    },
    async aReponduDepuis(personneId, depuis) {
      const r = await c.query("select public.canaux_a_repondu_depuis($1, $2) as v", [personneId, depuis]);
      return r.rows[0].v;
    },
    async lireMessage(id): Promise<MessageStocke | null> {
      const r = await c.query("select * from public.canaux_lire_message($1)", [id]);
      const l = r.rows[0];
      return l ? { id: l.id, personneId: l.personne_id, canal: l.canal, contenu: l.contenu, media: l.media, creeLe: l.cree_le } : null;
    },
  };
}

/** Contexte des scénarios : une personne de test se crée directement dans la table. */
export function contexteContratPg(c: pg.Client): ContexteContrat {
  const acces = accesCanauxPg(c);
  return {
    acces,
    async ajouterPersonne(x) {
      const r = await c.query(
        `insert into public.personnes (telephone, roles, wa_derniere_entree_le, wa_depuis_publicite, sms_ok, telegram_id)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [x.telephone, x.roles ?? ["client"], x.waDerniereEntreeLe ?? null, x.waDepuisPublicite ?? false, x.smsOk ?? true, x.telegramId ?? null],
      );
      return (await acces.personne(r.rows[0].id))!;
    },
    async messagesDe(id) {
      const r = await c.query("select canal, sens, contenu, media, statut_envoi from public.messages where personne_id = $1 order by cree_le, id", [id]);
      return r.rows.map((m) => ({ canal: m.canal, sens: m.sens, contenu: m.contenu, media: m.media, statutEnvoi: m.statut_envoi }));
    },
    async personne(id) {
      return (await acces.personne(id))!;
    },
  };
}
