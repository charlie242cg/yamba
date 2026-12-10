import { describe, expect, it } from "vitest";
import { parametresArgentDefaut } from "../fixtures";
import {
  COMPTE_COMMISSION,
  COMPTE_PROMO,
  COMPTE_RESERVE,
  ErreurGrandLivre,
  Lot,
  capaciteEspeces,
  compteClient,
  compteCommercant,
  compteLivreur,
  couvreValeurDeclaree,
  ecrituresAnnulation,
  ecrituresBonus,
  ecrituresDedommagement,
  ecrituresLivraison,
  ecrituresRelais,
  ecrituresSanction,
  ecrituresSupplements,
  etapeAnnulation,
  executerReglement,
  fraisAnnulation,
  fraisAttente,
  fraisRetour,
  peutPorterEspeces,
  pourcentage,
  prochainCreneau,
  recuperationMaximale,
  reglementQuotidien,
  repartirCommission,
  somme,
  soldeDe,
  tauxCommission,
  type AccesReglement,
  type LigneReglement,
  type NiveauLivreur,
} from ".";

const p = parametresArgentDefaut();
const L1 = "11111111-1111-1111-1111-111111111111";
const L2 = "22222222-2222-2222-2222-222222222222";
const C1 = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const M1 = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const COURSE = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";

describe("pourcentage et commission", () => {
  it("arrondit au franc, la moitié monte, sans erreur de virgule", () => {
    expect(pourcentage(3300, 0.15)).toBe(495);
    expect(pourcentage(1000, 0.15)).toBe(150);
    expect(pourcentage(495, 0.05)).toBe(25); // 24,75
    expect(pourcentage(150, 0.05)).toBe(8); // 7,5 monte
    expect(pourcentage(850, 0.15)).toBe(128); // 127,5 monte
    expect(pourcentage(0, 0.15)).toBe(0);
  });

  it("refuse les montants à virgule, négatifs et les taux négatifs", () => {
    expect(() => pourcentage(100.5, 0.15)).toThrow(ErreurGrandLivre);
    expect(() => pourcentage(-1, 0.15)).toThrow(ErreurGrandLivre);
    expect(() => pourcentage(100, -0.1)).toThrow(RangeError);
  });

  it("répartit la commission entre la réserve (5 %) et Yamba", () => {
    expect(repartirCommission(3300, 0.15, p)).toEqual({ commission: 495, reserve: 25, nette: 470 });
    expect(repartirCommission(3300, 0, p)).toEqual({ commission: 0, reserve: 0, nette: 0 });
  });

  it("applique 0 % pendant 30 jours, 13 % aux Premium, 15 % aux autres", () => {
    const n = (statut: NiveauLivreur["statut"], jours: number): NiveauLivreur => ({ statut, nbCourses: 0, joursDepuisActivation: jours });
    expect(tauxCommission(n("nouveau", 0), p)).toBe(0);
    expect(tauxCommission(n("nouveau", 29), p)).toBe(0);
    expect(tauxCommission(n("nouveau", 30), p)).toBe(0.15);
    expect(tauxCommission(n("premium", 29), p)).toBe(0);
    expect(tauxCommission(n("premium", 30), p)).toBe(0.13);
    expect(tauxCommission(n("confirme", 400), p)).toBe(0.15);
  });
});

describe("frais", () => {
  it("annulation : 50 % de la course, minimum 500, jamais plus que le prix", () => {
    expect(fraisAnnulation(3300, p)).toBe(1650);
    expect(fraisAnnulation(1000, p)).toBe(500);
    expect(fraisAnnulation(800, p)).toBe(500);
    expect(fraisAnnulation(400, p)).toBe(400);
    expect(fraisAnnulation(0, p)).toBe(0);
  });

  it("retour : 50 % de la course", () => {
    expect(fraisRetour(3300, p)).toBe(1650);
    expect(fraisRetour(1300, p)).toBe(650);
    expect(fraisRetour(1001, p)).toBe(501); // 500,5 monte
  });

  it("attente : 50 FCFA par minute au-delà de 10 min (colis) ou 5 min (repas)", () => {
    expect(fraisAttente(10, false, p)).toBe(0);
    expect(fraisAttente(15, false, p)).toBe(250);
    expect(fraisAttente(5, true, p)).toBe(0);
    expect(fraisAttente(9, true, p)).toBe(200);
  });
});

