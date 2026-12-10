import pg from "pg";
import { describe, expect, it } from "vitest";
import { ecrituresLivraison } from "../../packages/coeur/src";
import { parametresArgentBase, poster } from "./acces-argent";
import { URL_BASE, attendreErreur, commeRole, commeRoleEnErreur, creerCourse, creerLivreur, creerPersonne, dansTransaction } from "./aide";

import { ARRIVEE, DEPART, LOIN, PEU_LOIN, PRES, courseEnRecherche, livreurActif, position } from "./aide-bot";

type J = Record<string, any>;
const appeler = async (c: pg.Client, sql: string, params: unknown[] = []): Promise<J> => (await c.query(sql, params)).rows[0].r as J;



const proposer = (c: pg.Client, course: string, livreur: string) =>
  appeler(c, "select public.creer_proposition($1, $2) as r", [course, livreur]);
const repondre = (c: pg.Client, livreur: string, reponse: "acceptee" | "refusee", proposition: string | null = null) =>
  appeler(c, "select public.livreur_repondre_proposition($1, $2, $3) as r", [livreur, reponse, proposition]);
const avancer = (c: pg.Client, livreur: string, vers: string, code: string | null = null) =>
  appeler(c, "select public.livreur_avancer_course($1, $2::public.statut_course, $3) as r", [livreur, vers, code]);
const statutCourse = async (c: pg.Client, course: string) =>
  (await c.query("select statut::text as s from public.courses where id = $1", [course])).rows[0].s as string;

/** Course acceptée par un livreur ; renvoie le code de remise donné au serveur. */
async function courseAcceptee(c: pg.Client) {
  const { course, expediteur } = await courseEnRecherche(c);
  const livreur = await livreurActif(c);
  await proposer(c, course, livreur);
  const r = await repondre(c, livreur, "acceptee");
  expect(r.code).toBe("acceptee");
  return { course, expediteur, livreur, code: r.code_remise as string };
}

