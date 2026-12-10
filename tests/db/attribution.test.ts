import pg from "pg";
import { describe, expect, it } from "vitest";
import { creerAttribution, creerBotLivreur } from "../../packages/coeur/src";
import { URL_BASE, creerPersonne, dansTransaction } from "./aide";
import { DEPART, courseEnRecherche, livreurActif, position } from "./aide-bot";
import { monter } from "./harnais-bot";

const ligne = async (c: pg.Client, sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows[0];
const appeler = async (c: pg.Client, sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows[0].r as Record<string, any>;
const telephoneDe = async (c: pg.Client, id: string): Promise<string> => (await ligne(c, "select telephone::text as t from public.personnes where id = $1", [id])).t;
const lierTelegram = (c: pg.Client, id: string, tg: number) => c.query("update public.personnes set telegram_id = $2 where id = $1", [id, tg]);
const statutCourse = async (c: pg.Client, course: string) => (await ligne(c, "select statut::text as s from public.courses where id = $1", [course])).s as string;

/** Un point à `km` kilomètres au nord du départ (1° de latitude ≈ 111,2 km). */
const aKm = (km: number) => ({ lon: DEPART.lon, lat: DEPART.lat + km / 111.2 });

let tgSuivant = 6000;
/** Livreur validé et disponible, à `km` du départ, avec son score et un compte Telegram lié (sauf `sansTelegram`). */
async function livreurA(c: pg.Client, km: number, o: { score?: number; statut?: string; sansTelegram?: boolean; ancien?: boolean } = {}) {
  const id = await livreurActif(c, o.statut ?? "confirme");
  await position(c, id, aKm(km));
  await c.query("update public.livreurs set score = $2 where personne_id = $1", [id, o.score ?? 70]);
  if (o.ancien) await c.query("update public.livreurs set active_le = now() - interval '100 days' where personne_id = $1", [id]);
  const tg = o.sansTelegram ? null : (tgSuivant += 1);
  if (tg !== null) await lierTelegram(c, id, tg);
  return { id, tg: tg as number };
}

async function creerAdmin(c: pg.Client, tg = 9001) {
  const id = await creerPersonne(c, ["admin"]);
  await lierTelegram(c, id, tg);
  return { id, tg };
}

/** Course livrée de bout en bout par ce livreur (journal complet), avec une note et une heure estimée facultatives. */
async function courseLivree(c: pg.Client, livreur: string, o: { note?: number; heure?: string } = {}) {
  const { course, expediteur } = await courseEnRecherche(c);
  await c.query("select public.changer_statut($1, 'acceptee', 'livreur', null, '{}', $2)", [course, livreur]);
  for (const s of ["au_depart", "recuperee", "a_destination", "livree"]) {
    await c.query("select public.changer_statut($1, $2::public.statut_course, 'livreur')", [course, s]);
  }
  if (o.note) await c.query("insert into public.notes (course_id, de, pour, valeur) values ($1, $2, $3, $4)", [course, expediteur, livreur, o.note]);
  if (o.heure) await c.query("update public.courses set heure_estimee = $2 where id = $1", [course, o.heure]);
  return course;
}

// ------------------------------------------------------------------------------------------------ fonctions SQL

describe("données pour l'attribution (SQL)", () => {
  it("ne renvoie que les livreurs disponibles, avec position, à moins de 8 km, qui n'ont pas déjà reçu la course", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      const proche = await livreurA(c, 1);
      const loin = await livreurA(c, 7.5);
      const tropLoin = await livreurA(c, 9);
      const horsLigne = await livreurA(c, 1);
      await c.query("update public.livreurs set disponibilite = 'hors_ligne' where personne_id = $1", [horsLigne.id]);
      const sansPosition = await livreurActif(c); // sa position est à 55 m : on la supprime
      await c.query("delete from public.positions where livreur_id = $1", [sansPosition]);
      const deja = await livreurA(c, 1);
      await appeler(c, "select public.creer_proposition($1, $2) as r", [course, deja.id]);

      const r = await appeler(c, "select public.attribution_candidats($1) as r", [course]);
      expect(r.ok).toBe(true);
      const trouves = (r.candidats as any[]).map((x) => x.id).sort();
      expect(trouves).toEqual([proche.id, loin.id].sort());
      expect(trouves).not.toContain(tropLoin.id);

      const unProche = (r.candidats as any[]).find((x) => x.id === proche.id);
      expect(unProche).toMatchObject({ statut: "confirme", disponibilite: "disponible", vehicule: "moto", score: 70, solde: 0, nb_courses: 0 });
      expect(unProche.distance_km).toBeGreaterThan(0.95);
      expect(unProche.distance_km).toBeLessThan(1.05);
      expect(unProche.age_position_min).toBeLessThan(1);
      expect(r.course).toMatchObject({ statut: "recherche", vehicule: "moto", prix: 1700, especes: 1700, valeur_declaree: null });
    });
  });

  it("l'argent d'une course : espèces de la course + espèces de l'article", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      expect((await appeler(c, "select public.attribution_candidats($1) as r", [course])).course.especes).toBe(1700);
      await c.query("update public.courses set mode_paiement_article = 'especes', montant_article = 2500 where id = $1", [course]);
      expect((await appeler(c, "select public.attribution_candidats($1) as r", [course])).course.especes).toBe(4200);
      await c.query("update public.courses set mode_paiement_course = 'en_ligne', mode_paiement_article = 'prepaye' where id = $1", [course]);
      expect((await appeler(c, "select public.attribution_candidats($1) as r", [course])).course.especes).toBe(0);
    });
  });

  it("la solde du livreur est celle de son portefeuille, son ancienneté est comptée en jours", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      const l = await livreurA(c, 1, { ancien: true });
      const r = await appeler(c, "select public.attribution_candidats($1) as r", [course]);
      expect(r.candidats[0].jours_activation).toBe(100);
      expect(l.id).toBe(r.candidats[0].id);
    });
  });

  it("une course inconnue est signalée, pas une erreur", async () => {
    await dansTransaction(async (c) => {
      expect(await appeler(c, "select public.attribution_candidats(gen_random_uuid()) as r")).toMatchObject({ ok: false, code: "course_inconnue" });
    });
  });
});