describe("lot d'écritures", () => {
  it("ignore les montants nuls et refuse les décimales et les doublons", () => {
    const lot = new Lot("e1");
    lot.ajouter("reserve", 0, "x");
    expect(lot.ecritures()).toEqual([]);
    expect(() => lot.ajouter("reserve", 1.5, "x")).toThrow(ErreurGrandLivre);
    lot.ajouter("reserve", 5, "x");
    expect(() => lot.ajouter("reserve", 7, "x")).toThrow(ErreurGrandLivre);
  });
});

describe("course livrée", () => {
  const base = { courseId: COURSE, livreurId: L1, prixAffiche: 3300, taux: 0.15 };

  it("en ligne : le livreur gagne 2 805, Yamba 470, la réserve 25", () => {
    const e = ecrituresLivraison({ ...base, collecteCourse: "en_ligne" }, p);
    expect(soldeDe(e, compteLivreur(L1))).toBe(2805);
    expect(soldeDe(e, COMPTE_COMMISSION)).toBe(470);
    expect(soldeDe(e, COMPTE_RESERVE)).toBe(25);
    expect(somme(e)).toBe(3300); // exactement ce que Yamba a encaissé
  });

  it("en espèces : le livreur garde 3 300 et doit 495 à Yamba", () => {
    const e = ecrituresLivraison({ ...base, collecteCourse: "especes" }, p);
    expect(soldeDe(e, compteLivreur(L1))).toBe(-495);
    expect(somme(e)).toBe(0); // rien n'est entré chez Yamba
  });

  it("promotion de 500 payée par Yamba : le livreur est payé sur le prix affiché", () => {
    const e = ecrituresLivraison({ ...base, collecteCourse: "en_ligne", promo: 500 }, p);
    expect(soldeDe(e, compteLivreur(L1))).toBe(2805);
    expect(soldeDe(e, COMPTE_PROMO)).toBe(-500);
    expect(somme(e)).toBe(2800);
  });

  it("nouveau livreur (0 %) : il garde tout, sans commission ni réserve", () => {
    const e = ecrituresLivraison({ ...base, taux: 0, collecteCourse: "en_ligne" }, p);
    expect(soldeDe(e, compteLivreur(L1))).toBe(3300);
    expect(e.some((x) => x.compte === COMPTE_COMMISSION || x.compte === COMPTE_RESERVE)).toBe(false);
  });

  it("Premium (13 %) : commission 429, réserve 21", () => {
    const e = ecrituresLivraison({ ...base, taux: 0.13, collecteCourse: "en_ligne" }, p);
    expect(soldeDe(e, compteLivreur(L1))).toBe(2871);
    expect(soldeDe(e, COMPTE_COMMISSION)).toBe(408);
    expect(soldeDe(e, COMPTE_RESERVE)).toBe(21);
  });

  it("article en espèces : le livreur doit l'article au commerçant", () => {
    const e = ecrituresLivraison(
      { ...base, prixAffiche: 2000, collecteCourse: "especes", article: { mode: "especes", montant: 10000, commercantId: M1 } },
      p,
    );
    expect(soldeDe(e, compteLivreur(L1))).toBe(1700 - 2000 - 10000);
    expect(soldeDe(e, compteCommercant(M1))).toBe(10000);
    expect(somme(e)).toBe(0);
  });

  it("article prépayé : Yamba doit l'article au commerçant", () => {
    const e = ecrituresLivraison(
      { ...base, prixAffiche: 2000, collecteCourse: "en_ligne", article: { mode: "prepaye", montant: 10000, commercantId: M1 } },
      p,
    );
    expect(soldeDe(e, compteCommercant(M1))).toBe(10000);
    expect(somme(e)).toBe(12000);
  });

  it("article payé directement au commerçant : rien ne passe par Yamba", () => {
    const e = ecrituresLivraison(
      { ...base, collecteCourse: "en_ligne", article: { mode: "direct_commercant", montant: 8000, commercantId: M1 } },
      p,
    );
    expect(soldeDe(e, compteCommercant(M1))).toBe(0);
    expect(somme(e)).toBe(3300);
  });

  it("bonus de parrainage : 100 FCFA pour le parrain, payés par Yamba", () => {
    const e = ecrituresLivraison({ ...base, collecteCourse: "en_ligne", parrain: { parrainId: L2, bonus: 100 } }, p);
    expect(soldeDe(e, compteLivreur(L2))).toBe(100);
    expect(somme(e)).toBe(3300);
  });

  it("refuse une promotion plus grande que le prix et un prix décimal", () => {
    expect(() => ecrituresLivraison({ ...base, collecteCourse: "en_ligne", promo: 3400 }, p)).toThrow(ErreurGrandLivre);
    expect(() => ecrituresLivraison({ ...base, prixAffiche: 3300.5, collecteCourse: "en_ligne" }, p)).toThrow(ErreurGrandLivre);
  });

  it("rejouer le même événement donne exactement les mêmes clés ; un autre événement, d'autres clés", () => {
    const a = ecrituresLivraison({ ...base, collecteCourse: "en_ligne" }, p);
    const b = ecrituresLivraison({ ...base, collecteCourse: "en_ligne" }, p);
    expect(a.map((x) => x.cleUnique)).toEqual(b.map((x) => x.cleUnique));
    const autre = ecrituresLivraison({ ...base, courseId: "ffffffff-ffff-ffff-ffff-ffffffffffff", collecteCourse: "en_ligne" }, p);
    const cles = new Set(a.map((x) => x.cleUnique));
    expect(autre.every((x) => !cles.has(x.cleUnique))).toBe(true);
    expect(new Set(a.map((x) => x.cleUnique)).size).toBe(a.length);
  });

  it("invariant : en ligne, la somme est exactement le prix payé, au franc près, sur 2 000 cas", () => {
    for (let prix = 1000; prix <= 40000; prix += 100) {
      for (const taux of [0, 0.13, 0.15]) {
        const promo = prix % 300 === 0 ? 200 : 0;
        const e = ecrituresLivraison({ ...base, prixAffiche: prix, taux, promo, collecteCourse: "en_ligne" }, p);
        expect(somme(e)).toBe(prix - promo);
        expect(e.every((x) => Number.isInteger(x.montant) && x.montant !== 0)).toBe(true);
        const especes = ecrituresLivraison({ ...base, prixAffiche: prix, taux, promo, collecteCourse: "especes" }, p);
        expect(somme(especes)).toBe(0);
      }
    }
  });
});

