import { repartirCommission } from "./commission";
import type { ParametresArgent } from "./parametres";
import {
  COMPTE_COMMISSION,
  COMPTE_PROMO,
  COMPTE_RESERVE,
  ErreurGrandLivre,
  Lot,
  compteClient,
  compteCommercant,
  compteLivreur,
  fcfaPositif,
  type Ecriture,
} from "./types";

/**
 * Comment la somme est encaissée :
 *  - `en_ligne` : Yamba l'a déjà reçue par Yabetoo ;
 *  - `especes`  : le livreur l'a encaissée et la garde (elle vient en déduction de ce qu'il doit) ;
 *  - `dette`    : personne ne l'a encaissée, le client la doit (inscrite sur son compte).
 */
export type Collecte = "en_ligne" | "especes" | "dette";

export interface Article {
  /** `direct_commercant` : le destinataire paie le commerçant lui-même, rien ne passe par Yamba. */
  mode: "prepaye" | "especes" | "direct_commercant";
  montant: number;
  commercantId: string;
}

/** Rémunère un livreur sur un montant facturé : son gain net de commission, la commission, la réserve. */
export function remunerer(
  lot: Lot,
  etiquette: string,
  livreurId: string,
  montantFacture: number,
  taux: number,
  p: ParametresArgent,
): void {
  const r = repartirCommission(montantFacture, taux, p);
  lot.ajouter(compteLivreur(livreurId), montantFacture - r.commission, `gain_${etiquette}`);
  lot.ajouter(COMPTE_COMMISSION, r.nette, `commission_${etiquette}`);
  lot.ajouter(COMPTE_RESERVE, r.reserve, `reserve_${etiquette}`);
}

/** Inscrit l'encaissement d'une somme (voir `Collecte`). */
export function encaisser(
  lot: Lot,
  etiquette: string,
  collecte: Collecte,
  montant: number,
  qui: { livreurId?: string; clientId?: string },
): void {
  if (collecte === "especes") {
    if (!qui.livreurId) throw new ErreurGrandLivre("Un livreur est requis pour des espèces");
    lot.ajouter(compteLivreur(qui.livreurId), -montant, `especes_${etiquette}`);
  } else if (collecte === "dette") {
    if (!qui.clientId) throw new ErreurGrandLivre("Un client est requis pour une dette");
    lot.ajouter(compteClient(qui.clientId), -montant, `dette_${etiquette}`);
  }
}

/** Article livré : espèces (le livreur les doit au commerçant), prépayé (Yamba les doit), ou direct (rien). */
export function articleLivre(lot: Lot, a: Article, livreurId: string): void {
  fcfaPositif(a.montant, "article");
  if (a.mode === "especes") {
    lot.ajouter(compteLivreur(livreurId), -a.montant, "especes_article");
    lot.ajouter(compteCommercant(a.commercantId), a.montant, "article_du");
  } else if (a.mode === "prepaye") {
    lot.ajouter(compteCommercant(a.commercantId), a.montant, "article_prepaye");
  }
}

export interface EntreeLivraison {
  courseId: string;
  livreurId: string;
  /** Prix affiché avant promotion : la commission et le gain du livreur se calculent dessus. */
  prixAffiche: number;
  /** Promotion à la charge de Yamba. */
  promo?: number;
  collecteCourse: Collecte;
  /** Requis si la course est une dette (annulation après retrait). */
  clientId?: string;
  taux: number;
  article?: Article;
  /** Bonus de parrainage (100 FCFA) à verser au parrain du livreur, s'il en a un. */
  parrain?: { parrainId: string; bonus: number };
  evenement?: string;
}

