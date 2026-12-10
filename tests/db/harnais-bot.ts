import type pg from "pg";
import {
  baseAttributionDepuisRpc,
  baseBotDepuisRpc,
  creerAttribution,
  creerBotLivreur,
  creerRouteur,
  type MessageUnifie,
} from "../../packages/coeur/src";
import { FauxFournisseur } from "../../packages/coeur/src/canaux/faux";
import { parametresArgentDefaut, parametresAttributionDefaut, parametresBotDefaut, parametresCanauxDefaut } from "../../packages/coeur/src/fixtures";
import { accesCanauxPg } from "./acces-canaux";
import { rpcPg } from "./aide-bot";

let compteur = 0;
export const prochainId = () => `h-${(compteur += 1)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Le bot et l'attribution complets, branchés sur la vraie base (dans une transaction annulée) et sur de faux
 * fournisseurs. `avancerHorloge` fait « passer du temps » : l'attribution le transmet à la base, qui compare
 * avec les heures de proposition (60 s, 20 s, 15 min) sans qu'un test attende pour de vrai.
 */
export function monter(c: pg.Client) {
  const telegram = new FauxFournisseur("telegram");
  const sms = new FauxFournisseur("sms");
  const whatsapp = new FauxFournisseur("whatsapp");
  const routeur = creerRouteur({
    acces: accesCanauxPg(c),
    fournisseurs: { telegram, sms, whatsapp },
    parametres: parametresCanauxDefaut(),
  });

  let decalageMs = 0;
  const horloge = () => new Date(Date.now() + decalageMs);
  const avancerHorloge = (secondes: number) => {
    decalageMs += secondes * 1000;
  };

  const rpc = rpcPg(c);
  const baseAttribution = baseAttributionDepuisRpc(rpc);
  const journal: string[] = [];
  // eslint-disable-next-line prefer-const
  let attribution: ReturnType<typeof creerAttribution>;
  const bot = creerBotLivreur({
    base: baseBotDepuisRpc(rpc),
    routeur,
    parametres: parametresBotDefaut(),
    telegram,
    maintenant: horloge,
    apresAcceptation: (course, livreur) => attribution.fixerHeureEstimee(course, livreur),
    apresLivraison: (livreur) => attribution.recalculerLivreur(livreur),
    journaliser: (m) => journal.push(m),
  });
  attribution = creerAttribution({
    base: baseAttribution,
    bot,
    routeur,
    parametres: parametresAttributionDefaut(),
    argent: parametresArgentDefaut(),
    alerter: (t) => bot.alerterAdmins(t),
    maintenant: horloge,
  });

  const tg = (telegramId: number, o: Partial<MessageUnifie> = {}) =>
    bot.recevoir({ telephone: null, telegramId, canal: "telegram", idExterne: prochainId(), recuLe: new Date(), ...o });
  const parSms = (telephone: string, texte: string) =>
    bot.recevoir({ telephone, canal: "sms", texte, idExterne: prochainId(), recuLe: new Date() });

  const vers = (f: FauxFournisseur, id: number) => f.envoyes.filter((e) => e.telegramId === id);
  const dernier = (id: number) => vers(telegram, id).at(-1)!;
  const toutTexte = (id: number) => vers(telegram, id).map((e) => e.texte).join("\n---\n");
  return { telegram, sms, whatsapp, bot, attribution, baseAttribution, journal, avancerHorloge, tg, parSms, vers, dernier, toutTexte };
}