describe("proposition exclusive et expiration (SQL)", () => {
  it("une seule proposition ouverte par course ; la suivante n'est possible qu'une fois la première fermée", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      const a = await livreurA(c, 1);
      const b = await livreurA(c, 2);
      const p1 = await appeler(c, "select public.creer_proposition($1, $2, true) as r", [course, a.id]);
      expect(p1.ok).toBe(true);
      expect(await appeler(c, "select public.creer_proposition($1, $2, true) as r", [course, b.id])).toMatchObject({ ok: false, code: "proposition_en_cours" });
      // Sans le mode exclusif, le comportement de l'étape 6 est inchangé (deux propositions possibles).
      expect(await appeler(c, "select public.creer_proposition($1, $2) as r", [course, b.id])).toMatchObject({ ok: true });
    });
  });

  it("expirer : refusé avant 60 s, accepté après, impossible si le livreur a déjà répondu", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      const a = await livreurA(c, 1);
      const p = (await appeler(c, "select public.creer_proposition($1, $2, true) as r", [course, a.id])).proposition_id as string;
      const dans = (s: number) => new Date(Date.now() + s * 1000).toISOString();
      expect(await appeler(c, "select public.proposition_expirer($1, $2) as r", [p, dans(30)])).toMatchObject({ ok: false, code: "pas_encore" });
      expect(await appeler(c, "select public.proposition_expirer($1, $2) as r", [p, dans(61)])).toMatchObject({ ok: true, code: "expiree" });
      expect(await appeler(c, "select public.proposition_expirer($1, $2) as r", [p, dans(61)])).toMatchObject({ ok: false, code: "deja_repondu", reponse: "expiree" });
      expect((await ligne(c, "select reponse::text as r from public.propositions where id = $1", [p])).r).toBe("expiree");
    });
  });

  it("un livreur qui répond après l'expiration reçoit « délai dépassé », pas « déjà répondu »", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      const a = await livreurA(c, 1);
      const p = (await appeler(c, "select public.creer_proposition($1, $2, true) as r", [course, a.id])).proposition_id as string;
      await appeler(c, "select public.proposition_expirer($1, $2) as r", [p, new Date(Date.now() + 61_000).toISOString()]);
      expect(await appeler(c, "select public.livreur_repondre_proposition($1, 'acceptee', null) as r", [a.id])).toMatchObject({ ok: false, code: "expiree" });
      expect(await statutCourse(c, course)).toBe("recherche");
    });
  });

  it("une proposition acceptée entre-temps ne peut plus être expirée", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      const a = await livreurA(c, 1);
      const p = (await appeler(c, "select public.creer_proposition($1, $2, true) as r", [course, a.id])).proposition_id as string;
      expect((await appeler(c, "select public.livreur_repondre_proposition($1, 'acceptee', null) as r", [a.id])).code).toBe("acceptee");
      expect(await appeler(c, "select public.proposition_expirer($1, $2, true) as r", [p, null])).toMatchObject({ ok: false, code: "deja_repondu", reponse: "acceptee" });
    });
  });

  it("« sans livreur » : la course change d'état et ses propositions ouvertes sont fermées ; sinon refusé", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      const a = await livreurA(c, 1);
      const p = (await appeler(c, "select public.creer_proposition($1, $2, true) as r", [course, a.id])).proposition_id as string;
      expect(await appeler(c, "select public.course_marquer_sans_livreur($1, 'delai') as r", [course])).toEqual({ ok: true });
      expect(await statutCourse(c, course)).toBe("sans_livreur");
      expect((await ligne(c, "select reponse::text as r from public.propositions where id = $1", [p])).r).toBe("expiree");
      const ev = await ligne(c, "select par::text as par, detail from public.evenements_course where course_id = $1 and vers_statut = 'sans_livreur'", [course]);
      expect(ev).toMatchObject({ par: "systeme", detail: { raison: "delai" } });
      expect(await appeler(c, "select public.course_marquer_sans_livreur($1, 'delai') as r", [course])).toMatchObject({ ok: false, code: "pas_en_recherche" });
    });
  });

  it("l'état compte les propositions parties, pas celles fermées sans avoir pu partir", async () => {
    await dansTransaction(async (c) => {
      const { course } = await courseEnRecherche(c);
      const a = await livreurA(c, 1);
      const b = await livreurA(c, 2);
      const pa = (await appeler(c, "select public.creer_proposition($1, $2, true) as r", [course, a.id])).proposition_id as string;
      await appeler(c, "select public.proposition_expirer($1, null, true) as r", [pa]); // jamais partie : pas de message
      expect((await appeler(c, "select public.attribution_etat($1) as r", [course])).propositions).toBe(0);
      const pb = (await appeler(c, "select public.creer_proposition($1, $2, true) as r", [course, b.id])).proposition_id as string;
      const etat = await appeler(c, "select public.attribution_etat($1) as r", [course]);
      expect(etat).toMatchObject({ ok: true, statut: "recherche", propositions: 1 });
      expect(etat.ouverte).toMatchObject({ id: pb, livreur_id: b.id, message_id: null });
      expect(etat.numero).toMatch(/^YB-\d{6}$/);
    });
  });

  it("la liste des courses en recherche", async () => {
    await dansTransaction(async (c) => {
      const a = await courseEnRecherche(c);
      const b = await courseEnRecherche(c);
      const liste = (await appeler(c, "select public.attribution_courses_en_recherche() as r")) as unknown as string[];
      expect(liste).toEqual(expect.arrayContaining([a.course, b.course]));
      await c.query("select public.changer_statut($1, 'annulee', 'client')", [a.course]);
      const apres = (await appeler(c, "select public.attribution_courses_en_recherche() as r")) as unknown as string[];
      expect(apres).not.toContain(a.course);
      expect(apres).toContain(b.course);
    });
  });
});

