set search_path = public, extensions;

-- Étape 7 : attribution des courses (section 7). La base fournit les données et verrouille ; le choix du livreur
-- (filtres, rayons, rang) est fait par le cœur TypeScript, testé contre la formule du cahier des charges.

insert into public.parametres (cle, valeur, motif) values
  ('attribution.vitesse_moto_kmh',       '25',   'Section 7.4 : vitesse de la moto pour le temps d''approche (valeur choisie par Claude, à confirmer)'),
  ('attribution.retrait_min',            '3',    'Section 7.4 : 3 min de retrait'),
  ('attribution.trajet_vitesse_defaut_kmh', '18', 'Section 7.4 : 18 km/h quand le couple de zones a moins de 10 courses'),
  ('attribution.trajet_jours',           '30',   'Section 7.4 : médiane des 30 derniers jours'),
  ('attribution.trajet_min_courses',     '10',   'Section 7.4 : au moins 10 courses sur le couple de zones'),
  ('livreur.ponctualite_marge_min',      '10',   'Section 7.2 : livrée avant heure estimée + 10 min'),
  ('livreur.score_nb_courses',           '50',   'Section 7.2 : indicateurs sur les 50 dernières courses'),
  ('livreur.nb_courses_premium',         '50',   'Section 7.3 : score >= 85 sur 50 courses'),
  ('livreur.score_poids',                '{"note": 40, "ponctualite": 25, "acceptation": 20, "annulation": 15}', 'Section 7.2'),
  ('livreur.incident_grave_points',      '30',   'Section 7.2 : un incident grave retire 30 points'),
  ('livreur.incident_grave_jours',       '90',   'Un incident grave compte pendant 90 jours (durée choisie par Claude, à confirmer)')
on conflict do nothing;

alter table public.courses add column heure_estimee timestamptz;
comment on column public.courses.heure_estimee is 'Section 7.4 : arrondie à 5 min, fixée à l''acceptation ; sert à mesurer la ponctualité.';

-- Le message de proposition (pour déclencher le secours SMS au bon message).
alter table public.propositions add column message_id uuid references public.messages (id);

-- Quand un livreur abandonne avant le retrait, la course repart en recherche (section 8.4) : un second livreur doit
-- pouvoir l'accepter. L'ancienne acceptation reste dans l'historique (elle compte comme abandon dans le score),
-- mais elle ne bloque plus l'index « une seule acceptation en cours par course ».
alter table public.propositions add column abandonnee_le timestamptz;
drop index public.propositions_une_acceptation_par_course;
create unique index propositions_une_acceptation_par_course
  on public.propositions (course_id) where reponse = 'acceptee' and abandonnee_le is null;

create function public.fermer_acceptation_abandonnee() returns trigger
language plpgsql set search_path = public, extensions, pg_temp as $$
begin
  update public.propositions set abandonnee_le = now()
   where course_id = new.id and reponse = 'acceptee' and abandonnee_le is null;
  return new;
end $$;
create trigger fermer_acceptation_abandonnee after update of statut on public.courses
  for each row when (new.statut = 'recherche' and old.statut in ('acceptee', 'au_depart'))
  execute function public.fermer_acceptation_abandonnee();

-- ---------------------------------------------------------------------------------------------------------------
-- Un livreur « sous surveillance » reçoit moins de propositions mais peut travailler : seule une décision humaine
-- le suspend (section 7.3). Il fallait donc l'autoriser à se mettre disponible et à accepter.
-- ---------------------------------------------------------------------------------------------------------------

create or replace function public.livreur_travaille(p_livreur uuid) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v public.livreurs%rowtype;
  v_age_max integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'attribution.position_max_age_min');
begin
  select * into v from public.livreurs where personne_id = p_livreur for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'livreur_inconnu'); end if;
  if v.statut not in ('nouveau', 'confirme', 'premium', 'surveillance') then
    return jsonb_build_object('ok', false, 'code', 'non_actif', 'statut', v.statut);
  end if;
  if v.disponibilite = 'en_course' then return jsonb_build_object('ok', false, 'code', 'en_course'); end if;
  if not exists (select 1 from public.positions where livreur_id = p_livreur and recue_le > now() - make_interval(mins => v_age_max)) then
    return jsonb_build_object('ok', false, 'code', 'position_requise');
  end if;
  update public.livreurs set disponibilite = 'disponible' where personne_id = p_livreur;
  return jsonb_build_object('ok', true, 'code', 'disponible');
end $$;

