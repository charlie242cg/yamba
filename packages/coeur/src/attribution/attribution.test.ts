import { describe, expect, it } from "vitest";
import { ErreurParametre } from "../parametres-base";
import { parametresArgentDefaut, parametresAttributionDefaut, VALEURS_DEFAUT } from "../fixtures";
import { lireParametresAttribution } from "./parametres";
import { classerCandidats, type Candidat, type CourseACouvrir } from "./classement";
import { calculerScore, niveauApres, type StatsLivreur } from "./score";
import { heureEstimee, tempsEstimeMin } from "./temps";

const P = parametresAttributionDefaut();
const A = parametresArgentDefaut();
const JOUR = 14;
const NUIT = 23;

function cand(id: string, o: Partial<Candidat> = {}): Candidat {
  return {
    id,
    statut: "confirme",
    disponibilite: "disponible",
    vehicule: "moto",
    score: 70,
    solde: 0,
    nbCourses: 30,
    joursDepuisActivation: 90,
    distanceKm: 1,
    agePositionMin: 1,
    ...o,
  };
}
const COURSE: CourseACouvrir = { vehicule: "moto", especes: 0, valeurDeclaree: null };
const ids = (cl: ReturnType<typeof classerCandidats>) => cl.classes.map((c) => c.id);

describe("classement : rang = distance − score / 25", () => {
  it("un point de score vaut 40 m : 70 m de moins compensent 1,75 point d'écart", () => {
    // B est 0,5 km plus loin mais a 12,5 points de plus (12,5 × 40 m = 500 m) : égalité de rang, le plus proche d'abord.
    const cl = classerCandidats([cand("B", { distanceKm: 1.5, score: 82.5 }), cand("A", { distanceKm: 1, score: 70 })], COURSE, P, A, JOUR);
    expect(ids(cl)).toEqual(["A", "B"]);
    expect(cl.classes.map((c) => Math.round(c.rang * 1000) / 1000)).toEqual([-1.8, -1.8]);
  });

  it("un meilleur score peut passer devant un livreur plus proche", () => {
    const cl = classerCandidats([cand("proche", { distanceKm: 0.5, score: 50 }), cand("bon", { distanceKm: 1.5, score: 95 })], COURSE, P, A, JOUR);
    // proche : 0,5 − 2,0 = −1,5 ; bon : 1,5 − 3,8 = −2,3
    expect(ids(cl)).toEqual(["bon", "proche"]);
  });

  it("à rang égal, le plus proche d'abord, puis l'identifiant : l'ordre ne dépend pas de l'ordre d'entrée", () => {
    const a = cand("a", { distanceKm: 1, score: 70 });
    const b = cand("b", { distanceKm: 1, score: 70 });
    expect(ids(classerCandidats([b, a], COURSE, P, A, JOUR))).toEqual(["a", "b"]);
    expect(ids(classerCandidats([a, b], COURSE, P, A, JOUR))).toEqual(["a", "b"]);
  });

  it("ne modifie pas la liste reçue", () => {
    const l = [cand("b", { distanceKm: 2 }), cand("a", { distanceKm: 1 })];
    const copie = JSON.parse(JSON.stringify(l));
    classerCandidats(l, COURSE, P, A, JOUR);
    expect(l).toEqual(copie);
  });
});

describe("rayons 3 / 5 / 8 km", () => {
  it("dans 3 km, on ne regarde pas plus loin, même si un livreur lointain est bien meilleur", () => {
    const cl = classerCandidats([cand("pres", { distanceKm: 2.9, score: 40 }), cand("loin", { distanceKm: 4, score: 100 })], COURSE, P, A, JOUR);
    expect(cl.rayonKm).toBe(3);
    expect(ids(cl)).toEqual(["pres"]);
    expect(cl.ecartes).toEqual([{ id: "loin", raison: "hors_rayon" }]);
  });

  it("personne à 3 km : on élargit à 5 km, puis à 8 km", () => {
    expect(classerCandidats([cand("a", { distanceKm: 4.5 })], COURSE, P, A, JOUR).rayonKm).toBe(5);
    expect(classerCandidats([cand("a", { distanceKm: 7.9 })], COURSE, P, A, JOUR).rayonKm).toBe(8);
  });

  it("les bornes sont incluses (3,0 km est dans 3 km) ; au-delà de 8 km, personne", () => {
    expect(classerCandidats([cand("a", { distanceKm: 3 })], COURSE, P, A, JOUR).rayonKm).toBe(3);
    const hors = classerCandidats([cand("a", { distanceKm: 8.001 })], COURSE, P, A, JOUR);
    expect(hors).toMatchObject({ rayonKm: null, classes: [] });
  });

  it("le rayon se juge après le filtre argent : le plus proche écarté ne bloque pas l'élargissement", () => {
    const course = { ...COURSE, especes: 8000 };
    const cl = classerCandidats([cand("pauvre", { distanceKm: 1, solde: -9000, statut: "nouveau" }), cand("riche", { distanceKm: 4, solde: 20000 })], course, P, A, JOUR);
    expect(cl.rayonKm).toBe(5);
    expect(ids(cl)).toEqual(["riche"]);
  });
});