describe("abandon d'une course avant le retrait", () => {
  it("la course repart en recherche et un second livreur peut l'accepter ; le premier garde son abandon au dossier", async () => {
    await dansTransaction(async (c) => {
      const a = await livreurA(c, 1);
      const b = await livreurA(c, 2);
      const { course } = await courseEnRecherche(c);
      await appeler(c, "select public.creer_proposition($1, $2) as r", [course, a.id]);
      expect((await appeler(c, "select public.livreur_repondre_proposition($1, 'acceptee', null) as r", [a.id])).code).toBe("acceptee");
      await c.query("select public.changer_statut($1, 'recherche', 'livreur')", [course]); // abandon
      expect((await ligne(c, "select livreur_id from public.courses where id = $1", [course])).livreur_id).toBeNull();

      await appeler(c, "select public.creer_proposition($1, $2) as r", [course, b.id]);
      expect((await appeler(c, "select public.livreur_repondre_proposition($1, 'acceptee', null) as r", [b.id])).code).toBe("acceptee");
      expect((await ligne(c, "select livreur_id from public.courses where id = $1", [course])).livreur_id).toBe(b.id);

      const lignes = (await c.query("select livreur_id, reponse::text as r, abandonnee_le is not null as abandonnee from public.propositions where course_id = $1 order by envoyee_le, livreur_id", [course])).rows;
      expect(lignes.find((l) => l.livreur_id === a.id)).toMatchObject({ r: "acceptee", abandonnee: true });
      expect(lignes.find((l) => l.livreur_id === b.id)).toMatchObject({ r: "acceptee", abandonnee: false });
    });
  });

  it("deux acceptations en cours sur la même course restent impossibles", async () => {
    await dansTransaction(async (c) => {
      const a = await livreurA(c, 1);
      const b = await livreurA(c, 2);
      const { course } = await courseEnRecherche(c);
      await appeler(c, "select public.creer_proposition($1, $2) as r", [course, a.id]);
      await appeler(c, "select public.creer_proposition($1, $2) as r", [course, b.id]);
      await appeler(c, "select public.livreur_repondre_proposition($1, 'acceptee', null) as r", [a.id]);
      expect(await appeler(c, "select public.livreur_repondre_proposition($1, 'acceptee', null) as r", [b.id])).toMatchObject({ ok: false, code: "deja_prise" });
      const e = await c.query("savepoint s").then(() => c.query("update public.propositions set reponse = 'acceptee', abandonnee_le = null where livreur_id = $1 and course_id = $2", [b.id, course])).then(() => null, (x) => x as { code?: string });
      await c.query("rollback to savepoint s");
      expect(e?.code).toBe("23505");
    });
  });
});