create or replace function public.livreur_repondre_proposition(p_livreur uuid, p_reponse text, p_proposition uuid default null)
returns jsonb language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_prop    public.propositions%rowtype;
  v_course  public.courses%rowtype;
  v_livreur public.livreurs%rowtype;
  v_delai   integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'attribution.delai_proposition_s');
  v_code    text;
begin
  if p_reponse not in ('acceptee', 'refusee') then
    return jsonb_build_object('ok', false, 'code', 'reponse_inconnue');
  end if;

  select * into v_prop from public.propositions
   where livreur_id = p_livreur and (p_proposition is null or id = p_proposition)
   order by (reponse is null) desc, envoyee_le desc limit 1;
  if not found then return jsonb_build_object('ok', false, 'code', 'proposition_inconnue'); end if;

  select * into v_course from public.courses where id = v_prop.course_id for update;
  select * into v_prop from public.propositions where id = v_prop.id for update;

  if v_prop.reponse is not null then
    if v_prop.reponse = 'expiree' and v_course.statut <> 'recherche' and v_course.livreur_id is distinct from p_livreur then
      return jsonb_build_object('ok', false, 'code', 'deja_prise');
    end if;
    -- Proposition fermée par le délai (l'attribution est passée au livreur suivant) : « délai dépassé », pas « déjà répondu ».
    if v_prop.reponse = 'expiree' then
      return jsonb_build_object('ok', false, 'code', 'expiree');
    end if;
    return jsonb_build_object('ok', false, 'code', 'deja_repondu', 'reponse', v_prop.reponse);
  end if;
  if v_prop.envoyee_le + make_interval(secs => v_delai) <= now() then
    update public.propositions set reponse = 'expiree', repondu_le = now() where id = v_prop.id;
    return jsonb_build_object('ok', false, 'code', 'expiree');
  end if;

  if p_reponse = 'refusee' then
    update public.propositions set reponse = 'refusee', repondu_le = now() where id = v_prop.id;
    return jsonb_build_object('ok', true, 'code', 'refusee', 'course_id', v_course.id);
  end if;

  if v_course.statut <> 'recherche' then
    update public.propositions set reponse = 'expiree', repondu_le = now() where id = v_prop.id;
    return jsonb_build_object('ok', false, 'code', 'deja_prise');
  end if;

  select * into v_livreur from public.livreurs where personne_id = p_livreur for update;
  if v_livreur.statut not in ('nouveau', 'confirme', 'premium', 'surveillance') or v_livreur.disponibilite <> 'disponible' then
    return jsonb_build_object('ok', false, 'code', 'indisponible');
  end if;

  v_code := lpad(((('x' || left(replace(gen_random_uuid()::text, '-', ''), 8))::bit(32)::bigint) % 10000)::text, 4, '0');
  update public.courses set code_remise_hash = public.empreinte_code(v_course.id, v_code) where id = v_course.id;
  perform public.changer_statut(v_course.id, 'acceptee', 'livreur', null, jsonb_build_object('proposition', v_prop.id), p_livreur);
  update public.propositions set reponse = 'acceptee', repondu_le = now() where id = v_prop.id;
  update public.propositions set reponse = 'expiree', repondu_le = now() where course_id = v_course.id and reponse is null and id <> v_prop.id;
  update public.livreurs set disponibilite = 'en_course' where personne_id = p_livreur;

  return jsonb_build_object('ok', true, 'code', 'acceptee', 'course_id', v_course.id, 'numero', v_course.numero,
                            'expediteur_id', v_course.expediteur_id, 'code_remise', v_code);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Proposition « exclusive » : une seule proposition ouverte par course (section 7.1 : « un seul livreur à la fois »).
-- Deux passages de l'attribution en même temps ne peuvent donc pas proposer la course à deux livreurs.
-- ---------------------------------------------------------------------------------------------------------------

drop function public.creer_proposition(uuid, uuid);
create function public.creer_proposition(p_course uuid, p_livreur uuid, p_exclusive boolean default false) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_id uuid;
  v_delai integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'attribution.delai_proposition_s');
begin
  if p_exclusive then
    perform pg_advisory_xact_lock(hashtextextended(p_course::text, 0));
  end if;
  if not exists (select 1 from public.courses where id = p_course and statut = 'recherche') then
    return jsonb_build_object('ok', false, 'code', 'course_non_ouverte');
  end if;
  if p_exclusive and exists (select 1 from public.propositions where course_id = p_course and reponse is null) then
    return jsonb_build_object('ok', false, 'code', 'proposition_en_cours');
  end if;
  insert into public.propositions (course_id, livreur_id) values (p_course, p_livreur)
    on conflict (course_id, livreur_id) do nothing returning id into v_id;
  if v_id is null then return jsonb_build_object('ok', false, 'code', 'deja_proposee'); end if;
  return jsonb_build_object('ok', true, 'proposition_id', v_id, 'delai_s', v_delai);