describe("acceptation d'une course", () => {
  it("le livreur obtient la course : état, code de remise, disponibilité", async () => {
    await dansTransaction(async (c) => {
      const { course, expediteur } = await courseEnRecherche(c);
      const livreur = await livreurActif(c);
      expect(await proposer(c, course, livreur)).toMatchObject({ ok: true, delai_s: 60 });
      const r = await repondre(c, livreur, "acceptee");
      expect(r).toMatchObject({ ok: true, code: "acceptee", course_id: course, expediteur_id: expediteur });
      expect(r.code_remise).toMatch(/^\d{4}$/);
      expect(await statutCourse(c, course)).toBe("acceptee");
      const l = (await c.query("select disponibilite::text as d from public.livreurs where personne_id = $1", [livreur])).rows[0];
      expect(l.d).toBe("en_course");
      const k = (await c.query("select livreur_id, code_remise_hash from public.courses where id = $1", [course])).rows[0];
      expect(k.livreur_id).toBe(livreur);
      expect(k.code_remise_hash).not.toBe(r.code_remise); // jamais le code en clair
      expect(k.code_remise_hash).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  it("le journal garde « livreur » comme acteur de l'acceptation", async () => {
    await dansTransaction(async (c) => {
      const { course, livreur } = await courseAcceptee(c);
      const e = (await c.query("select par::text as p, detail from public.evenements_course where course_id = $1 and vers_statut = 'acceptee'", [course])).rows[0];
      expect(e.p).toBe("livreur");
      expect(e.detail.proposition).toBeTruthy();
      expect(livreur).toBeTruthy();
    });
  });

  it("deux livreurs : le second est refusé, la course n'a qu'un livreur", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      const a = await livreurActif(c);
      const b = await livreurActif(c);
      await proposer(c, course, a);
      await proposer(c, course, b);
      expect((await repondre(c, a, "acceptee")).code).toBe("acceptee");
      const second = await repondre(c, b, "acceptee");
      expect(second).toMatchObject({ ok: false, code: "deja_prise" });
      const k = (await c.query("select livreur_id from public.courses where id = $1", [course])).rows[0];
      expect(k.livreur_id).toBe(a);
      // Le second livreur reste disponible pour une autre course.
      const l = (await c.query("select disponibilite::text as d from public.livreurs where personne_id = $1", [b])).rows[0];
      expect(l.d).toBe("disponible");
    });
  });

  it("un refus laisse la course en recherche, et la course n'est jamais reproposée à ce livreur", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      const l = await livreurActif(c);
      await proposer(c, course, l);
      expect(await repondre(c, l, "refusee")).toMatchObject({ ok: true, code: "refusee" });
      expect(await statutCourse(c, course)).toBe("recherche");
      expect(await proposer(c, course, l)).toMatchObject({ ok: false, code: "deja_proposee" });
      expect(await repondre(c, l, "acceptee")).toMatchObject({ ok: false, code: "deja_repondu" });
    });
  });

  it("après 60 s, la proposition a expiré", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      const l = await livreurActif(c);
      await proposer(c, course, l);
      await c.query("update public.propositions set envoyee_le = now() - interval '61 seconds' where course_id = $1", [course]);
      expect(await repondre(c, l, "acceptee")).toMatchObject({ ok: false, code: "expiree" });
      expect(await statutCourse(c, course)).toBe("recherche");
    });
  });

  it("59 s : encore valable", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      const l = await livreurActif(c);
      await proposer(c, course, l);
      await c.query("update public.propositions set envoyee_le = now() - interval '59 seconds' where course_id = $1", [course]);
      expect((await repondre(c, l, "acceptee")).code).toBe("acceptee");
    });
  });

  it("refuse un livreur hors ligne, suspendu ou pas encore validé", async () => {
    await dansTransaction(async (c) => {
      for (const [statut, dispo] of [["nouveau", "hors_ligne"], ["suspendu", "disponible"], ["en_attente", "disponible"], ["exclu", "disponible"]] as const) {
        const { course } = await courseEnRecherche(c);
        const l = await livreurActif(c);
        await c.query("update public.livreurs set statut = $2, disponibilite = $3 where personne_id = $1", [l, statut, dispo]);
        await proposer(c, course, l);
        expect(await repondre(c, l, "acceptee"), `${statut}/${dispo}`).toMatchObject({ ok: false, code: "indisponible" });
        expect(await statutCourse(c, course)).toBe("recherche");
      }
    });
  });

  it("refuse une réponse inconnue, une proposition inexistante, une course déjà annulée", async () => {
    await dansTransaction(async (c) => {
      const l = await livreurActif(c);
      expect(await repondre(c, l, "acceptee")).toMatchObject({ code: "proposition_inconnue" });
      await expect(repondre(c, l, "peut-etre" as any)).resolves.toMatchObject({ code: "reponse_inconnue" });
      const { course } = await courseEnRecherche(c);
      await proposer(c, course, l);
      await c.query("select public.changer_statut($1, 'annulee', 'client')", [course]);
      expect(await repondre(c, l, "acceptee")).toMatchObject({ ok: false, code: "deja_prise" });
      expect(await proposer(c, course, await livreurActif(c))).toMatchObject({ ok: false, code: "course_non_ouverte" });
    });
  });

  it("le livreur disponible reçoit un « en_course » : il ne peut plus accepter une seconde course", async () => {
    await dansTransaction(async (c) => {
      const l = await livreurActif(c);
      const un = await courseEnRecherche(c);
      const deux = await courseEnRecherche(c);
      await proposer(c, un.course, l);
      await proposer(c, deux.course, l);
      const r1 = await repondre(c, l, "acceptee");
      expect(r1.code).toBe("acceptee");
      const r2 = await repondre(c, l, "acceptee");
      expect(r2).toMatchObject({ ok: false, code: "indisponible" });
    });
  });
});