describe("livreur sous surveillance", () => {
  it("peut se mettre disponible et accepter une course (seule une décision humaine le suspend)", async () => {
    await dansTransaction(async (c) => {
      const l = await livreurA(c, 1, { statut: "surveillance" });
      await c.query("update public.livreurs set disponibilite = 'hors_ligne' where personne_id = $1", [l.id]);
      expect(await appeler(c, "select public.livreur_travaille($1) as r", [l.id])).toMatchObject({ ok: true, code: "disponible" });
      const { course } = await courseEnRecherche(c);
      await appeler(c, "select public.creer_proposition($1, $2) as r", [course, l.id]);
      expect((await appeler(c, "select public.livreur_repondre_proposition($1, 'acceptee', null) as r", [l.id])).code).toBe("acceptee");
    });
  });

  it("un suspendu ne peut toujours ni travailler ni accepter", async () => {
    await dansTransaction(async (c) => {
      const l = await livreurA(c, 1, { statut: "suspendu" });
      expect(await appeler(c, "select public.livreur_travaille($1) as r", [l.id])).toMatchObject({ ok: false, code: "non_actif" });
    });
  });
});

// ------------------------------------------------------------------------------------------------ l'attribution en marche

describe("attribution de bout en bout (vraie base, faux fournisseurs, horloge réglable)", () => {
  it("le meilleur rang reçoit la proposition, avec départ, arrivée, distance, gain et espèces", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l1 = await livreurA(c, 1.0, { score: 70 }); // rang 1,0 − 2,8 = −1,8
      const l2 = await livreurA(c, 0.4, { score: 40 }); // rang 0,4 − 1,6 = −1,2
      const l3 = await livreurA(c, 2.0, { score: 100 }); // rang 2,0 − 4,0 = −2,0 → premier
      const { course } = await courseEnRecherche(c);

      const r = await m.attribution.avancer(course);
      expect(r).toMatchObject({ statut: "proposee", livreur: l3.id, rayonKm: 3, secoursPrevu: true });
      const msg = m.dernier(l3.tg);
      expect(msg.texte).toContain("Nouvelle course");
      expect(msg.texte).toContain("2.0 km de vous");
      expect(msg.texte).toContain("3.1 km");
      expect(msg.texte).toContain("1700 FCFA"); // livreur ancien de moins de 30 jours : 0 % de commission, il gagne le prix
      expect(msg.boutons?.map((b) => b.id)).toEqual(["accepter", "refuser"]);
      expect(m.vers(m.telegram, l1.tg)).toHaveLength(0);
      expect(m.vers(m.telegram, l2.tg)).toHaveLength(0);
      // Le message de la proposition est relié à la proposition (pour le secours SMS).
      const p = await ligne(c, "select message_id from public.propositions where course_id = $1 and livreur_id = $2", [course, l3.id]);
      expect(p.message_id).not.toBeNull();
    });
  });

  it("silence : SMS après 20 s (une seule fois), course reproposée au suivant après 60 s", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l1 = await livreurA(c, 1.0, { score: 70 });
      const l3 = await livreurA(c, 2.0, { score: 100 });
      const { course } = await courseEnRecherche(c);
      await m.attribution.avancer(course); // → l3
      const tel3 = await telephoneDe(c, l3.id);

      expect(await m.attribution.avancer(course)).toEqual({ statut: "attente", raison: "proposition_ouverte" });
      expect(m.sms.envoyes).toHaveLength(0); // trop tôt

      m.avancerHorloge(25);
      expect(await m.attribution.avancer(course)).toEqual({ statut: "attente", raison: "proposition_ouverte" });
      const sms = m.sms.envoyes.filter((e) => e.telephone === tel3);
      expect(sms).toHaveLength(1);
      expect(sms[0]!.texte).toContain("Nouvelle course");
      expect(sms[0]!.texte).toContain("Répondez 1 ou 2");
      await m.attribution.avancer(course); // rejouer ne renvoie rien
      expect(m.sms.envoyes.filter((e) => e.telephone === tel3)).toHaveLength(1);

      m.avancerHorloge(40); // 65 s au total
      const suite = await m.attribution.avancer(course);
      expect(suite).toMatchObject({ statut: "proposee", livreur: l1.id });
      expect((await ligne(c, "select reponse::text as r from public.propositions where course_id = $1 and livreur_id = $2", [course, l3.id])).r).toBe("expiree");
      expect(m.dernier(l1.tg).texte).toContain("Nouvelle course");

      // Le livreur trop lent répond quand même : « délai dépassé », la course n'est pas à lui.
      await m.tg(l3.tg, { bouton: "accepter" });
      expect(m.dernier(l3.tg).texte).toContain("délai est dépassé");
      expect(await statutCourse(c, course)).toBe("recherche");
    });
  });

  it("un refus passe tout de suite au suivant ; un livreur qui a refusé ne revoit jamais la course", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const a = await livreurA(c, 1.0, { score: 100 });
      const b = await livreurA(c, 2.0, { score: 40 });
      const { course } = await courseEnRecherche(c);
      expect(await m.attribution.avancer(course)).toMatchObject({ statut: "proposee", livreur: a.id });
      await m.tg(a.tg, { bouton: "refuser" });
      expect(await m.attribution.avancer(course)).toMatchObject({ statut: "proposee", livreur: b.id });
      await m.tg(b.tg, { bouton: "refuser" });
      // Plus personne à qui proposer (les deux ont refusé) : on attend, on ne reboucle pas sur eux.
      expect(await m.attribution.avancer(course)).toEqual({ statut: "attente", raison: "aucun_candidat" });
      const n = (await ligne(c, "select count(*)::int as n from public.propositions where course_id = $1", [course])).n;
      expect(n).toBe(2);
    });
  });

  it("3 propositions sans succès : « sans livreur », l'administrateur est alerté, plus aucune proposition", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const admin = await creerAdmin(c);
      await livreurA(c, 1.0, { score: 100 });
      await livreurA(c, 1.5, { score: 90 });
      await livreurA(c, 2.0, { score: 80 });
      const quatrieme = await livreurA(c, 2.5, { score: 70 });
      const { course } = await courseEnRecherche(c);

      for (let i = 0; i < 3; i += 1) {
        expect((await m.attribution.avancer(course)).statut).toBe("proposee");
        m.avancerHorloge(65);
      }
      expect(await m.attribution.avancer(course)).toEqual({ statut: "sans_livreur", raison: "propositions" });
      expect(await statutCourse(c, course)).toBe("sans_livreur");
      expect(m.dernier(admin.tg).texte).toContain("après 3 propositions");
      expect(m.vers(m.telegram, quatrieme.tg)).toHaveLength(0);
      expect(await m.attribution.avancer(course)).toEqual({ statut: "terminee" });
    });
  });

  it("15 minutes sans livreur : « sans livreur » et alerte ; avant, on attend", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const admin = await creerAdmin(c);
      const { course } = await courseEnRecherche(c);
      await c.query("delete from public.positions"); // aucun livreur ne peut recevoir la course
      expect(await m.attribution.avancer(course)).toEqual({ statut: "attente", raison: "aucun_candidat" });
      m.avancerHorloge(14 * 60);
      expect(await m.attribution.avancer(course)).toEqual({ statut: "attente", raison: "aucun_candidat" });
      m.avancerHorloge(2 * 60);
      expect(await m.attribution.avancer(course)).toEqual({ statut: "sans_livreur", raison: "delai" });
      expect(m.dernier(admin.tg).texte).toContain("depuis 15 minutes");
    });
  });

  it("rayons : personne à 3 km, on cherche à 5 km", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const loin = await livreurA(c, 4.0);
      const { course } = await courseEnRecherche(c);
      expect(await m.attribution.avancer(course)).toMatchObject({ statut: "proposee", livreur: loin.id, rayonKm: 5 });
    });
  });

  it("filtre argent : un nouveau trop chargé en espèces est passé, le plus proche inclus", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const nouveau = await livreurA(c, 0.5, { statut: "nouveau", score: 100 }); // plafond 3 000
      const ancien = await livreurA(c, 2.0, { statut: "confirme", score: 50, ancien: true }); // plafond 10 000
      const { course } = await courseEnRecherche(c);
      await c.query("update public.devis set prix = 8000 where id = (select devis_id from public.courses where id = $1)", [course]);
      expect(await m.attribution.avancer(course)).toMatchObject({ statut: "proposee", livreur: ancien.id });
      expect(m.vers(m.telegram, nouveau.tg)).toHaveLength(0);
      expect(m.dernier(ancien.tg).texte).toContain("8000 FCFA"); // espèces à encaisser
    });
  });

  it("une course payée en ligne n'a aucun filtre d'espèces", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const nouveau = await livreurA(c, 0.5, { statut: "nouveau", score: 100 });
      await livreurA(c, 2.0, { statut: "confirme", score: 50, ancien: true });
      const { course } = await courseEnRecherche(c);
      await c.query("update public.devis set prix = 8000 where id = (select devis_id from public.courses where id = $1)", [course]);
      await c.query("update public.courses set mode_paiement_course = 'en_ligne' where id = $1", [course]);
      expect(await m.attribution.avancer(course)).toMatchObject({ statut: "proposee", livreur: nouveau.id });
    });
  });

  it("un livreur injoignable est fermé tout de suite, ne compte pas dans les 3, et le suivant reçoit la proposition", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const injoignable = await livreurA(c, 0.5, { score: 100, sansTelegram: true });
      await c.query("update public.personnes set sms_ok = false where id = $1", [injoignable.id]);
      const joignable = await livreurA(c, 2.0, { score: 50 });
      const { course } = await courseEnRecherche(c);
      expect(await m.attribution.avancer(course)).toMatchObject({ statut: "proposee", livreur: joignable.id });
      const p = await ligne(c, "select reponse::text as r, message_id from public.propositions where course_id = $1 and livreur_id = $2", [course, injoignable.id]);
      expect(p).toEqual({ r: "expiree", message_id: null });
      expect((await appeler(c, "select public.attribution_etat($1) as r", [course])).propositions).toBe(1);
    });
  });

  it("acceptation : la recherche s'arrête, l'heure estimée est fixée (arrondie à 5 min), le code part à l'expéditeur", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurA(c, 1.0);
      const { course, expediteur } = await courseEnRecherche(c);
      await m.attribution.avancer(course);
      const avant = Date.now();
      await m.tg(l.tg, { bouton: "accepter" });
      expect(await statutCourse(c, course)).toBe("acceptee");
      expect(await m.attribution.avancer(course)).toEqual({ statut: "terminee" });
      expect(m.sms.envoyes.some((e) => e.telephone !== null && e.texte.includes("code de remise"))).toBe(true);
      void expediteur;

      const h = (await ligne(c, "select heure_estimee from public.courses where id = $1", [course])).heure_estimee as Date;
      expect(h).toBeInstanceOf(Date);
      expect(h.getTime() % (5 * 60_000)).toBe(0);
      // 1 km d'approche (2,4 min) + 3,1 km à 18 km/h (10,3 min) + 3 min = 15,7 min, arrondi aux 5 min suivantes
      const minutes = (h.getTime() - avant) / 60_000;
      expect(minutes).toBeGreaterThan(15.7);
      expect(minutes).toBeLessThan(15.7 + 5.01);
      expect(m.journal).toEqual([]);
    });
  });

  it("une erreur dans le calcul de l'heure estimée n'empêche pas d'accepter la course", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurA(c, 1.0);
      const { course } = await courseEnRecherche(c);
      await m.attribution.avancer(course);
      const original = m.baseAttribution.tempsDonnees;
      m.baseAttribution.tempsDonnees = async () => {
        throw new Error("panne simulée");
      };
      await m.tg(l.tg, { bouton: "accepter" });
      m.baseAttribution.tempsDonnees = original;
      expect(await statutCourse(c, course)).toBe("acceptee");
      expect(m.journal.join()).toContain("panne simulée");
      expect(m.toutTexte(l.tg)).toContain("acceptée");
    });
  });

  it("tick : traite toutes les courses en recherche, une erreur sur l'une n'arrête pas les autres", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      await livreurA(c, 1.0, { score: 100 });
      await livreurA(c, 1.2, { score: 90 });
      const a = await courseEnRecherche(c);
      const b = await courseEnRecherche(c);
      const sortie = await m.attribution.tick();
      const issues = Object.fromEntries(sortie.map((s) => [s.course, s.issue.statut]));
      expect(issues[a.course]).toBe("proposee");
      expect(issues[b.course]).toBe("proposee");
      expect(new Set(sortie.map((s) => (s.issue as any).livreur)).size).toBe(2); // jamais le même livreur pour deux courses ouvertes
    });
  });
});

