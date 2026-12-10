import type pg from "pg";
import { creerCourse, creerLivreur } from "./aide";

export const DEPART = { lon: 15.2776, lat: -4.2729 }; // Poto-Poto
export const ARRIVEE = { lon: 15.2613, lat: -4.2943 }; // Bacongo
type Pt = { lon: number; lat: number };
export const PRES = (p: Pt, dLat = 0.0005) => ({ lon: p.lon, lat: p.lat + dLat }); // ~55 m
export const LOIN = (p: Pt) => ({ lon: p.lon, lat: p.lat + 0.02 }); // ~2,2 km
export const PEU_LOIN = (p: Pt) => ({ lon: p.lon, lat: p.lat + 0.004 }); // ~440 m

export async function position(c: pg.Client, livreur: string, p: Pt, ageMin = 0) {
  await c.query(
    `insert into public.positions (livreur_id, point, recue_le)
     values ($1, st_setsrid(st_makepoint($2, $3), 4326)::geography, clock_timestamp() - make_interval(mins => $4))`,
    [livreur, p.lon, p.lat, ageMin],
  );
}

/** Livreur validé et disponible, avec une position récente près du départ. */
export async function livreurActif(c: pg.Client, statut = "nouveau"): Promise<string> {
  const id = await creerLivreur(c);
  await c.query("update public.livreurs set statut = $2, disponibilite = 'disponible', active_le = now() where personne_id = $1", [id, statut]);
  await position(c, id, PRES(DEPART));
  return id;
}

/** Course à l'état « recherche », avec un devis (départ Poto-Poto, arrivée Bacongo). */
export async function courseEnRecherche(c: pg.Client): Promise<{ course: string; expediteur: string }> {
  const { id: course, expediteur } = await creerCourse(c);
  const devis = await c.query(
    `insert into public.devis (depart, arrivee, vehicule, ville, distance_km, prix, parametres_version, expire_le)
     values (st_setsrid(st_makepoint($1, $2), 4326)::geography, st_setsrid(st_makepoint($3, $4), 4326)::geography,
             'moto', 'brazzaville', 3.1, 1700, 1, now() + interval '15 minutes') returning id`,
    [DEPART.lon, DEPART.lat, ARRIVEE.lon, ARRIVEE.lat],
  );
  await c.query("update public.courses set devis_id = $2, mode_paiement_course = 'especes' where id = $1", [course, devis.rows[0].id]);
  await c.query("select public.changer_statut($1, 'devis', 'systeme')", [course]);
  await c.query("select public.changer_statut($1, 'recherche', 'systeme')", [course]);
  return { course, expediteur };
}

/**
 * Appelle une fonction SQL par son nom, avec des arguments nommés : même contrat que l'API Supabase (`rpc`),
 * mais par une connexion Postgres directe, pour que les tests restent dans une transaction annulée.
 */
export function rpcPg(c: pg.Client) {
  return async (fonction: string, args: Record<string, unknown>): Promise<unknown> => {
    const noms = Object.keys(args);
    const sql = `select public.${fonction}(${noms.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as r`;
    const valeurs = noms.map((n) => {
      const v = args[n];
      return v !== null && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v;
    });
    return (await c.query(sql, valeurs)).rows[0].r;
  };
}