describe("suppléments", () => {
  it("attente et retour : le livreur est payé avec la même commission", () => {
    const e = ecrituresSupplements({ courseId: COURSE, livreurId: L1, montant: 1650, taux: 0.15, collecte: "en_ligne" }, p);
    expect(soldeDe(e, compteLivreur(L1))).toBe(1402);
    expect(soldeDe(e, COMPTE_COMMISSION)).toBe(236);
    expect(soldeDe(e, COMPTE_RESERVE)).toBe(12);
    expect(somme(e)).toBe(1650);
  });

  it("en espèces : le livreur les garde, la somme est nulle", () => {
    const e = ecrituresSupplements({ courseId: COURSE, livreurId: L1, montant: 250, taux: 0.15, collecte: "especes" }, p);
    expect(somme(e)).toBe(0);
    expect(soldeDe(e, compteLivreur(L1))).toBe(250 - 38 - 250);
  });
});

describe("annulation", () => {
  const base = { courseId: COURSE, clientId: C1, livreurId: L1, taux: 0.15, prixAffiche: 3300 };

  it("détermine la ligne du tableau", () => {
    expect(etapeAnnulation({ statut: "recherche" }, p)).toBe("sans_frais");
    expect(etapeAnnulation({ statut: "acceptee", minutesDepuisAcceptation: 1 }, p)).toBe("sans_frais");
    expect(etapeAnnulation({ statut: "acceptee", minutesDepuisAcceptation: 2 }, p)).toBe("livreur_en_route");
    expect(etapeAnnulation({ statut: "au_depart", minutesDepuisAcceptation: 9 }, p)).toBe("livreur_en_route");
    expect(etapeAnnulation({ statut: "au_depart", minutesDepuisAcceptation: 9, articlePret: true }, p)).toBe("article_prepare");
    expect(etapeAnnulation({ statut: "recuperee" }, p)).toBe("colis_recupere");
    expect(etapeAnnulation({ statut: "acceptee", faute: true }, p)).toBe("faute");
    expect(() => etapeAnnulation({ statut: "livree" }, p)).toThrow(ErreurGrandLivre);
  });

  it("avant frais, en ligne : remboursement intégral", () => {
    const r = ecrituresAnnulation({ ...base, etape: "sans_frais", modeCourse: "en_ligne" }, p);
    expect(r.remboursementDu).toBe(3300);
    expect(r.detteClient).toBe(0);
    expect(somme(r.ecritures)).toBe(3300);
  });

  it("avant frais, en espèces : rien", () => {
    const r = ecrituresAnnulation({ ...base, etape: "sans_frais", modeCourse: "especes" }, p);
    expect(r.ecritures).toEqual([]);
    expect(r.remboursementDu).toBe(0);
  });

  it("livreur en route, en ligne : 50 % pour le livreur (moins commission), le reste rendu", () => {
    const r = ecrituresAnnulation({ ...base, etape: "livreur_en_route", modeCourse: "en_ligne" }, p);
    expect(soldeDe(r.ecritures, compteLivreur(L1))).toBe(1402);
    expect(soldeDe(r.ecritures, COMPTE_COMMISSION)).toBe(236);
    expect(soldeDe(r.ecritures, COMPTE_RESERVE)).toBe(12);
    expect(r.remboursementDu).toBe(1650);
    expect(somme(r.ecritures)).toBe(3300);
  });

  it("livreur en route, en espèces : le client doit 1 650 FCFA, le livreur est payé", () => {
    const r = ecrituresAnnulation({ ...base, etape: "livreur_en_route", modeCourse: "especes" }, p);
    expect(soldeDe(r.ecritures, compteLivreur(L1))).toBe(1402);
    expect(r.detteClient).toBe(1650);
    expect(r.remboursementDu).toBe(0);
    expect(somme(r.ecritures)).toBe(0);
  });

  it("course à 1 000 FCFA : frais minimum de 500", () => {
    const r = ecrituresAnnulation({ ...base, prixAffiche: 1000, etape: "livreur_en_route", modeCourse: "en_ligne" }, p);
    expect(r.remboursementDu).toBe(500);
    expect(soldeDe(r.ecritures, compteLivreur(L1))).toBe(500 - 75);
  });

  it("colis récupéré, en ligne : rien n'est remboursé, le retour (50 %) est dû en plus", () => {
    const r = ecrituresAnnulation({ ...base, etape: "colis_recupere", modeCourse: "en_ligne" }, p);
    expect(soldeDe(r.ecritures, compteLivreur(L1))).toBe(2805 + 1402);
    expect(r.detteClient).toBe(1650);
    expect(r.remboursementDu).toBe(0);
    expect(somme(r.ecritures)).toBe(3300);
  });

  it("colis récupéré, en espèces : le client doit la course et le retour", () => {
    const r = ecrituresAnnulation({ ...base, etape: "colis_recupere", modeCourse: "especes" }, p);
    expect(r.detteClient).toBe(3300 + 1650);
    expect(somme(r.ecritures)).toBe(0);
  });

  it("faute de Yamba ou du livreur : remboursement intégral, le livreur n'est pas payé", () => {
    const r = ecrituresAnnulation({ ...base, etape: "faute", modeCourse: "en_ligne" }, p);
    expect(r.remboursementDu).toBe(3300);
    expect(soldeDe(r.ecritures, compteLivreur(L1))).toBe(0);
  });

  it("faute avec article préparé : le commerçant est payé par la réserve", () => {
    const r = ecrituresAnnulation(
      {
        ...base,
        etape: "faute",
        modeCourse: "en_ligne",
        articlePrepare: true,
        article: { mode: "prepaye", montant: 10000, commercantId: M1 },
      },
      p,
    );
    expect(soldeDe(r.ecritures, compteCommercant(M1))).toBe(10000);
    expect(soldeDe(r.ecritures, COMPTE_RESERVE)).toBe(-10000);
    expect(soldeDe(r.ecritures, compteClient(C1))).toBe(3300 + 10000);
  });

  it("article préparé : après 2 minutes, frais pour le livreur et article payé au commerçant", () => {
    const r = ecrituresAnnulation(
      {
        ...base,
        prixAffiche: 2000,
        etape: "article_prepare",
        modeCourse: "especes",
        minutesDepuisAcceptation: 5,
        article: { mode: "especes", montant: 6000, commercantId: M1 },
      },
      p,
    );
    expect(soldeDe(r.ecritures, compteCommercant(M1))).toBe(6000);
    expect(r.detteClient).toBe(1000 + 6000);
    expect(soldeDe(r.ecritures, compteLivreur(L1))).toBe(1000 - 150);
  });

  it("article préparé annulé dans les 2 premières minutes : seul l'article est dû", () => {
    const r = ecrituresAnnulation(
      {
        ...base,
        prixAffiche: 2000,
        etape: "article_prepare",
        modeCourse: "especes",
        minutesDepuisAcceptation: 1,
        article: { mode: "especes", montant: 6000, commercantId: M1 },
      },
      p,
    );
    expect(soldeDe(r.ecritures, compteLivreur(L1))).toBe(0);
    expect(r.detteClient).toBe(6000);
  });

  it("exige un livreur dès qu'il est en route", () => {
    expect(() => ecrituresAnnulation({ courseId: COURSE, clientId: C1, prixAffiche: 3300, etape: "livreur_en_route", modeCourse: "en_ligne" }, p)).toThrow(
      ErreurGrandLivre,
    );
  });
});

