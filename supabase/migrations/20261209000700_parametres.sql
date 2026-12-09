-- Paramètres (section 14) : versionnés, journalisés, en ajout seul.
-- Une modification = une nouvelle ligne avec une version plus grande ; l'historique EST le journal.
-- La version vient d'une séquence unique pour toute la table : « les paramètres à la version V »
-- = pour chaque clé, la ligne la plus récente de version <= V. Un devis mémorise ce V.

create sequence public.parametres_version_seq;

create table public.parametres (
  cle          text not null,
  version      bigint not null default nextval('public.parametres_version_seq'),
  valeur       jsonb not null,
  modifie_par  uuid references public.personnes (id),   -- null = système (valeurs initiales)
  motif        text,
  cree_le      timestamptz not null default now(),
  modifie_le   timestamptz not null default now(),
  primary key (cle, version)
);

-- Valeurs en vigueur (RLS de la table appliquée à l'appelant).
create view public.parametres_actifs with (security_invoker = true) as
  select distinct on (cle) cle, valeur, version, modifie_par, cree_le
  from public.parametres
  order by cle, version desc;

-- Plus grande version existante : à enregistrer dans un devis.
create function public.version_parametres() returns bigint
language sql stable as $$
  select coalesce(max(version), 0) from public.parametres
$$;

-- Modifier un paramètre = ajouter une version. Réservée aux fonctions serveur (voir 0800).
create function public.definir_parametre(p_cle text, p_valeur jsonb, p_auteur uuid, p_motif text default null)
returns bigint
language plpgsql as $$
declare
  v_version bigint;
begin
  if not exists (select 1 from public.parametres where cle = p_cle) then
    raise exception 'Paramètre inconnu : %', p_cle using errcode = 'P0001';
  end if;
  insert into public.parametres (cle, valeur, modifie_par, motif)
  values (p_cle, p_valeur, p_auteur, p_motif)
  returning version into v_version;
  return v_version;
end $$;
