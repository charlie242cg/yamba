import { describe, expect, it } from "vitest";
import {
  CENTRE_VILLE,
  POTO_POTO,
  TRAJET_COURT,
  VERS_BACONGO,
  VERS_MOUNGALI,
  VERS_TALANGAI,
  heureBrazza,
  parametresDefaut,
} from "../fixtures";
import { ErreurCalculPrix, calculerPrix, heureLocale } from "./calculer";
import { haversineKm } from "./geo";

const defaut = parametresDefaut();
const prix = (...args: Parameters<typeof calculerPrix>) => calculerPrix(...args);

describe("les 4 exemples de la section 5 (critère d'acceptation de l'étape 2)", () => {
  it("Poto-Poto -> Moungali, 10 h : 1 300 FCFA", () => {
    const r = prix(POTO_POTO, VERS_MOUNGALI, "moto", {}, heureBrazza(10), defaut);
    expect(r.distanceKm).toBeCloseTo(3.0, 1);
    expect(r.prixAffiche).toBe(1300);
    expect(r.prixFinal).toBe(1300);
  });

  it("Poto-Poto -> Bacongo, 15 h : 1 700 FCFA", () => {
    const r = prix(POTO_POTO, VERS_BACONGO, "moto", {}, heureBrazza(15), defaut);
    expect(r.distanceKm).toBeCloseTo(4.8, 1);
    expect(r.prixAffiche).toBe(1700);
  });

  it("Centre-ville -> Talangaï, 23 h, colis lourd : 3 800 FCFA", () => {
    const r = prix(CENTRE_VILLE, VERS_TALANGAI, "moto", { lourd: true }, heureBrazza(23), defaut);
    expect(r.distanceKm).toBeCloseTo(10.0, 1);
    expect(r.prixAffiche).toBe(3800);
    expect(r.detail.map((l) => l.cle)).toEqual(["prise_en_charge", "distance", "nuit", "lourd"]);
  });

  it("trajet de 500 m : le minimum de 1 000 FCFA s'applique", () => {
    const r = prix(POTO_POTO, TRAJET_COURT, "moto", {}, heureBrazza(10), defaut);
    expect(r.distanceKm).toBeCloseTo(0.65, 2);
    expect(r.prixAffiche).toBe(1000);
    expect(r.detail.at(-1)?.cle).toBe("minimum");
  });
});

describe("distance", () => {
  it("la distance de départ des exemples est bien celle du cahier des charges", () => {
    expect(haversineKm(POTO_POTO, VERS_MOUNGALI)).toBeCloseTo(2.3, 2);
    expect(haversineKm(POTO_POTO, VERS_BACONGO)).toBeCloseTo(3.69, 2);
    expect(haversineKm(CENTRE_VILLE, VERS_TALANGAI)).toBeCloseTo(7.69, 2);
  });

  it("la distance retenue est arrondie à 2 décimales, comme dans le devis enregistré", () => {
    const r = prix(POTO_POTO, VERS_BACONGO, "moto", {}, heureBrazza(15), defaut);
    expect(Math.round(r.distanceKm * 100)).toBe(r.distanceKm * 100);
  });
});

describe("suppléments", () => {
  const trajet = (options = {}, heure = heureBrazza(15), params = defaut) =>
    prix(POTO_POTO, VERS_BACONGO, "moto", options, heure, params);
  const base = trajet().brut;

  it("nuit : de 22 h inclus à 6 h exclu (heure de Brazzaville)", () => {
    expect(trajet({}, heureBrazza(21, 59)).brut).toBe(base);
    expect(trajet({}, heureBrazza(22, 0)).brut).toBe(base + 300);
    expect(trajet({}, heureBrazza(0, 30)).brut).toBe(base + 300);
    expect(trajet({}, heureBrazza(5, 59)).brut).toBe(base + 300);
    expect(trajet({}, heureBrazza(6, 0)).brut).toBe(base);
  });

  it("l'heure est lue à Brazzaville, pas en UTC", () => {
    // 21 h 30 UTC = 22 h 30 à Brazzaville : de nuit, même si l'heure UTC est avant 22 h.
    const instant = new Date(Date.UTC(2026, 11, 9, 21, 30));
    expect(heureLocale(instant)).toBe(22);
    expect(trajet({}, instant).brut).toBe(base + 300);
  });

  it("colis lourd : + 500", () => {
    expect(trajet({ lourd: true }).brut).toBe(base + 500);
  });

  it("zone éloignée : + 300 par extrémité", () => {
    expect(trajet({ departZoneEloignee: true }).brut).toBe(base + 300);
    expect(trajet({ departZoneEloignee: true, arriveeZoneEloignee: true }).brut).toBe(base + 600);
  });

  it("valeur déclarée : 2 % de ce qui dépasse 25 000", () => {
    expect(trajet({ valeurDeclaree: 25000 }).brut).toBe(base);
    expect(trajet({ valeurDeclaree: 35000 }).brut).toBe(base + 200);
  });

  it("envoi direct (V2) : + 50", () => {
    expect(trajet({ envoiDirect: true }).brut).toBe(base + 50);
  });

  it("heure de pointe : désactivée par défaut, x 1,2 quand l'administrateur l'active", () => {
    expect(trajet().brut).toBe(base);
    const avecPointe = trajet({}, heureBrazza(15), parametresDefaut({ "prix.pointe_actif": true }));
    expect(avecPointe.brut).toBeCloseTo(base * 1.2, 2);
    expect(avecPointe.detail.some((l) => l.cle === "pointe")).toBe(true);
  });
});

