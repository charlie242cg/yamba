/**
 * Lecture stricte des paramètres de prix (table `parametres`, section 14).
 * Le code ne contient aucun chiffre du barème : tout vient de la base. Une clé absente ou d'un
 * mauvais type fait échouer clairement, plutôt que de calculer un prix avec une valeur inventée.
 */

export type Vehicule = "moto" | "voiture" | "camionnette";

export interface BaremeVehicule {
  priseEnCharge: number;
  prixKm: number;
  minimum: number;
  plancher: number;
}

export interface ParametresPrix {
  baremes: Record<Vehicule, BaremeVehicule>;
  coefDistance: number;
  arrondi: number;
  supplementNuit: number;
  supplementLourd: number;
  supplementZoneEloignee: number;
  nuitDebutH: number;
  nuitFinH: number;
  coefPointe: number;
  pointeActif: boolean;
  devisValiditeMin: number;
  valeurDeclareeSeuil: number;
  valeurDeclareeTaux: number;
  optionEnvoiDirect: number;
  vehiculesActifs: Vehicule[];
}

export class ErreurParametre extends Error {
  constructor(
    public readonly cle: string,
    detail: string,
  ) {
    super(`Paramètre « ${cle} » : ${detail}`);
    this.name = "ErreurParametre";
  }
}

type Valeurs = Record<string, unknown>;

function nombre(valeurs: Valeurs, cle: string, { min = 0 }: { min?: number } = {}): number {
  if (!(cle in valeurs)) throw new ErreurParametre(cle, "absent");
  const v = valeurs[cle];
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ErreurParametre(cle, `nombre attendu, reçu ${JSON.stringify(v)}`);
  if (v < min) throw new ErreurParametre(cle, `doit être au moins ${min}, reçu ${v}`);
  return v;
}

function booleen(valeurs: Valeurs, cle: string): boolean {
  if (!(cle in valeurs)) throw new ErreurParametre(cle, "absent");
  const v = valeurs[cle];
  if (typeof v !== "boolean") throw new ErreurParametre(cle, `booléen attendu, reçu ${JSON.stringify(v)}`);
  return v;
}

const VEHICULES: readonly Vehicule[] = ["moto", "voiture", "camionnette"];

function listeVehicules(valeurs: Valeurs, cle: string): Vehicule[] {
  if (!(cle in valeurs)) throw new ErreurParametre(cle, "absent");
  const v = valeurs[cle];
  if (!Array.isArray(v) || !v.every((x): x is Vehicule => VEHICULES.includes(x as Vehicule))) {
    throw new ErreurParametre(cle, `liste de véhicules attendue, reçu ${JSON.stringify(v)}`);
  }
  return v;
}

/** Transforme les valeurs de la table `parametres` (clé -> valeur) en paramètres de prix typés. */
export function lireParametresPrix(valeurs: Valeurs): ParametresPrix {
  const bareme = (v: Vehicule): BaremeVehicule => ({
    priseEnCharge: nombre(valeurs, `prix.${v}.prise_en_charge`),
    prixKm: nombre(valeurs, `prix.${v}.prix_km`),
    minimum: nombre(valeurs, `prix.${v}.minimum`),
    plancher: nombre(valeurs, `prix.${v}.plancher`),
  });
  return {
    baremes: { moto: bareme("moto"), voiture: bareme("voiture"), camionnette: bareme("camionnette") },
    coefDistance: nombre(valeurs, "prix.coef_distance", { min: 1 }),
    arrondi: nombre(valeurs, "prix.arrondi", { min: 1 }),
    supplementNuit: nombre(valeurs, "prix.supplement_nuit"),
    supplementLourd: nombre(valeurs, "prix.supplement_lourd"),
    supplementZoneEloignee: nombre(valeurs, "prix.supplement_zone_eloignee"),
    nuitDebutH: nombre(valeurs, "prix.nuit_debut_h"),
    nuitFinH: nombre(valeurs, "prix.nuit_fin_h"),
    coefPointe: nombre(valeurs, "prix.coef_pointe", { min: 1 }),
    pointeActif: booleen(valeurs, "prix.pointe_actif"),
    devisValiditeMin: nombre(valeurs, "prix.devis_validite_min", { min: 1 }),
    valeurDeclareeSeuil: nombre(valeurs, "prix.valeur_declaree_seuil"),
    valeurDeclareeTaux: nombre(valeurs, "prix.valeur_declaree_taux"),
    optionEnvoiDirect: nombre(valeurs, "prix.option_envoi_direct"),
    vehiculesActifs: listeVehicules(valeurs, "prix.vehicules_actifs"),
  };
}