describe("deux livreurs acceptent exactement en même temps (vraies connexions, vraies transactions)", () => {
  const local = /127\.0\.0\.1|localhost/.test(URL_BASE);

  it.skipIf(!local)("un seul obtient la course, sur 10 courses simultanées", async () => {
    const admin = new pg.Client({ connectionString: URL_BASE });
    const a = new pg.Client({ connectionString: URL_BASE });
    const b = new pg.Client({ connectionString: URL_BASE });
    await Promise.all([admin.connect(), a.connect(), b.connect()]);
    const courses: string[] = [];
    const livreurs: string[] = [];
    const personnes: string[] = [];
    try {
      const ids = async (q: string, p: unknown[] = []) => (await admin.query(q, p)).rows[0].id as string;
      const mkLivreur = async () => {
        const tel = `+242${String(500_000_000 + Math.floor(Math.random() * 99_999_999))}`;
        const p = await ids("insert into public.personnes (telephone, roles) values ($1, '{livreur}') returning id", [tel]);
        personnes.push(p);
        await admin.query("insert into public.livreurs (personne_id, statut, disponibilite) values ($1, 'nouveau', 'disponible')", [p]);
        livreurs.push(p);
        return p;
      };
      const l1 = await mkLivreur();
      const l2 = await mkLivreur();
      const issues: string[][] = [];

      for (let i = 0; i < 10; i++) {
        const exp = await ids("insert into public.personnes (telephone) values ($1) returning id", [`+242${String(400_000_000 + Math.floor(Math.random() * 99_999_999))}`]);
        personnes.push(exp);
        const course = await ids("insert into public.courses (expediteur_id, canal_origine) values ($1, 'whatsapp') returning id", [exp]);
        courses.push(course);
        const devis = await ids(
          `insert into public.devis (depart, arrivee, vehicule, ville, distance_km, prix, parametres_version, expire_le)
           values (st_setsrid(st_makepoint(15.2776, -4.2729), 4326)::geography, st_setsrid(st_makepoint(15.2613, -4.2943), 4326)::geography,
                   'moto', 'brazzaville', 3.1, 1700, 1, now() + interval '15 minutes') returning id`,
        );
        await admin.query("update public.courses set devis_id = $2, mode_paiement_course = 'especes' where id = $1", [course, devis]);
        await admin.query("select public.changer_statut($1, 'devis', 'systeme')", [course]);
        await admin.query("select public.changer_statut($1, 'recherche', 'systeme')", [course]);
        await admin.query("update public.livreurs set disponibilite = 'disponible' where personne_id = any($1)", [[l1, l2]]);
        await admin.query("insert into public.propositions (course_id, livreur_id) values ($1, $2), ($1, $3)", [course, l1, l2]);

        const [ra, rb] = await Promise.all([
          a.query("select public.livreur_repondre_proposition($1, 'acceptee', null) as r", [l1]),
          b.query("select public.livreur_repondre_proposition($1, 'acceptee', null) as r", [l2]),
        ]);
        issues.push([ra.rows[0].r.code, rb.rows[0].r.code].sort());
        const k = (await admin.query("select livreur_id, statut::text as s from public.courses where id = $1", [course])).rows[0];
        expect(k.s).toBe("acceptee");
        expect([l1, l2]).toContain(k.livreur_id);
        const nb = (await admin.query("select count(*)::int as n from public.propositions where course_id = $1 and reponse = 'acceptee'", [course])).rows[0].n;
        expect(nb).toBe(1);
      }
      // À chaque tour : exactement une acceptation, et pour l'autre « déjà prise ».
      for (const issue of issues) expect(issue).toEqual(["acceptee", "deja_prise"]);
    } finally {
      // Nettoyage des données d'essai (la base locale seulement). Les tables en ajout seul exigent de suspendre leurs déclencheurs.
      try {
        await admin.query("begin");
        await admin.query("alter table public.evenements_course disable trigger user");
        await admin.query("delete from public.evenements_course where course_id = any($1)", [courses]);
        await admin.query("alter table public.evenements_course enable trigger user");
        await admin.query("delete from public.propositions where course_id = any($1)", [courses]);
        await admin.query("delete from public.courses where id = any($1)", [courses]);
        await admin.query("delete from public.devis where id not in (select devis_id from public.courses where devis_id is not null) and prix = 1700 and parametres_version = 1 and cree_le > now() - interval '5 minutes'");
        await admin.query("delete from public.livreurs where personne_id = any($1)", [livreurs]);
        await admin.query("delete from public.personnes where id = any($1)", [personnes]);
        await admin.query("commit");
      } catch (e) {
        await admin.query("rollback").catch(() => undefined);
        throw e;
      }
      await Promise.all([admin.end(), a.end(), b.end()]);
    }
  }, 60_000);
});

