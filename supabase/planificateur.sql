-- Planificateur de la base EN LIGNE (pg_cron + pg_net). Ce n'est pas une migration : il ne tourne pas en local.
-- Aucun secret ici : l'adresse du site et le secret sont lus dans le coffre-fort (Vault), sous les noms
-- « app_url » et « cron_secret ». Rejouer ce fichier est sans danger (les anciens jobs sont remplacés).
-- Heures : la base est en UTC, Brazzaville et Pointe-Noire sont en UTC+1 (20 h locales = 19 h UTC).

create extension if not exists pg_net with schema extensions;

create or replace function public.planificateur_appeler(p_chemin text) returns bigint
language plpgsql security definer set search_path = public, extensions, vault as $$
declare
  v_secret text;
  v_url text;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'app_url';
  if v_secret is null or v_url is null then return null; end if;   -- pas configuré : on ne fait rien
  return net.http_post(
    url := v_url || p_chemin,
    headers := jsonb_build_object('x-cron-secret', v_secret, 'content-type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000);
end $$;
revoke all on function public.planificateur_appeler(text) from public, anon, authenticated, service_role;

do $$ declare j text; begin
  foreach j in array array['yamba_attribution','yamba_suivi','yamba_veille','yamba_soir','yamba_purge'] loop
    perform cron.unschedule(j) where exists (select 1 from cron.job where jobname = j);
  end loop;
end $$;

select cron.schedule('yamba_attribution', '5 seconds', $$select public.planificateur_appeler('/api/attribution')$$);
select cron.schedule('yamba_suivi',  '* * * * *', $$select public.planificateur_appeler('/api/planifie?tache=suivi')$$);
select cron.schedule('yamba_veille', '0 19 * * *', $$select public.planificateur_appeler('/api/planifie?tache=veille')$$);
select cron.schedule('yamba_soir',   '0 22 * * *', $$select public.planificateur_appeler('/api/planifie?tache=soir')$$);
select cron.schedule('yamba_purge',  '0 2 * * *',  $$select public.planificateur_appeler('/api/planifie?tache=purge')$$);
