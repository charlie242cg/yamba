import { randomUUID } from "node:crypto";
import type pg from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import {
  COMPTE_COMMISSION,
  COMPTE_PROMO,
  COMPTE_RESERVE,
  compteClient,
  compteCommercant,
  compteLivreur,
  ecrituresAnnulation,
  ecrituresBonus,
  ecrituresCreditBonus,
  ecrituresDedommagement,
  ecrituresLivraison,
  ecrituresRegularisation,
  ecrituresRelais,
  ecrituresRemboursementPaye,
  ecrituresReversementCommercant,
  ecrituresSanction,
  ecrituresSupplements,
  ecrituresVersementCommercant,
  ecrituresVersementLivreur,
  executerReglement,
  fraisAttente,
  somme,
  type Ecriture,
  type ParametresArgent,
} from "../../packages/coeur/src";
import { VALEURS_DEFAUT } from "../../packages/coeur/src/fixtures";
import { accesPg } from "./acces-pg";
import { accesReglementPg, parametresArgentBase, poster, solde } from "./acces-argent";
import { attendreErreur, commeRole, commeRoleEnErreur, creerCourse, creerLivreur, creerPersonne, dansTransaction } from "./aide";

let p: ParametresArgent;
beforeAll(async () => {
  await dansTransaction(async (c) => {
    p = await parametresArgentBase(c);
  });
});

/** Les acteurs d'un scénario. Les comptes de livreur, de commerçant et de client sont propres à chaque scénario. */
interface Monde {
  course: string;
  L1: string;
  L2: string;
  M: string;
  C: string;
}

async function monde(c: pg.Client): Promise<Monde> {
  const { id } = await creerCourse(c);
  return { course: id, L1: randomUUID(), L2: randomUUID(), M: randomUUID(), C: randomUUID() };
}

type Compte = "L1" | "L2" | "M" | "C" | "R" | "K" | "P";
const nomCompte = (m: Monde, k: Compte): string =>
  ({
    L1: compteLivreur(m.L1),
    L2: compteLivreur(m.L2),
    M: compteCommercant(m.M),
    C: compteClient(m.C),
    R: COMPTE_RESERVE,
    K: COMPTE_COMMISSION,
    P: COMPTE_PROMO,
  })[k];

interface Scenario {
  nom: string;
  ecritures: (m: Monde) => Ecriture[];
  /** Soldes attendus, au franc près. Un compte absent doit rester à zéro. */
  attendu: Partial<Record<Compte, number>>;
  /** Argent réellement entré chez Yamba (négatif : sorti). C'est la somme de toutes les écritures. */
  encaisse: number;
}

const livraison = (m: Monde, extra: Partial<Parameters<typeof ecrituresLivraison>[0]> = {}) =>
  ecrituresLivraison({ courseId: m.course, livreurId: m.L1, prixAffiche: 3300, taux: 0.15, collecteCourse: "en_ligne", ...extra }, p);

const annulation = (m: Monde, extra: Partial<Parameters<typeof ecrituresAnnulation>[0]>) =>
  ecrituresAnnulation(
    { courseId: m.course, clientId: m.C, livreurId: m.L1, taux: 0.15, prixAffiche: 3300, etape: "sans_frais", modeCourse: "en_ligne", ...extra },
    p,
  ).ecritures;

const relais = (m: Monde, extra: Partial<Parameters<typeof ecrituresRelais>[0]> = {}) =>
  ecrituresRelais(
    { courseId: m.course, livreur1Id: m.L1, livreur2Id: m.L2, prixAffiche: 3300, collecteCourse: "en_ligne", fractionFaite: 0.4, taux1: 0.15, taux2: 0.15, ...extra },
    p,
  );