end $$;

create function public.proposition_lier_message(p_proposition uuid, p_message uuid) returns jsonb
language sql set search_path = public, extensions, pg_temp as $$
  update public.propositions set message_id = p_message where id = p_proposition
  returning jsonb_build_object('ok', true);
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Données pour choisir le livreur (section 7.1, points 1 et 3). Le classement lui-même est fait par le cœur.
-- Ne sont renvoyés que les livreurs disponibles, avec une position, à moins du plus grand rayon du départ, qui
-- n'ont pas déjà reçu cette course. Le cœur revérifie tout (statut, véhicule, âge de la position).
-- ---------------------------------------------------------------------------------------------------------------

create function public.attribution_candidats(p_course uuid, p_maintenant timestamptz default null) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v_now  timestamptz := coalesce(p_maintenant, now());
  v_c    public.courses%rowtype;
  v_d    public.devis%rowtype;
  v_max  numeric := (select max(r::numeric) from public.parametres_actifs pa, jsonb_array_elements_text(pa.valeur) r where pa.cle = 'attribution.rayons_km');
begin
  select * into v_c from public.courses where id = p_course;
  if not found then return jsonb_build_object('ok', false, 'code', 'course_inconnue'); end if;
  select * into v_d from public.devis where id = v_c.devis_id;
  if not found then return jsonb_build_object('ok', false, 'code', 'devis_manquant'); end if;

  return jsonb_build_object(
    'ok', true,
    'course', jsonb_build_object(
      'statut', v_c.statut,
      'vehicule', v_d.vehicule,
      'prix', v_d.prix,
      'distance_km', v_d.distance_km,
      'zone_depart', v_d.detail #>> '{zones,depart}',
      'zone_arrivee', v_d.detail #>> '{zones,arrivee}',
      'especes', (case when v_c.mode_paiement_course = 'especes' then v_d.prix else 0 end)
               + (case when v_c.mode_paiement_article = 'especes' then v_c.montant_article else 0 end),
      'valeur_declaree', v_c.valeur_declaree),
    'candidats', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', l.personne_id,
               'statut', l.statut,
               'disponibilite', l.disponibilite,
               'vehicule', l.vehicule,
               'score', l.score,
               'solde', public.solde_compte('livreur:' || l.personne_id),
               'nb_courses', (select count(*) from public.evenements_course e join public.courses k on k.id = e.course_id
                               where k.livreur_id = l.personne_id and e.vers_statut = 'livree'),
               'jours_activation', coalesce(floor(extract(epoch from v_now - l.active_le) / 86400)::int, 0),
               'distance_km', round((st_distance(p.point, v_d.depart) / 1000)::numeric, 3),
               'age_position_min', round((extract(epoch from clock_timestamp() - p.recue_le) / 60)::numeric, 2)))
        from public.livreurs l
        cross join lateral (select point, recue_le from public.positions where livreur_id = l.personne_id order by recue_le desc limit 1) p
       where l.disponibilite = 'disponible'
         and not exists (select 1 from public.propositions q where q.course_id = p_course and q.livreur_id = l.personne_id)
         -- Un livreur qui a déjà une proposition ouverte (pour une autre course) n'en reçoit pas une deuxième : il ne
         -- pourrait de toute façon en accepter qu'une, et l'autre course perdrait 60 s.
         and not exists (select 1 from public.propositions q2 where q2.livreur_id = l.personne_id and q2.reponse is null)
         and st_dwithin(p.point, v_d.depart, v_max * 1000)), '[]'::jsonb));
end $$;

-- État de la recherche d'une course : proposition ouverte, nombre de propositions, depuis quand on cherche.
create function public.attribution_etat(p_course uuid, p_maintenant timestamptz default null) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v_now timestamptz := coalesce(p_maintenant, now());
  v_c   public.courses%rowtype;
  v_o   public.propositions%rowtype;
  v_depuis timestamptz;