describe("relais", () => {
  it("40 % de la route faite : 1 320 / 1 980, plus 300 de bonus payés par Yamba", () => {
    const e = ecrituresRelais(
      { courseId: COURSE, livreur1Id: L1, livreur2Id: L2, prixAffiche: 3300, collecteCourse: "en_ligne", fractionFaite: 0.4, taux1: 0.15, taux2: 0.15 },
      p,
    );
    expect(soldeDe(e, compteLivreur(L1))).toBe(1122);
    expect(soldeDe(e, compteLivreur(L2))).toBe(1683 + 300);
    expect(soldeDe(e, COMPTE_PROMO)).toBe(-300); // le bonus est un coût pour Yamba
    expect(somme(e)).toBe(3300); // le client paie 3 300, pas un franc de plus
  });

  it("refuse une fraction hors de 0 à 1", () => {
    expect(() =>
      ecrituresRelais({ courseId: COURSE, livreur1Id: L1, livreur2Id: L2, prixAffiche: 3300, collecteCourse: "en_ligne", fractionFaite: 1.2, taux1: 0.15, taux2: 0.15 }, p),
    ).toThrow(ErreurGrandLivre);
  });
});

describe("opérations isolées", () => {
  it("bonus : le livreur reçoit, Yamba paie", () => {
    const e = ecrituresBonus({ evenement: "b1", livreurId: L1, montant: 500 });
    expect(soldeDe(e, compteLivreur(L1))).toBe(500);
    expect(somme(e)).toBe(0);
  });

  it("sanction : la somme va à la réserve", () => {
    const e = ecrituresSanction({ evenement: "s1", livreurId: L1, montant: 1000, vers: "reserve" });
    expect(soldeDe(e, compteLivreur(L1))).toBe(-1000);
    expect(soldeDe(e, COMPTE_RESERVE)).toBe(1000);
  });

  it("dédommagement : plafonné à 25 000 FCFA, ou à la valeur déclarée si elle est plus haute", () => {
    expect(somme(ecrituresDedommagement({ evenement: "d1", clientId: C1, montant: 25000 }, p))).toBe(0);
    expect(() => ecrituresDedommagement({ evenement: "d2", clientId: C1, montant: 25001 }, p)).toThrow(ErreurGrandLivre);
    expect(() => ecrituresDedommagement({ evenement: "d3", clientId: C1, montant: 40000, valeurDeclaree: 40000 }, p)).not.toThrow();
  });

  it("récupération sur le livreur : 50 % au plus", () => {
    expect(recuperationMaximale(10000, p)).toBe(5000);
    expect(recuperationMaximale(1001, p)).toBe(500); // arrondi vers le bas : « 50 % au plus »
  });
});