/** Une course livrée (section 6.2). */
export function ecrituresLivraison(e: EntreeLivraison, p: ParametresArgent): Ecriture[] {
  const promo = fcfaPositif(e.promo ?? 0, "promo");
  fcfaPositif(e.prixAffiche, "prixAffiche");
  if (promo > e.prixAffiche) throw new ErreurGrandLivre("La promotion dépasse le prix");
  const aPayer = e.prixAffiche - promo;

  const lot = new Lot(e.evenement ?? `livraison:${e.courseId}`, e.courseId);
  remunerer(lot, "course", e.livreurId, e.prixAffiche, e.taux, p);
  encaisser(lot, "course", e.collecteCourse, aPayer, { livreurId: e.livreurId, clientId: e.clientId });
  lot.ajouter(COMPTE_PROMO, -promo, "promo_course");
  if (e.article) articleLivre(lot, e.article, e.livreurId);
  if (e.parrain) {
    lot.ajouter(compteLivreur(e.parrain.parrainId), e.parrain.bonus, "bonus_parrain");
    lot.ajouter(COMPTE_PROMO, -e.parrain.bonus, "cout_bonus_parrain");
  }
  return lot.ecritures();
}

export interface EntreeSupplements {
  courseId: string;
  livreurId: string;
  /** Attente + retour facturés à l'expéditeur. */
  montant: number;
  taux: number;
  collecte: Collecte;
  clientId?: string;
  evenement?: string;
}

/**
 * Suppléments facturés en plus de la course : attente (50 FCFA/min) et retour (50 %).
 * Le livreur est toujours payé (section 8.1), avec la même commission que sur la course.
 */
export function ecrituresSupplements(e: EntreeSupplements, p: ParametresArgent): Ecriture[] {
  fcfaPositif(e.montant, "montant");
  const lot = new Lot(e.evenement ?? `supplements:${e.courseId}`, e.courseId);
  remunerer(lot, "supplements", e.livreurId, e.montant, e.taux, p);
  encaisser(lot, "supplements", e.collecte, e.montant, { livreurId: e.livreurId, clientId: e.clientId });
  return lot.ecritures();
}

export interface EntreeRelais {
  courseId: string;
  /** Livreur qui a pris le colis puis n'a pas pu continuer. */
  livreur1Id: string;
  /** Livreur relais, qui livre. */
  livreur2Id: string;
  prixAffiche: number;
  promo?: number;
  collecteCourse: Collecte;
  /** Part de la distance faite par le premier livreur, entre 0 et 1. */
  fractionFaite: number;
  taux1: number;
  taux2: number;
  article?: Article;
  evenement?: string;
}

/**
 * Relais (section 8.4) : le premier livreur est payé au prorata de la distance faite, le relais pour le
 * reste + un bonus (300 FCFA, à la charge de Yamba). Le client ne paie rien de plus.
 */
export function ecrituresRelais(e: EntreeRelais, p: ParametresArgent): Ecriture[] {
  if (!(e.fractionFaite >= 0 && e.fractionFaite <= 1)) throw new ErreurGrandLivre("La fraction de distance doit être entre 0 et 1");
  const promo = fcfaPositif(e.promo ?? 0, "promo");
  fcfaPositif(e.prixAffiche, "prixAffiche");
  if (promo > e.prixAffiche) throw new ErreurGrandLivre("La promotion dépasse le prix");

  const part1 = Math.floor((e.prixAffiche * Math.round(e.fractionFaite * 10_000) + 5_000) / 10_000);
  const part2 = e.prixAffiche - part1;

  const lot = new Lot(e.evenement ?? `relais:${e.courseId}`, e.courseId);
  remunerer(lot, "relais1", e.livreur1Id, part1, e.taux1, p);
  remunerer(lot, "relais2", e.livreur2Id, part2, e.taux2, p);
  lot.ajouter(compteLivreur(e.livreur2Id), p.bonusRelais, "bonus_relais");
  lot.ajouter(COMPTE_PROMO, -p.bonusRelais, "cout_bonus_relais");
  encaisser(lot, "course", e.collecteCourse, e.prixAffiche - promo, { livreurId: e.livreur2Id });
  lot.ajouter(COMPTE_PROMO, -promo, "promo_course");
  if (e.article) articleLivre(lot, e.article, e.livreur2Id);
  return lot.ecritures();
}