begin
  select * into v_c from public.courses where id = p_course;
  if not found then return jsonb_build_object('ok', false, 'code', 'course_inconnue'); end if;
  select max(le) into v_depuis from public.evenements_course where course_id = p_course and vers_statut = 'recherche';
  select * into v_o from public.propositions where course_id = p_course and reponse is null order by envoyee_le desc limit 1;
  return jsonb_build_object(
    'ok', true,
    'statut', v_c.statut,
    'numero', v_c.numero,
    -- Une proposition fermée sans jamais avoir pu partir (livreur injoignable) ne compte pas dans les 3.
    'propositions', (select count(*) from public.propositions
                      where course_id = p_course and (reponse is distinct from 'expiree' or message_id is not null)),
    'depuis_min', case when v_depuis is null then null else round((extract(epoch from v_now - v_depuis) / 60)::numeric, 2) end,
    'ouverte', case when v_o.id is null then null else jsonb_build_object(
      'id', v_o.id, 'livreur_id', v_o.livreur_id, 'message_id', v_o.message_id,
      'age_s', round(extract(epoch from v_now - v_o.envoyee_le)::numeric, 1)) end);
end $$;

-- Ferme une proposition restée sans réponse après le délai (le verrou de la course évite de croiser une acceptation).
-- `p_forcer` : ferme tout de suite, quand le message n'a pu partir sur aucun canal.
create function public.proposition_expirer(p_proposition uuid, p_maintenant timestamptz default null, p_forcer boolean default false)
returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_now   timestamptz := coalesce(p_maintenant, now());
  v_p     public.propositions%rowtype;
  v_delai integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'attribution.delai_proposition_s');
begin
  select * into v_p from public.propositions where id = p_proposition;
  if not found then return jsonb_build_object('ok', false, 'code', 'proposition_inconnue'); end if;
  perform 1 from public.courses where id = v_p.course_id for update;
  select * into v_p from public.propositions where id = p_proposition for update;
  if v_p.reponse is not null then return jsonb_build_object('ok', false, 'code', 'deja_repondu', 'reponse', v_p.reponse); end if;
  if not p_forcer and v_p.envoyee_le + make_interval(secs => v_delai) > v_now then
    return jsonb_build_object('ok', false, 'code', 'pas_encore');
  end if;
  update public.propositions set reponse = 'expiree', repondu_le = v_now where id = p_proposition;
  return jsonb_build_object('ok', true, 'code', 'expiree');
end $$;

-- 3 propositions sans succès ou 15 min sans livreur : la course passe « sans livreur » (section 7.1, point 8).
create function public.course_marquer_sans_livreur(p_course uuid, p_raison text) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare v_statut public.statut_course;
begin
  select statut into v_statut from public.courses where id = p_course for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'course_inconnue'); end if;
  if v_statut <> 'recherche' then return jsonb_build_object('ok', false, 'code', 'pas_en_recherche', 'statut', v_statut); end if;
  update public.propositions set reponse = 'expiree', repondu_le = now() where course_id = p_course and reponse is null;
  perform public.changer_statut(p_course, 'sans_livreur', 'systeme', null, jsonb_build_object('raison', p_raison));
  return jsonb_build_object('ok', true);
end $$;

create function public.attribution_courses_en_recherche() returns jsonb
language sql stable set search_path = public, extensions, pg_temp as $$
  select coalesce(jsonb_agg(id order by cree_le), '[]'::jsonb) from public.courses where statut = 'recherche';
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Temps estimé (section 7.4) : la base donne les mesures, le cœur calcule et arrondit.
-- ---------------------------------------------------------------------------------------------------------------

create function public.temps_donnees(p_course uuid, p_livreur uuid) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v_d public.devis%rowtype;
  v_approche numeric;
  v_nb integer;
  v_med numeric;
  v_jours integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'attribution.trajet_jours');
begin
  select d.* into v_d from public.devis d join public.courses c on c.devis_id = d.id where c.id = p_course;
  if not found then return jsonb_build_object('ok', false, 'code', 'devis_manquant'); end if;
  select round((st_distance(p.point, v_d.depart) / 1000)::numeric, 3) into v_approche
    from public.positions p where p.livreur_id = p_livreur order by p.recue_le desc limit 1;
  select count(*), percentile_cont(0.5) within group (order by m) into v_nb, v_med from (
    select extract(epoch from (l.le - r.le)) / 60 as m
      from public.courses k
      join public.devis dv on dv.id = k.devis_id
      join public.evenements_course l on l.course_id = k.id and l.vers_statut = 'livree'
      join public.evenements_course r on r.course_id = k.id and r.vers_statut = 'recuperee'
     where k.statut = 'livree'
       and l.le > now() - make_interval(days => v_jours)
       and dv.detail #>> '{zones,depart}' = v_d.detail #>> '{zones,depart}'
       and dv.detail #>> '{zones,arrivee}' = v_d.detail #>> '{zones,arrivee}') t;
  return jsonb_build_object('ok', true, 'approche_km', v_approche, 'distance_km', v_d.distance_km,
                            'trajet_nb', v_nb, 'trajet_mediane_min', round(v_med::numeric, 2));
end $$;

create function public.course_fixer_heure_estimee(p_course uuid, p_heure timestamptz) returns jsonb
language sql set search_path = public, extensions, pg_temp as $$
  update public.courses set heure_estimee = p_heure where id = p_course
  returning jsonb_build_object('ok', true);
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Score et niveaux (sections 7.2 et 7.3) : la base donne les mesures, le cœur calcule.
-- ---------------------------------------------------------------------------------------------------------------

create function public.livreur_statistiques(p_livreur uuid) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v_n     integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'livreur.score_nb_courses');
  v_marge integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'livreur.ponctualite_marge_min');
  v_jours integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'livreur.incident_grave_jours');