describe("plafond d'espèces", () => {
  const nouveau: NiveauLivreur = { statut: "nouveau", nbCourses: 0, joursDepuisActivation: 5 };
  const confirme = (jours: number): NiveauLivreur => ({ statut: "confirme", nbCourses: 40, joursDepuisActivation: jours });

  it("nouveau livreur sans caution : 3 000 FCFA de confiance", () => {
    const c = capaciteEspeces({ solde: 0, niveau: nouveau, heure: 12 }, p);
    expect(c.plafond).toBe(3000);
    expect(c.disponible).toBe(3000);
  });

  it("la nuit, la confiance est réduite de moitié", () => {
    expect(capaciteEspeces({ solde: 0, niveau: nouveau, heure: 23 }, p).plafond).toBe(1500);
    expect(capaciteEspeces({ solde: 0, niveau: nouveau, heure: 5 }, p).plafond).toBe(1500);
    expect(capaciteEspeces({ solde: 0, niveau: nouveau, heure: 6 }, p).plafond).toBe(3000);
    expect(capaciteEspeces({ solde: 0, niveau: nouveau, heure: 22 }, p).plafond).toBe(1500);
    expect(capaciteEspeces({ solde: 0, niveau: nouveau, heure: 21 }, p).plafond).toBe(3000);
  });

  it("ce que le livreur doit déjà réduit sa marge", () => {
    const c = capaciteEspeces({ solde: -2500, niveau: nouveau, heure: 12 }, p);
    expect(c.especesPortees).toBe(2500);
    expect(c.disponible).toBe(500);
    expect(peutPorterEspeces({ solde: -2500, niveau: nouveau, heure: 12 }, 500, p)).toBe(true);
    expect(peutPorterEspeces({ solde: -2500, niveau: nouveau, heure: 12 }, 501, p)).toBe(false);
  });

  it("la caution gagnée (jusqu'à 20 000) s'ajoute à la confiance", () => {
    expect(capaciteEspeces({ solde: 8000, niveau: nouveau, heure: 12 }, p).plafond).toBe(11000);
    expect(capaciteEspeces({ solde: 30000, niveau: nouveau, heure: 12 }, p).plafond).toBe(23000);
  });

  it("confirmé : 5 000 puis 10 000 après 60 jours ; Premium : 20 000 ; surveillance : 0", () => {
    expect(capaciteEspeces({ solde: 0, niveau: confirme(30), heure: 12 }, p).plafond).toBe(5000);
    expect(capaciteEspeces({ solde: 0, niveau: confirme(60), heure: 12 }, p).plafond).toBe(10000);
    expect(capaciteEspeces({ solde: 0, niveau: { statut: "premium", nbCourses: 200, joursDepuisActivation: 90 }, heure: 12 }, p).plafond).toBe(20000);
    expect(capaciteEspeces({ solde: 0, niveau: { statut: "surveillance", nbCourses: 200, joursDepuisActivation: 90 }, heure: 12 }, p).plafond).toBe(0);
  });

  it("la garantie du parrain compte jusqu'à 10 000 FCFA ; celle qu'on bloque pour un filleul n'est plus disponible", () => {
    expect(capaciteEspeces({ solde: 0, niveau: nouveau, heure: 12, garantieParrain: 15000 }, p).plafond).toBe(13000);
    expect(capaciteEspeces({ solde: 12000, niveau: nouveau, heure: 12, garantiesBloquees: 5000 }, p).cautionGagnee).toBe(7000);
  });

  it("valeur déclarée : seulement si la caution gagnée + la garantie la couvrent", () => {
    const e = { solde: 20000, niveau: nouveau, heure: 12 };
    expect(couvreValeurDeclaree(e, 20000, p)).toBe(true);
    expect(couvreValeurDeclaree(e, 20001, p)).toBe(false);
    expect(couvreValeurDeclaree({ solde: 0, niveau: nouveau, heure: 12 }, 5000, p)).toBe(false);
  });
});

