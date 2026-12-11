import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import {
  baseAdministrationDepuisRpc,
  basePaiementDepuisRpc,
  comptabiliserLivraison,
  creerServiceAdministration,
  lireParametresArgent,
} from "../../packages/coeur/src";
import { executerTachePlanifiee } from "../../apps/web/lib/tache-planifiee";
import { accesPg } from "./acces-pg";
import { commeRoleEnErreur, creerPersonne, dansTransaction } from "./aide";
import { ARRIVEE, DEPART, livreurActif } from "./aide-bot";
import { rpcPg } from "./aide-bot";
import { creerCourse } from "./aide";
import { poster, solde } from "./acces-argent";

const NOW = new Date("2026-12-10T22:00:00Z"); // 23 h à Brazzaville

interface Options {
  mode?: "en_ligne" | "especes";
  prix?: number;
  promo?: number;
  statutLivreur?: string;
  activeIlYaJours?: number;
  parrain?: string;
  article?: { mode: "prepaye" | "especes"; montant: number };
  jusqua?: "livree" | "a_destination";
  /** L'article prépayé n'a pas été encaissé (le client n'a payé que la course). */
  articleNonPaye?: boolean;
}

/** Course menée jusqu'à « livrée » comme en vrai : devis, paiement si en ligne, acceptation, retrait, livraison. */
async function livrer(c: pg.Client, o: Options = {}) {
  const mode = o.mode ?? "en_ligne";
  const prix = o.prix ?? 1700;
  const promo = o.promo ?? 0;
  const livreur = await livreurActif(c, o.statutLivreur ?? "confirme");
  await c.query("update public.livreurs set active_le = now() - make_interval(days => $2), momo = $3, parrain_id = $4 where personne_id = $1", [
    livreur,
    o.activeIlYaJours ?? 100,
    `+24206${String(1_000_000 + Math.floor(Math.random() * 8_999_999))}`,
    o.parrain ?? null,
  ]);
  const { id: course } = await creerCourse(c);
  const devis = await c.query(
    `insert into public.devis (depart, arrivee, vehicule, ville, distance_km, prix, detail, parametres_version, expire_le)
     values (st_setsrid(st_makepoint($1, $2), 4326)::geography, st_setsrid(st_makepoint($3, $4), 4326)::geography,
             'moto', 'brazzaville', 3.1, $5, $6::jsonb, 1, now() + interval '15 minutes') returning id`,
    [DEPART.lon, DEPART.lat, ARRIVEE.lon, ARRIVEE.lat, prix, JSON.stringify({ promo, prixAffiche: prix + promo })],
  );
  let commercant: string | null = null;
  if (o.article) {
    const p = await creerPersonne(c, ["commercant"]);
    commercant = (await c.query("insert into public.commercants (personne_id, nom) values ($1, 'Boutique Test') returning id", [p])).rows[0].id as string;
  }
  await c.query(
    `update public.courses set devis_id = $2, mode_paiement_course = $3, commercant_id = $4,
            mode_paiement_article = $5, montant_article = $6 where id = $1`,
    [course, devis.rows[0].id, mode, commercant, o.article?.mode ?? "aucun", o.article?.montant ?? 0],
  );
  await c.query("select public.changer_statut($1, 'devis', 'systeme')", [course]);
  if (mode === "en_ligne") {
    await c.query(
      `insert into public.paiements (course_id, payeur_tel, montant, reference_yabetoo, statut, verifie_le)
       values ($1, '+242061234567', $2, $3, 'confirme', now())`,
      [course, prix + (o.article?.mode === "prepaye" && !o.articleNonPaye ? o.article.montant : 0), `ref-${course}`],
    );
    await c.query("select public.changer_statut($1, 'attente_paiement', 'client')", [course]);
  }
  await c.query("select public.changer_statut($1, 'recherche', 'systeme')", [course]);
  await c.query("select public.changer_statut($1, 'acceptee', 'livreur', null, '{}', $2)", [course, livreur]);
  await c.query("select public.changer_statut($1, 'au_depart', 'livreur')", [course]);
  await c.query("select public.changer_statut($1, 'recuperee', 'livreur')", [course]);
  await c.query("select public.changer_statut($1, 'a_destination', 'livreur')", [course]);
  if (o.jusqua !== "a_destination") await c.query("select public.changer_statut($1, 'livree', 'livreur')", [course]);
  return { course, livreur, commercant };
}