// ------------------------------------------------------------------------------------------------ score et niveaux

describe("score et niveaux appliqués à la base", () => {
  it("20 courses livrées, notes de 5 : nouveau → confirmé, score 82, changement noté au journal", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurActif(c, "nouveau");
      for (let i = 0; i < 20; i += 1) await courseLivree(c, l, { note: 5 });
      const r = await m.attribution.recalculerLivreur(l);
      // 40 (note) + 17,5 + 14 + 10,5 (mesures absentes : 70 % du poids) = 82
      expect(r).toEqual({ score: 82, statut: "confirme", avant: "nouveau" });
      expect(await ligne(c, "select statut::text as s, score::float as sc from public.livreurs where personne_id = $1", [l])).toEqual({ s: "confirme", sc: 82 });
      const j = await ligne(c, "select type, motif, decide_par from public.incidents where personne_id = $1", [l]);
      expect(j).toEqual({ type: "changement_niveau", motif: "nouveau -> confirme (score 82)", decide_par: "systeme" });
    });
  });

  it("avec 19 courses, il reste nouveau à 70, et aucun journal si rien ne change", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurActif(c, "nouveau");
      for (let i = 0; i < 19; i += 1) await courseLivree(c, l, { note: 1 });
      expect(await m.attribution.recalculerLivreur(l)).toEqual({ score: 70, statut: "nouveau", avant: "nouveau" });
      expect(await ligne(c, "select count(*)::int as n from public.incidents where personne_id = $1", [l])).toEqual({ n: 0 });
    });
  });

  it("un incident grave (démarchage) fait passer un nouveau sous surveillance : score 40", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurActif(c, "nouveau");
      await c.query("insert into public.incidents (personne_id, type, motif, decide_par) values ($1, 'demarchage', 'test', 'admin')", [l]);
      expect(await m.attribution.recalculerLivreur(l)).toEqual({ score: 40, statut: "surveillance", avant: "nouveau" });
    });
  });

  it("un livreur suspendu n'est jamais modifié par le calcul automatique", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurActif(c, "suspendu");
      await c.query("insert into public.incidents (personne_id, type, motif, decide_par) values ($1, 'demarchage', 'test', 'admin')", [l]);
      expect(await m.attribution.recalculerLivreur(l)).toBeNull();
      expect((await ligne(c, "select statut::text as s, score::float as sc from public.livreurs where personne_id = $1", [l]))).toEqual({ s: "suspendu", sc: 70 });
    });
  });

  it("mesures : ponctualité (heure estimée + 10 min), propositions, acceptations et abandons", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurActif(c, "confirme");
      await courseLivree(c, l, { note: 4, heure: new Date(Date.now() + 3_600_000).toISOString() }); // à l'heure
      await courseLivree(c, l, { note: 2, heure: new Date(Date.now() - 3_600_000).toISOString() }); // en retard
      await courseLivree(c, l, {}); // sans heure estimée : ne compte pas dans la ponctualité

      // Une course acceptée puis abandonnée avant le retrait, une refusée.
      const a = await courseEnRecherche(c);
      await appeler(c, "select public.creer_proposition($1, $2) as r", [a.course, l]);
      expect((await appeler(c, "select public.livreur_repondre_proposition($1, 'acceptee', null) as r", [l])).code).toBe("acceptee");
      await c.query("select public.changer_statut($1, 'recherche', 'livreur')", [a.course]); // abandon
      await c.query("update public.livreurs set disponibilite = 'disponible' where personne_id = $1", [l]);
      const b = await courseEnRecherche(c);
      await appeler(c, "select public.creer_proposition($1, $2) as r", [b.course, l]);
      await appeler(c, "select public.livreur_repondre_proposition($1, 'refusee', null) as r", [l]);

      const s = await m.baseAttribution.statistiques(l);
      expect(s).toMatchObject({
        statut: "confirme",
        nbLivreesTotal: 3,
        noteMoyenne: 3,
        ponctuelles: 1,
        ponctualiteTotal: 2,
        propositions: 2,
        acceptees: 1,
        abandons: 1,
        incidentsGraves: 0,
      });
    });
  });

  it("un incident grave ancien (plus de 90 jours) ne compte plus", async () => {
    await dansTransaction(async (c) => {
      const m = monter(c);
      const l = await livreurActif(c, "confirme");
      await c.query("insert into public.incidents (personne_id, type, motif, decide_par, cree_le) values ($1, 'colis_ouvert', 'x', 'admin', now() - interval '91 days')", [l]);
      await c.query("insert into public.incidents (personne_id, type, motif, decide_par, cree_le) values ($1, 'colis_ouvert', 'x', 'admin', now() - interval '10 days')", [l]);
      await c.query("insert into public.incidents (personne_id, type, motif, decide_par) values ($1, 'retard', 'pas grave', 'admin')", [l]);
      expect((await m.baseAttribution.statistiques(l))?.incidentsGraves).toBe(1);
    });
  });

  it("appliquer un niveau interdit (en attente, exclu…) est refusé par la base", async () => {
    await dansTransaction(async (c) => {
      const l = await livreurActif(c, "confirme");
      expect(await appeler(c, "select public.livreur_appliquer_niveau($1, 60, 'exclu') as r", [l])).toMatchObject({ ok: false, code: "niveau_invalide" });
      const s = await livreurActif(c, "suspendu");
      expect(await appeler(c, "select public.livreur_appliquer_niveau($1, 60, 'confirme') as r", [s])).toMatchObject({ ok: false, code: "niveau_protege" });
    });
  });
});

