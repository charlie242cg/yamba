import type { NiveauLivreur } from "./commission";
import type { ParametresArgent } from "./parametres";
import { fcfa } from "./types";

/**
 * Plafond d'espèces d'un livreur (section 6.3) :
 *
 *   plafond_espèces = caution_gagnée + plafond_confiance[niveau] + garantie_parrain
 *   espèces_portées = ce que le livreur doit (solde négatif de son portefeuille)
 *   une course en espèces n'est proposée que si espèces_portées + montant_espèces ≤ plafond_espèces
 *
 * Le portefeuille est un seul solde : positif, il forme la caution (jusqu'à 20 000 FCFA) ; négatif, c'est ce que
 * le livreur doit encore à Yamba ou aux commerçants. Les deux ne sont donc jamais comptés en même temps.
 */

/** Plafond de confiance de départ, non garanti, couvert par la réserve. */
export function plafondConfiance(niveau: NiveauLivreur, p: ParametresArgent): number {
  switch (niveau.statut) {
    case "nouveau":
      return p.plafondConfiance.nouveau;
    case "confirme":
      return niveau.joursDepuisActivation >= p.plafondConfirmeJours ? p.plafondConfiance.confirme : p.plafondConfiance.confirmeApres20;
    case "premium":
      return p.plafondConfiance.premium;
    default:
      // En attente, sous surveillance, suspendu, exclu : aucune confiance non garantie.
      return 0;
  }
}

/** Vrai si l'instant tombe dans la nuit (22 h à 6 h par défaut), à l'heure de Brazzaville. */
export function estDeNuitH(heure: number, p: ParametresArgent): boolean {
  return p.nuitDebutH > p.nuitFinH ? heure >= p.nuitDebutH || heure < p.nuitFinH : heure >= p.nuitDebutH && heure < p.nuitFinH;
}

export interface EntreePlafond {
  /** Solde du portefeuille (somme des écritures du compte livreur). */
  solde: number;
  niveau: NiveauLivreur;
  /** Heure locale (0 à 23) : la nuit, le plafond de confiance est réduit. */
  heure: number;
  /** Garantie qu'un parrain confirmé bloque pour ce livreur. */
  garantieParrain?: number;
  /** Garanties que ce livreur a lui-même bloquées pour ses filleuls (elles ne sont plus disponibles pour lui). */
  garantiesBloquees?: number;
}

export interface CapaciteEspeces {
  /** Part du solde conservée en caution (0 à 20 000 FCFA), diminuée des garanties bloquées pour des filleuls. */
  cautionGagnee: number;
  confiance: number;
  garantieParrain: number;
  plafond: number;
  /** Ce que le livreur doit déjà. */
  especesPortees: number;
  /** Espèces qu'il peut encore prendre en charge. */
  disponible: number;
}

export function capaciteEspeces(e: EntreePlafond, p: ParametresArgent): CapaciteEspeces {
  fcfa(e.solde, "solde");
  const caution = Math.max(0, Math.min(e.solde, p.cautionMax) - (e.garantiesBloquees ?? 0));
  const reduction = estDeNuitH(e.heure, p) ? 1 - p.plafondReductionNuit : 1;
  const confiance = Math.floor((plafondConfiance(e.niveau, p) * Math.round(reduction * 10_000)) / 10_000);
  const garantie = Math.min(e.garantieParrain ?? 0, p.garantieParrainMax);
  const plafond = caution + confiance + garantie;
  const portees = Math.max(0, -e.solde);
  return {
    cautionGagnee: caution,
    confiance,
    garantieParrain: garantie,
    plafond,
    especesPortees: portees,
    disponible: Math.max(0, plafond - portees),
  };
}

/** Une course en espèces (course et/ou article) peut-elle être proposée à ce livreur ? */
export function peutPorterEspeces(e: EntreePlafond, montantEspeces: number, p: ParametresArgent): boolean {
  fcfa(montantEspeces, "montantEspeces");
  const c = capaciteEspeces(e, p);
  return c.especesPortees + montantEspeces <= c.plafond;
}

/** Colis de valeur déclarée : seulement aux livreurs dont la caution gagnée + la garantie couvrent la valeur (section 6.3). */
export function couvreValeurDeclaree(e: EntreePlafond, valeurDeclaree: number, p: ParametresArgent): boolean {
  fcfa(valeurDeclaree, "valeurDeclaree");
  const c = capaciteEspeces(e, p);
  return c.cautionGagnee + c.garantieParrain >= valeurDeclaree;
}