const SCENARIOS: Scenario[] = [
  // --- Course livrée ---
  { nom: "01 course en ligne 3 300", ecritures: (m) => livraison(m), attendu: { L1: 2805, K: 470, R: 25 }, encaisse: 3300 },
  { nom: "02 course en espèces 3 300", ecritures: (m) => livraison(m, { collecteCourse: "especes" }), attendu: { L1: -495, K: 470, R: 25 }, encaisse: 0 },
  { nom: "03 en ligne avec promotion de 500", ecritures: (m) => livraison(m, { promo: 500 }), attendu: { L1: 2805, K: 470, R: 25, P: -500 }, encaisse: 2800 },
  {
    nom: "04 en espèces avec promotion de 500",
    ecritures: (m) => livraison(m, { collecteCourse: "especes", promo: 500 }),
    attendu: { L1: 5, K: 470, R: 25, P: -500 },
    encaisse: 0,
  },
  { nom: "05 nouveau livreur (0 %)", ecritures: (m) => livraison(m, { taux: 0 }), attendu: { L1: 3300 }, encaisse: 3300 },
  { nom: "06 livreur Premium (13 %)", ecritures: (m) => livraison(m, { taux: 0.13 }), attendu: { L1: 2871, K: 408, R: 21 }, encaisse: 3300 },
  { nom: "07 course minimale 1 000", ecritures: (m) => livraison(m, { prixAffiche: 1000 }), attendu: { L1: 850, K: 142, R: 8 }, encaisse: 1000 },
  { nom: "08 course de 1 300 (Poto-Poto vers Moungali)", ecritures: (m) => livraison(m, { prixAffiche: 1300 }), attendu: { L1: 1105, K: 185, R: 10 }, encaisse: 1300 },
  {
    nom: "09 course avec bonus de parrainage",
    ecritures: (m) => livraison(m, { parrain: { parrainId: m.L2, bonus: 100 } }),
    attendu: { L1: 2805, L2: 100, K: 470, R: 25, P: -100 },
    encaisse: 3300,
  },

  // --- Courses avec article ---
  {
    nom: "10 course et article en espèces",
    ecritures: (m) => livraison(m, { prixAffiche: 2000, collecteCourse: "especes", article: { mode: "especes", montant: 10000, commercantId: m.M } }),
    attendu: { L1: -10300, M: 10000, K: 285, R: 15 },
    encaisse: 0,
  },
  {
    nom: "11 course et article prépayés en ligne",
    ecritures: (m) => livraison(m, { prixAffiche: 2000, article: { mode: "prepaye", montant: 10000, commercantId: m.M } }),
    attendu: { L1: 1700, M: 10000, K: 285, R: 15 },
    encaisse: 12000,
  },
  {
    nom: "12 course en ligne, article en espèces",
    ecritures: (m) => livraison(m, { prixAffiche: 2000, article: { mode: "especes", montant: 6000, commercantId: m.M } }),
    attendu: { L1: -4300, M: 6000, K: 285, R: 15 },
    encaisse: 2000,
  },
  {
    nom: "13 article payé directement au commerçant",
    ecritures: (m) => livraison(m, { prixAffiche: 2000, article: { mode: "direct_commercant", montant: 8000, commercantId: m.M } }),
    attendu: { L1: 1700, K: 285, R: 15 },
    encaisse: 2000,
  },

  // --- Attente ---
  {
    nom: "14 attente de 15 minutes, en ligne",
    ecritures: (m) => ecrituresSupplements({ courseId: m.course, livreurId: m.L1, montant: fraisAttente(15, false, p), taux: 0.15, collecte: "en_ligne" }, p),
    attendu: { L1: 212, K: 36, R: 2 },
    encaisse: 250,
  },
  {
    nom: "15 attente de 15 minutes, en espèces",
    ecritures: (m) => ecrituresSupplements({ courseId: m.course, livreurId: m.L1, montant: 250, taux: 0.15, collecte: "especes" }, p),
    attendu: { L1: -38, K: 36, R: 2 },
    encaisse: 0,
  },

  // --- Annulations ---
  { nom: "16 annulation sans frais, en ligne", ecritures: (m) => annulation(m, {}), attendu: { C: 3300 }, encaisse: 3300 },
  { nom: "17 annulation sans frais, en espèces", ecritures: (m) => annulation(m, { modeCourse: "especes" }), attendu: {}, encaisse: 0 },
  {
    nom: "18 livreur en route, en ligne : 50 % de frais",
    ecritures: (m) => annulation(m, { etape: "livreur_en_route" }),
    attendu: { L1: 1402, K: 236, R: 12, C: 1650 },
    encaisse: 3300,
  },
  {
    nom: "19 livreur en route, en espèces : le client doit 1 650",
    ecritures: (m) => annulation(m, { etape: "livreur_en_route", modeCourse: "especes" }),
    attendu: { L1: 1402, K: 236, R: 12, C: -1650 },
    encaisse: 0,
  },
  {
    nom: "20 livreur en route, course de 1 000 : frais minimum de 500",
    ecritures: (m) => annulation(m, { etape: "livreur_en_route", prixAffiche: 1000 }),
    attendu: { L1: 425, K: 71, R: 4, C: 500 },
    encaisse: 1000,
  },
  {
    nom: "21 livreur en route, avec promotion de 500",
    ecritures: (m) => annulation(m, { etape: "livreur_en_route", promo: 500 }),
    attendu: { L1: 1190, K: 199, R: 11, C: 1400 },
    encaisse: 2800,
  },
  {
    nom: "22 colis récupéré, en ligne : course payée et retour dû",
    ecritures: (m) => annulation(m, { etape: "colis_recupere" }),
    attendu: { L1: 4207, K: 706, R: 37, C: -1650 },
    encaisse: 3300,
  },
  {
    nom: "23 colis récupéré, en espèces : le client doit course et retour",
    ecritures: (m) => annulation(m, { etape: "colis_recupere", modeCourse: "especes" }),
    attendu: { L1: 4207, K: 706, R: 37, C: -4950 },
    encaisse: 0,
  },
  {
    nom: "24 colis récupéré avec article en espèces",
    ecritures: (m) =>
      annulation(m, { etape: "colis_recupere", prixAffiche: 2000, article: { mode: "especes", montant: 5000, commercantId: m.M } }),
    attendu: { L1: 2550, M: 5000, K: 427, R: 23, C: -6000 },
    encaisse: 2000,
  },
  { nom: "25 faute de Yamba ou du livreur", ecritures: (m) => annulation(m, { etape: "faute" }), attendu: { C: 3300 }, encaisse: 3300 },
  {
    nom: "26 faute, article préparé : le commerçant est payé par la réserve",
    ecritures: (m) =>
      annulation(m, { etape: "faute", articlePrepare: true, article: { mode: "prepaye", montant: 10000, commercantId: m.M } }),
    attendu: { C: 13300, M: 10000, R: -10000 },
    encaisse: 13300,
  },

  // --- Relais ---
  {
    nom: "27 relais après 40 % de la route",
    ecritures: (m) => relais(m),
    attendu: { L1: 1122, L2: 1983, K: 470, R: 25, P: -300 },
    encaisse: 3300,
  },
  {
    nom: "28 relais en espèces",
    ecritures: (m) => relais(m, { collecteCourse: "especes" }),
    attendu: { L1: 1122, L2: -1317, K: 470, R: 25, P: -300 },
    encaisse: 0,
  },
  {
    nom: "29 relais avant tout trajet (0 %)",
    ecritures: (m) => relais(m, { fractionFaite: 0 }),
    attendu: { L2: 3105, K: 470, R: 25, P: -300 },
    encaisse: 3300,
  },
  {
    nom: "30 relais après tout le trajet (100 %)",
    ecritures: (m) => relais(m, { fractionFaite: 1 }),
    attendu: { L1: 2805, L2: 300, K: 470, R: 25, P: -300 },
    encaisse: 3300,
  },

  // --- Opérations isolées ---
  { nom: "31 bonus manuel de 500", ecritures: (m) => ecrituresBonus({ evenement: m.course, livreurId: m.L1, montant: 500 }), attendu: { L1: 500, P: -500 }, encaisse: 0 },
  {
    nom: "32 sanction de 1 000 vers la réserve",
    ecritures: (m) => ecrituresSanction({ evenement: m.course, livreurId: m.L1, montant: 1000, vers: "reserve" }),
    attendu: { L1: -1000, R: 1000 },
    encaisse: 0,
  },
  {
    nom: "33 dédommagement de 25 000 par la réserve",
    ecritures: (m) => ecrituresDedommagement({ evenement: m.course, clientId: m.C, montant: 25000 }, p),
    attendu: { C: 25000, R: -25000 },
    encaisse: 0,
  },
  { nom: "34 crédit Yamba avec bonus de 200", ecritures: (m) => ecrituresCreditBonus({ evenement: m.course, clientId: m.C }, p), attendu: { C: 200, P: -200 }, encaisse: 0 },
  {
    nom: "35 versement payé au livreur",
    ecritures: (m) => ecrituresVersementLivreur({ reference: `MOMO-${m.course}`, livreurId: m.L1, montant: 5000 }),
    attendu: { L1: -5000 },
    encaisse: -5000,
  },
  {
    nom: "36 régularisation par mobile money",
    ecritures: (m) => ecrituresRegularisation({ reference: `MOMO-${m.course}`, livreurId: m.L1, montant: 3000 }),
    attendu: { L1: 3000 },
    encaisse: 3000,
  },
  {
    nom: "37 le livreur reverse l'article au commerçant",
    ecritures: (m) => ecrituresReversementCommercant({ evenement: m.course, livreurId: m.L1, commercantId: m.M, montant: 10000 }),
    attendu: { L1: 10000, M: -10000 },
    encaisse: 0,
  },
  {
    nom: "38 versement payé au commerçant",
    ecritures: (m) => ecrituresVersementCommercant({ reference: `MOMO-${m.course}`, commercantId: m.M, montant: 10000 }),
    attendu: { M: -10000 },
    encaisse: -10000,
  },
  {
    nom: "39 remboursement payé au client",
    ecritures: (m) => ecrituresRemboursementPaye({ reference: `MOMO-${m.course}`, clientId: m.C, montant: 1650 }),
    attendu: { C: -1650 },
    encaisse: -1650,
  },
];