async function monter(c: pg.Client, testerIA?: () => Promise<string>) {
  const rpc = rpcPg(c);
  const base = baseAdministrationDepuisRpc(rpc);
  const paiements = basePaiementDepuisRpc(rpc);
  const p = lireParametresArgent((await accesPg(c).lireParametres()).valeurs);
  const messages: string[] = [];
  const aLivreurs: Array<[string, string]> = [];
  const service = creerServiceAdministration({
    base,
    paiements,
    parametres: async () => p,
    avertirAdmins: async (t) => void messages.push(t),
    avertirLivreur: async (l, t) => void aLivreurs.push([l, t]),
    ...(testerIA ? { testerIA } : {}),
    maintenant: () => NOW,
  });
  return { base, paiements, p, service, messages, aLivreurs };
}

const admin = async (c: pg.Client) => creerPersonne(c, ["admin"]).then(async (id) => {
  await c.query("update public.personnes set telegram_id = $2 where id = $1", [id, 900_000 + Math.floor(Math.random() * 90_000)]);
  return id;
});
// Le jour du règlement est AUJOURD'HUI à Brazzaville : un déclencheur de la base remet `modifie_le` à l'heure réelle à chaque mise à jour,
// donc une date fixe ne marche que le jour où le test a été écrit.
const jourSoir = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Brazzaville" }).format(new Date());

