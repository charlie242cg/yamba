import { describe, expect, it } from "vitest";
import {
  POTO_POTO,
  VALEURS_DEFAUT,
  VERS_BACONGO,
  heureBrazza,
} from "./fixtures";
import { creerDevis, type AccesDevis, type DevisAEnregistrer, type Point, type ZoneTrouvee } from "./index";

/** Accès simulé : zones et paramètres en mémoire, devis conservés dans une liste. */
function accesSimule(
  zones: (p: Point) => ZoneTrouvee | null,
  valeurs: Record<string, unknown> = VALEURS_DEFAUT,
) {
  const enregistres: DevisAEnregistrer[] = [];
  const acces: AccesDevis = {
    lireParametres: async () => ({ version: "42", valeurs }),
    zoneDuPoint: async (p) => zones(p),
    enregistrerDevis: async (d) => {
      enregistres.push(d);
      return { id: `devis-${enregistres.length}` };
    },
  };
  return { acces, enregistres };
}

const brazza = (eloignee = false): ZoneTrouvee => ({ id: "z1", nom: "Poto-Poto", ville: "brazzaville", eloignee });
const pointeNoire: ZoneTrouvee = { id: "z2", nom: "Tié-Tié", ville: "pointe_noire", eloignee: false };

describe("création d'un devis", () => {
  it("calcule, enregistre avec la version des paramètres, et expire au bout de 15 min", async () => {
    const { acces, enregistres } = accesSimule(() => brazza());
    const maintenant = heureBrazza(15);
    const r = await creerDevis(acces, { depart: POTO_POTO, arrivee: VERS_BACONGO, horodatage: maintenant });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.devis.prix).toBe(1700);
    expect(r.devis.ville).toBe("brazzaville");
    expect(r.devis.expireLe.getTime() - maintenant.getTime()).toBe(15 * 60_000);

    expect(enregistres).toHaveLength(1);
    expect(enregistres[0]).toMatchObject({ parametresVersion: "42", prix: 1700, ville: "brazzaville", vehicule: "moto" });
    expect(enregistres[0]?.detail.lignes.length).toBeGreaterThanOrEqual(2);
  });

  it("fonctionne aussi à Pointe-Noire", async () => {
    const { acces } = accesSimule(() => pointeNoire);
    const r = await creerDevis(acces, { depart: POTO_POTO, arrivee: VERS_BACONGO, horodatage: heureBrazza(15) });
    expect(r.ok && r.devis.ville).toBe("pointe_noire");
  });

  it("ajoute le supplément de zone éloignée pour chaque extrémité concernée", async () => {
    const { acces } = accesSimule((p) => brazza(p === POTO_POTO)); // seul le départ est éloigné
    const r = await creerDevis(acces, { depart: POTO_POTO, arrivee: VERS_BACONGO, horodatage: heureBrazza(15) });
    expect(r.ok && r.devis.detail.find((l) => l.cle === "zone_eloignee")?.montant).toBe(300);
    expect(r.ok && r.devis.prix).toBe(2000); // 1 699 + 300 = 1 999 -> 2 000
  });

  it("refuse sans rien enregistrer quand un point est hors des zones couvertes", async () => {
    for (const horsZone of ["depart", "arrivee"] as const) {
      const { acces, enregistres } = accesSimule((p) => ((p === POTO_POTO) === (horsZone === "depart") ? null : brazza()));
      const r = await creerDevis(acces, { depart: POTO_POTO, arrivee: VERS_BACONGO });
      expect(r).toMatchObject({ ok: false, raison: "hors_zone" });
      expect(enregistres).toHaveLength(0);
    }
  });

  it("refuse une course entre deux villes (décision : villes séparées)", async () => {
    const { acces, enregistres } = accesSimule((p) => (p === POTO_POTO ? brazza() : pointeNoire));
    const r = await creerDevis(acces, { depart: POTO_POTO, arrivee: VERS_BACONGO });
    expect(r).toMatchObject({ ok: false, raison: "villes_differentes" });
    expect(enregistres).toHaveLength(0);
  });

  it("refuse un véhicule qui n'est pas encore actif (V1 : moto uniquement)", async () => {
    const { acces, enregistres } = accesSimule(() => brazza());
    const r = await creerDevis(acces, { depart: POTO_POTO, arrivee: VERS_BACONGO, vehicule: "voiture" });
    expect(r).toMatchObject({ ok: false, raison: "vehicule_indisponible" });
    expect(enregistres).toHaveLength(0);
  });

  it("le même devis avec la voiture activée par paramètre passe, sans changer le code", async () => {
    const { acces } = accesSimule(() => brazza(), { ...VALEURS_DEFAUT, "prix.vehicules_actifs": ["moto", "voiture"] });
    const r = await creerDevis(acces, { depart: POTO_POTO, arrivee: VERS_BACONGO, vehicule: "voiture", horodatage: heureBrazza(15) });
    expect(r.ok && r.devis.prix).toBe(3200);
  });
});
