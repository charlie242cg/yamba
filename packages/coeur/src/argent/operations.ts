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
 * Opérations isolées du grand livre. Chacune demande l'identifiant de l'événement qui la provoque
 * (un versement, une référence de transaction, un ticket...) : c'est lui qui rend le rejeu inoffensif.
 */

function positif(montant: number): number {
  if (fcfaPositif(montant, "montant") === 0) throw new ErreurGrandLivre("Le montant doit être supérieur à 0");
  return montant;
}

/** Bonus, parrainage ou geste commercial : le livreur reçoit, Yamba paie (compte `promo`). */
export function ecrituresBonus(e: { evenement: string; livreurId: string; montant: number }): Ecriture[] {
  return new Lot(`bonus:${e.evenement}`)
    .ajouter(compteLivreur(e.livreurId), positif(e.montant), "bonus")
    .ajouter(COMPTE_PROMO, -e.montant, "cout_bonus")
    .ecritures();
}

/**
 * Bonus de parrainage : 100 FCFA par course du filleul, pendant ses 50 premières courses.
 * `numeroCourseDuFilleul` commence à 1.
 */
export function bonusParrain(numeroCourseDuFilleul: number, p: ParametresArgent): number {
  return numeroCourseDuFilleul >= 1 && numeroCourseDuFilleul <= p.bonusParrainNbCourses ? p.bonusParrainParCourse : 0;
}

/** Sanction : le livreur perd la somme, qui va à la réserve (récupération d'un dédommagement) ou à Yamba. */
export function ecrituresSanction(e: {
  evenement: string;
  livreurId: string;
  montant: number;
  vers: "reserve" | "commission";
}): Ecriture[] {
  return new Lot(`sanction:${e.evenement}`)
    .ajouter(compteLivreur(e.livreurId), -positif(e.montant), "sanction")
    .ajouter(e.vers === "reserve" ? COMPTE_RESERVE : COMPTE_COMMISSION, e.montant, "sanction_recuperee")
    .ecritures();
}

/** Versement manuel au livreur, une fois payé par l'administrateur (la référence de transaction identifie l'événement). */
export function ecrituresVersementLivreur(e: { reference: string; livreurId: string; montant: number }): Ecriture[] {
  return new Lot(`versement_livreur:${e.reference}`)
    .ajouter(compteLivreur(e.livreurId), -positif(e.montant), "versement_livreur")
    .ecritures();
}

/** Le livreur régularise une dette par mobile money : son solde remonte. */
export function ecrituresRegularisation(e: { reference: string; livreurId: string; montant: number }): Ecriture[] {
  return new Lot(`regularisation:${e.reference}`)
    .ajouter(compteLivreur(e.livreurId), positif(e.montant), "regularisation")
    .ecritures();
}

/** Le livreur a reversé les espèces d'un article et le commerçant a confirmé « Reçu ». */
export function ecrituresReversementCommercant(e: {
  evenement: string;
  livreurId: string;
  commercantId: string;
  montant: number;
}): Ecriture[] {
  return new Lot(`reversement_commercant:${e.evenement}`)
    .ajouter(compteLivreur(e.livreurId), positif(e.montant), "reversement_commercant")
    .ajouter(compteCommercant(e.commercantId), -e.montant, "reversement_recu")
    .ecritures();
}

/** Versement manuel au commerçant (article prépayé), payé par l'administrateur. */
export function ecrituresVersementCommercant(e: { reference: string; commercantId: string; montant: number }): Ecriture[] {
  return new Lot(`versement_commercant:${e.reference}`)
    .ajouter(compteCommercant(e.commercantId), -positif(e.montant), "versement_commercant")
    .ecritures();
}

/** Remboursement payé au client par l'administrateur : sa créance sur Yamba diminue. */
export function ecrituresRemboursementPaye(e: { reference: string; clientId: string; montant: number }): Ecriture[] {
  return new Lot(`remboursement_paye:${e.reference}`)
    .ajouter(compteClient(e.clientId), -positif(e.montant), "remboursement_paye")
    .ecritures();
}

/** Le client garde sa somme en crédit Yamba : bonus de 200 FCFA, à la charge de Yamba (section 6.5). */
export function ecrituresCreditBonus(e: { evenement: string; clientId: string }, p: ParametresArgent): Ecriture[] {
  return new Lot(`credit_bonus:${e.evenement}`)
    .ajouter(compteClient(e.clientId), positif(p.bonusCredit), "bonus_credit")
    .ajouter(COMPTE_PROMO, -p.bonusCredit, "cout_bonus_credit")
    .ecritures();
}

/**
 * Dédommagement d'un colis abîmé ou perdu, payé par la réserve (section 8.7).
 * Plafond : 25 000 FCFA, ou la valeur déclarée si elle est plus élevée.
 */
export function ecrituresDedommagement(
  e: { evenement: string; clientId: string; montant: number; valeurDeclaree?: number },
  p: ParametresArgent,
): Ecriture[] {
  positif(e.montant);
  const plafond = Math.max(p.dedommagementMax, e.valeurDeclaree ?? 0);
  if (e.montant > plafond) throw new ErreurGrandLivre(`Dédommagement de ${e.montant} FCFA au-dessus du plafond de ${plafond} FCFA`);
  return new Lot(`dedommagement:${e.evenement}`)
    .ajouter(compteClient(e.clientId), e.montant, "dedommagement")
    .ajouter(COMPTE_RESERVE, -e.montant, "reserve_dedommagement")
    .ecritures();
}

/** Part du dédommagement que l'on peut récupérer sur le livreur fautif : 50 % au plus. */
export function recuperationMaximale(dedommagement: number, p: ParametresArgent): number {
  fcfaPositif(dedommagement, "dedommagement");
  return Math.floor((dedommagement * Math.round(p.partRecupereeMax * 10_000)) / 10_000);
}