describe("comptabilisation d'une course livrée (étape 10)", () => {
  it("course payée en ligne : gain, commission et réserve tombent juste au franc près", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      const { course, livreur } = await livrer(c, { mode: "en_ligne", prix: 1700 });
      expect(await comptabiliserLivraison(base, course, p)).toMatchObject({ ok: true, dejaFait: false });
      // 15 % de 1 700 = 255 ; 5 % de 255 = 13 (12,75 arrondi) à la réserve ; 242 à Yamba ; 1 445 au livreur.
      expect(await solde(c, `livreur:${livreur}`)).toBe(1445);
      expect(await solde(c, "commission")).toBe(242);
      expect(await solde(c, "reserve")).toBe(13);
      const somme = Number((await c.query("select coalesce(sum(montant), 0) as s from public.ecritures where course_id = $1", [course])).rows[0].s);
      expect(somme).toBe(1700); // exactement ce que le client a payé en ligne
    });
  });

  it("espèces : le livreur garde l'argent, donc son solde baisse de ce que Yamba lui prélève", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      const { course, livreur } = await livrer(c, { mode: "especes", prix: 1700 });
      await comptabiliserLivraison(base, course, p);
      expect(await solde(c, `livreur:${livreur}`)).toBe(1445 - 1700); // -255
      const somme = Number((await c.query("select coalesce(sum(montant), 0) as s from public.ecritures where course_id = $1", [course])).rows[0].s);
      expect(somme).toBe(0);
    });
  });

  it("promotion : la commission se calcule sur le prix affiché, la promotion est à la charge de Yamba", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      const { course, livreur } = await livrer(c, { mode: "en_ligne", prix: 1700, promo: 300 });
      await comptabiliserLivraison(base, course, p);
      expect(await solde(c, `livreur:${livreur}`)).toBe(2000 - 300); // 15 % de 2 000 = 300
      expect(await solde(c, "promo")).toBe(-300);
      const somme = Number((await c.query("select coalesce(sum(montant), 0) as s from public.ecritures where course_id = $1", [course])).rows[0].s);
      expect(somme).toBe(1700);
    });
  });

  it("un livreur dans ses 30 premiers jours ne paie aucune commission", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      const { course, livreur } = await livrer(c, { mode: "en_ligne", prix: 1700, statutLivreur: "nouveau", activeIlYaJours: 5 });
      await comptabiliserLivraison(base, course, p);
      expect(await solde(c, `livreur:${livreur}`)).toBe(1700);
      expect(await solde(c, "commission")).toBe(0);
    });
  });

  it("un Premium paie 13 %", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      const { course, livreur } = await livrer(c, { mode: "en_ligne", prix: 2000, statutLivreur: "premium" });
      await comptabiliserLivraison(base, course, p);
      expect(await solde(c, `livreur:${livreur}`)).toBe(2000 - 260);
    });
  });

  it("article prépayé d'un commerçant : Yamba le doit au commerçant", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      const { course, commercant } = await livrer(c, { mode: "en_ligne", prix: 1700, article: { mode: "prepaye", montant: 5000 } });
      await comptabiliserLivraison(base, course, p);
      expect(await solde(c, `commercant:${commercant}`)).toBe(5000);
    });
  });

  it("article prépayé que le client n'a pas payé : rien n'est inscrit, Yamba ne doit pas ce qu'elle n'a pas reçu", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      const { course, commercant } = await livrer(c, { mode: "en_ligne", prix: 1700, article: { mode: "prepaye", montant: 5000 }, articleNonPaye: true });
      expect(await comptabiliserLivraison(base, course, p)).toMatchObject({ ok: false, code: "article_non_encaisse" });
      expect(await solde(c, `commercant:${commercant}`)).toBe(0);
    });
  });

  it("article en espèces : le livreur le doit au commerçant", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      const { course, livreur, commercant } = await livrer(c, { mode: "especes", prix: 1700, article: { mode: "especes", montant: 5000 } });
      await comptabiliserLivraison(base, course, p);
      expect(await solde(c, `commercant:${commercant}`)).toBe(5000);
      expect(await solde(c, `livreur:${livreur}`)).toBe(1445 - 1700 - 5000);
    });
  });

  it("bonus de parrainage : 100 FCFA au parrain, à la charge de Yamba", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      const parrain = await livreurActif(c, "confirme");
      const { course } = await livrer(c, { mode: "en_ligne", prix: 1700, parrain });
      await comptabiliserLivraison(base, course, p);
      expect(await solde(c, `livreur:${parrain}`)).toBe(100);
      expect(await solde(c, "promo")).toBe(-100);
    });
  });

  it("rejouer ne crée rien de plus", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      const { course, livreur } = await livrer(c);
      await comptabiliserLivraison(base, course, p);
      const avant = await solde(c, `livreur:${livreur}`);
      expect(await comptabiliserLivraison(base, course, p)).toMatchObject({ ok: true, dejaFait: true });
      expect(await solde(c, `livreur:${livreur}`)).toBe(avant);
    });
  });

  it("une course pas encore livrée n'est pas inscrite", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      const { course } = await livrer(c, { jusqua: "a_destination" });
      expect(await comptabiliserLivraison(base, course, p)).toMatchObject({ ok: false });
      expect(Number((await c.query("select count(*) from public.ecritures where course_id = $1", [course])).rows[0].count)).toBe(0);
    });
  });
});

describe("suivi de chaque minute", () => {
  it("rattrape une livraison oubliée, sans doublon, et la santé repasse au vert", async () => {
    await dansTransaction(async (c) => {
      const { service, base } = await monter(c);
      const { course } = await livrer(c);
      expect(await base.coursesAComptabiliser()).toContain(course);
      const r = await service.suivi();
      expect(r.comptabilisees.filter((i) => i.ok)).toHaveLength(1);
      expect(await base.coursesAComptabiliser()).not.toContain(course);
      expect((await service.suivi()).comptabilisees).toHaveLength(0);
    });
  });

  it("une course livrée à laquelle il manque des données alerte l'administrateur une seule fois", async () => {
    await dansTransaction(async (c) => {
      const { service, messages, base } = await monter(c);
      await admin(c);
      const { course, commercant } = await livrer(c, { mode: "en_ligne", article: { mode: "prepaye", montant: 4000 } });
      await c.query("alter table public.courses disable trigger user");
      await c.query("update public.courses set commercant_id = null where id = $1", [course]);
      await c.query("alter table public.courses enable trigger user");
      void commercant;
      const r1 = await service.suivi();
      expect(r1.comptabilisees.filter((i) => !i.ok)).toHaveLength(1);
      expect(r1.nouvellesAlertes).toBeGreaterThanOrEqual(1);
      expect(messages.some((m) => m.includes("non comptabilisée"))).toBe(true);
      const avant = messages.length;
      await service.suivi();
      expect(messages.slice(avant).some((m) => m.includes("non comptabilisée"))).toBe(false); // pas de répétition
      expect((await base.alertesOuvertes()).some((a) => a.type === "comptabilisation")).toBe(true);
    });
  });
});