describe("étapes de la course (GPS et code de remise)", () => {
  it("parcours complet : départ, retrait, destination, remise avec le bon code", async () => {
    await dansTransaction(async (c) => {
      const { course, livreur, code } = await courseAcceptee(c);
      expect(await avancer(c, livreur, "au_depart")).toMatchObject({ ok: true, code: "au_depart" });
      expect(await avancer(c, livreur, "recuperee")).toMatchObject({ ok: true });
      await position(c, livreur, PRES(ARRIVEE));
      expect(await avancer(c, livreur, "a_destination")).toMatchObject({ ok: true });
      const fin = await avancer(c, livreur, "livree", code);
      expect(fin).toMatchObject({ ok: true, code: "livree" });
      expect(fin.a_verifier).toBeUndefined();
      expect(await statutCourse(c, course)).toBe("livree");
      const l = (await c.query("select disponibilite::text as d from public.livreurs where personne_id = $1", [livreur])).rows[0];
      expect(l.d).toBe("disponible");
      // Toutes les lignes d'une même transaction ont la même heure : on compare l'ensemble, pas l'ordre.
      const j = (await c.query("select vers_statut::text as v, par::text as p from public.evenements_course where course_id = $1", [course])).rows;
      expect(j.map((x) => x.v).sort()).toEqual(["brouillon", "devis", "recherche", "acceptee", "au_depart", "recuperee", "a_destination", "livree"].sort());
      expect(j.find((x) => x.v === "livree")!.p).toBe("livreur");
    });
  });

  it("« Arrivé au départ » est refusé à 2 km, avec la distance", async () => {
    await dansTransaction(async (c) => {
      const { livreur, course } = await courseAcceptee(c);
      await position(c, livreur, LOIN(DEPART));
      const r = await avancer(c, livreur, "au_depart");
      expect(r).toMatchObject({ ok: false, code: "trop_loin", rayon_m: 150 });
      expect(r.distance_m).toBeGreaterThan(2000);
      expect(await statutCourse(c, course)).toBe("acceptee");
    });
  });

  it("« Arrivé à destination » est refusé loin de l'arrivée", async () => {
    await dansTransaction(async (c) => {
      const { livreur } = await courseAcceptee(c);
      await avancer(c, livreur, "au_depart");
      await avancer(c, livreur, "recuperee");
      await position(c, livreur, PEU_LOIN(ARRIVEE));
      expect(await avancer(c, livreur, "a_destination")).toMatchObject({ ok: false, code: "trop_loin" });
    });
  });

  it("une position trop ancienne (plus de 5 min) ne vaut rien", async () => {
    await dansTransaction(async (c) => {
      const { livreur } = await courseAcceptee(c);
      await c.query("delete from public.positions where livreur_id = $1", [livreur]);
      await position(c, livreur, PRES(DEPART), 6);
      expect(await avancer(c, livreur, "au_depart")).toMatchObject({ ok: false, code: "position_requise" });
    });
  });

  it("on ne saute pas d'étape", async () => {
    await dansTransaction(async (c) => {
      const { livreur } = await courseAcceptee(c);
      expect(await avancer(c, livreur, "recuperee")).toMatchObject({ ok: false, code: "etape_impossible", statut: "acceptee" });
      expect(await avancer(c, livreur, "livree", "1234")).toMatchObject({ ok: false, code: "etape_impossible" });
    });
  });

  it("un autre livreur ne peut pas avancer la course", async () => {
    await dansTransaction(async (c) => {
      await courseAcceptee(c);
      const autre = await livreurActif(c);
      expect(await avancer(c, autre, "au_depart")).toMatchObject({ ok: false, code: "aucune_course" });
    });
  });

  async function jusquaLaRemise(c: pg.Client) {
    const ctx = await courseAcceptee(c);
    await avancer(c, ctx.livreur, "au_depart");
    await avancer(c, ctx.livreur, "recuperee");
    await position(c, ctx.livreur, PRES(ARRIVEE));
    await avancer(c, ctx.livreur, "a_destination");
    return ctx;
  }

  it("un faux code est refusé et la course reste à destination", async () => {
    await dansTransaction(async (c) => {
      const { livreur, course, code } = await jusquaLaRemise(c);
      const faux = code === "0000" ? "1111" : "0000";
      expect(await avancer(c, livreur, "livree", faux)).toMatchObject({ ok: false, code: "code_faux", erreurs: 1, max: 3 });
      expect(await avancer(c, livreur, "livree", null)).toMatchObject({ ok: false, code: "code_faux", erreurs: 2 });
      expect(await statutCourse(c, course)).toBe("a_destination");
    });
  });

  it("trois faux codes de suite bloquent la remise, même avec le bon code", async () => {
    await dansTransaction(async (c) => {
      const { livreur, course, code } = await jusquaLaRemise(c);
      const faux = code === "0000" ? "1111" : "0000";
      for (let i = 0; i < 3; i++) await avancer(c, livreur, "livree", faux);
      expect(await avancer(c, livreur, "livree", code)).toMatchObject({ ok: false, code: "code_bloque", minutes: 10 });
      expect(await statutCourse(c, course)).toBe("a_destination");
      // Dix minutes plus tard, le bon code passe.
      await c.query("update public.bot_tentatives_code set cree_le = cree_le - interval '11 minutes' where course_id = $1", [course]);
      expect(await avancer(c, livreur, "livree", code)).toMatchObject({ ok: true });
    });
  });

  it("deux faux codes puis le bon : la remise passe", async () => {
    await dansTransaction(async (c) => {
      const { livreur, code } = await jusquaLaRemise(c);
      const faux = code === "0000" ? "1111" : "0000";
      await avancer(c, livreur, "livree", faux);
      await avancer(c, livreur, "livree", faux);
      expect(await avancer(c, livreur, "livree", code)).toMatchObject({ ok: true });
    });
  });

  it("une remise à plus de 300 m de l'adresse est marquée « à vérifier »", async () => {
    await dansTransaction(async (c) => {
      const { livreur, course, code } = await jusquaLaRemise(c);
      await position(c, livreur, PEU_LOIN(ARRIVEE));
      const r = await avancer(c, livreur, "livree", code);
      expect(r).toMatchObject({ ok: true, a_verifier: true });
      const e = (await c.query("select detail from public.evenements_course where course_id = $1 and vers_statut = 'livree'", [course])).rows[0];
      expect(e.detail.a_verifier).toBe(true);
    });
  });

  it("le code d'une course ne vaut pas pour une autre", async () => {
    await dansTransaction(async (c) => {
      const a = await jusquaLaRemise(c);
      const b = await jusquaLaRemise(c);
      if (a.code === b.code) return; // collision possible (1 chance sur 10 000) : rien à prouver
      expect(await avancer(c, b.livreur, "livree", a.code)).toMatchObject({ ok: false, code: "code_faux" });
    });
  });

  it("un problème ouvre un ticket de niveau 2 lié à la course", async () => {
    await dansTransaction(async (c) => {
      const { livreur, course } = await courseAcceptee(c);
      const r = await appeler(c, "select public.livreur_signaler_probleme($1, 'Pneu crevé') as r", [livreur]);
      expect(r).toMatchObject({ ok: true, course_id: course });
      const t = (await c.query("select niveau, resume, course_id from public.tickets where personne_id = $1", [livreur])).rows[0];
      expect(t).toMatchObject({ niveau: 2, resume: "Pneu crevé", course_id: course });
    });
  });
});

