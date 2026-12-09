import { describe, expect, it } from "vitest";
import { VALEURS_DEFAUT } from "../fixtures";
import { ErreurParametre, lireParametresPrix } from "./parametres";

describe("lecture des paramètres de prix", () => {
  it("lit le barème moto de la section 14", () => {
    const p = lireParametresPrix(VALEURS_DEFAUT);
    expect(p.baremes.moto).toEqual({ priseEnCharge: 500, prixKm: 250, minimum: 1000, plancher: 800 });
    expect(p.coefDistance).toBe(1.3);
    expect(p.arrondi).toBe(100);
    expect(p.vehiculesActifs).toEqual(["moto"]);
  });

  it("échoue en nommant la clé quand un paramètre manque", () => {
    const { ["prix.moto.prix_km"]: _retire, ...incomplet } = VALEURS_DEFAUT;
    const erreur = (() => {
      try {
        lireParametresPrix(incomplet);
      } catch (e) {
        return e as ErreurParametre;
      }
    })();
    expect(erreur).toBeInstanceOf(ErreurParametre);
    expect(erreur?.cle).toBe("prix.moto.prix_km");
    expect(erreur?.message).toContain("absent");
  });

  it("refuse un mauvais type ou une valeur impossible", () => {
    expect(() => lireParametresPrix({ ...VALEURS_DEFAUT, "prix.moto.prix_km": "250" })).toThrow(ErreurParametre);
    expect(() => lireParametresPrix({ ...VALEURS_DEFAUT, "prix.moto.minimum": -5 })).toThrow(ErreurParametre);
    expect(() => lireParametresPrix({ ...VALEURS_DEFAUT, "prix.pointe_actif": "non" })).toThrow(ErreurParametre);
    expect(() => lireParametresPrix({ ...VALEURS_DEFAUT, "prix.vehicules_actifs": ["moto", "avion"] })).toThrow(ErreurParametre);
    expect(() => lireParametresPrix({ ...VALEURS_DEFAUT, "prix.arrondi": 0 })).toThrow(ErreurParametre);
  });
});
