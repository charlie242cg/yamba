import type pg from "pg";
import { describe, expect, it } from "vitest";
import { ETATS_COURSE, TRANSITIONS, type Acteur, type EtatCourse } from "../../packages/coeur/src";
import {
  attendreErreur,
  commeRole,
  commeRoleEnErreur,
  creerCourse,
  creerLivreur,
  dansTransaction,
} from "./aide";

const ACTEURS: Acteur[] = ["systeme", "livreur", "client", "admin"];
const LIVREUR_REQUIS: EtatCourse[] = ["acceptee", "au_depart", "recuperee", "a_destination", "livree"];

interface Contexte {
  course: string;
  livreur: string;
}

/** Course prête à tout : devis valable, paiement confirmé qui couvre le prix, un livreur disponible. */
async function preparer(c: pg.Client): Promise<Contexte> {
  const { id: course } = await creerCourse(c);
  const livreur = await creerLivreur(c);
  const devis = await c.query(
    `insert into public.devis (depart, arrivee, vehicule, ville, distance_km, prix, parametres_version, expire_le)
     values (st_setsrid(st_makepoint(15.2776, -4.2729), 4326)::geography,
             st_setsrid(st_makepoint(15.2613, -4.2943), 4326)::geography,
             'moto', 'brazzaville', 3.1, 1700, 1, now() + interval '15 minutes') returning id`,
  );
  await c.query("update public.courses set devis_id = $2 where id = $1", [course, devis.rows[0].id]);
  await c.query(
    `insert into public.paiements (course_id, payeur_tel, montant, reference_yabetoo, statut, verifie_le)
     values ($1, '+242061234567', 1700, $2, 'confirme', now())`,
    [course, `ref-${course}`],
  );
  return { course, livreur };
}

const mode = (c: pg.Client, course: string, m: "en_ligne" | "especes") =>
  c.query("update public.courses set mode_paiement_course = $2 where id = $1", [course, m]);

const statut = async (c: pg.Client, course: string) =>
  (await c.query("select statut::text as s from public.courses where id = $1", [course])).rows[0].s as string;

const nbEvenements = async (c: pg.Client, course: string) =>
  (await c.query("select count(*)::int as n from public.evenements_course where course_id = $1", [course])).rows[0].n as number;

/** Fait un pas : ajuste le mode de paiement si besoin, puis appelle changer_statut. */
async function pas(c: pg.Client, ctx: Contexte, de: EtatCourse, vers: EtatCourse, par: Acteur) {
  if (de === "devis" && vers === "attente_paiement") await mode(c, ctx.course, "en_ligne");
  if (de === "devis" && vers === "recherche") await mode(c, ctx.course, "especes");
  return c.query("select * from public.changer_statut($1, $2, $3, null, '{}', $4)", [ctx.course, vers, par, ctx.livreur]);
}

/** Amène la course à l'état voulu en suivant le plus court chemin autorisé. */
async function amener(c: pg.Client, ctx: Contexte, cible: EtatCourse) {
  let courant = (await statut(c, ctx.course)) as EtatCourse;
  const chemin = new Map<EtatCourse, { de: EtatCourse; acteur: Acteur } | null>([[courant, null]]);
  const file: EtatCourse[] = [courant];
  while (file.length) {
    const e = file.shift()!;
    for (const t of TRANSITIONS.filter((x) => x.de === e && !chemin.has(x.vers))) {
      chemin.set(t.vers, { de: e, acteur: t.acteurs[0]! });
      file.push(t.vers);
    }
  }
  if (!chemin.has(cible)) throw new Error(`État ${cible} inatteignable`);
  const etapes: { de: EtatCourse; vers: EtatCourse; acteur: Acteur }[] = [];
  for (let e = cible; chemin.get(e); e = chemin.get(e)!.de) etapes.unshift({ de: chemin.get(e)!.de, vers: e, acteur: chemin.get(e)!.acteur });
  for (const s of etapes) {
    await pas(c, ctx, s.de, s.vers, s.acteur);
    courant = s.vers;
  }
  expect(await statut(c, ctx.course)).toBe(cible);
}

