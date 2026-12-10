import { describe, expect, it, vi } from "vitest";
import type { Attribution } from "../../packages/coeur/src";
import { memeSecret } from "../../apps/web/lib/secret";
import { executerTick } from "../../apps/web/lib/tick-attribution";

const fausse = (tick: Attribution["tick"]) => ({ tick }) as unknown as Attribution;

describe("secret du planificateur", () => {
  it("n'accepte que le secret exact", () => {
    expect(memeSecret("abc", "abc")).toBe(true);
    for (const recu of [null, undefined, "", "ab", "abcd", "ABC", " abc"]) expect(memeSecret(recu, "abc")).toBe(false);
  });

  it("un secret attendu vide n'est jamais accepté (variable d'environnement oubliée)", () => {
    expect(memeSecret("", "")).toBe(false);
    expect(memeSecret(null, "")).toBe(false);
  });
});

describe("appel de l'attribution par le planificateur", () => {
  it("sans le bon secret : 401, et l'attribution n'est pas lancée", async () => {
    const tick = vi.fn(async () => []);
    for (const secretRecu of [null, "", "faux"]) {
      const r = await executerTick({ secretAttendu: "s", secretRecu, attribution: fausse(tick) });
      expect(r.status).toBe(401);
    }
    expect(tick).not.toHaveBeenCalled();
  });

  it("avec le bon secret : 200 et seulement des compteurs", async () => {
    const tick = vi.fn(async () => [
      { course: "c1", issue: { statut: "proposee", livreur: "L1", rayonKm: 3, rang: -1, propositionId: "p", secoursPrevu: true } },
      { course: "c2", issue: { statut: "attente", raison: "aucun_candidat" } },
      { course: "c3", issue: { statut: "attente", raison: "proposition_ouverte" } },
    ]);
    const r = await executerTick({ secretAttendu: "s", secretRecu: "s", attribution: fausse(tick as unknown as Attribution["tick"]) });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.corps)).toEqual({ courses: 3, proposee: 1, attente: 2 });
    expect(r.corps).not.toContain("L1"); // aucun identifiant de livreur dans la réponse
  });

  it("une course en erreur est journalisée sans bloquer la réponse", async () => {
    const tick = vi.fn(async () => [{ course: "c9", issue: { statut: "erreur", message: "base indisponible" } }]);
    const journal = vi.fn();
    const r = await executerTick({ secretAttendu: "s", secretRecu: "s", attribution: fausse(tick as unknown as Attribution["tick"]), journaliser: journal });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.corps)).toEqual({ courses: 1, erreur: 1 });
    expect(journal.mock.calls[0]![0]).toContain("c9");
    expect(journal.mock.calls[0]![0]).toContain("base indisponible");
  });
});
