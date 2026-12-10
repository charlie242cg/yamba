import { describe, expect, it } from "vitest";
import { parametresBotDefaut, VALEURS_DEFAUT } from "../fixtures";
import { ErreurParametre } from "../parametres-base";
import { ageRevolu, BOUTONS_MENU, commandeMenu, interpreterSms, lireDateNaissance, liensItineraire } from "./commandes";
import { corrigerQuiz, messagesFormation, questionsQuiz } from "./formation";
import { lireParametresBot } from "./parametres";

const MAINTENANT = new Date("2026-12-10T12:00:00Z");

describe("commandes du menu", () => {
  it("reconnaît chaque bouton, sans tenir compte des accents, des majuscules ni de l'apostrophe", () => {
    for (const b of BOUTONS_MENU) expect(commandeMenu(b.libelle)).toBe(b.commande);
    expect(commandeMenu("J'ARRETE")).toBe("arrete");
    expect(commandeMenu("  jarrête ")).toBe("arrete");
    expect(commandeMenu("Mes gains du jour")).toBe("gains");
    expect(commandeMenu("contester")).toBe("contester");
  });

  it("ne devine jamais : une phrase approchante n'est pas une commande", () => {
    for (const t of ["je veux travailler", "gains", "stop", "", "   ", undefined]) expect(commandeMenu(t)).toBeNull();
  });
});

describe("SMS de secours", () => {
  it("1, 2, 0 et « 3 + code à 4 chiffres »", () => {
    expect(interpreterSms("1")).toEqual({ type: "accepter" });
    expect(interpreterSms(" 2 ")).toEqual({ type: "recupere" });
    expect(interpreterSms("0")).toEqual({ type: "probleme" });
    expect(interpreterSms("3 4821")).toEqual({ type: "livre", code: "4821" });
    expect(interpreterSms("3    0042")).toEqual({ type: "livre", code: "0042" });
  });

  it("refuse tout le reste : pas de code, code trop court ou trop long, texte libre", () => {
    for (const t of ["3", "3 482", "3 48210", "3 abcd", "34821", "oui", "ok 1", "1 merci", "", undefined]) expect(interpreterSms(t)).toBeNull();
  });
});

describe("date de naissance et âge", () => {
  it("lit JJ/MM/AAAA, avec / - ou .", () => {
    expect(lireDateNaissance("25/03/1998", MAINTENANT)).toBe("1998-03-25");
    expect(lireDateNaissance("5-1-2001", MAINTENANT)).toBe("2001-01-05");
    expect(lireDateNaissance(" 05.01.2001 ", MAINTENANT)).toBe("2001-01-05");
  });

  it("refuse les dates qui n'existent pas, futures, trop anciennes ou mal écrites", () => {
    for (const t of ["31/02/1998", "29/02/2001", "00/01/2000", "10/13/2000", "10/12/2027", "01/01/1899", "1998-03-25", "hier", "", undefined]) {
      expect(lireDateNaissance(t, MAINTENANT)).toBeNull();
    }
    expect(lireDateNaissance("29/02/2000", MAINTENANT)).toBe("2000-02-29"); // année bissextile
  });

  it("calcule l'âge en années révolues, y compris la veille et le jour de l'anniversaire", () => {
    expect(ageRevolu("2008-12-10", MAINTENANT)).toBe(18); // 18 ans aujourd'hui
    expect(ageRevolu("2008-12-11", MAINTENANT)).toBe(17); // 18 ans demain
    expect(ageRevolu("1998-03-25", MAINTENANT)).toBe(28);
  });
});

describe("liens d'itinéraire", () => {
  it("construit les liens Google Maps (moto) et Waze avec latitude puis longitude", () => {
    const l = liensItineraire(-4.2729, 15.2776);
    expect(l.google).toBe("https://www.google.com/maps/dir/?api=1&destination=-4.2729,15.2776&travelmode=two-wheeler");
    expect(l.waze).toBe("https://waze.com/ul?ll=-4.2729,15.2776&navigate=yes");
  });
});

describe("paramètres du bot", () => {
  it("lit les valeurs de la section 14", () => {
    const p = parametresBotDefaut();
    expect(p).toMatchObject({ delaiPropositionS: 60, ageMinimum: 18, quizBonnesReponses: 8, quizEssais: 3, codeErreursMax: 3, codeBlocageMin: 10, rayonArriveM: 150 });
    expect(p.documentsRequis).toHaveLength(6);
  });

  it("refuse une liste de pièces absente, vide ou mal formée", () => {
    for (const docs of [undefined, [], "permis", [1, 2]]) {
      expect(() => lireParametresBot({ ...VALEURS_DEFAUT, "livreur.documents_requis": docs })).toThrow(ErreurParametre);
    }
  });

  it("refuse un paramètre numérique manquant", () => {
    const { "livreur.age_minimum": _, ...sans } = VALEURS_DEFAUT;
    expect(() => lireParametresBot(sans)).toThrow(ErreurParametre);
  });
});

describe("formation et quiz", () => {
  const p = parametresBotDefaut();
  const qs = questionsQuiz(p);

  it("8 messages de formation, avec les chiffres des paramètres", () => {
    const t = messagesFormation(p);
    expect(t).toHaveLength(8);
    expect(t[0]).toContain("60 secondes");
    expect(t[2]).toContain("15 %");
    expect(t[2]).toContain("3000 FCFA");
    expect(t[3]).toContain("150 m");
    const autre = messagesFormation(parametresBotDefaut({ "attribution.delai_proposition_s": 30, "argent.commission_taux": 0.1 }));
    expect(autre[0]).toContain("30 secondes");
    expect(autre[2]).toContain("10 %");
  });

  it("10 questions, 3 choix chacune, une bonne réponse valide, bonnes réponses réparties", () => {
    expect(qs).toHaveLength(10);
    for (const q of qs) {
      expect(q.choix).toHaveLength(3);
      expect([0, 1, 2]).toContain(q.bonne);
      expect(new Set(q.choix).size).toBe(3);
    }
    const positions = new Set(qs.map((q) => q.bonne));
    expect(positions.size).toBe(3); // la bonne réponse n'est pas toujours au même endroit
  });

  it("les libellés de boutons restent courts pour Telegram (60 caractères au plus après coupe)", () => {
    for (const q of qs) for (const c of q.choix) expect(c.length).toBeLessThan(120);
  });

  it("corrige : tout juste, tout faux, réponses manquantes comptées fausses", () => {
    expect(corrigerQuiz(qs, qs.map((q) => q.bonne))).toBe(10);
    expect(corrigerQuiz(qs, qs.map((q) => (((q.bonne + 1) % 3) as 0 | 1 | 2)))).toBe(0);
    expect(corrigerQuiz(qs, [qs[0]!.bonne, null, undefined])).toBe(1);
    expect(corrigerQuiz(qs, [])).toBe(0);
  });

  it("le seuil de 8 sur 10 se joue à une réponse près", () => {
    const juste = qs.map((q) => q.bonne);
    const sept = juste.map((b, i) => (i < 3 ? (((b + 1) % 3) as 0 | 1 | 2) : b));
    const huit = juste.map((b, i) => (i < 2 ? (((b + 1) % 3) as 0 | 1 | 2) : b));
    expect(corrigerQuiz(qs, sept)).toBeLessThan(p.quizBonnesReponses);
    expect(corrigerQuiz(qs, huit)).toBeGreaterThanOrEqual(p.quizBonnesReponses);
  });
});
