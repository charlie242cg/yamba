import { ErreurParametre, nombre, type Valeurs } from "../parametres-base";

export interface PoidsScore {
  note: number;
  ponctualite: number;
  acceptation: number;
  annulation: number;
}

export interface ParametresAttribution {
  /** Rayons de recherche autour du départ, du plus petit au plus grand (3, 5 puis 8 km). */
  rayonsKm: number[];
  delaiPropositionS: number;
  relaisSmsS: number;
  propositionsAvantAlerte: number;
  delaiAvantChoixClientMin: number;
  /** Un point de score vaut ce nombre de mètres dans le rang (40). */
  metresParPointScore: number;
  positionMaxAgeMin: number;
  // Temps estimé (7.4)
  vitesseMotoKmh: number;
  retraitMin: number;
  trajetVitesseDefautKmh: number;
  trajetMinCourses: number;
  // Score et niveaux (7.2 et 7.3)
  scoreDepart: number;
  nbCoursesNouveau: number;
  nbCoursesPremium: number;
  seuilPremium: number;
  seuilSurveillance: number;
  scorePoids: PoidsScore;
  incidentGravePoints: number;
}

function rayons(v: Valeurs): number[] {
  const cle = "attribution.rayons_km";
  const r = v[cle];
  if (!Array.isArray(r) || r.length === 0 || !r.every((x) => typeof x === "number" && Number.isFinite(x) && x > 0)) {
    throw new ErreurParametre(cle, "doit être une liste de rayons positifs, en km");
  }
  for (let i = 1; i < r.length; i += 1) {
    if ((r[i] as number) <= (r[i - 1] as number)) throw new ErreurParametre(cle, "les rayons doivent être strictement croissants");
  }
  return r as number[];
}

function poids(v: Valeurs): PoidsScore {
  const cle = "livreur.score_poids";
  const p = v[cle] as Record<string, unknown> | null | undefined;
  const lire = (k: keyof PoidsScore): number => {
    const x = p?.[k];
    if (typeof x !== "number" || !Number.isFinite(x) || x < 0) throw new ErreurParametre(cle, `« ${k} » doit être un nombre positif`);
    return x;
  };
  const r = { note: lire("note"), ponctualite: lire("ponctualite"), acceptation: lire("acceptation"), annulation: lire("annulation") };
  const somme = r.note + r.ponctualite + r.acceptation + r.annulation;
  if (somme !== 100) throw new ErreurParametre(cle, `les poids doivent faire 100 au total, pas ${somme}`);
  return r;
}

export function lireParametresAttribution(v: Valeurs): ParametresAttribution {
  return {
    rayonsKm: rayons(v),
    delaiPropositionS: nombre(v, "attribution.delai_proposition_s", { min: 1 }),
    relaisSmsS: nombre(v, "attribution.relais_sms_s"),
    propositionsAvantAlerte: nombre(v, "attribution.propositions_avant_alerte", { min: 1 }),
    delaiAvantChoixClientMin: nombre(v, "attribution.delai_avant_choix_client_min", { min: 1 }),
    metresParPointScore: nombre(v, "attribution.metres_par_point_score"),
    positionMaxAgeMin: nombre(v, "attribution.position_max_age_min", { min: 1 }),
    vitesseMotoKmh: nombre(v, "attribution.vitesse_moto_kmh", { min: 1 }),
    retraitMin: nombre(v, "attribution.retrait_min"),
    trajetVitesseDefautKmh: nombre(v, "attribution.trajet_vitesse_defaut_kmh", { min: 1 }),
    trajetMinCourses: nombre(v, "attribution.trajet_min_courses", { min: 1 }),
    scoreDepart: nombre(v, "livreur.score_depart"),
    nbCoursesNouveau: nombre(v, "livreur.nb_courses_nouveau"),
    nbCoursesPremium: nombre(v, "livreur.nb_courses_premium"),
    seuilPremium: nombre(v, "livreur.seuil_premium"),
    seuilSurveillance: nombre(v, "livreur.seuil_surveillance"),
    scorePoids: poids(v),
    incidentGravePoints: nombre(v, "livreur.incident_grave_points"),
  };
}