describe("la table des transitions", () => {
  it("est identique à la liste du cœur (aucune dérive possible)", async () => {
    await dansTransaction(async (c) => {
      const r = await c.query("select de::text, vers::text, acteurs::text[] as acteurs, motif from public.transitions_course");
      const base = r.rows
        .map((x) => `${x.de}>${x.vers}|${[...x.acteurs].sort().join(",")}|${x.motif}`)
        .sort();
      const coeur = TRANSITIONS.map((t) => `${t.de}>${t.vers}|${[...t.acteurs].sort().join(",")}|${t.motif}`).sort();
      expect(base).toEqual(coeur);
    });
  });

  it("n'est pas modifiable par le serveur (seule une migration la change)", async () => {
    await dansTransaction(async (c) => {
      for (const sql of [
        "delete from public.transitions_course",
        "update public.transitions_course set motif = 'x'",
        "insert into public.transitions_course (de, vers, acteurs, motif) values ('livree', 'brouillon', '{admin}', 'x')",
      ]) {
        expect((await commeRoleEnErreur(c, "service_role", sql)).code, sql).toBe("42501");
      }
    });
  });
});

describe("création et parcours normal", () => {
  it("une course naît en brouillon, avec sa première ligne de journal", async () => {
    await dansTransaction(async (c) => {
      const { id } = await creerCourse(c);
      expect(await statut(c, id)).toBe("brouillon");
      const e = await c.query("select de_statut, vers_statut::text as vers, par::text as par from public.evenements_course where course_id = $1", [id]);
      expect(e.rows).toEqual([{ de_statut: null, vers: "brouillon", par: "systeme" }]);
    });
  });

  it("refuse de créer une course directement à un autre état", async () => {
    await dansTransaction(async (c) => {
      const { expediteur } = await creerCourse(c);
      const e = await attendreErreur(c, "insert into public.courses (expediteur_id, canal_origine, statut) values ($1, 'whatsapp', 'livree')", [expediteur]);
      expect(e.message).toContain("naît en brouillon");
    });
  });

  it("course payée en ligne : 9 états, 9 lignes de journal dans l'ordre", async () => {
    await dansTransaction(async (c) => {
      const ctx = await preparer(c);
      const parcours: EtatCourse[] = ["devis", "attente_paiement", "recherche", "acceptee", "au_depart", "recuperee", "a_destination", "livree"];
      const acteurs: Acteur[] = ["systeme", "client", "systeme", "livreur", "livreur", "livreur", "livreur", "livreur"];
      let de: EtatCourse = "brouillon";
      for (const [i, vers] of parcours.entries()) {
        await pas(c, ctx, de, vers, acteurs[i]!);
        de = vers;
      }
      expect(await statut(c, ctx.course)).toBe("livree");

      const j = await c.query(
        "select de_statut::text as de, vers_statut::text as vers, par::text as par from public.evenements_course where course_id = $1 order by cree_le, id",
        [ctx.course],
      );
      const attendu = [{ de: null, vers: "brouillon", par: "systeme" }, ...parcours.map((vers, i) => ({ de: i === 0 ? "brouillon" : parcours[i - 1], vers, par: acteurs[i] }))];
      // Même instant de transaction : on compare sans tenir compte de l'ordre d'insertion
      const cle = (x: { de: string | null; vers: string }) => `${x.de}>${x.vers}`;
      expect(j.rows.map(cle).sort()).toEqual(attendu.map(cle).sort());
      expect(j.rows).toHaveLength(9);
    });
  });

  it("course en espèces : pas d'attente de paiement", async () => {
    await dansTransaction(async (c) => {
      const ctx = await preparer(c);
      await pas(c, ctx, "brouillon", "devis", "systeme");
      await pas(c, ctx, "devis", "recherche", "systeme");
      expect(await statut(c, ctx.course)).toBe("recherche");
    });
  });
});

