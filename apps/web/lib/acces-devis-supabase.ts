import "server-only";
import type { AccesDevis, DevisAEnregistrer, ParametresLus, Point, ZoneTrouvee } from "@yamba/coeur";
import { supabaseServeur } from "./supabase-serveur";

/**
 * Accès aux données du devis par l'API Supabase (clé de service, serveur uniquement).
 * Même contrat que la version Postgres directe utilisée par les tests : le cœur ne voit pas la différence.
 */
export function accesDevisSupabase(): AccesDevis {
  const sb = supabaseServeur();

  return {
    async lireParametres(version?: string): Promise<ParametresLus> {
      const { data, error } =
        version === undefined
          ? await sb.from("parametres_actifs").select("cle, valeur, version")
          : await sb.rpc("parametres_a_version", { p_version: version });
      if (error) throw new Error(`Lecture des paramètres impossible : ${error.message}`);

      const valeurs: Record<string, unknown> = {};
      let max = 0n;
      for (const ligne of data ?? []) {
        valeurs[ligne.cle as string] = ligne.valeur;
        const v = BigInt(ligne.version as number | string);
        if (v > max) max = v;
      }
      return { version: (version ?? max).toString(), valeurs };
    },

    async zoneDuPoint(p: Point): Promise<ZoneTrouvee | null> {
      const { data, error } = await sb.rpc("zone_du_point", { p_lon: p.lon, p_lat: p.lat });
      if (error) throw new Error(`Recherche de zone impossible : ${error.message}`);
      const l = data?.[0];
      return l ? { id: l.zone_id, nom: l.nom, ville: l.ville, eloignee: l.eloignee } : null;
    },

    async enregistrerDevis(d: DevisAEnregistrer): Promise<{ id: string }> {
      const { data, error } = await sb
        .from("devis")
        .insert({
          depart: `SRID=4326;POINT(${d.depart.lon} ${d.depart.lat})`,
          arrivee: `SRID=4326;POINT(${d.arrivee.lon} ${d.arrivee.lat})`,
          vehicule: d.vehicule,
          ville: d.ville,
          options: d.options,
          distance_km: d.distanceKm,
          detail: d.detail,
          prix: d.prix,
          parametres_version: d.parametresVersion,
          expire_le: d.expireLe.toISOString(),
        })
        .select("id")
        .single();
      if (error) throw new Error(`Enregistrement du devis impossible : ${error.message}`);
      return { id: data.id as string };
    },
  };
}