describe("disponibilité et position", () => {
  const dispo = async (c: pg.Client, l: string) =>
    (await c.query("select disponibilite::text as d from public.livreurs where personne_id = $1", [l])).rows[0].d as string;

  it("« Je travaille » exige un livreur validé et une position récente", async () => {
    await dansTransaction(async (c) => {
      const l = await creerLivreur(c);
      const t = (id: string) => appeler(c, "select public.livreur_travaille($1) as r", [id]);
      expect(await t(l)).toMatchObject({ ok: false, code: "non_actif", statut: "en_attente" });
      await c.query("update public.livreurs set statut = 'nouveau' where personne_id = $1", [l]);
      expect(await t(l)).toMatchObject({ ok: false, code: "position_requise" });
      await position(c, l, DEPART, 6);
      expect(await t(l)).toMatchObject({ ok: false, code: "position_requise" });
      await position(c, l, DEPART, 1);
      expect(await t(l)).toMatchObject({ ok: true, code: "disponible" });
      expect(await dispo(c, l)).toBe("disponible");
      expect(await t(await creerPersonne(c))).toMatchObject({ code: "livreur_inconnu" });
    });
  });

  it("« J'arrête » met hors ligne, sauf pendant une course", async () => {
    await dansTransaction(async (c) => {
      const l = await livreurActif(c);
      const stop = () => appeler(c, "select public.livreur_arrete($1) as r", [l]);
      await c.query("update public.livreurs set disponibilite = 'en_course' where personne_id = $1", [l]);
      expect(await stop()).toMatchObject({ ok: false, code: "en_course" });
      await c.query("update public.livreurs set disponibilite = 'disponible' where personne_id = $1", [l]);
      expect(await stop()).toMatchObject({ ok: true, code: "hors_ligne" });
      expect(await dispo(c, l)).toBe("hors_ligne");
    });
  });

  it("sans position depuis 15 min, un livreur disponible passe hors ligne ; les autres restent", async () => {
    await dansTransaction(async (c) => {
      const recent = await livreurActif(c);
      const ancien = await livreurActif(c);
      const enCourse = await livreurActif(c);
      await c.query("delete from public.positions where livreur_id = any($1)", [[ancien, enCourse]]);
      await position(c, ancien, DEPART, 16);
      await position(c, enCourse, DEPART, 60);
      await c.query("update public.livreurs set disponibilite = 'en_course' where personne_id = $1", [enCourse]);
      const n = (await c.query("select public.mettre_hors_ligne_inactifs() as n")).rows[0].n;
      expect(n).toBeGreaterThanOrEqual(1);
      expect(await dispo(c, ancien)).toBe("hors_ligne");
      expect(await dispo(c, recent)).toBe("disponible");
      expect(await dispo(c, enCourse)).toBe("en_course");
    });
  });

  it("14 minutes : encore disponible", async () => {
    await dansTransaction(async (c) => {
      const l = await livreurActif(c);
      await c.query("delete from public.positions where livreur_id = $1", [l]);
      await position(c, l, DEPART, 14);
      await c.query("select public.mettre_hors_ligne_inactifs()");
      expect(await dispo(c, l)).toBe("disponible");
    });
  });

  it("enregistre une position et refuse des coordonnées impossibles ou un inconnu", async () => {
    await dansTransaction(async (c) => {
      const l = await creerLivreur(c);
      const enr = (id: string, lon: number, lat: number) => appeler(c, "select public.livreur_enregistrer_position($1, $2, $3, 12) as r", [id, lon, lat]);
      expect(await enr(l, 15.28, -4.27)).toMatchObject({ ok: true });
      expect(await enr(l, 15.28, -94.27)).toMatchObject({ ok: false, code: "coordonnees_invalides" });
      expect(await enr(l, 195.28, -4.27)).toMatchObject({ ok: false, code: "coordonnees_invalides" });
      expect(await enr(await creerPersonne(c), 15.28, -4.27)).toMatchObject({ ok: false, code: "livreur_inconnu" });
      const n = (await c.query("select count(*)::int as n from public.positions where livreur_id = $1", [l])).rows[0].n;
      expect(n).toBe(1);
    });
  });
});