describe("règlement quotidien", () => {
  const ligne = (solde: number, enAttente = 0, momo: string | null = "+242060000001", livreurId = L1): LigneReglement => ({ livreurId, solde, enAttente, momo });

  it("garde 20 000 de caution et verse l'excédent", () => {
    const [r] = reglementQuotidien([ligne(25000)], p);
    expect(r).toMatchObject({ cautionGagnee: 20000, aVerser: 5000, aRegulariser: 0, sansNumero: false });
  });

  it("déduit les versements déjà préparés", () => {
    expect(reglementQuotidien([ligne(25000, 3000)], p)[0]!.aVerser).toBe(2000);
    expect(reglementQuotidien([ligne(25000, 5000)], p)[0]!.aVerser).toBe(0);
  });

  it("rien à verser sous la caution ; un solde négatif est à régulariser", () => {
    expect(reglementQuotidien([ligne(15000)], p)[0]).toMatchObject({ aVerser: 0, cautionGagnee: 15000 });
    expect(reglementQuotidien([ligne(-3000)], p)[0]).toMatchObject({ aVerser: 0, aRegulariser: 3000, cautionGagnee: 0 });
  });

  it("signale un excédent sans numéro mobile money", () => {
    expect(reglementQuotidien([ligne(25000, 0, null)], p)[0]!.sansNumero).toBe(true);
    expect(reglementQuotidien([ligne(10000, 0, null)], p)[0]!.sansNumero).toBe(false);
  });

  it("prochain créneau : lundi et jeudi à 10 h de Brazzaville (9 h UTC)", () => {
    // mercredi 9 décembre 2026
    expect(prochainCreneau(new Date("2026-12-09T22:00:00Z"), p.creneaux).toISOString()).toBe("2026-12-10T09:00:00.000Z");
    // jeudi, juste avant 10 h locale
    expect(prochainCreneau(new Date("2026-12-10T08:59:00Z"), p.creneaux).toISOString()).toBe("2026-12-10T09:00:00.000Z");
    // jeudi à 10 h pile : le créneau suivant est lundi
    expect(prochainCreneau(new Date("2026-12-10T09:00:00Z"), p.creneaux).toISOString()).toBe("2026-12-14T09:00:00.000Z");
    // vendredi
    expect(prochainCreneau(new Date("2026-12-11T12:00:00Z"), p.creneaux).toISOString()).toBe("2026-12-14T09:00:00.000Z");
  });

  it("rejette un jour de paiement inconnu", () => {
    expect(() => prochainCreneau(new Date(), { ...p.creneaux, jours: ["funday"] })).toThrow(RangeError);
  });

  it("exécute le règlement une seule fois : la deuxième exécution ne crée rien", async () => {
    const existants = new Set<string>();
    const acces: AccesReglement = {
      lignes: async () => [ligne(25000, 0, "+242060000001", L1), ligne(21000, 0, null, L2), ligne(-4000, 0, "+242060000003", C1)],
      creerVersement: async (v) => {
        if (existants.has(v.cleUnique)) return false;
        existants.add(v.cleUnique);
        return true;
      },
    };
    const maintenant = new Date("2026-12-09T22:00:00Z");
    const a = await executerReglement(acces, "2026-12-09", maintenant, p);
    expect(a.versementsCrees).toEqual([{ livreurId: L1, montant: 5000 }]);
    expect(a.sansNumero).toEqual([L2]);
    expect(a.aRegulariser).toEqual([{ livreurId: C1, montant: 4000 }]);
    expect(a.totalAVerser).toBe(5000);
    const b = await executerReglement(acces, "2026-12-09", maintenant, p);
    expect(b.versementsCrees).toEqual([]);
    expect(b.dejaExistants).toEqual([L1]);
    expect(b.totalAVerser).toBe(0);
  });
});