describe("droits : seules les fonctions du serveur", () => {
  it("l'anonyme et le connecté ne peuvent appeler aucune fonction d'attribution", async () => {
    await dansTransaction(async (c) => {
      const fonctions = [
        "select public.attribution_candidats(gen_random_uuid())",
        "select public.attribution_etat(gen_random_uuid())",
        "select public.proposition_expirer(gen_random_uuid())",
        "select public.course_marquer_sans_livreur(gen_random_uuid(), 'x')",
        "select public.attribution_courses_en_recherche()",
        "select public.livreur_statistiques(gen_random_uuid())",
        "select public.livreur_appliquer_niveau(gen_random_uuid(), 60, 'confirme')",
        "select public.creer_proposition(gen_random_uuid(), gen_random_uuid(), true)",
        "select public.course_fixer_heure_estimee(gen_random_uuid(), now())",
        "select public.temps_donnees(gen_random_uuid(), gen_random_uuid())",
      ];
      for (const role of ["anon", "authenticated"]) {
        for (const sql of fonctions) {
          await c.query("savepoint s");
          let refuse = false;
          try {
            await c.query(`set local role ${role}`);
            await c.query(sql);
          } catch (e) {
            refuse = (e as { code?: string }).code === "42501";
          }
          await c.query("rollback to savepoint s");
          expect(refuse, `${role} : ${sql}`).toBe(true);
        }
      }
    });
  });
});