describe("inscription d'un livreur", () => {
  const naissance = (age: number) => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - age);
    d.setDate(d.getDate() - 2); // deux jours de marge : l'anniversaire est passé
    return d.toISOString().slice(0, 10);
  };
  const creer = (c: pg.Client, p: string, age = 25) =>
    appeler(c, "select public.inscription_creer_livreur($1, '+242061234567', $2, 'Jean') as r", [p, naissance(age)]);

  async function dossierComplet(c: pg.Client, p: string) {
    for (const t of ["piece_recto", "piece_verso", "permis", "carte_grise", "selfie_moto", "plaque"]) {
      await appeler(c, "select public.inscription_ajouter_document($1, $2, $3) as r", [p, t, `telegram:${t}`]);
    }
    await appeler(c, "select public.inscription_formation_reussie($1) as r", [p]);
    await appeler(c, "select public.inscription_consentement($1, 'charte', 'v1') as r", [p]);
  }

  async function admin(c: pg.Client, telegram = true): Promise<string> {
    const id = await creerPersonne(c, ["admin"]);
    if (telegram) await c.query("update public.personnes set telegram_id = $2 where id = $1", [id, 9_900_000_000 + Math.floor(Math.random() * 1_000_000)]);
    return id;
  }

  it("18 ans minimum", async () => {
    await dansTransaction(async (c) => {
      expect(await creer(c, await creerPersonne(c), 17)).toMatchObject({ ok: false, code: "trop_jeune" });
      const p = await creerPersonne(c);
      expect(await creer(c, p, 18)).toMatchObject({ ok: true });
      const l = (await c.query("select statut::text as s, momo from public.livreurs where personne_id = $1", [p])).rows[0];
      expect(l).toMatchObject({ s: "en_attente", momo: "+242061234567" });
      const r = (await c.query("select roles, nom from public.personnes where id = $1", [p])).rows[0];
      expect(r.roles).toContain("livreur");
      expect(r.nom).toBe("Jean");
      expect(await creer(c, p)).toMatchObject({ ok: false, code: "deja_inscrit" });
    });
  });

  it("un nouveau document remplace l'ancien non validé", async () => {
    await dansTransaction(async (c) => {
      const p = await creerPersonne(c);
      await creer(c, p);
      await appeler(c, "select public.inscription_ajouter_document($1, 'permis', 'telegram:a') as r", [p]);
      await appeler(c, "select public.inscription_ajouter_document($1, 'permis', 'telegram:b') as r", [p]);
      const d = (await c.query("select fichier from public.documents_livreur where livreur_id = $1 and type = 'permis'", [p])).rows;
      expect(d).toEqual([{ fichier: "telegram:b" }]);
      expect(await appeler(c, "select public.inscription_ajouter_document($1, 'permis', 'x') as r", [await creerPersonne(c)])).toMatchObject({ code: "livreur_inconnu" });
    });
  });

  it("dit ce qui manque au dossier", async () => {
    await dansTransaction(async (c) => {
      const p = await creerPersonne(c);
      await creer(c, p);
      let m = await appeler(c, "select public.inscription_manque($1) as r", [p]);
      expect(m.documents).toHaveLength(6);
      expect(m).toMatchObject({ formation: true, charte: true });
      await dossierComplet(c, p);
      m = await appeler(c, "select public.inscription_manque($1) as r", [p]);
      expect(m).toEqual({ documents: [], formation: false, charte: false });
    });
  });

  it("l'administrateur valide un dossier complet : statut « nouveau », activé", async () => {
    await dansTransaction(async (c) => {
      const p = await creerPersonne(c);
      await creer(c, p);
      await dossierComplet(c, p);
      const a = await admin(c);
      expect(await appeler(c, "select public.inscription_decider($1, $2, 'valider') as r", [p, a])).toMatchObject({ ok: true, code: "valide" });
      const l = (await c.query("select statut::text as s, active_le from public.livreurs where personne_id = $1", [p])).rows[0];
      expect(l.s).toBe("nouveau");
      expect(l.active_le).not.toBeNull();
      const docs = (await c.query("select count(*)::int as n from public.documents_livreur where livreur_id = $1 and valide_le is not null", [p])).rows[0].n;
      expect(docs).toBe(6);
      expect(await appeler(c, "select public.inscription_decider($1, $2, 'valider') as r", [p, a])).toMatchObject({ ok: false, code: "deja_decide" });
    });
  });

  it("un dossier incomplet ne peut pas être validé", async () => {
    await dansTransaction(async (c) => {
      const p = await creerPersonne(c);
      await creer(c, p);
      await appeler(c, "select public.inscription_ajouter_document($1, 'permis', 'x') as r", [p]);
      const r = await appeler(c, "select public.inscription_decider($1, $2, 'valider') as r", [p, await admin(c)]);
      expect(r).toMatchObject({ ok: false, code: "dossier_incomplet" });
      expect(r.manque.documents).toHaveLength(5);
      const s = (await c.query("select statut::text as s from public.livreurs where personne_id = $1", [p])).rows[0].s;
      expect(s).toBe("en_attente");
    });
  });

  it("seul un administrateur au compte Telegram lié peut décider", async () => {
    await dansTransaction(async (c) => {
      const p = await creerPersonne(c);
      await creer(c, p);
      await dossierComplet(c, p);
      const decider = (qui: string) => appeler(c, "select public.inscription_decider($1, $2, 'valider') as r", [p, qui]);
      expect(await decider(await creerPersonne(c))).toMatchObject({ code: "non_autorise" });
      expect(await decider(await creerPersonne(c, ["livreur"]))).toMatchObject({ code: "non_autorise" });
      expect(await decider(await admin(c, false))).toMatchObject({ code: "non_autorise" });
      expect(await decider(p)).toMatchObject({ code: "non_autorise" }); // se valider soi-même
      const s = (await c.query("select statut::text as s from public.livreurs where personne_id = $1", [p])).rows[0].s;
      expect(s).toBe("en_attente");
    });
  });

  it("un refus exclut le livreur et garde une trace avec l'auteur", async () => {
    await dansTransaction(async (c) => {
      const p = await creerPersonne(c);
      await creer(c, p);
      const a = await admin(c);
      expect(await appeler(c, "select public.inscription_decider($1, $2, 'refuser', 'pièce illisible') as r", [p, a])).toMatchObject({ ok: true, code: "refuse" });
      const s = (await c.query("select statut::text as s from public.livreurs where personne_id = $1", [p])).rows[0].s;
      expect(s).toBe("exclu");
      const i = (await c.query("select motif, decide_par from public.incidents where personne_id = $1", [p])).rows[0];
      expect(i).toEqual({ motif: "pièce illisible", decide_par: a });
      expect(await appeler(c, "select public.inscription_decider($1, $2, 'peut-etre') as r", [p, a])).toMatchObject({ ok: false });
    });
  });

  it("la charte acceptée garde la version, et la rejouer ne double rien", async () => {
    await dansTransaction(async (c) => {
      const p = await creerPersonne(c);
      await appeler(c, "select public.inscription_consentement($1, 'charte', 'v1') as r", [p]);
      await c.query("select public.inscription_consentement($1, 'charte', 'v1')", [p]);
      const n = (await c.query("select count(*)::int as n, min(canal::text) as canal from public.consentements where personne_id = $1", [p])).rows[0];
      expect(n).toEqual({ n: 1, canal: "telegram" });
    });
  });

  it("le parrain doit être confirmé ou premium", async () => {
    await dansTransaction(async (c) => {
      const filleul = await creerPersonne(c);
      await creer(c, filleul);
      const nouveau = await livreurActif(c, "nouveau");
      const confirme = await livreurActif(c, "confirme");
      const conf = (p: string) => appeler(c, "select public.inscription_confirmer_parrain($1, $2) as r", [p, filleul]);
      expect(await conf(nouveau)).toMatchObject({ ok: false, code: "parrain_non_eligible" });
      expect(await conf(confirme)).toMatchObject({ ok: true });
      const l = (await c.query("select parrain_id from public.livreurs where personne_id = $1", [filleul])).rows[0];
      expect(l.parrain_id).toBe(confirme);
      expect(await conf(await livreurActif(c, "premium"))).toMatchObject({ ok: false }); // déjà parrainé : jamais écrasé
    });
  });
});