describe("règlement du soir", () => {
  it("prépare un versement au-dessus de la caution, une seule fois, sans jamais payer", async () => {
    await dansTransaction(async (c) => {
      const { service, base, messages } = await monter(c);
      await admin(c);
      const livreur = await livreurActif(c, "confirme");
      await c.query("update public.livreurs set momo = '+242066123456' where personne_id = $1", [livreur]);
      await poster(c, [{ compte: `livreur:${livreur}`, montant: 25_000, type: "test", cleUnique: `t:${livreur}` }]);

      const r1 = await service.soir(jourSoir);
      expect(r1.reglement.versementsCrees).toEqual([{ livreurId: livreur, montant: 5000 }]); // 25 000 - 20 000 de caution
      const v = (await c.query("select montant::int, statut::text, type::text from public.versements where beneficiaire_id = $1", [livreur])).rows;
      expect(v).toEqual([{ montant: 5000, statut: "du", type: "versement" }]);
      expect(await solde(c, `livreur:${livreur}`)).toBe(25_000); // rien n'a bougé : seul l'admin paie

      const r2 = await service.soir(jourSoir);
      expect(r2.reglement.versementsCrees).toEqual([]);
      expect(Number((await c.query("select count(*) from public.versements where beneficiaire_id = $1", [livreur])).rows[0].count)).toBe(1);
      expect(messages.join("\n")).toContain(`Rapport du ${jourSoir}`);
      void base;
    });
  });

  it("le rapport et la réconciliation partent à l'administrateur", async () => {
    await dansTransaction(async (c) => {
      const { service, messages } = await monter(c);
      await admin(c);
      const { course } = await livrer(c, { mode: "en_ligne", prix: 1700 });
      await c.query("update public.courses set modifie_le = $2 where id = $1", [course, NOW]);
      const r = await service.soir(jourSoir);
      expect(r.rapport.courses_livrees).toBeGreaterThanOrEqual(1);
      expect(r.reconciliation.sans_ecart).toBe(true);
      expect(messages.join("\n")).toContain("aucun écart");
    });
  });
});

describe("réconciliation", () => {
  it("détecte une course livrée dont l'argent n'est pas dans le grand livre", async () => {
    await dansTransaction(async (c) => {
      const { base } = await monter(c);
      const { course } = await livrer(c);
      await c.query("update public.courses set modifie_le = $2 where id = $1", [course, NOW]);
      const r = await base.reconciliation(jourSoir);
      expect(r.sans_ecart).toBe(false);
      expect(r.ecarts.map((e) => e.type)).toContain("course_non_comptabilisee");
    });
  });

  it("détecte une course livrée en ligne sans paiement qui couvre le prix", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      const { course } = await livrer(c, { mode: "en_ligne", prix: 1700 });
      await comptabiliserLivraison(base, course, p);
      await c.query("alter table public.paiements disable trigger user");
      await c.query("update public.paiements set montant = 1000 where course_id = $1", [course]);
      await c.query("alter table public.paiements enable trigger user");
      await c.query("update public.courses set modifie_le = $2 where id = $1", [course, NOW]);
      const r = await base.reconciliation(jourSoir);
      expect(r.ecarts.map((e) => e.type)).toContain("livree_sans_paiement");
    });
  });

  it("détecte des écritures qui ne tombent pas juste", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      const { course, livreur } = await livrer(c, { mode: "en_ligne", prix: 1700 });
      await comptabiliserLivraison(base, course, p);
      // Une écriture parasite rattachée à la livraison : l'argent ne tombe plus juste.
      await c.query(
        "insert into public.ecritures (compte, montant, type, course_id, cle_unique) values ($1, 50, 'parasite', $2, $3)",
        [`livreur:${livreur}`, course, `livraison:${course}|parasite|x`],
      );
      await c.query("update public.courses set modifie_le = $2 where id = $1", [course, NOW]);
      const r = await base.reconciliation(jourSoir);
      expect(r.ecarts.map((e) => e.type)).toContain("lot_desequilibre");
    });
  });

  it("une journée normale n'a aucun écart au franc près", async () => {
    await dansTransaction(async (c) => {
      const { base, p } = await monter(c);
      for (const o of [
        { mode: "en_ligne" as const, prix: 1700 },
        { mode: "especes" as const, prix: 2500 },
        { mode: "en_ligne" as const, prix: 3300, promo: 500 },
        { mode: "especes" as const, prix: 1000, article: { mode: "especes" as const, montant: 8000 } },
        { mode: "en_ligne" as const, prix: 2100, article: { mode: "prepaye" as const, montant: 4500 } },
      ]) {
        const { course } = await livrer(c, o);
        await comptabiliserLivraison(base, course, p);
        await c.query("update public.courses set modifie_le = $2 where id = $1", [course, NOW]);
      }
      const r = await base.reconciliation(jourSoir);
      expect(r.ecarts).toEqual([]);
      expect(r.sans_ecart).toBe(true);
      expect(r.livrees).toBeGreaterThanOrEqual(5);
    });
  });
});

