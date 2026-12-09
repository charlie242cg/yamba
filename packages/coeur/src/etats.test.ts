import { describe, expect, it } from "vitest";
import { ETATS_COURSE } from "./etats";

describe("états d'une course", () => {
  it("compte les 9 étapes du parcours et les 5 sorties", () => {
    expect(ETATS_COURSE).toHaveLength(14);
  });

  it("ne contient aucun doublon", () => {
    expect(new Set(ETATS_COURSE).size).toBe(ETATS_COURSE.length);
  });
});
