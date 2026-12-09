-- Sécurité (sections 13 et 15) : horodatage, tables en ajout seul, champs d'argent figés, RLS, droits.

-- 1. modifie_le automatique sur toutes les tables qui en ont un (sauf celles en ajout seul).
do $$
declare
  t text;
begin
  for t in
    select c.table_name
    from information_schema.columns c
    join information_schema.tables tb
      on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'modifie_le' and tb.table_type = 'BASE TABLE'
      and c.table_name not in ('ecritures', 'evenements_course', 'parametres')
  loop
    execute format(
      'create trigger poser_modifie_le before update on public.%I for each row execute function public.poser_modifie_le()', t);
  end loop;
end $$;

-- 2. Tables en ajout seul : grand livre, journal des événements, paramètres.
do $$
declare
  t text;
begin
  foreach t in array array['ecritures', 'evenements_course', 'parametres'] loop
    execute format(
      'create trigger ajout_seul before update or delete on public.%I for each row execute function public.interdire_modification()', t);
    execute format(
      'create trigger ajout_seul_truncate before truncate on public.%I for each statement execute function public.interdire_modification()', t);
  end loop;
end $$;

-- 3. Paiements et versements : le statut évolue, mais jamais la somme, le payeur ni la ligne elle-même.
do $$
declare
  t text;
begin
  foreach t in array array['paiements', 'versements'] loop
    execute format(
      'create trigger interdire_suppression before delete on public.%I for each row execute function public.interdire_suppression()', t);
    execute format(
      'create trigger interdire_suppression_truncate before truncate on public.%I for each statement execute function public.interdire_suppression()', t);
  end loop;
end $$;

create function public.figer_paiement() returns trigger
language plpgsql as $$
begin
  if new.montant is distinct from old.montant
     or new.payeur_tel is distinct from old.payeur_tel
     or new.course_id is distinct from old.course_id then
    raise exception 'Montant, payeur et course d''un paiement ne changent jamais' using errcode = 'P0001';
  end if;
  if old.statut = 'confirme' and new.statut is distinct from old.statut then
    raise exception 'Un paiement confirmé ne change plus de statut' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger figer_paiement before update on public.paiements
  for each row execute function public.figer_paiement();

create function public.figer_versement() returns trigger
language plpgsql as $$
begin
  if new.montant is distinct from old.montant
     or new.numero is distinct from old.numero
     or new.beneficiaire_id is distinct from old.beneficiaire_id
     or new.type is distinct from old.type
     or new.paiement_id is distinct from old.paiement_id
     or new.cle_unique is distinct from old.cle_unique then
    raise exception 'Bénéficiaire, numéro, montant et type d''un versement ne changent jamais' using errcode = 'P0001';
  end if;
  if old.statut = 'paye' and (new.statut is distinct from old.statut
     or new.reference_transaction is distinct from old.reference_transaction) then
    raise exception 'Un versement payé ne change plus' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger figer_versement before update on public.versements
  for each row execute function public.figer_versement();

-- 4. RLS partout, sans aucune politique : par défaut, ni anon ni authenticated ne lisent rien.
--    Les fonctions serveur utilisent la clé de service (rôle service_role, qui contourne le RLS).
--    Les politiques de lecture (ex. « un client ne lit que ses courses ») viendront avec les
--    comptes du site, en V2 : en V1 la page de suivi passe par le serveur.
do $$
declare
  t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- 5. Droits : le navigateur n'a accès à rien dans le schéma public, présent ou futur.
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;

-- 6. Le serveur (service_role) reçoit des droits explicites : BYPASSRLS ne remplace pas les GRANT.
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select, update           on all sequences in schema public to service_role;
grant execute                         on all functions in schema public to service_role;

alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select, update on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;

-- 7. Seconde barrière, en plus des déclencheurs : même la clé de service ne peut ni modifier
--    ni supprimer le grand livre, le journal des événements et les paramètres (ajout seul),
--    ni supprimer un paiement ou un versement.
revoke update, delete, truncate on public.ecritures, public.evenements_course, public.parametres
  from service_role;
revoke delete, truncate on public.paiements, public.versements from service_role;