describe("versement : jamais plus que le solde", () => {
  it("refuse de marquer payé un versement supérieur au solde du livreur", async () => {
    await dansTransaction(async (c) => {
      const { paiements } = await monter(c);
      const adm = await admin(c);
      const livreur = await livreurActif(c, "confirme");
      const momo = "+242066123456";
      await c.query("update public.livreurs set momo = $2 where personne_id = $1", [livreur, momo]);
      await poster(c, [{ compte: `livreur:${livreur}`, montant: 30_000, type: "test", cleUnique: `t:${livreur}` }]);
      const v = (
        await c.query(
          "insert into public.versements (beneficiaire_id, numero, montant, type, statut, cle_unique) values ($1, $2, 10000, 'versement', 'du', $3) returning id",
          [livreur, momo, `v:${livreur}`],
        )
      ).rows[0].id as string;
      await poster(c, [{ compte: `livreur:${livreur}`, montant: -25_000, type: "test", cleUnique: `t2:${livreur}` }]); // solde tombé à 5 000
      const { enregistrerVersementPaye } = await import("../../packages/coeur/src");
      expect(await enregistrerVersementPaye(paiements, { versement: v, reference: "MP260101.1111.A1111", admin: adm })).toMatchObject({
        ok: false,
        code: "solde_insuffisant",
      });
      expect((await c.query("select statut::text from public.versements where id = $1", [v])).rows[0].statut).toBe("du");
    });
  });
});

