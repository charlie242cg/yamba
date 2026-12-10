import type { Creneaux, ParametresArgent } from "./parametres";
import { fcfa } from "./types";

/**
 * Règlement quotidien de 23 h (sections 1 et 6.2) : le système CALCULE, il ne paie jamais.
 * Pour chaque livreur :
 *  - au-dessus de sa caution (20 000 FCFA), l'excédent devient « à verser » au prochain créneau ;
 *  - en dessous de zéro, il doit régulariser par mobile money avant de reprendre des courses en espèces.
 * Les versements sont des lignes « dû » : c'est l'administrateur qui paie, puis saisit la référence.
 */

export interface LigneReglement {
  livreurId: string;
  /** Solde du portefeuille. */
  solde: number;
  /** Versements déjà préparés mais pas encore payés (statuts « dû » et « en liste »). */
  enAttente: number;
  /** Numéro mobile money enregistré du livreur. */
  momo: string | null;
}

export interface ResultatLigne {
  livreurId: string;
  solde: number;
  /** Part du solde conservée en caution. */
  cautionGagnee: number;
  /** Nouvel excédent à verser (déduction faite de ce qui est déjà en attente). */
  aVerser: number;
  /** Ce que le livreur doit régulariser (solde négatif). */
  aRegulariser: number;
  /** Il y a un excédent à verser mais aucun numéro mobile money enregistré. */
  sansNumero: boolean;
}

export function reglementQuotidien(lignes: readonly LigneReglement[], p: ParametresArgent): ResultatLigne[] {
  return lignes.map((l) => {
    fcfa(l.solde, "solde");
    fcfa(l.enAttente, "enAttente");
    const aVerser = Math.max(0, l.solde - p.cautionMax - l.enAttente);
    return {
      livreurId: l.livreurId,
      solde: l.solde,
      cautionGagnee: Math.max(0, Math.min(l.solde, p.cautionMax)),
      aVerser,
      aRegulariser: Math.max(0, -l.solde),
      sansNumero: aVerser > 0 && !l.momo,
    };
  });
}

const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const DECALAGE_MS = 3_600_000; // Brazzaville et Pointe-Noire : UTC+1 toute l'année

/** Prochain créneau de paiement (par défaut lundi et jeudi à 10 h), strictement après l'instant donné. */
export function prochainCreneau(apres: Date, creneaux: Creneaux): Date {
  const inconnus = creneaux.jours.filter((j) => !JOURS.includes(j));
  if (inconnus.length) throw new RangeError(`Jour de paiement inconnu : ${inconnus.join(", ")}`);
  const [h, m] = creneaux.heure.split(":").map(Number) as [number, number];
  const local = new Date(apres.getTime() + DECALAGE_MS);
  for (let i = 0; i <= 7; i++) {
    const jour = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + i, h, m));
    if (!creneaux.jours.includes(JOURS[jour.getUTCDay()]!)) continue;
    const instant = new Date(jour.getTime() - DECALAGE_MS);
    if (instant.getTime() > apres.getTime()) return instant;
  }
  throw new RangeError("Aucun créneau de paiement trouvé");
}

export interface AccesReglement {
  lignes(): Promise<LigneReglement[]>;
  /** Crée un versement « dû » ; renvoie false s'il existait déjà (même clé unique). */
  creerVersement(v: { livreurId: string; numero: string; montant: number; creneau: Date; cleUnique: string }): Promise<boolean>;
}

export interface BilanReglement {
  jour: string;
  creneau: Date;
  versementsCrees: { livreurId: string; montant: number }[];
  dejaExistants: string[];
  aRegulariser: { livreurId: string; montant: number }[];
  sansNumero: string[];
  totalAVerser: number;
}

/**
 * Exécute le règlement du jour. Rejouable : la clé `reglement:<jour>:<livreur>` empêche tout doublon,
 * et les versements déjà préparés sont déduits de l'excédent.
 */
export async function executerReglement(
  acces: AccesReglement,
  jour: string,
  maintenant: Date,
  p: ParametresArgent,
): Promise<BilanReglement> {
  const creneau = prochainCreneau(maintenant, p.creneaux);
  const lignes = await acces.lignes();
  const resultats = reglementQuotidien(lignes, p);
  const momo = new Map(lignes.map((l) => [l.livreurId, l.momo]));

  const bilan: BilanReglement = { jour, creneau, versementsCrees: [], dejaExistants: [], aRegulariser: [], sansNumero: [], totalAVerser: 0 };
  for (const r of resultats) {
    if (r.aRegulariser > 0) bilan.aRegulariser.push({ livreurId: r.livreurId, montant: r.aRegulariser });
    if (r.sansNumero) bilan.sansNumero.push(r.livreurId);
    if (r.aVerser > 0 && !r.sansNumero) {
      const cree = await acces.creerVersement({
        livreurId: r.livreurId,
        numero: momo.get(r.livreurId)!,
        montant: r.aVerser,
        creneau,
        cleUnique: `reglement:${jour}:${r.livreurId}`,
      });
      if (cree) {
        bilan.versementsCrees.push({ livreurId: r.livreurId, montant: r.aVerser });
        bilan.totalAVerser += r.aVerser;
      } else bilan.dejaExistants.push(r.livreurId);
    }
  }
  return bilan;
}