describe("menu du livreur", () => {
  it("gains du jour, solde, caution et espèces dues, calculés dans le grand livre", async () => {
    await dansTransaction(async (c) => {
      const p = await parametresArgentBase(c);
      const l = await livreurActif(c);
      const { course } = await courseEnRecherche(c);
      await poster(c, ecrituresLivraison({ courseId: course, livreurId: l, prixAffiche: 3300, taux: 0.15, collecteCourse: "en_ligne" }, p));
      const m = await appeler(c, "select public.bot_menu_info($1) as r", [l]);
      expect(m).toMatchObject({ ok: true, solde: 2805, caution: 2805, especes_dues: 0, gains_du_jour: 2805, statut: "nouveau", disponibilite: "disponible" });
      expect(Number(m.score)).toBe(70);

      const { course: c2 } = await courseEnRecherche(c);
      await poster(c, ecrituresLivraison({ courseId: c2, livreurId: l, prixAffiche: 3300, taux: 0.15, collecteCourse: "especes" }, p));
      const m2 = await appeler(c, "select public.bot_menu_info($1) as r", [l]);
      expect(m2).toMatchObject({ solde: 2310, caution: 2310, especes_dues: 0, gains_du_jour: 2805 + 2805 });

      const dette = await livreurActif(c);
      const { course: c3 } = await courseEnRecherche(c);
      await poster(c, ecrituresLivraison({ courseId: c3, livreurId: dette, prixAffiche: 3300, taux: 0.15, collecteCourse: "especes" }, p));
      expect(await appeler(c, "select public.bot_menu_info($1) as r", [dette])).toMatchObject({ solde: -495, caution: 0, especes_dues: 495 });
    });
  });

  it("la caution est plafonnée à 20 000", async () => {
    await dansTransaction(async (c) => {
      const p = await parametresArgentBase(c);
      const l = await livreurActif(c);
      for (let i = 0; i < 9; i++) {
        const { course } = await courseEnRecherche(c);
        await poster(c, ecrituresLivraison({ courseId: course, livreurId: l, prixAffiche: 3300, taux: 0.15, collecteCourse: "en_ligne" }, p));
      }
      expect(await appeler(c, "select public.bot_menu_info($1) as r", [l])).toMatchObject({ solde: 9 * 2805, caution: 20000 });
    });
  });

  it("un inconnu n'a pas de menu", async () => {
    await dansTransaction(async (c) => {
      expect(await appeler(c, "select public.bot_menu_info($1) as r", [await creerPersonne(c)])).toMatchObject({ ok: false });
    });
  });
});