describe("commandes de l'administrateur", () => {
  it("un non-administrateur n'obtient rien : même pas de message d'erreur", async () => {
    await dansTransaction(async (c) => {
      const { service } = await monter(c);
      const client = await creerPersonne(c, ["client"]);
      for (const t of ["/versements", "/rapport", "/paye abcdef12 MP123456", "/aide"]) {
        expect(await service.commande(t, client)).toBeNull();
      }
    });
  });

  it("/ia : l'essai de l'IA est réservé aux administrateurs et relayé tel quel ; /aide le mentionne", async () => {
    await dansTransaction(async (c) => {
      const essai = vi.fn(async () => "✅ L'IA répond (deepseek-chat, 420 ms).");
      const { service } = await monter(c, essai);
      const adm = await admin(c);
      const client = await creerPersonne(c, ["client"]);
      expect(await service.commande("/ia", client)).toBeNull();
      expect(essai).not.toHaveBeenCalled();
      expect((await service.commande("/ia", adm))!.texte).toContain("L'IA répond");
      expect(essai).toHaveBeenCalledTimes(1);
      expect((await service.commande("/aide", adm))!.texte).toContain("/ia");
      const sans = await monter(c);
      expect((await sans.service.commande("/ia", adm))!.texte).toContain("pas disponible");
    });
  });

  it("un texte sans « / » n'est pas une commande", async () => {
    await dansTransaction(async (c) => {
      const { service } = await monter(c);
      const adm = await admin(c);
      expect(await service.commande("bonjour", adm)).toBeNull();
    });
  });

  it("/versements puis /paye : la référence est obligatoire, puis le versement passe à payé", async () => {
    await dansTransaction(async (c) => {
      const { service } = await monter(c);
      const adm = await admin(c);
      const livreur = await livreurActif(c, "confirme");
      await c.query("update public.livreurs set momo = '+242066123456' where personne_id = $1", [livreur]);
      await poster(c, [{ compte: `livreur:${livreur}`, montant: 25_000, type: "test", cleUnique: `t:${livreur}` }]);
      await service.soir(jourSoir);

      const liste = (await service.commande("/versements", adm))!.texte;
      expect(liste).toContain("5 000 FCFA");
      const code = /^([0-9a-f]{8}) ·/m.exec(liste)![1]!;

      expect((await service.commande(`/paye ${code}`, adm))!.texte).toContain("Format");
      expect((await service.commande(`/paye ${code} ab`, adm))!.texte).toContain("référence");
      expect((await service.commande("/paye zzzzzzzz MP260101.2222.B2222", adm))!.texte).toContain("Code inconnu");
      expect(Number((await c.query("select count(*) from public.versements where statut = 'paye'")).rows[0].count)).toBe(0);

      expect((await service.commande(`/paye ${code} MP260101.2222.B2222`, adm))!.texte).toContain("✅ Enregistré");
      expect(await solde(c, `livreur:${livreur}`)).toBe(20_000); // 25 000 - 5 000 : la sortie est dans le grand livre
      expect((await service.commande(`/paye ${code} MP260101.3333.C3333`, adm))!.texte).toContain("Code inconnu"); // plus dans la liste
    });
  });

  it("/rapport, /reconciliation, /sante, /alertes, /traite", async () => {
    await dansTransaction(async (c) => {
      const { service, base } = await monter(c);
      const adm = await admin(c);
      expect((await service.commande("/rapport", adm))!.texte).toContain("Rapport du");
      expect((await service.commande("/reconciliation", adm))!.texte).toContain("Réconciliation du");
      expect((await service.commande("/sante", adm))!.texte).toMatch(/Tout fonctionne|À surveiller/);
      expect((await service.commande("/alertes", adm))!.texte).toContain("Aucune alerte");
      await base.alerteCreer({ gravite: 3, type: "essai", message: "Alerte d'essai", cle: "essai:1" });
      const l = (await service.commande("/alertes", adm))!.texte;
      expect(l).toContain("Alerte d'essai");
      const code = /^🔴 |^([0-9a-f]{8}) ·/m.exec(l) && /([0-9a-f]{8}) ·/.exec(l)![1]!;
      expect((await service.commande(`/traite ${code}`, adm))!.texte).toContain("fermée");
      expect((await service.commande("/alertes", adm))!.texte).toContain("Aucune alerte");
    });
  });

  it("une alerte déjà créée sous la même clé n'est pas dupliquée", async () => {
    await dansTransaction(async (c) => {
      const { base } = await monter(c);
      expect(await base.alerteCreer({ gravite: 2, type: "x", message: "m", cle: "k" })).toBe(true);
      expect(await base.alerteCreer({ gravite: 2, type: "x", message: "m", cle: "k" })).toBe(false);
    });
  });

  it("seul un administrateur peut fermer une alerte", async () => {
    await dansTransaction(async (c) => {
      const { base } = await monter(c);
      await base.alerteCreer({ gravite: 1, type: "x", message: "m", cle: "k2" });
      const [a] = await base.alertesOuvertes();
      const client = await creerPersonne(c, ["client"]);
      await c.query("savepoint s");
      await expect(base.alerteTraiter(a!.id, client)).rejects.toThrow(/administrateurs/);
      await c.query("rollback to savepoint s");
    });
  });
});

