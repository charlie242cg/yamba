/**
 * Grand livre (cahier des charges, sections 6 et 13).
 * Une écriture est une ligne signée sur un compte : + crédite, - débite. Les soldes sont la somme des
 * écritures, jamais un champ modifié. Chaque événement (livraison, annulation...) produit un LOT d'écritures,
 * dont les clés uniques rendent le double traitement inoffensif.
 */

export interface Ecriture {
  /** `livreur:<uuid>`, `commercant:<uuid>`, `client:<uuid>`, `reserve`, `commission` ou `promo`. */
  compte: string;
  /** FCFA entiers, signé, jamais nul. */
  montant: number;
  type: string;
  /** Unique dans tout le grand livre : un événement rejoué retombe sur la même clé. */
  cleUnique: string;
  courseId?: string;
  paiementId?: string;
}

export const COMPTE_RESERVE = "reserve";
export const COMPTE_COMMISSION = "commission";
/** Coûts à la charge de Yamba : promotions, bonus, gestes commerciaux. */
export const COMPTE_PROMO = "promo";

export const compteLivreur = (id: string) => `livreur:${id}`;
export const compteCommercant = (id: string) => `commercant:${id}`;
export const compteClient = (id: string) => `client:${id}`;

export class ErreurGrandLivre extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurGrandLivre";
  }
}

/** Entier de FCFA (jamais de décimales pour l'argent). */
export function fcfa(valeur: number, nom: string): number {
  if (!Number.isInteger(valeur)) throw new ErreurGrandLivre(`${nom} doit être un entier de FCFA, reçu ${valeur}`);
  return valeur;
}

/** Montant entier positif ou nul. */
export function fcfaPositif(valeur: number, nom: string): number {
  if (fcfa(valeur, nom) < 0) throw new ErreurGrandLivre(`${nom} ne peut pas être négatif, reçu ${valeur}`);
  return valeur;
}

/**
 * Lot d'écritures d'un même événement. Ignore les montants nuls, refuse les non-entiers,
 * et garantit que deux écritures du lot n'ont jamais la même clé.
 */
export class Lot {
  private readonly lignes: Ecriture[] = [];
  private readonly cles = new Set<string>();

  constructor(
    readonly evenement: string,
    private readonly courseId?: string,
  ) {}

  ajouter(compte: string, montant: number, type: string): this {
    fcfa(montant, `${type} (${compte})`);
    if (montant === 0) return this;
    const cleUnique = `${this.evenement}|${type}|${compte}`;
    if (this.cles.has(cleUnique)) throw new ErreurGrandLivre(`Écriture en double dans le lot : ${cleUnique}`);
    this.cles.add(cleUnique);
    this.lignes.push({ compte, montant, type, cleUnique, ...(this.courseId ? { courseId: this.courseId } : {}) });
    return this;
  }

  ecritures(): Ecriture[] {
    return [...this.lignes];
  }
}

/** Somme des montants d'un lot : c'est l'argent réellement encaissé par Yamba pour cet événement. */
export function somme(ecritures: readonly Ecriture[]): number {
  return ecritures.reduce((s, e) => s + e.montant, 0);
}

/** Solde d'un compte dans une liste d'écritures. */
export function soldeDe(ecritures: readonly Ecriture[], compte: string): number {
  return ecritures.filter((e) => e.compte === compte).reduce((s, e) => s + e.montant, 0);
}
