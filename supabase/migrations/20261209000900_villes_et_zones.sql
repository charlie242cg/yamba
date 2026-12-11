set search_path = public, extensions;

-- Étape 2 : deux villes (Brazzaville, Pointe-Noire), recherche de zone, relecture des paramètres d'un devis.
-- Décision : les deux villes restent séparées, une course a son départ et son arrivée dans la même ville.

create type public.ville as enum ('brazzaville', 'pointe_noire');

-- La table zones est vide à ce stade (les contours arrivent dans la migration suivante).
alter table public.zones
  add column ville  public.ville not null,
  add column osm_id bigint unique;           -- relation OpenStreetMap d'origine (traçabilité)

alter table public.devis
  add column ville public.ville not null;

-- Zone qui contient un point (longitude, latitude). Hors de toutes les zones : aucune ligne.
-- Les contours OpenStreetMap sont simplifiés (environ 20 m) : il peut rester de petits interstices
-- entre deux arrondissements. Un point qui n'est dans aucune zone reçoit donc la zone la plus proche
-- si elle est à moins de `zones.tolerance_frontiere_m` (paramètre). Le point dedans passe toujours
-- avant ; à égalité (frontière commune), le nom le plus petit gagne : le résultat est toujours le même.
create function public.zone_du_point(p_lon double precision, p_lat double precision)
returns table (zone_id uuid, nom text, ville public.ville, eloignee boolean)
language sql stable as $$
  with p as (select st_setsrid(st_makepoint(p_lon, p_lat), 4326)::geography as g),
       tol as (
         select coalesce(
           (select (valeur #>> '{}')::double precision from public.parametres_actifs
            where cle = 'zones.tolerance_frontiere_m'), 0) as metres
       )
  select z.id, z.nom, z.ville, z.eloignee
  from public.zones z, p, tol
  where z.active and st_dwithin(z.polygone, p.g, tol.metres)
  order by st_distance(z.polygone, p.g), z.nom
  limit 1
$$;

-- Les paramètres tels qu'ils étaient à une version donnée (celle mémorisée dans un devis).
create function public.parametres_a_version(p_version bigint)
returns table (cle text, valeur jsonb, version bigint)
language sql stable as $$
  select distinct on (p.cle) p.cle, p.valeur, p.version
  from public.parametres p
  where p.version <= p_version
  order by p.cle, p.version desc
$$;

-- V1 = moto uniquement ; voiture et camionnette s'activent plus tard sans toucher au code.
insert into public.parametres (cle, valeur, motif) values
  ('prix.vehicules_actifs', '["moto"]', 'Section 1 : V1 moto uniquement'),
  ('zones.tolerance_frontiere_m', '100', 'Interstices entre arrondissements (contours simplifiés)');
