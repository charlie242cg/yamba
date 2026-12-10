import type pg from "pg";
import {
  basePaiementDepuisRpc,
  baseClientDepuisRpc,
  creerBotClient,
  creerRouteur,
  creerServiceIA,
  creerServicePaiement,
  FauxYabetoo,
  type MessageUnifie,
  type PasserellePaiement,
} from "../../packages/coeur/src";
import { FauxFournisseur } from "../../packages/coeur/src/canaux/faux";
import { FauxFournisseurIA, type OptionsFauxIA } from "../../packages/coeur/src/ia/faux";
import { parametresArgentDefaut, parametresCanauxDefaut, parametresClientDefaut } from "../../packages/coeur/src/fixtures";
import { accesCanauxPg } from "./acces-canaux";
import { accesPg } from "./acces-pg";
import { rpcPg } from "./aide-bot";

let n = 0;
export const idUnique = () => `c-${(n += 1)}-${Math.random().toString(36).slice(2, 8)}`;
/** Numéro de client de test (+242 06 xxx xxxx). */
export const telClient = () => `+24206${String(1_000_000 + ((n += 1) * 7919 + Math.floor(Math.random() * 1000)) % 8_999_999).padStart(7, "0")}`;

/**
 * Le parcours client complet, branché sur la vraie base (transaction annulée), de faux fournisseurs (WhatsApp, SMS,
 * Telegram), une fausse IA et une fausse passerelle de paiement.
 */
export function monterClient(c: pg.Client, o: { sansPasserelle?: boolean; ia?: OptionsFauxIA } = {}) {
  const whatsapp = new FauxFournisseur("whatsapp");
  const sms = new FauxFournisseur("sms");
  const telegram = new FauxFournisseur("telegram");
  const routeur = creerRouteur({ acces: accesCanauxPg(c), fournisseurs: { whatsapp, sms, telegram }, parametres: parametresCanauxDefaut() });
  const rpc = rpcPg(c);
  const base = baseClientDepuisRpc(rpc);
  const fauxIA = new FauxFournisseurIA(o.ia);
  const ia = creerServiceIA({
    fournisseur: fauxIA,
    journal: { enregistrer: (l) => base.journaliserIA({ tache: l.tache, modele: l.modele, entree: l.entree, sortie: { ...(l.sortie as object), degrade: l.degrade }, dureeMs: l.dureeMs, cout: l.coutFcfa }) },
  });

  let decalageMs = 0;
  const horloge = () => new Date(Date.now() + decalageMs);
  const avancerHorloge = (secondes: number) => {
    decalageMs += secondes * 1000;
  };

  // Paiement : le vrai service (vraie base) devant une fausse Yabetoo. Le travail « en arrière-plan » (confirmation de 30 à
  // 60 s chez Yabetoo) est attendu à la fin de chaque message reçu, pour que les tests restent déterministes.
  const yabetoo = new FauxYabetoo();
  const enCours: Promise<unknown>[] = [];
  const attendre = async () => {
    while (enCours.length > 0) await enCours.shift();
  };
  const alertes: string[] = [];
  const journalPaiement: string[] = [];
  const botRef: { courant?: ReturnType<typeof creerBotClient> } = {};
  const paiements = creerServicePaiement({
    base: basePaiementDepuisRpc(rpc),
    yabetoo,
    arrierePlan: (p) => void enCours.push(p),
    surResultat: (issue, info) => botRef.courant!.paiementTermine(issue, info),
    alerter: async (texte) => void alertes.push(texte),
    journaliser: (m) => void journalPaiement.push(m),
    maintenant: () => horloge(),
  });
  const passerelle: PasserellePaiement = {
    demander: async (d) => {
      const r = await paiements.demander({ course: d.course, payeurTel: d.payeurTel, operateur: d.operateur });
      return r.ok ? { ok: true, demarrer: r.demarrer } : { ok: false, code: r.code };
    },
  };
  const scores: string[] = [];
  const bot = creerBotClient({
    base,
    routeur,
    ia,
    devis: accesPg(c),
    parametres: parametresClientDefaut(),
    argent: parametresArgentDefaut(),
    ...(o.sansPasserelle ? {} : { paiement: passerelle }),
    lienSuivi: (jeton) => `https://yamba.test/suivi/${jeton}`,
    maintenant: horloge,
    apresNote: async (livreur) => void scores.push(livreur),
    journaliser: (m) => {
      throw new Error(`Erreur interne du bot client : ${m}`);
    },
  });

  botRef.courant = bot;

  const message = (canal: "whatsapp" | "sms", telephone: string, o2: Partial<MessageUnifie>): MessageUnifie => ({
    telephone,
    canal,
    idExterne: idUnique(),
    recuLe: new Date(),
    ...o2,
  });
  const wa = async (telephone: string, o2: Partial<MessageUnifie> = {}) => {
    await bot.recevoir(message("whatsapp", telephone, o2));
    await attendre();
  };
  const parSms = async (telephone: string, o2: Partial<MessageUnifie> = {}) => {
    await bot.recevoir(message("sms", telephone, o2));
    await attendre();
  };
  const texte = (f: FauxFournisseur, tel: string) => f.envoyes.filter((e) => e.telephone === tel);
  const dernier = (f: FauxFournisseur, tel: string) => texte(f, tel).at(-1)!;
  const toutTexte = (f: FauxFournisseur, tel: string) => texte(f, tel).map((e) => e.texte).join("\n---\n");
  const boutons = (f: FauxFournisseur, tel: string) => (dernier(f, tel).boutons ?? []).map((b) => b.id);

  return {
    whatsapp, sms, telegram, routeur, bot, base, rpc, fauxIA, yabetoo, paiements, attendre, alertes, journalPaiement,
    scores, avancerHorloge, horloge, wa, parSms, texte, dernier, toutTexte, boutons,
  };
}