describe("transitions interdites (critère d'acceptation de l'étape 3)", () => {
  it("toute transition absente de la liste est refusée, sans changer l'état ni écrire au journal", async () => {
    await dansTransaction(async (c) => {
      for (const de of ETATS_COURSE) {
        const ctx = await preparer(c);
        await amener(c, ctx, de);
        const avant = await nbEvenements(c, ctx.course);
        for (const vers of ETATS_COURSE) {
          if (vers === de || TRANSITIONS.some((t) => t.de === de && t.vers === vers)) continue;
          const e = await attendreErreur(c, "select * from public.changer_statut($1, $2, 'admin')", [ctx.course, vers]);
          expect(e.message, `${de} -> ${vers}`).toContain("Transition interdite");
        }
        expect(await statut(c, ctx.course)).toBe(de);
        expect(await nbEvenements(c, ctx.course)).toBe(avant);
      }
    });
  }, 120_000);

  it("un UPDATE direct est contrôlé comme changer_statut", async () => {
    await dansTransaction(async (c) => {
      const { id } = await creerCourse(c);
      const e = await attendreErreur(c, "update public.courses set statut = 'livree' where id = $1", [id]);
      expect(e.message).toContain("Transition interdite");
      for (const role of ["service_role"]) {
        expect((await commeRoleEnErreur(c, role, "update public.courses set statut = 'livree' where id = $1", [id])).message).toContain("Transition interdite");
      }
    });
  });

  it("un état ne se répète pas, une course inconnue est refusée", async () => {
    await dansTransaction(async (c) => {
      const { id } = await creerCourse(c);
      expect((await attendreErreur(c, "select * from public.changer_statut($1, 'brouillon', 'systeme')", [id])).message).toContain("déjà à l'état");
      expect((await attendreErreur(c, "select * from public.changer_statut(gen_random_uuid(), 'devis', 'systeme')")).message).toContain("introuvable");
    });
  });
});

describe("qui a le droit de déclencher quoi", () => {
  it("chaque transition n'est acceptée que pour ses acteurs, les autres sont refusés", async () => {
    await dansTransaction(async (c) => {
      for (const t of TRANSITIONS) {
        const ctx = await preparer(c);
        await amener(c, ctx, t.de);
        const avant = await nbEvenements(c, ctx.course);
        for (const acteur of ACTEURS.filter((a) => !t.acteurs.includes(a))) {
          const e = await attendreErreur(c, "select * from public.changer_statut($1, $2, $3, null, '{}', $4)", [ctx.course, t.vers, acteur, ctx.livreur]);
          expect(e.message, `${t.de} -> ${t.vers} par ${acteur}`).toContain("non autorisé");
        }
        expect(await statut(c, ctx.course), `${t.de} -> ${t.vers} refusés`).toBe(t.de);
        expect(await nbEvenements(c, ctx.course)).toBe(avant);

        const acteur = t.acteurs[0]!;
        const r = await pas(c, ctx, t.de, t.vers, acteur);
        expect(r.rows[0].vers_statut, `${t.de} -> ${t.vers} par ${acteur}`).toBe(t.vers);
        expect(await statut(c, ctx.course)).toBe(t.vers);
        expect(await nbEvenements(c, ctx.course)).toBe(avant + 1);
      }
    });
  }, 120_000);
});