describe("arrondi, promotion et plancher", () => {
  it("arrondit toujours vers le haut au multiple de 100", () => {
    for (const [brut, attendu] of [[1201, 1300], [1300, 1300], [1299.5, 1300], [1301, 1400]] as const) {
      const p = parametresDefaut({ "prix.moto.prise_en_charge": brut, "prix.moto.prix_km": 0, "prix.moto.minimum": 0 });
      expect(prix(POTO_POTO, VERS_MOUNGALI, "moto", {}, heureBrazza(10), p).prixAffiche, String(brut)).toBe(attendu);
    }
  });

  it("un prix déjà rond ne monte pas d'une tranche à cause des décimales flottantes", () => {
    const p = parametresDefaut({
      "prix.moto.prise_en_charge": 1700.0000000000002,
      "prix.moto.prix_km": 0,
      "prix.moto.minimum": 0,
    });
    expect(prix(POTO_POTO, VERS_MOUNGALI, "moto", {}, heureBrazza(10), p).prixAffiche).toBe(1700);
  });

  it("promotion : elle se soustrait au prix affiché mais jamais sous le plancher de 800", () => {
    const r = prix(POTO_POTO, VERS_BACONGO, "moto", { promo: 200 }, heureBrazza(15), defaut);
    expect(r.prixAffiche).toBe(1700);
    expect(r.prixFinal).toBe(1500);
    const forte = prix(POTO_POTO, VERS_BACONGO, "moto", { promo: 5000 }, heureBrazza(15), defaut);
    expect(forte.prixFinal).toBe(800);
  });

  it("sans promotion, le prix final est le prix affiché", () => {
    const r = prix(POTO_POTO, VERS_BACONGO, "moto", {}, heureBrazza(15), defaut);
    expect(r.prixFinal).toBe(r.prixAffiche);
  });

  it("un plancher mal réglé au-dessus du prix ne relève jamais le prix", () => {
    const p = parametresDefaut({ "prix.moto.plancher": 5000 });
    const r = prix(POTO_POTO, VERS_BACONGO, "moto", { promo: 100 }, heureBrazza(15), p);
    expect(r.prixFinal).toBeLessThanOrEqual(r.prixAffiche);
  });
});

describe("paramètres et véhicules", () => {
  it("changer un paramètre change le prix, sans toucher au code", () => {
    const avant = prix(POTO_POTO, VERS_BACONGO, "moto", {}, heureBrazza(15), defaut).prixAffiche;
    const apres = prix(POTO_POTO, VERS_BACONGO, "moto", {}, heureBrazza(15), parametresDefaut({ "prix.moto.prix_km": 300 })).prixAffiche;
    expect(avant).toBe(1700);
    expect(apres).toBe(2000); // 500 + 300 x 4,8 = 1 940 -> 2 000
  });

  it("la voiture (V3) utilise son propre barème", () => {
    const r = prix(POTO_POTO, VERS_BACONGO, "voiture", {}, heureBrazza(15), defaut);
    expect(r.prixAffiche).toBe(3200); // 1 000 + 450 x 4,8 = 3 160 -> 3 200
  });

  it("mêmes entrées, même résultat", () => {
    const a = prix(POTO_POTO, VERS_BACONGO, "moto", { lourd: true }, heureBrazza(23), defaut);
    const b = prix(POTO_POTO, VERS_BACONGO, "moto", { lourd: true }, heureBrazza(23), defaut);
    expect(b).toEqual(a);
  });
});

describe("entrées invalides", () => {
  it("refuse des coordonnées impossibles", () => {
    expect(() => prix({ lat: NaN, lon: 15 }, VERS_BACONGO, "moto", {}, heureBrazza(10), defaut)).toThrow(ErreurCalculPrix);
    expect(() => prix(POTO_POTO, { lat: 95, lon: 15 }, "moto", {}, heureBrazza(10), defaut)).toThrow(ErreurCalculPrix);
  });

  it("refuse une promotion négative ou non entière", () => {
    expect(() => prix(POTO_POTO, VERS_BACONGO, "moto", { promo: -1 }, heureBrazza(10), defaut)).toThrow(ErreurCalculPrix);
    expect(() => prix(POTO_POTO, VERS_BACONGO, "moto", { promo: 10.5 }, heureBrazza(10), defaut)).toThrow(ErreurCalculPrix);
  });

  it("refuse un horodatage invalide", () => {
    expect(() => prix(POTO_POTO, VERS_BACONGO, "moto", {}, new Date("pas une date"), defaut)).toThrow(ErreurCalculPrix);
  });
});
