-- Yamba, étape 1 : fondations (extensions, fuseau, types communs, déclencheurs génériques).
-- Convention : noms de tables et colonnes en snake_case sans accents ; les noms du cahier des
-- charges (section 13) sont conservés à l'accent près (ex. « créé_le » -> cree_le).

create extension if not exists postgis with schema extensions;
create extension if not exists pg_cron;

-- Fuseau de la base : toutes les nouvelles sessions travaillent en heure de Brazzaville.
do $$
begin
  execute format('alter database %I set timezone to %L', current_database(), 'Africa/Brazzaville');
end $$;

-- Numéro de téléphone au format E.164 (+242...).
create domain public.telephone as text
  check (value ~ '^\+[1-9][0-9]{7,14}$');

-- Montant en francs CFA, entier (jamais de décimales pour l'argent).
create domain public.fcfa as bigint;

-- Horodatage automatique de modifie_le.
create function public.poser_modifie_le() returns trigger
language plpgsql as $$
begin
  new.modifie_le := now();
  return new;
end $$;

-- Table en ajout seul : ni UPDATE, ni DELETE, ni TRUNCATE (grand livre, journaux, paramètres).
create function public.interdire_modification() returns trigger
language plpgsql as $$
begin
  raise exception 'La table % est en ajout seul : % interdit', tg_table_name, tg_op
    using errcode = 'P0001';
end $$;

-- Aucune suppression (paiements, versements : le statut peut évoluer, la ligne reste).
create function public.interdire_suppression() returns trigger
language plpgsql as $$
begin
  raise exception 'La suppression est interdite sur la table %', tg_table_name
    using errcode = 'P0001';
end $$;