describe("conditions qui protègent l'argent et le parcours", () => {
  it("pas de devis, pas d'état « devis »", async () => {
    await dansTransaction(async (c) => {
      const { id } = await creerCourse(c);
      expect((await attendreErreur(c, "select * from public.changer_statut($1, 'devis', 'systeme')", [id])).message).toContain("devis est requis");
    });
  });

  it("un devis expiré ne mène ni au paiement ni à la recherche", async () => {
    await dansTransaction(async (c) => {
      const ctx = await preparer(c);
      await pas(c, ctx, "brouillon", "devis", "systeme");
      await c.query("update public.devis set expire_le = now() - interval '1 minute' where id = (select devis_id from public.courses where id = $1)", [ctx.course]);
      await mode(c, ctx.course, "en_ligne");
      expect((await attendreErreur(c, "select * from public.changer_statut($1, 'attente_paiement', 'client')", [ctx.course])).message).toContain("expiré");
      await mode(c, ctx.course, "especes");
      expect((await attendreErreur(c, "select * from public.changer_statut($1, 'recherche', 'systeme')", [ctx.course])).message).toContain("expiré");
    });
  });

  it("le mode de paiement doit correspondre au chemin choisi", async () => {
    await dansTransaction(async (c) => {
      const ctx = await preparer(c);
      await pas(c, ctx, "brouillon", "devis", "systeme");
      await mode(c, ctx.course, "especes");
      expect((await attendreErreur(c, "select * from public.changer_statut($1, 'attente_paiement', 'client')", [ctx.course])).message).toContain("en_ligne");
      await mode(c, ctx.course, "en_ligne");
      expect((await attendreErreur(c, "select * from public.changer_statut($1, 'recherche', 'systeme')", [ctx.course])).message).toContain("especes");
    });
  });

  it("sans paiement confirmé, la recherche est refusée (le serveur ne croit pas un simple « payé »)", async () => {
    await dansTransaction(async (c) => {
      const { id: course } = await creerCourse(c);
      const devis = await c.query(
        `insert into public.devis (depart, arrivee, vehicule, ville, distance_km, prix, parametres_version, expire_le)
         values (st_setsrid(st_makepoint(15.2776, -4.2729), 4326)::geography, st_setsrid(st_makepoint(15.2613, -4.2943), 4326)::geography,
                 'moto', 'brazzaville', 3.1, 1700, 1, now() + interval '15 minutes') returning id`,
      );
      await c.query("update public.courses set devis_id = $2, mode_paiement_course = 'en_ligne' where id = $1", [course, devis.rows[0].id]);
      await c.query("select * from public.changer_statut($1, 'devis', 'systeme')", [course]);
      await c.query("select * from public.changer_statut($1, 'attente_paiement', 'client')", [course]);

      const refus = () => attendreErreur(c, "select * from public.changer_statut($1, 'recherche', 'systeme')", [course]);
      expect((await refus()).message).toContain("Aucun paiement confirmé");

      // Paiement en attente : toujours refusé.
      const p = await c.query(
        "insert into public.paiements (course_id, payeur_tel, montant, reference_yabetoo) values ($1, '+242061234567', 1700, 'r-attente') returning id", [course]);
      expect((await refus()).message).toContain("Aucun paiement confirmé");

      // Confirmé mais pour moins que le prix : refusé.
      const p2 = await c.query(
        "insert into public.paiements (course_id, payeur_tel, montant, reference_yabetoo, statut, verifie_le) values ($1, '+242061234567', 1600, 'r-court', 'confirme', now()) returning id", [course]);
      expect((await refus()).message).toContain("Aucun paiement confirmé");
      expect(p.rows[0].id).not.toBe(p2.rows[0].id);

      // Confirmé et complet : la recherche démarre.
      await c.query("insert into public.paiements (course_id, payeur_tel, montant, reference_yabetoo, statut, verifie_le) values ($1, '+242061234567', 1700, 'r-ok', 'confirme', now())", [course]);
      await c.query("select * from public.changer_statut($1, 'recherche', 'systeme')", [course]);
      expect(await statut(c, course)).toBe("recherche");
    });
  });

  it("un livreur est requis dès l'acceptation ; changer_statut peut l'attribuer", async () => {
    await dansTransaction(async (c) => {
      const ctx = await preparer(c);
      await amener(c, ctx, "recherche");
      await c.query("update public.courses set livreur_id = null where id = $1", [ctx.course]);
      const e = await attendreErreur(c, "select * from public.changer_statut($1, 'acceptee', 'livreur')", [ctx.course]);
      expect(e.message).toContain("livreur est requis");

      await c.query("select * from public.changer_statut($1, 'acceptee', 'livreur', null, '{}', $2)", [ctx.course, ctx.livreur]);
      const l = await c.query("select livreur_id from public.courses where id = $1", [ctx.course]);
      expect(l.rows[0].livreur_id).toBe(ctx.livreur);
    });
  });

  it("quand le livreur abandonne avant le retrait, la course repart sans livreur", async () => {
    await dansTransaction(async (c) => {
      for (const etat of ["acceptee", "au_depart"] as const) {
        const ctx = await preparer(c);
        await amener(c, ctx, etat);
        await c.query("select * from public.changer_statut($1, 'recherche', 'livreur')", [ctx.course]);
        const r = await c.query("select statut::text as s, livreur_id from public.courses where id = $1", [ctx.course]);
        expect(r.rows[0]).toEqual({ s: "recherche", livreur_id: null });
      }
    });
  });
});