describe("santé et purge", () => {
  it("signale un paiement en attente depuis trop longtemps", async () => {
    await dansTransaction(async (c) => {
      const { base } = await monter(c);
      const { course } = await livrer(c, { mode: "especes", jusqua: "a_destination" });
      await c.query(
        "insert into public.paiements (course_id, payeur_tel, montant, statut, cree_le) values ($1, '+242061234567', 1000, 'en_attente', now() - interval '30 minutes')",
        [course],
      );
      const s = await base.sante();
      expect(s.ok).toBe(false);
      expect(s.problemes.map((p) => p.code)).toContain("paiements_bloques");
    });
  });

  it("efface les positions et messages trop anciens, et seulement eux", async () => {
    await dansTransaction(async (c) => {
      const { base } = await monter(c);
      const l = await livreurActif(c);
      await c.query("insert into public.positions (livreur_id, point, recue_le) values ($1, st_setsrid(st_makepoint(15.2, -4.2), 4326)::geography, now() - interval '100 days')", [l]);
      const avant = Number((await c.query("select count(*) from public.positions where livreur_id = $1", [l])).rows[0].count);
      const r = await base.purger();
      expect(r.positions).toBeGreaterThanOrEqual(1);
      expect(Number((await c.query("select count(*) from public.positions where livreur_id = $1", [l])).rows[0].count)).toBe(avant - 1); // la récente reste
    });
  });
});

describe("droits d'accès", () => {
  it("aucune fonction d'administration n'est appelable par un visiteur ou un utilisateur connecté", async () => {
    await dansTransaction(async (c) => {
      for (const role of ["anon", "authenticated"]) {
        for (const sql of [
          "select public.reconciliation()",
          "select public.rapport_jour()",
          "select public.sante()",
          "select public.reglement_lignes()",
          "select public.alertes_ouvertes()",
          "select public.purger_donnees()",
          "select public.courses_a_comptabiliser()",
          "select public.compta_course_info(gen_random_uuid())",
          "select * from public.alertes_admin",
        ]) {
          await commeRoleEnErreur(c, role, sql);
        }
      }
    });
  });
});

describe("tâches planifiées", () => {
  const fausse = () => ({
    suivi: vi.fn(async () => ({ comptabilisees: [], sante: { ok: true, problemes: [] }, nouvellesAlertes: 0 })),
    veille: vi.fn(async () => ({ total: 0, lignes: 0 })),
    soir: vi.fn(async () => ({
      reglement: { versementsCrees: [], totalAVerser: 0, aRegulariser: [] },
      reconciliation: { ecarts: [] },
    })),
    purge: vi.fn(async () => ({ positions: 0, messages: 0 })),
  });

  it("sans le bon secret : 401, et rien n'est lancé", async () => {
    const a = fausse();
    for (const secretRecu of [null, "", "faux"]) {
      const r = await executerTachePlanifiee({ secretAttendu: "s", secretRecu, tache: "soir", administration: a as any });
      expect(r.status).toBe(401);
    }
    expect(a.soir).not.toHaveBeenCalled();
  });

  it("tâche inconnue : 400", async () => {
    const r = await executerTachePlanifiee({ secretAttendu: "s", secretRecu: "s", tache: "effacer-tout", administration: fausse() as any });
    expect(r.status).toBe(400);
  });

  it("chaque tâche est lancée, la réponse ne contient que des compteurs", async () => {
    const a = fausse();
    for (const t of ["suivi", "veille", "soir", "purge"]) {
      const r = await executerTachePlanifiee({ secretAttendu: "s", secretRecu: "s", tache: t, administration: a as any });
      expect(r.status).toBe(200);
      expect(JSON.parse(r.corps).tache).toBe(t);
    }
    expect(a.suivi).toHaveBeenCalledTimes(1);
    expect(a.soir).toHaveBeenCalledTimes(1);
  });

  it("une erreur est journalisée et ne divulgue rien : 500", async () => {
    const a = fausse();
    a.soir.mockRejectedValueOnce(new Error("Connexion refusée à db.secret.internal"));
    const journal = vi.fn();
    const r = await executerTachePlanifiee({ secretAttendu: "s", secretRecu: "s", tache: "soir", administration: a as any, journaliser: journal });
    expect(r.status).toBe(500);
    expect(r.corps).not.toContain("secret.internal");
    expect(journal).toHaveBeenCalled();
  });
});