describe("candidats écartés", () => {
  const raison = (c: Candidat, course = COURSE, heure = JOUR) => classerCandidats([c], course, P, A, heure).ecartes[0]?.raison;

  it("suspendu, exclu ou en attente : jamais ; en surveillance : oui", () => {
    for (const statut of ["suspendu", "exclu", "en_attente"] as const) expect(raison(cand("x", { statut }))).toBe("statut");
    expect(ids(classerCandidats([cand("x", { statut: "surveillance" })], COURSE, P, A, JOUR))).toEqual(["x"]);
  });

  it("pas disponible, mauvais véhicule, position trop ancienne (5 min exactement = trop ancienne)", () => {
    expect(raison(cand("x", { disponibilite: "en_course" }))).toBe("indisponible");
    expect(raison(cand("x", { disponibilite: "hors_ligne" }))).toBe("indisponible");
    expect(raison(cand("x", { vehicule: "voiture" }))).toBe("vehicule");
    expect(raison(cand("x", { agePositionMin: 5 }))).toBe("position_ancienne");
    expect(raison(cand("x", { agePositionMin: 4.99 }))).toBeUndefined();
  });

  it("espèces : portées + course ≤ plafond (caution + confiance), borne incluse", () => {
    // Nouveau avec 0 de caution : plafond de confiance 3 000.
    const n = (solde: number) => cand("x", { statut: "nouveau", solde, nbCourses: 2 });
    const course = (especes: number) => ({ ...COURSE, especes });
    expect(raison(n(0), course(3000))).toBeUndefined();
    expect(raison(n(0), course(3001))).toBe("especes");
    // Il porte déjà 1 000 d'espèces (solde −1 000) : il lui reste 2 000.
    expect(raison(n(-1000), course(2000))).toBeUndefined();
    expect(raison(n(-1000), course(2001))).toBe("especes");
    // Avec 5 000 de caution gagnée : plafond 8 000.
    expect(raison(n(5000), course(8000))).toBeUndefined();
    expect(raison(n(5000), course(8001))).toBe("especes");
  });

  it("la nuit, le plafond de confiance est réduit de moitié", () => {
    const n = cand("x", { statut: "nouveau", nbCourses: 2 });
    const course = { ...COURSE, especes: 2000 };
    expect(raison(n, course, JOUR)).toBeUndefined(); // 3 000 le jour
    expect(raison(n, course, NUIT)).toBe("especes"); // 1 500 la nuit
  });

  it("une course payée en ligne passe, même pour un livreur qui doit déjà beaucoup", () => {
    expect(raison(cand("x", { solde: -50000 }), { ...COURSE, especes: 0 })).toBeUndefined();
  });

  it("valeur déclarée : la caution gagnée doit la couvrir", () => {
    const course = { ...COURSE, valeurDeclaree: 15000 };
    expect(raison(cand("x", { solde: 14999 }), course)).toBe("valeur_declaree");
    expect(raison(cand("x", { solde: 15000 }), course)).toBeUndefined();
    expect(raison(cand("x", { solde: 40000 }), { ...COURSE, valeurDeclaree: 20000 })).toBeUndefined(); // caution plafonnée à 20 000
    expect(raison(cand("x", { solde: 40000 }), { ...COURSE, valeurDeclaree: 20001 })).toBe("valeur_declaree");
  });
});

// ------------------------------------------------------------------------------------------------ acceptation

