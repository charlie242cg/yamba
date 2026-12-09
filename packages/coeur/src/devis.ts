import { calculerPrix, type LignePrix, type OptionsPrix } from "./prix/calculer";
import type { Point } from "./prix/geo";
import { lireParametresPrix, type Vehicule } from "./prix/parametres";

export type Ville = "brazzaville" | "pointe_noire";

export interface ZoneTrouvee {
  id: string;
  nom: string;
  ville: Ville;
  eloignee: boolean;
}

export interface ParametresLus {
  /** Plus grande version de la table `parametres` à l'instant de la lecture (mémorisée dans le devis). */
  version: string;
  /** Valeurs en vigueur : clé -> valeur. */
  valeurs: Record<string, unknown>;
}

export interface DevisAEnregistrer {
  depart: Point;
  arrivee: Point;
  vehicule: Vehicule;
  ville: Ville;
  options: OptionsPrix;
  distanceKm: number;
  detail: { lignes: LignePrix[]; brut: number; prixAffiche: number; promo: number; zones: { depart: string; arrivee: string } };
  /** Prix à payer par le client (après promotion). */
  prix: number;
  parametresVersion: string;
  expireLe: Date;
}

/**
 * Ce dont le cœur a besoin côté données. Le cœur ne connaît ni Supabase ni le réseau :
 * le site fournit une version Supabase, les tests une version Postgres directe.
 */
export interface AccesDevis {
  /** Sans argument : valeurs en vigueur. Avec une version : valeurs telles qu'elles étaient alors. */
  lireParametres(version?: string): Promise<ParametresLus>;
  /** Zone qui contient le point, ou null s'il est hors de toutes les zones. */
  zoneDuPoint(point: Point): Promise<ZoneTrouvee | null>;
  enregistrerDevis(devis: DevisAEnregistrer): Promise<{ id: string }>;
}

export interface DemandeDevis {
  depart: Point;
  arrivee: Point;
  vehicule?: Vehicule;
  options?: OptionsPrix;
  /** Instant de la demande (par défaut : maintenant). Sert au supplément de nuit et à l'expiration. */
  horodatage?: Date;
}

export type ResultatDevis =
  | {
      ok: true;
      devis: {
        id: string;
        ville: Ville;
        vehicule: Vehicule;
        distanceKm: number;
        prixAffiche: number;
        prix: number;
        expireLe: Date;
        detail: LignePrix[];
      };
    }
  | {
      ok: false;
      /** Dans tous ces cas, le bot ne tarife pas : il passe à un humain (section 5, zones). */
      raison: "hors_zone" | "villes_differentes" | "vehicule_indisponible";
      message: string;
    };

/** Calcule et enregistre un devis. Les refus métier sont des résultats, pas des exceptions. */
export async function creerDevis(acces: AccesDevis, demande: DemandeDevis): Promise<ResultatDevis> {
  const vehicule = demande.vehicule ?? "moto";
  const options = demande.options ?? {};
  const horodatage = demande.horodatage ?? new Date();

  const lus = await acces.lireParametres();
  const parametres = lireParametresPrix(lus.valeurs);

  if (!parametres.vehiculesActifs.includes(vehicule)) {
    return { ok: false, raison: "vehicule_indisponible", message: `Le véhicule « ${vehicule} » n'est pas encore disponible.` };
  }

  const [zoneDepart, zoneArrivee] = await Promise.all([
    acces.zoneDuPoint(demande.depart),
    acces.zoneDuPoint(demande.arrivee),
  ]);
  if (!zoneDepart) return { ok: false, raison: "hors_zone", message: "Le point de départ est hors des zones couvertes." };
  if (!zoneArrivee) return { ok: false, raison: "hors_zone", message: "Le point d'arrivée est hors des zones couvertes." };
  if (zoneDepart.ville !== zoneArrivee.ville) {
    return {
      ok: false,
      raison: "villes_differentes",
      message: "Le départ et l'arrivée doivent être dans la même ville.",
    };
  }

  const prix = calculerPrix(
    demande.depart,
    demande.arrivee,
    vehicule,
    { ...options, departZoneEloignee: zoneDepart.eloignee, arriveeZoneEloignee: zoneArrivee.eloignee },
    horodatage,
    parametres,
  );

  const expireLe = new Date(horodatage.getTime() + parametres.devisValiditeMin * 60_000);
  const { id } = await acces.enregistrerDevis({
    depart: demande.depart,
    arrivee: demande.arrivee,
    vehicule,
    ville: zoneDepart.ville,
    options,
    distanceKm: prix.distanceKm,
    detail: {
      lignes: prix.detail,
      brut: prix.brut,
      prixAffiche: prix.prixAffiche,
      promo: prix.promo,
      zones: { depart: zoneDepart.nom, arrivee: zoneArrivee.nom },
    },
    prix: prix.prixFinal,
    parametresVersion: lus.version,
    expireLe,
  });

  return {
    ok: true,
    devis: {
      id,
      ville: zoneDepart.ville,
      vehicule,
      distanceKm: prix.distanceKm,
      prixAffiche: prix.prixAffiche,
      prix: prix.prixFinal,
      expireLe,
      detail: prix.detail,
    },
  };
}
