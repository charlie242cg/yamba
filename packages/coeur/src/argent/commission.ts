import { fcfaPositif } from "./types";
import type { ParametresArgent } from "./parametres";

export type StatutLivreur = "en_attente" | "nouveau" | "confirme" | "premium" | "surveillance" | "suspendu" | "exclu";

export interface NiveauLivreur {
  statut: StatutLivreur;
  /** Courses livrées jusqu'ici. */
  nbCourses: number;
  /** Jours écoulés depuis l'activation du compte. */
  joursDepuisActivation: number;
}

/**
 * Pourcentage d'un montant, arrondi au franc le plus proche (la moitié monte), en entiers.
 * Le taux est converti en dix-millièmes (0,15 -> 1 500) : aucun nombre à virgule ne sert au calcul,
 * donc aucune erreur d'arrondi flottante (127,49999... au lieu de 127,5).
 */
export function pourcentage(montant: number, taux: number): number {
  fcfaPositif(montant, "montant");
  if (!(taux >= 0)) throw new RangeError(`Taux invalide : ${taux}`);
  const dixMilliemes = Math.round(taux * 10_000);
  return Math.floor((montant * dixMilliemes + 5_000) / 10_000);
}

/**
 * Taux de commission d'un livreur (sections 6.4 et 7.3) :
 * 0 % pendant ses 30 premiers jours, ensuite 13 % pour un Premium et 15 % pour les autres.
 */
export function tauxCommission(niveau: NiveauLivreur, p: ParametresArgent): number {
  if (niveau.joursDepuisActivation < p.commissionNouveauJours) return p.commissionNouveauTaux;
  return niveau.statut === "premium" ? p.commissionPremiumTaux : p.commissionTaux;
}

export interface RepartitionCommission {
  /** Commission prélevée sur le livreur. */
  commission: number;
  /** Part de cette commission versée à la réserve (5 %). */
  reserve: number;
  /** Ce qui reste à Yamba après la réserve. */
  nette: number;
}

/** Commission sur un montant, et sa répartition entre la réserve et Yamba. */
export function repartirCommission(montant: number, taux: number, p: ParametresArgent): RepartitionCommission {
  const commission = pourcentage(montant, taux);
  const reserve = pourcentage(commission, p.partReserve);
  return { commission, reserve, nette: commission - reserve };
}