const TOUS: Compte[] = ["L1", "L2", "M", "C", "R", "K", "P"];

describe("30 scénarios et plus : les soldes tombent juste au franc près", () => {
  for (const s of SCENARIOS) {
    it(s.nom, async () => {
      await dansTransaction(async (c) => {
        const m = await monde(c);
        // Les comptes globaux peuvent déjà contenir de l'argent : on mesure ce que le scénario change.
        const avant: Record<string, number> = {};
        for (const k of TOUS) avant[k] = await solde(c, nomCompte(m, k));
        const ecritures = s.ecritures(m);
        await poster(c, ecritures);
        let total = 0;
        for (const k of TOUS) {
          const delta = (await solde(c, nomCompte(m, k))) - (avant[k] as number);
          expect(delta, `compte ${k}`).toBe(s.attendu[k] ?? 0);
          total += delta;
        }
        expect(total, "somme de tous les comptes").toBe(s.encaisse);
        expect(somme(ecritures), "somme des écritures").toBe(s.encaisse);
      });
    });
  }

  it("il y a bien au moins 30 scénarios", () => {
    expect(SCENARIOS.length).toBeGreaterThanOrEqual(30);
  });
});

describe("un double traitement ne crée aucune écriture en double", () => {
  it("enregistrer deux fois la même livraison ne change rien", async () => {
    await dansTransaction(async (c) => {
      const m = await monde(c);
      const e = livraison(m);
      expect(await poster(c, e)).toBe(e.length);
      const apres = await solde(c, compteLivreur(m.L1));
      expect(await poster(c, e)).toBe(0);
      expect(await poster(c, e)).toBe(0);
      expect(await solde(c, compteLivreur(m.L1))).toBe(apres);
      const n = await c.query("select count(*)::int as n from public.ecritures where course_id = $1", [m.course]);
      expect(n.rows[0].n).toBe(e.length);
    });
  });

  it("recalculer le lot donne les mêmes clés, donc rien de plus", async () => {
    await dansTransaction(async (c) => {
      const m = await monde(c);
      await poster(c, livraison(m));
      expect(await poster(c, livraison(m))).toBe(0);
    });
  });

  it("rejouer une clé avec un autre montant est refusé, sans rien modifier", async () => {
    await dansTransaction(async (c) => {
      const m = await monde(c);
      const e = livraison(m);
      await poster(c, e);
      const modifie = e.map((x, i) => (i === 0 ? { ...x, montant: x.montant + 1 } : x));
      const erreur = await attendreErreur(c, "select public.poster_ecritures($1::jsonb)", [
        JSON.stringify(modifie.map((x) => ({ compte: x.compte, montant: x.montant, type: x.type, cle_unique: x.cleUnique }))),
      ]);
      expect(erreur.message).toMatch(/existe déjà avec d'autres valeurs/);
      expect(await solde(c, compteLivreur(m.L1))).toBe(2805);
    });
  });

  it("un lot invalide n'enregistre rien (tout ou rien)", async () => {
    await dansTransaction(async (c) => {
      const m = await monde(c);
      const lot = [
        { compte: compteLivreur(m.L1), montant: 100, type: "essai", cle_unique: `atomique:${m.course}:1` },
        { compte: "nimporte-quoi", montant: 100, type: "essai", cle_unique: `atomique:${m.course}:2` },
      ];
      await attendreErreur(c, "select public.poster_ecritures($1::jsonb)", [JSON.stringify(lot)]);
      expect(await solde(c, compteLivreur(m.L1))).toBe(0);
    });
  });

  it("refuse une écriture sans clé unique, un montant nul et un lot qui n'est pas une liste", async () => {
    await dansTransaction(async (c) => {
      const compte = compteLivreur(randomUUID());
      await attendreErreur(c, "select public.poster_ecritures($1::jsonb)", [JSON.stringify([{ compte, montant: 5, type: "x" }])]);
      await attendreErreur(c, "select public.poster_ecritures($1::jsonb)", [JSON.stringify([{ compte, montant: 0, type: "x", cle_unique: "k0" }])]);
      await attendreErreur(c, "select public.poster_ecritures($1::jsonb)", [JSON.stringify({ compte })]);
    });
  });

  it("un lot déjà en partie enregistré ne complète que ce qui manque", async () => {
    await dansTransaction(async (c) => {
      const m = await monde(c);
      const e = livraison(m);
      await poster(c, e.slice(0, 1));
      expect(await poster(c, e)).toBe(e.length - 1);
      expect(await solde(c, compteLivreur(m.L1))).toBe(2805);
    });
  });
});

describe("une journée complète et le règlement du soir", () => {
  it("12 courses, règlement, paiement manuel : les soldes tombent juste", async () => {
    await dansTransaction(async (c) => {
      const livreur = await creerLivreur(c);
      await c.query("update public.livreurs set momo = '+242061234567' where personne_id = $1", [livreur]);
      const compte = compteLivreur(livreur);
      const reglement = (jour: string, heure: string) => executerReglement(accesReglementPg(c), jour, new Date(heure), p);

      // 10 courses en ligne (gain 2 805 chacune) et 2 en espèces (dette de 495 chacune).
      for (let i = 0; i < 12; i++) {
        const { id } = await creerCourse(c);
        await poster(c, ecrituresLivraison({ courseId: id, livreurId: livreur, prixAffiche: 3300, taux: 0.15, collecteCourse: i < 10 ? "en_ligne" : "especes" }, p));
      }
      expect(await solde(c, compte)).toBe(10 * 2805 - 2 * 495); // 27 060

      // Règlement de 23 h : 27 060 - 20 000 de caution = 7 060 à verser jeudi à 10 h.
      const a = await reglement("2026-12-09", "2026-12-09T22:00:00Z");
      expect(a.versementsCrees).toEqual([{ livreurId: livreur, montant: 7060 }]);
      expect(a.creneau.toISOString()).toBe("2026-12-10T09:00:00.000Z");
      const v = await c.query("select montant::int, statut, type, numero from public.versements where beneficiaire_id = $1", [livreur]);
      expect(v.rows).toEqual([{ montant: 7060, statut: "du", type: "versement", numero: "+242061234567" }]);
      expect(await solde(c, compte)).toBe(27060); // calculer ne paie pas : le solde ne bouge pas

      // Relancer le règlement du même jour ne crée rien.
      const b = await reglement("2026-12-09", "2026-12-09T22:00:00Z");
      expect(b.versementsCrees).toEqual([]);
      // Le lendemain, avant paiement, les 7 060 déjà dus sont déduits : rien de nouveau.
      const jourSuivant = await reglement("2026-12-10", "2026-12-09T22:00:00Z");
      expect(jourSuivant.versementsCrees).toEqual([]);

      // L'administrateur paie à la main puis saisit la référence : le solde redescend à la caution.
      const admin = await creerPersonne(c);
      await c.query(
        "update public.versements set statut = 'paye', paye_par = $2, reference_transaction = 'MOMO-A1' where beneficiaire_id = $1",
        [livreur, admin],
      );
      await poster(c, ecrituresVersementLivreur({ reference: "MOMO-A1", livreurId: livreur, montant: 7060 }));
      expect(await solde(c, compte)).toBe(20000);

      // Saisir deux fois la même référence ne retire pas deux fois l'argent.
      expect(await poster(c, ecrituresVersementLivreur({ reference: "MOMO-A1", livreurId: livreur, montant: 7060 }))).toBe(0);
      expect(await solde(c, compte)).toBe(20000);

      const apres = await reglement("2026-12-12", "2026-12-12T22:00:00Z");
      expect(apres.versementsCrees).toEqual([]);
    });
  });

  it("un livreur en dette est signalé « à régulariser », puis son solde remonte", async () => {
    await dansTransaction(async (c) => {
      const livreur = await creerLivreur(c);
      const { id } = await creerCourse(c);
      await poster(c, ecrituresLivraison({ courseId: id, livreurId: livreur, prixAffiche: 3300, taux: 0.15, collecteCourse: "especes" }, p));
      const bilan = await executerReglement(accesReglementPg(c), "2026-12-09", new Date("2026-12-09T22:00:00Z"), p);
      expect(bilan.aRegulariser).toEqual([{ livreurId: livreur, montant: 495 }]);
      expect(bilan.versementsCrees).toEqual([]);
      await poster(c, ecrituresRegularisation({ reference: "MOMO-R1", livreurId: livreur, montant: 495 }));
      expect(await solde(c, compteLivreur(livreur))).toBe(0);
    });
  });

  it("un livreur sans numéro mobile money n'a aucun versement, il est signalé", async () => {
    await dansTransaction(async (c) => {
      const livreur = await creerLivreur(c); // pas de momo
      await poster(c, ecrituresBonus({ evenement: livreur, livreurId: livreur, montant: 25000 }));
      const bilan = await executerReglement(accesReglementPg(c), "2026-12-09", new Date("2026-12-09T22:00:00Z"), p);
      expect(bilan.sansNumero).toEqual([livreur]);
      expect(bilan.versementsCrees).toEqual([]);
      const n = await c.query("select count(*)::int as n from public.versements where beneficiaire_id = $1", [livreur]);
      expect(n.rows[0].n).toBe(0);
    });
  });
});

describe("sécurité du grand livre", () => {
  const lot = JSON.stringify([{ compte: "reserve", montant: 1, type: "essai", cle_unique: "securite-1" }]);

  it("les visiteurs anonymes et connectés ne lisent ni ne postent rien", async () => {
    await dansTransaction(async (c) => {
      for (const role of ["anon", "authenticated"]) {
        await commeRoleEnErreur(c, role, "select * from public.soldes_comptes");
        await commeRoleEnErreur(c, role, "select public.solde_compte('reserve')");
        await commeRoleEnErreur(c, role, "select public.poster_ecritures($1::jsonb)", [lot]);
        await commeRoleEnErreur(c, role, "select * from public.ecritures");
      }
    });
  });

  it("le serveur peut poster et lire les soldes, mais jamais modifier ni supprimer une écriture", async () => {
    await dansTransaction(async (c) => {
      const r = await commeRole(c, "service_role", "select public.poster_ecritures($1::jsonb) as nb", [lot]);
      expect(r.rows[0].nb).toBe(1);
      await commeRole(c, "service_role", "select * from public.soldes_comptes");
      await poster(c, [{ compte: "reserve", montant: 7, type: "essai", cleUnique: "securite-2" }]);
      await commeRoleEnErreur(c, "service_role", "update public.ecritures set montant = 1 where cle_unique = 'securite-2'");
      await commeRoleEnErreur(c, "service_role", "delete from public.ecritures where cle_unique = 'securite-2'");
      await commeRoleEnErreur(c, "service_role", "update public.soldes_comptes set solde = 0");
    });
  });

  it("même le propriétaire de la base ne peut pas modifier ni supprimer une écriture", async () => {
    await dansTransaction(async (c) => {
      await poster(c, [{ compte: "reserve", montant: 7, type: "essai", cleUnique: "securite-3" }]);
      await attendreErreur(c, "update public.ecritures set montant = 8 where cle_unique = 'securite-3'");
      await attendreErreur(c, "delete from public.ecritures where cle_unique = 'securite-3'");
    });
  });
});

describe("les paramètres du code et ceux de la base sont identiques", () => {
  it("chaque valeur par défaut des tests existe dans la base avec la même valeur", async () => {
    await dansTransaction(async (c) => {
      const { valeurs } = await accesPg(c).lireParametres();
      for (const [cle, valeur] of Object.entries(VALEURS_DEFAUT)) {
        expect(valeurs, `paramètre ${cle} absent de la base`).toHaveProperty([cle]);
        expect(valeurs[cle], cle).toEqual(valeur);
      }
    });
  });

  it("le code lit sans erreur tous les paramètres d'argent de la base", async () => {
    await dansTransaction(async (c) => {
      const lus = await parametresArgentBase(c);
      expect(lus.cautionMax).toBe(20000);
      expect(lus.fraisAnnulationTaux).toBe(0.5);
      expect(lus.bonusRelais).toBe(300);
      expect(lus.creneaux.jours).toEqual(["lundi", "jeudi"]);
    });
  });
});