/** Générateur pseudo-aléatoire reproductible (même suite à chaque exécution). */
function alea(graine: number) {
  let s = graine >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/**
 * Version écrite à la main, sans réutiliser le code de production : c'est le « livreur prévu par la formule »
 * du critère d'acceptation (section 16, étape 7).
 */
function prevu(cands: readonly Candidat[], course: CourseACouvrir, heure: number): string[] {
  const nuit = heure >= 22 || heure < 6;
  const eligibles = cands.filter((c) => {
    if (!["nouveau", "confirme", "premium", "surveillance"].includes(c.statut)) return false;
    if (c.disponibilite !== "disponible" || c.vehicule !== course.vehicule || !(c.agePositionMin < 5)) return false;
    const caution = Math.max(0, Math.min(c.solde, 20000));
    const confiance0 = c.statut === "nouveau" ? 3000 : c.statut === "premium" ? 20000 : c.statut === "confirme" ? (c.joursDepuisActivation >= 60 ? 10000 : 5000) : 0;
    const plafond = caution + (nuit ? Math.floor(confiance0 / 2) : confiance0);
    const portees = Math.max(0, -c.solde);
    if (course.especes > 0 && portees + course.especes > plafond) return false;
    if (course.valeurDeclaree && caution < course.valeurDeclaree) return false;
    return true;
  });
  for (const rayon of [3, 5, 8]) {
    const dans = eligibles.filter((c) => c.distanceKm <= rayon);
    if (dans.length > 0) {
      const rang = (c: Candidat) => Math.round((c.distanceKm - c.score / 25) * 10_000);
      return [...dans].sort((a, b) => rang(a) - rang(b) || a.distanceKm - b.distanceKm || a.id.localeCompare(b.id)).map((c) => c.id);
    }
  }
  return [];
}

describe("critère d'acceptation : 20 livreurs simulés, le livreur choisi est toujours celui de la formule", () => {
  const STATUTS = ["nouveau", "confirme", "premium", "surveillance", "suspendu", "exclu", "en_attente"] as const;

  it("600 courses × 20 livreurs : même ordre que la formule écrite à la main, et aucun plafond dépassé", () => {
    const r = alea(20261209);
    let choisis = 0;
    let sansLivreur = 0;
    let avecEspeces = 0;
    for (let n = 0; n < 600; n += 1) {
      const livreurs: Candidat[] = Array.from({ length: 20 }, (_, i) => ({
        id: `L${String(i).padStart(2, "0")}`,
        statut: r() < 0.85 ? STATUTS[Math.floor(r() * 4)]! : STATUTS[4 + Math.floor(r() * 3)]!,
        disponibilite: r() < 0.9 ? "disponible" : r() < 0.5 ? "en_course" : "hors_ligne",
        vehicule: r() < 0.95 ? "moto" : "voiture",
        score: Math.round(r() * 10_000) / 100,
        solde: Math.round((r() * 40_000 - 12_000) / 100) * 100,
        nbCourses: Math.floor(r() * 80),
        joursDepuisActivation: Math.floor(r() * 150),
        distanceKm: Math.round(r() * 10_000) / 1000,
        agePositionMin: Math.round(r() * 800) / 100,
      }));
      const course: CourseACouvrir = {
        vehicule: "moto",
        especes: r() < 0.5 ? Math.round((r() * 12_000) / 100) * 100 : 0,
        valeurDeclaree: r() < 0.2 ? Math.round((r() * 25_000) / 100) * 100 : null,
      };
      const heure = Math.floor(r() * 24);

      const attendu = prevu(livreurs, course, heure);
      const reel = classerCandidats(livreurs, course, P, A, heure);
      expect(ids(reel), `course ${n}`).toEqual(attendu);

      if (attendu.length === 0) sansLivreur += 1;
      else choisis += 1;
      if (course.especes > 0) avecEspeces += 1;

      // Aucun livreur proposé ne dépasse son plafond d'espèces (la règle ne vaut que si la course comporte des espèces).
      for (const c of course.especes > 0 ? reel.classes : []) {
        const caution = Math.max(0, Math.min(c.solde, 20000));
        const base = c.statut === "nouveau" ? 3000 : c.statut === "premium" ? 20000 : c.statut === "confirme" ? (c.joursDepuisActivation >= 60 ? 10000 : 5000) : 0;
        const plafond = caution + (heure >= 22 || heure < 6 ? Math.floor(base / 2) : base);
        expect(Math.max(0, -c.solde) + course.especes, `${c.id} course ${n}`).toBeLessThanOrEqual(plafond);
      }
    }
    // Le jeu d'essai couvre bien les deux cas : des courses attribuées, des courses sans livreur, des espèces.
    expect(choisis).toBeGreaterThan(300);
    expect(sansLivreur).toBeGreaterThan(0);
    expect(avecEspeces).toBeGreaterThan(200);
  });
});

// ------------------------------------------------------------------------------------------------ score

const STATS_VIDES: StatsLivreur = {
  nbLivreesTotal: 40,
  noteMoyenne: null,
  ponctuelles: 0,
  ponctualiteTotal: 0,
  propositions: 0,
  acceptees: 0,
  abandons: 0,
  incidentsGraves: 0,
};

describe("score (section 7.2)", () => {
  it("formule : 40 × note/5 + 25 × ponctualité + 20 × acceptation + 15 × (1 − annulation)", () => {
    const s = { ...STATS_VIDES, noteMoyenne: 4.5, ponctuelles: 40, ponctualiteTotal: 50, propositions: 50, acceptees: 40, abandons: 2 };
    // 40×0,9 + 25×0,8 + 20×0,8 + 15×(1 − 2/40) = 36 + 20 + 16 + 14,25
    expect(calculerScore(s, P)).toBe(86.25);
  });

  it("le meilleur livreur possible fait 100 ; un très mauvais fait 10", () => {
    expect(calculerScore({ ...STATS_VIDES, noteMoyenne: 5, ponctuelles: 10, ponctualiteTotal: 10, propositions: 10, acceptees: 10, abandons: 0 }, P)).toBe(100);
    // note 1/5 (8) + jamais à l'heure (0) + 1 acceptée sur 10 (2) + cette unique course abandonnée (0)
    expect(calculerScore({ ...STATS_VIDES, noteMoyenne: 1, ponctuelles: 0, ponctualiteTotal: 10, propositions: 10, acceptees: 1, abandons: 1 }, P)).toBe(10);
  });

  it("un nouveau livreur (moins de 20 courses) a 70, quelles que soient ses mesures", () => {
    const mauvais = { ...STATS_VIDES, nbLivreesTotal: 19, noteMoyenne: 1, ponctuelles: 0, ponctualiteTotal: 19, propositions: 19, acceptees: 1, abandons: 1 };
    expect(calculerScore(mauvais, P)).toBe(70);
    expect(calculerScore({ ...mauvais, nbLivreesTotal: 20 }, P)).toBeLessThan(50); // à 20 courses, la formule s'applique
  });

  it("une mesure absente compte pour 70 % de son poids (ni punition, ni récompense)", () => {
    expect(calculerScore(STATS_VIDES, P)).toBe(70);
  });

  it("un incident grave retire 30 points, même à un nouveau ; le score reste entre 0 et 100", () => {
    expect(calculerScore({ ...STATS_VIDES, nbLivreesTotal: 3, incidentsGraves: 1 }, P)).toBe(40);
    expect(calculerScore({ ...STATS_VIDES, incidentsGraves: 2 }, P)).toBe(10);
    expect(calculerScore({ ...STATS_VIDES, incidentsGraves: 5 }, P)).toBe(0);
  });

  it("arrondi à 2 décimales (colonne numeric(5,2))", () => {
    const s = { ...STATS_VIDES, noteMoyenne: 4.333, ponctuelles: 1, ponctualiteTotal: 3, propositions: 7, acceptees: 5, abandons: 1 };
    const v = calculerScore(s, P);
    expect(v).toBe(Math.round(v * 100) / 100);
  });
});

describe("niveaux (section 7.3)", () => {
  it("nouveau avant 20 courses, confirmé ensuite", () => {
    expect(niveauApres("nouveau", 19, 70, P)).toBe("nouveau");
    expect(niveauApres("nouveau", 20, 70, P)).toBe("confirme");
  });

  it("premium : score d'au moins 85 ET 50 courses", () => {
    expect(niveauApres("confirme", 50, 85, P)).toBe("premium");
    expect(niveauApres("confirme", 50, 84.99, P)).toBe("confirme");
    expect(niveauApres("confirme", 49, 95, P)).toBe("confirme");
    expect(niveauApres("premium", 80, 80, P)).toBe("confirme"); // il perd son niveau si le score baisse
  });

  it("sous surveillance sous 50, et il en sort quand le score remonte", () => {
    expect(niveauApres("confirme", 60, 49.99, P)).toBe("surveillance");
    expect(niveauApres("confirme", 60, 50, P)).toBe("confirme");
    expect(niveauApres("surveillance", 60, 62, P)).toBe("confirme");
    expect(niveauApres("nouveau", 5, 40, P)).toBe("surveillance"); // un incident grave chez un nouveau
  });

  it("suspendu, exclu et en attente ne changent jamais tout seuls", () => {
    for (const s of ["suspendu", "exclu", "en_attente"] as const) {
      for (const score of [0, 70, 100]) expect(niveauApres(s, 100, score, P)).toBe(s);
    }
  });
});

// ------------------------------------------------------------------------------------------------ temps

describe("temps estimé (section 7.4)", () => {
  it("approche + trajet + 3 min : avec moins de 10 courses sur le couple, 18 km/h", () => {
    // approche 5 km à 25 km/h = 12 min ; trajet 9 km à 18 km/h = 30 min ; retrait 3 min
    expect(tempsEstimeMin({ approcheKm: 5, distanceKm: 9, trajetNb: 9, trajetMedianeMin: 22 }, P)).toBeCloseTo(45, 6);
  });

  it("avec au moins 10 courses sur le couple de zones, la médiane remplace l'estimation", () => {
    expect(tempsEstimeMin({ approcheKm: 5, distanceKm: 9, trajetNb: 10, trajetMedianeMin: 22 }, P)).toBeCloseTo(37, 6);
  });

  it("sans position connue, pas de temps d'approche", () => {
    expect(tempsEstimeMin({ approcheKm: null, distanceKm: 9, trajetNb: 0, trajetMedianeMin: null }, P)).toBeCloseTo(33, 6);
  });

  it("l'heure est arrondie aux 5 minutes qui suivent", () => {
    const t0 = new Date("2026-12-10T13:00:00Z");
    expect(heureEstimee(t0, 35).toISOString()).toBe("2026-12-10T13:35:00.000Z");
    expect(heureEstimee(t0, 35.01).toISOString()).toBe("2026-12-10T13:40:00.000Z");
    expect(heureEstimee(new Date("2026-12-10T13:02:10Z"), 30).toISOString()).toBe("2026-12-10T13:35:00.000Z");
  });
});

// ------------------------------------------------------------------------------------------------ paramètres

describe("paramètres de l'attribution", () => {
  it("lit les valeurs de la section 14", () => {
    expect(P).toMatchObject({
      rayonsKm: [3, 5, 8],
      delaiPropositionS: 60,
      relaisSmsS: 20,
      propositionsAvantAlerte: 3,
      delaiAvantChoixClientMin: 15,
      metresParPointScore: 40,
      positionMaxAgeMin: 5,
    });
  });

  it("refuse des rayons absents, vides, non croissants ou négatifs", () => {
    for (const r of [undefined, [], [5, 3], [3, 3], [-1, 5], ["3"], 3]) {
      expect(() => lireParametresAttribution({ ...VALEURS_DEFAUT, "attribution.rayons_km": r })).toThrow(ErreurParametre);
    }
  });

  it("refuse des poids de score qui ne font pas 100", () => {
    expect(() => lireParametresAttribution({ ...VALEURS_DEFAUT, "livreur.score_poids": { note: 40, ponctualite: 25, acceptation: 20, annulation: 10 } })).toThrow(ErreurParametre);
    expect(() => lireParametresAttribution({ ...VALEURS_DEFAUT, "livreur.score_poids": { note: 100 } })).toThrow(ErreurParametre);
  });

  it("changer le poids du score change le classement, sans toucher au code", () => {
    const l = [cand("proche", { distanceKm: 0.5, score: 50 }), cand("bon", { distanceKm: 1.5, score: 95 })];
    expect(ids(classerCandidats(l, COURSE, P, A, JOUR))[0]).toBe("bon");
    const sans = parametresAttributionDefaut({ "attribution.metres_par_point_score": 0 });
    expect(ids(classerCandidats(l, COURSE, sans, A, JOUR))[0]).toBe("proche");
  });
});