describe("deux passages de l'attribution en même temps (vraies connexions, vraies transactions)", () => {
  const local = /127\.0\.0\.1|localhost/.test(URL_BASE);

  it.skipIf(!local)("une seule proposition ouverte par course, sur 10 courses simultanées", async () => {
    const admin = new pg.Client({ connectionString: URL_BASE });
    const a = new pg.Client({ connectionString: URL_BASE });
    const b = new pg.Client({ connectionString: URL_BASE });
    await Promise.all([admin.connect(), a.connect(), b.connect()]);
    const courses: string[] = [];
    const livreurs: string[] = [];
    const personnes: string[] = [];
    try {
      const id = async (q: string, p: unknown[] = []) => (await admin.query(q, p)).rows[0].id as string;
      const mk = async () => {
        const p = await id("insert into public.personnes (telephone, roles) values ($1, '{livreur}') returning id", [`+242${String(600_000_000 + Math.floor(Math.random() * 99_999_999))}`]);
        personnes.push(p);
        await admin.query("insert into public.livreurs (personne_id, statut, disponibilite) values ($1, 'nouveau', 'disponible')", [p]);
        livreurs.push(p);
        return p;
      };
      const l1 = await mk();
      const l2 = await mk();
      for (let i = 0; i < 10; i += 1) {
        const exp = await id("insert into public.personnes (telephone) values ($1) returning id", [`+242${String(700_000_000 + Math.floor(Math.random() * 99_999_999))}`]);
        personnes.push(exp);
        const course = await id("insert into public.courses (expediteur_id, canal_origine) values ($1, 'whatsapp') returning id", [exp]);
        courses.push(course);
        const devis = await id(
          `insert into public.devis (depart, arrivee, vehicule, ville, distance_km, prix, parametres_version, expire_le)
           values (st_setsrid(st_makepoint(15.2776, -4.2729), 4326)::geography, st_setsrid(st_makepoint(15.2613, -4.2943), 4326)::geography,
                   'moto', 'brazzaville', 3.1, 1701, 1, now() + interval '15 minutes') returning id`,
        );
        await admin.query("update public.courses set devis_id = $2, mode_paiement_course = 'especes' where id = $1", [course, devis]);
        await admin.query("select public.changer_statut($1, 'devis', 'systeme')", [course]);
        await admin.query("select public.changer_statut($1, 'recherche', 'systeme')", [course]);

        const [ra, rb] = await Promise.all([
          a.query("select public.creer_proposition($1, $2, true) as r", [course, l1]),
          b.query("select public.creer_proposition($1, $2, true) as r", [course, l2]),
        ]);
        expect([ra.rows[0].r.code ?? "ok", rb.rows[0].r.code ?? "ok"].sort()).toEqual(["ok", "proposition_en_cours"]);
        const ouvertes = (await admin.query("select count(*)::int as n from public.propositions where course_id = $1 and reponse is null", [course])).rows[0].n;
        expect(ouvertes).toBe(1);
      }
    } finally {
      try {
        await admin.query("begin");
        await admin.query("alter table public.evenements_course disable trigger user");
        await admin.query("delete from public.evenements_course where course_id = any($1)", [courses]);
        await admin.query("alter table public.evenements_course enable trigger user");
        await admin.query("delete from public.propositions where course_id = any($1)", [courses]);
        await admin.query("delete from public.courses where id = any($1)", [courses]);
        await admin.query("delete from public.devis where prix = 1701 and parametres_version = 1 and id not in (select devis_id from public.courses where devis_id is not null)");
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

// Évite un avertissement « import inutilisé » si un jour ces deux fabriques ne servent plus ici.
void creerAttribution;
void creerBotLivreur;