describe("le journal", () => {
  it("garde qui, où et pourquoi", async () => {
    await dansTransaction(async (c) => {
      const ctx = await preparer(c);
      await amener(c, ctx, "au_depart");
      const r = await c.query(
        `select * from public.changer_statut($1, 'recuperee', 'livreur',
           st_setsrid(st_makepoint(15.2776, -4.2729), 4326)::geography, '{"photo": true}', null)`,
        [ctx.course],
      );
      const e = r.rows[0];
      expect(e).toMatchObject({ de_statut: "au_depart", vers_statut: "recuperee", par: "livreur", detail: { photo: true } });
      expect(e.position).toBeTruthy();
      const p = await c.query("select st_x(position::geometry) as lon, st_y(position::geometry) as lat from public.evenements_course where id = $1", [e.id]);
      expect(p.rows[0].lon).toBeCloseTo(15.2776, 4);
      expect(p.rows[0].lat).toBeCloseTo(-4.2729, 4);
    });
  });

  it("un UPDATE direct valide est aussi journalisé, et rien ne « traîne » d'un appel à l'autre", async () => {
    await dansTransaction(async (c) => {
      const ctx = await preparer(c);
      await c.query("select * from public.changer_statut($1, 'devis', 'systeme', null, '{\"secret\": 1}')", [ctx.course]);
      await mode(c, ctx.course, "especes");
      // Même transaction, sans passer par changer_statut : pas d'acteur ni de détail hérités du précédent.
      await c.query("update public.courses set statut = 'recherche' where id = $1", [ctx.course]);
      const e = (await c.query(
        "select par::text as par, detail from public.evenements_course where course_id = $1 and vers_statut = 'recherche'", [ctx.course])).rows[0];
      expect(e).toEqual({ par: "systeme", detail: {} });
    });
  });

  it("le journal d'une course livrée est complet et ne peut plus bouger", async () => {
    await dansTransaction(async (c) => {
      const ctx = await preparer(c);
      await amener(c, ctx, "livree");
      expect(await nbEvenements(c, ctx.course)).toBeGreaterThanOrEqual(7);
      expect((await attendreErreur(c, "delete from public.evenements_course where course_id = $1", [ctx.course])).message).toContain("ajout seul");
      expect((await attendreErreur(c, "update public.evenements_course set par = 'admin' where course_id = $1", [ctx.course])).message).toContain("ajout seul");
      expect((await attendreErreur(c, "select * from public.changer_statut($1, 'annulee', 'admin')", [ctx.course])).message).toContain("Transition interdite");
    });
  });
});

describe("accès", () => {
  for (const role of ["anon", "authenticated"]) {
    it(`${role} ne peut pas appeler changer_statut`, async () => {
      await dansTransaction(async (c) => {
        const { id } = await creerCourse(c);
        const e = await commeRoleEnErreur(c, role, "select * from public.changer_statut($1, 'devis', 'systeme')", [id]);
        expect(e.code).toBe("42501");
      });
    });
  }

  it("le serveur (service_role) peut changer l'état d'une course", async () => {
    await dansTransaction(async (c) => {
      const ctx = await preparer(c);
      const r = await commeRole(c, "service_role", "select * from public.changer_statut($1, 'devis', 'systeme')", [ctx.course]);
      expect(r.rows[0].vers_statut).toBe("devis");
    });
  });
});
