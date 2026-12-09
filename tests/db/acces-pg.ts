import type pg from "pg";
import type { AccesDevis, DevisAEnregistrer, ParametresLus, Point, ZoneTrouvee } from "../../packages/coeur/src";

/** Accès aux données du devis par une connexion Postgres directe (utilisé par les tests). */
export function accesPg(c: pg.Client): AccesDevis {
  return {
    async lireParametres(version?: string): Promise<ParametresLus> {
      const r =
        version === undefined
          ? await c.query("select cle, valeur, version from public.parametres_actifs")
          : await c.query("select cle, valeur, version from public.parametres_a_version($1)", [version]);
      const valeurs: Record<string, unknown> = {};
      let max = 0n;
      for (const ligne of r.rows) {
        valeurs[ligne.cle as string] = ligne.valeur;
        const v = BigInt(ligne.version as string);
        if (v > max) max = v;
      }
      return { version: (version ?? max).toString(), valeurs };
    },

    async zoneDuPoint(p: Point): Promise<ZoneTrouvee | null> {
      const r = await c.query("select zone_id, nom, ville, eloignee from public.zone_du_point($1, $2)", [p.lon, p.lat]);
      const l = r.rows[0];
      return l ? { id: l.zone_id, nom: l.nom, ville: l.ville, eloignee: l.eloignee } : null;
    },

    async enregistrerDevis(d: DevisAEnregistrer): Promise<{ id: string }> {
      const r = await c.query(
        `insert into public.devis
           (depart, arrivee, vehicule, ville, options, distance_km, detail, prix, parametres_version, expire_le)
         values
           (st_setsrid(st_makepoint($1, $2), 4326)::geography, st_setsrid(st_makepoint($3, $4), 4326)::geography,
            $5, $6, $7, $8, $9, $10, $11, $12)
         returning id`,
        [
          d.depart.lon, d.depart.lat, d.arrivee.lon, d.arrivee.lat,
          d.vehicule, d.ville, JSON.stringify(d.options), d.distanceKm, JSON.stringify(d.detail),
          d.prix, d.parametresVersion, d.expireLe,
        ],
      );
      return { id: r.rows[0].id as string };
    },
  };
}
