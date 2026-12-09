import { describe, expect, it } from "vitest";
import { ETATS_COURSE, type EtatCourse } from "./etats";
import { ETATS_FINAUX, TRANSITIONS, transitionAutorisee } from "./transitions";

describe("transitions d'une course", () => {
  it("n'ont ni doublon ni passage d'un état vers lui-même", () => {
    const cles = TRANSITIONS.map((t) => `${t.de}>${t.vers}`);
    expect(new Set(cles).size).toBe(cles.length);
    expect(TRANSITIONS.every((t) => t.de !== t.vers)).toBe(true);
  });

  it("ne parlent que d'états qui existent, avec au moins un acteur", () => {
    for (const t of TRANSITIONS) {
      expect(ETATS_COURSE).toContain(t.de);
      expect(ETATS_COURSE).toContain(t.vers);
      expect(t.acteurs.length).toBeGreaterThan(0);
    }
  });

  it("le chemin normal va de brouillon à livrée, étape par étape", () => {
    const chemin: EtatCourse[] = [
      "brouillon", "devis", "attente_paiement", "recherche", "acceptee",
      "au_depart", "recuperee", "a_destination", "livree",
    ];
    for (let i = 0; i < chemin.length - 1; i++) {
      expect(TRANSITIONS.some((t) => t.de === chemin[i] && t.vers === chemin[i + 1]), `${chemin[i]} > ${chemin[i + 1]}`).toBe(true);
    }
  });

  it("tous les états sont atteignables depuis brouillon", () => {
    const vus = new Set<EtatCourse>(["brouillon"]);
    for (let tour = 0; tour < ETATS_COURSE.length; tour++) {
      for (const t of TRANSITIONS) if (vus.has(t.de)) vus.add(t.vers);
    }
    expect([...ETATS_COURSE].filter((e) => !vus.has(e))).toEqual([]);
  });

  it("on ne revient jamais à brouillon, et on ne sort pas d'un état final", () => {
    expect(TRANSITIONS.filter((t) => t.vers === "brouillon")).toEqual([]);
    for (const final of ETATS_FINAUX) expect(TRANSITIONS.filter((t) => t.de === final)).toEqual([]);
  });

  it("seul le système confirme qu'un paiement permet de chercher un livreur", () => {
    const t = TRANSITIONS.find((x) => x.de === "attente_paiement" && x.vers === "recherche");
    expect(t?.acteurs).toEqual(["systeme"]);
  });

  it("seul l'administrateur tranche un incident", () => {
    for (const t of TRANSITIONS.filter((x) => x.de === "incident")) expect(t.acteurs).toEqual(["admin"]);
  });

  it("transitionAutorisee : le livreur peut récupérer le colis, le client non", () => {
    expect(transitionAutorisee("au_depart", "recuperee", "livreur")).toBe(true);
    expect(transitionAutorisee("au_depart", "recuperee", "client")).toBe(false);
    expect(transitionAutorisee("recherche", "livree", "admin")).toBe(false);
  });
});