describe("état de conversation du bot", () => {
  it("écrit, lit, remplace, expire et efface", async () => {
    await dansTransaction(async (c) => {
      const tg = 9_800_000_000 + Math.floor(Math.random() * 1_000_000);
      expect(await appeler(c, "select public.bot_etat_lire($1) as r", [tg])).toBeNull();
      await c.query("select public.bot_etat_ecrire($1, 'inscription', '{\"etape\":\"docs\"}', null)", [tg]);
      expect(await appeler(c, "select public.bot_etat_lire($1) as r", [tg])).toEqual({ nom: "inscription", donnees: { etape: "docs" } });
      await c.query("select public.bot_etat_ecrire($1, 'saisie_code', '{\"course\":\"x\"}', 600)", [tg]);
      expect(await appeler(c, "select public.bot_etat_lire($1) as r", [tg])).toMatchObject({ nom: "saisie_code" });
      await c.query("update public.bot_etats set expire_le = now() - interval '1 second' where telegram_id = $1", [tg]);
      expect(await appeler(c, "select public.bot_etat_lire($1) as r", [tg])).toBeNull();
      await c.query("select public.bot_etat_effacer($1)", [tg]);
      expect((await c.query("select count(*)::int as n from public.bot_etats where telegram_id = $1", [tg])).rows[0].n).toBe(0);
    });
  });
});

describe("sécurité du bot livreur", () => {
  const appels = [
    "select public.bot_etat_lire(1)",
    "select public.inscription_decider(gen_random_uuid(), gen_random_uuid(), 'valider')",
    "select public.livreur_repondre_proposition(gen_random_uuid(), 'acceptee', null)",
    "select public.livreur_avancer_course(gen_random_uuid(), 'au_depart', null)",
    "select public.livreur_travaille(gen_random_uuid())",
    "select public.creer_proposition(gen_random_uuid(), gen_random_uuid())",
    "select public.empreinte_code(gen_random_uuid(), '1234')",
    "select public.mettre_hors_ligne_inactifs()",
    "select public.bot_menu_info(gen_random_uuid())",
  ];

  it("visiteurs anonymes et connectés : aucune fonction, aucune lecture", async () => {
    await dansTransaction(async (c) => {
      for (const role of ["anon", "authenticated"]) {
        for (const sql of appels) await commeRoleEnErreur(c, role, sql);
        await commeRoleEnErreur(c, role, "select * from public.bot_etats");
        await commeRoleEnErreur(c, role, "select * from public.bot_tentatives_code");
      }
    });
  });

  it("le serveur peut les appeler", async () => {
    await dansTransaction(async (c) => {
      for (const sql of appels) await commeRole(c, "service_role", sql);
    });
  });

  it("une acceptation ne passe pas en modifiant directement la course", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      const l = await livreurActif(c);
      // Le contrôle des états s'applique même à une écriture directe : « acteur » par défaut = système, non autorisé pour livreur seul.
      await c.query("update public.courses set livreur_id = $2 where id = $1", [course, l]);
      await attendreErreur(c, "update public.courses set statut = 'au_depart' where id = $1", [course]);
      expect(await statutCourse(c, course)).toBe("recherche");
    });
  });
});