begin
  return (
    with livrees as (
      select c.id, c.heure_estimee, e.le as livree_le
        from public.courses c
        join public.evenements_course e on e.course_id = c.id and e.vers_statut = 'livree'
       where c.livreur_id = p_livreur
       order by e.le desc limit v_n),
    props as (
      select id, course_id, reponse, repondu_le from public.propositions
       where livreur_id = p_livreur and reponse is not null
       order by envoyee_le desc limit v_n),
    acceptees as (select * from props where reponse = 'acceptee')
    select jsonb_build_object(
      'nb_livrees_total', (select count(*) from public.evenements_course e join public.courses c on c.id = e.course_id
                            where c.livreur_id = p_livreur and e.vers_statut = 'livree'),
      'note_moyenne', (select round(avg(n.valeur)::numeric, 3) from public.notes n where n.pour = p_livreur and n.course_id in (select id from livrees)),
      'nb_notes', (select count(*) from public.notes n where n.pour = p_livreur and n.course_id in (select id from livrees)),
      'ponctuelles', (select count(*) from livrees where heure_estimee is not null and livree_le <= heure_estimee + make_interval(mins => v_marge)),
      'ponctualite_total', (select count(*) from livrees where heure_estimee is not null),
      'propositions', (select count(*) from props),
      'acceptees', (select count(*) from acceptees),
      'abandons', (select count(*) from acceptees a
                    where exists (select 1 from public.evenements_course ev
                                   where ev.course_id = a.course_id and ev.vers_statut = 'recherche'
                                     and ev.de_statut in ('acceptee', 'au_depart') and ev.le >= a.repondu_le
                                     and ev.le < coalesce((select min(p2.repondu_le) from public.propositions p2
                                                            where p2.course_id = a.course_id and p2.reponse = 'acceptee'
                                                              and p2.repondu_le > a.repondu_le), 'infinity'::timestamptz))),
      'incidents_graves', (select count(*) from public.incidents i
                            where i.personne_id = p_livreur
                              and i.type in ('argent_non_rendu', 'colis_ouvert', 'demarchage')
                              and i.cree_le > now() - make_interval(days => v_jours)),
      'statut', (select statut from public.livreurs where personne_id = p_livreur)));
end $$;

-- Applique le score et le niveau calculés par le cœur ; un changement de niveau est inscrit au journal des incidents.
create function public.livreur_appliquer_niveau(p_livreur uuid, p_score numeric, p_statut public.statut_livreur) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare v public.livreurs%rowtype;
begin
  select * into v from public.livreurs where personne_id = p_livreur for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'livreur_inconnu'); end if;
  -- Les niveaux « en attente », « suspendu » et « exclu » ne changent que par décision humaine.
  if v.statut not in ('nouveau', 'confirme', 'premium', 'surveillance') then
    return jsonb_build_object('ok', false, 'code', 'niveau_protege', 'statut', v.statut);
  end if;
  if p_statut not in ('nouveau', 'confirme', 'premium', 'surveillance') then
    return jsonb_build_object('ok', false, 'code', 'niveau_invalide');
  end if;
  update public.livreurs set score = p_score, statut = p_statut where personne_id = p_livreur;
  if p_statut <> v.statut then
    insert into public.incidents (personne_id, type, motif, decide_par)
    values (p_livreur, 'changement_niveau', v.statut || ' -> ' || p_statut || ' (score ' || p_score || ')', 'systeme');
  end if;
  return jsonb_build_object('ok', true, 'avant', v.statut, 'apres', p_statut, 'score', p_score);
end $$;

-- Droits : le serveur seulement.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and (p.proname like 'attribution\_%' or p.proname like 'proposition\_%'
            or p.proname in ('creer_proposition', 'course_marquer_sans_livreur', 'temps_donnees', 'course_fixer_heure_estimee',
                             'livreur_statistiques', 'livreur_appliquer_niveau', 'livreur_travaille', 'livreur_repondre_proposition'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
