set search_path = public, extensions;

-- Étape 6 : bot livreur. Toute action d'un livreur passe par une fonction qui vérifie qui agit et verrouille la course.
-- Les fonctions renvoient du jsonb : { "ok": true|false, "code": "...", ... }, pour que le bot n'ait qu'à répondre.

alter table public.livreurs
  add column date_naissance  date,
  add column formation_ok_le timestamptz;

insert into public.parametres (cle, valeur, motif) values
  ('livreur.age_minimum',            '18',  'Section 11.1 : 18 ans au moins'),
  ('livreur.quiz_bonnes_reponses',   '8',   'Section 11.1 : 8 bonnes réponses sur 10'),
  ('livreur.quiz_essais',            '3',   'Section 11.1 : 3 essais'),
  ('livreur.documents_requis',
     '["piece_recto", "piece_verso", "permis", "carte_grise", "selfie_moto", "plaque"]', 'Section 11.1 : pièces demandées')
on conflict do nothing;

-- État de conversation d'un utilisateur Telegram (inscription en cours, saisie du code...). Une ligne par compte Telegram.
create table public.bot_etats (
  telegram_id  bigint primary key,
  nom          text not null,
  donnees      jsonb not null default '{}',
  expire_le    timestamptz,
  cree_le      timestamptz not null default now(),
  modifie_le   timestamptz not null default now()
);
alter table public.bot_etats enable row level security;
create trigger poser_modifie_le before update on public.bot_etats
  for each row execute function public.poser_modifie_le();
grant select, insert, update, delete on public.bot_etats to service_role;

-- Essais de code de remise (3 faux de suite bloquent la remise 10 minutes, section 9.2).
create table public.bot_tentatives_code (
  id          uuid primary key default gen_random_uuid(),
  course_id   uuid not null references public.courses (id),
  livreur_id  uuid not null references public.livreurs (personne_id),
  reussie     boolean not null,
  cree_le     timestamptz not null default now()
);
create index on public.bot_tentatives_code (course_id, cree_le desc);
alter table public.bot_tentatives_code enable row level security;
grant select, insert on public.bot_tentatives_code to service_role;

create function public.bot_etat_lire(p_telegram_id bigint) returns jsonb
language sql stable set search_path = public, extensions, pg_temp as $$
  select coalesce(
    (select jsonb_build_object('nom', nom, 'donnees', donnees)
       from public.bot_etats
      where telegram_id = p_telegram_id and (expire_le is null or expire_le > now())),
    'null'::jsonb);
$$;

create function public.bot_etat_ecrire(p_telegram_id bigint, p_nom text, p_donnees jsonb, p_expire_s integer default null)
returns jsonb language sql set search_path = public, extensions, pg_temp as $$
  insert into public.bot_etats (telegram_id, nom, donnees, expire_le)
  values (p_telegram_id, p_nom, coalesce(p_donnees, '{}'), case when p_expire_s is null then null else now() + make_interval(secs => p_expire_s) end)
  on conflict (telegram_id) do update
    set nom = excluded.nom, donnees = excluded.donnees, expire_le = excluded.expire_le
  returning jsonb_build_object('ok', true);
$$;

create function public.bot_etat_effacer(p_telegram_id bigint) returns jsonb
language sql set search_path = public, extensions, pg_temp as $$
  with d as (delete from public.bot_etats where telegram_id = p_telegram_id returning 1)
  select jsonb_build_object('ok', true);
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Inscription (section 11.1)
-- ---------------------------------------------------------------------------------------------------------------

-- Crée la fiche livreur « en attente » quand le dossier est complet.
create function public.inscription_creer_livreur(
  p_personne uuid, p_momo text, p_naissance date, p_nom text default null
) returns jsonb language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_age integer;
  v_min integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'livreur.age_minimum');
begin
  v_age := extract(year from age(current_date, p_naissance));
  if v_age < v_min then
    return jsonb_build_object('ok', false, 'code', 'trop_jeune', 'age', v_age);
  end if;
  if exists (select 1 from public.livreurs where personne_id = p_personne) then
    return jsonb_build_object('ok', false, 'code', 'deja_inscrit');
  end if;
  insert into public.livreurs (personne_id, momo, date_naissance) values (p_personne, p_momo, p_naissance);
  update public.personnes
     set roles = case when 'livreur' = any (roles) then roles else array_append(roles, 'livreur') end,
         nom = coalesce(p_nom, nom)
   where id = p_personne;
  return jsonb_build_object('ok', true);
end $$;

create function public.inscription_ajouter_document(p_personne uuid, p_type text, p_fichier text) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
begin
  if not exists (select 1 from public.livreurs where personne_id = p_personne) then
    return jsonb_build_object('ok', false, 'code', 'livreur_inconnu');
  end if;
  -- Un nouveau document du même type remplace l'ancien non validé.
  delete from public.documents_livreur where livreur_id = p_personne and type = p_type and valide_le is null;
  insert into public.documents_livreur (livreur_id, type, fichier) values (p_personne, p_type, p_fichier);
  return jsonb_build_object('ok', true);
end $$;

create function public.inscription_formation_reussie(p_personne uuid) returns jsonb
language sql set search_path = public, extensions, pg_temp as $$
  update public.livreurs set formation_ok_le = now() where personne_id = p_personne
  returning jsonb_build_object('ok', true);
$$;

create function public.inscription_consentement(p_personne uuid, p_texte public.type_consentement, p_version text) returns jsonb
language sql set search_path = public, extensions, pg_temp as $$
  insert into public.consentements (personne_id, texte, version, canal)
  values (p_personne, p_texte, p_version, 'telegram')
  on conflict (personne_id, texte, version) do nothing
  returning jsonb_build_object('ok', true);
$$;

-- Ce qui manque encore au dossier (documents, formation, charte).
create function public.inscription_manque(p_personne uuid) returns jsonb
language sql stable set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object(
    'documents', coalesce((
      select jsonb_agg(r) from jsonb_array_elements_text((select valeur from public.parametres_actifs where cle = 'livreur.documents_requis')) r
       where not exists (select 1 from public.documents_livreur d where d.livreur_id = p_personne and d.type = r)), '[]'::jsonb),
    'formation', not exists (select 1 from public.livreurs where personne_id = p_personne and formation_ok_le is not null),
    'charte', not exists (select 1 from public.consentements where personne_id = p_personne and texte = 'charte'));
$$;

-- Décision de l'administrateur. Seul un administrateur dont le compte Telegram est lié peut décider.
create function public.inscription_decider(p_livreur uuid, p_admin uuid, p_decision text, p_motif text default null) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_manque jsonb;
  v_statut public.statut_livreur;
begin
  if not exists (select 1 from public.personnes where id = p_admin and 'admin' = any (roles) and telegram_id is not null) then
    return jsonb_build_object('ok', false, 'code', 'non_autorise');
  end if;
  select statut into v_statut from public.livreurs where personne_id = p_livreur for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'livreur_inconnu'); end if;
  if v_statut <> 'en_attente' then return jsonb_build_object('ok', false, 'code', 'deja_decide', 'statut', v_statut); end if;

  if p_decision = 'valider' then
    v_manque := public.inscription_manque(p_livreur);
    if jsonb_array_length(v_manque -> 'documents') > 0 or (v_manque ->> 'formation')::boolean or (v_manque ->> 'charte')::boolean then
      return jsonb_build_object('ok', false, 'code', 'dossier_incomplet', 'manque', v_manque);
    end if;
    update public.livreurs set statut = 'nouveau', active_le = now() where personne_id = p_livreur;
    update public.documents_livreur set valide_par = p_admin, valide_le = now() where livreur_id = p_livreur and valide_le is null;
    return jsonb_build_object('ok', true, 'code', 'valide');
  elsif p_decision = 'refuser' then
    update public.livreurs set statut = 'exclu' where personne_id = p_livreur;
    insert into public.incidents (personne_id, type, motif, decide_par)
      values (p_livreur, 'inscription_refusee', p_motif, p_admin::text);
    return jsonb_build_object('ok', true, 'code', 'refuse');
  end if;
  return jsonb_build_object('ok', false, 'code', 'decision_inconnue');
end $$;

-- Le parrain confirme de son côté (section 11.1, point 8) : seulement un livreur confirmé ou premium.
create function public.inscription_confirmer_parrain(p_parrain uuid, p_filleul uuid) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
begin
  if not exists (select 1 from public.livreurs where personne_id = p_parrain and statut in ('confirme', 'premium')) then
    return jsonb_build_object('ok', false, 'code', 'parrain_non_eligible');
  end if;
  update public.livreurs set parrain_id = p_parrain where personne_id = p_filleul and parrain_id is null and p_parrain <> p_filleul;
  return jsonb_build_object('ok', found);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Disponibilité et position (section 7.5)
-- ---------------------------------------------------------------------------------------------------------------

create function public.livreur_enregistrer_position(p_livreur uuid, p_lon double precision, p_lat double precision,
                                                    p_precision real default null, p_recue_le timestamptz default clock_timestamp())
returns jsonb language plpgsql set search_path = public, extensions, pg_temp as $$
begin
  if p_lat not between -90 and 90 or p_lon not between -180 and 180 then
    return jsonb_build_object('ok', false, 'code', 'coordonnees_invalides');
  end if;
  if not exists (select 1 from public.livreurs where personne_id = p_livreur) then
    return jsonb_build_object('ok', false, 'code', 'livreur_inconnu');
  end if;
  insert into public.positions (livreur_id, point, precision_m, recue_le)
  values (p_livreur, st_setsrid(st_makepoint(p_lon, p_lat), 4326)::geography, p_precision, p_recue_le);
  return jsonb_build_object('ok', true);
end $$;

-- « Je travaille » : il faut être validé et avoir partagé sa position récemment.
create function public.livreur_travaille(p_livreur uuid) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v public.livreurs%rowtype;
  v_age_max integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'attribution.position_max_age_min');
begin
  select * into v from public.livreurs where personne_id = p_livreur for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'livreur_inconnu'); end if;
  if v.statut not in ('nouveau', 'confirme', 'premium') then
    return jsonb_build_object('ok', false, 'code', 'non_actif', 'statut', v.statut);
  end if;
  if v.disponibilite = 'en_course' then return jsonb_build_object('ok', false, 'code', 'en_course'); end if;
  if not exists (select 1 from public.positions where livreur_id = p_livreur and recue_le > now() - make_interval(mins => v_age_max)) then
    return jsonb_build_object('ok', false, 'code', 'position_requise');
  end if;
  update public.livreurs set disponibilite = 'disponible' where personne_id = p_livreur;
  return jsonb_build_object('ok', true, 'code', 'disponible');
end $$;

create function public.livreur_arrete(p_livreur uuid) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare v public.livreurs%rowtype;
begin
  select * into v from public.livreurs where personne_id = p_livreur for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'livreur_inconnu'); end if;
  if v.disponibilite = 'en_course' then return jsonb_build_object('ok', false, 'code', 'en_course'); end if;
  update public.livreurs set disponibilite = 'hors_ligne' where personne_id = p_livreur;
  return jsonb_build_object('ok', true, 'code', 'hors_ligne');
end $$;

-- Sans nouvelle position depuis 15 min, un livreur disponible passe hors ligne (à lancer chaque minute).
create function public.mettre_hors_ligne_inactifs() returns integer
language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_min integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'livreur.hors_ligne_sans_position_min');
  v_n integer;
begin
  with a_arreter as (
    select l.personne_id from public.livreurs l
     where l.disponibilite = 'disponible'
       and not exists (select 1 from public.positions p where p.livreur_id = l.personne_id and p.recue_le > now() - make_interval(mins => v_min))
     for update
  ), maj as (
    update public.livreurs l set disponibilite = 'hors_ligne' from a_arreter a where l.personne_id = a.personne_id returning 1
  ) select count(*) into v_n from maj;
  return v_n;
end $$;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('yamba-hors-ligne', '* * * * *', 'select public.mettre_hors_ligne_inactifs()');
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Propositions et acceptation (section 7.1, points 5 à 7)
-- ---------------------------------------------------------------------------------------------------------------

-- Crée une proposition (l'attribution de l'étape 7 choisit à qui). Un livreur ne revoit jamais une course déjà reçue.
create function public.creer_proposition(p_course uuid, p_livreur uuid) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_id uuid;
  v_delai integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'attribution.delai_proposition_s');
begin
  if not exists (select 1 from public.courses where id = p_course and statut = 'recherche') then
    return jsonb_build_object('ok', false, 'code', 'course_non_ouverte');
  end if;
  insert into public.propositions (course_id, livreur_id) values (p_course, p_livreur)
    on conflict (course_id, livreur_id) do nothing returning id into v_id;
  if v_id is null then return jsonb_build_object('ok', false, 'code', 'deja_proposee'); end if;
  return jsonb_build_object('ok', true, 'proposition_id', v_id, 'delai_s', v_delai);
end $$;

-- Génère un code de remise à 4 chiffres ; seul son empreinte est gardée (jamais le code en clair).
create function public.empreinte_code(p_course uuid, p_code text) returns text
language sql immutable set search_path = public, extensions, pg_temp as $$
  select encode(sha256(convert_to(p_course::text || ':' || p_code, 'utf8')), 'hex');
$$;

-- Le livreur répond à sa proposition. L'acceptation est atomique : la course est verrouillée, un seul livreur l'obtient.
create function public.livreur_repondre_proposition(p_livreur uuid, p_reponse text, p_proposition uuid default null)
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

  -- Sans identifiant, la proposition ouverte la plus récente de ce livreur (il n'en a qu'une à la fois).
  select * into v_prop from public.propositions
   where livreur_id = p_livreur and (p_proposition is null or id = p_proposition)
   order by (reponse is null) desc, envoyee_le desc limit 1;
  if not found then return jsonb_build_object('ok', false, 'code', 'proposition_inconnue'); end if;

  -- Verrou de la course d'abord : deux livreurs qui acceptent en même temps se suivent, ils ne se croisent pas.
  select * into v_course from public.courses where id = v_prop.course_id for update;
  select * into v_prop from public.propositions where id = v_prop.id for update;

  if v_prop.reponse is not null then
    -- Proposition close parce qu'un autre livreur a pris la course : le message est « déjà prise ».
    if v_prop.reponse = 'expiree' and v_course.statut <> 'recherche' and v_course.livreur_id is distinct from p_livreur then
      return jsonb_build_object('ok', false, 'code', 'deja_prise');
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
  if v_livreur.statut not in ('nouveau', 'confirme', 'premium') or v_livreur.disponibilite <> 'disponible' then
    return jsonb_build_object('ok', false, 'code', 'indisponible');
  end if;

  v_code := lpad(((('x' || left(replace(gen_random_uuid()::text, '-', ''), 8))::bit(32)::bigint) % 10000)::text, 4, '0');
  update public.courses set code_remise_hash = public.empreinte_code(v_course.id, v_code) where id = v_course.id;
  perform public.changer_statut(v_course.id, 'acceptee', 'livreur', null, jsonb_build_object('proposition', v_prop.id), p_livreur);
  update public.propositions set reponse = 'acceptee', repondu_le = now() where id = v_prop.id;
  update public.propositions set reponse = 'expiree', repondu_le = now() where course_id = v_course.id and reponse is null and id <> v_prop.id;
  update public.livreurs set disponibilite = 'en_course' where personne_id = p_livreur;

  -- Le code n'est renvoyé qu'ici, au serveur, pour l'envoyer à l'expéditeur.
  return jsonb_build_object('ok', true, 'code', 'acceptee', 'course_id', v_course.id, 'numero', v_course.numero,
                            'expediteur_id', v_course.expediteur_id, 'code_remise', v_code);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Étapes de la course faites par le livreur (sections 7.5, 8.1, 9.2)
-- ---------------------------------------------------------------------------------------------------------------

create function public.livreur_course_en_cours(p_livreur uuid) returns uuid
language sql stable set search_path = public, extensions, pg_temp as $$
  select id from public.courses
   where livreur_id = p_livreur and statut in ('acceptee', 'au_depart', 'recuperee', 'a_destination')
   order by cree_le desc limit 1;
$$;

-- p_sms : la demande vient du SMS de secours, où l'on ne peut pas partager sa position. Sans position récente,
-- l'étape est acceptée mais marquée « à vérifier » ; avec une position récente, le contrôle GPS s'applique comme d'habitude.
create function public.livreur_avancer_course(p_livreur uuid, p_vers public.statut_course, p_code text default null,
                                              p_sms boolean default false) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_course   public.courses%rowtype;
  v_devis    public.devis%rowtype;
  v_pos      public.positions%rowtype;
  v_cible    geography;
  v_dist     integer;
  v_rayon    integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'livraison.rayon_arrive_m');
  v_verifier integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'livraison.rayon_a_verifier_m');
  v_age_max  integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'attribution.position_max_age_min');
  v_max_err  integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'livraison.code_erreurs_max');
  v_blocage  integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'livraison.code_blocage_min');
  v_detail   jsonb := '{}';
  v_erreurs  integer;
  v_dernier  timestamptz;
begin
  select * into v_course from public.courses where livreur_id = p_livreur
     and statut in ('acceptee', 'au_depart', 'recuperee', 'a_destination') order by cree_le desc limit 1 for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'aucune_course'); end if;

  if not ((v_course.statut, p_vers) in (('acceptee', 'au_depart'), ('au_depart', 'recuperee'), ('recuperee', 'a_destination'), ('a_destination', 'livree'))) then
    return jsonb_build_object('ok', false, 'code', 'etape_impossible', 'statut', v_course.statut);
  end if;

  select * into v_devis from public.devis where id = v_course.devis_id;

  -- Les deux « Arrivé » se contrôlent par GPS : dernière position récente et distance au point.
  if p_vers in ('au_depart', 'a_destination', 'livree') then
    select * into v_pos from public.positions where livreur_id = p_livreur order by recue_le desc limit 1;
    if not found or v_pos.recue_le < now() - make_interval(mins => v_age_max) then
      if not p_sms then
        return jsonb_build_object('ok', false, 'code', 'position_requise');
      end if;
      v_pos := null;
      v_detail := jsonb_build_object('sans_position', true, 'a_verifier', true);
    else
      v_cible := case when p_vers = 'au_depart' then v_devis.depart else v_devis.arrivee end;
      v_dist := round(st_distance(v_pos.point, v_cible))::int;
      v_detail := jsonb_build_object('distance_m', v_dist);
      if p_vers in ('au_depart', 'a_destination') and v_dist > v_rayon then
        return jsonb_build_object('ok', false, 'code', 'trop_loin', 'distance_m', v_dist, 'rayon_m', v_rayon);
      end if;
      if p_vers = 'livree' and v_dist > v_verifier then
        v_detail := v_detail || jsonb_build_object('a_verifier', true);
      end if;
    end if;
  end if;

  if p_vers = 'livree' then
    -- Trois codes faux de suite bloquent la remise 10 minutes (section 9.2).
    select count(*), max(cree_le) into v_erreurs, v_dernier from (
      select cree_le from public.bot_tentatives_code where course_id = v_course.id and reussie = false
       and cree_le > coalesce((select max(cree_le) from public.bot_tentatives_code where course_id = v_course.id and reussie), '-infinity')
       order by cree_le desc limit v_max_err) t;
    if v_erreurs >= v_max_err and v_dernier > now() - make_interval(mins => v_blocage) then
      return jsonb_build_object('ok', false, 'code', 'code_bloque', 'minutes', v_blocage);
    end if;
    if p_code is null or v_course.code_remise_hash is null
       or public.empreinte_code(v_course.id, p_code) <> v_course.code_remise_hash then
      insert into public.bot_tentatives_code (course_id, livreur_id, reussie) values (v_course.id, p_livreur, false);
      return jsonb_build_object('ok', false, 'code', 'code_faux', 'erreurs', coalesce(v_erreurs, 0) + 1, 'max', v_max_err);
    end if;
    insert into public.bot_tentatives_code (course_id, livreur_id, reussie) values (v_course.id, p_livreur, true);
  end if;

  perform public.changer_statut(v_course.id, p_vers, 'livreur',
            case when v_pos.id is not null then v_pos.point end, v_detail, null);
  if p_vers = 'livree' then
    update public.livreurs set disponibilite = 'disponible' where personne_id = p_livreur;
  end if;
  return jsonb_build_object('ok', true, 'code', p_vers::text, 'course_id', v_course.id, 'numero', v_course.numero) || v_detail;
end $$;

-- Problème signalé par le livreur : le cœur ouvre un ticket de niveau 2 et l'administrateur est alerté (étape 10).
create function public.livreur_signaler_probleme(p_livreur uuid, p_resume text default null) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare v_course uuid := public.livreur_course_en_cours(p_livreur);
begin
  insert into public.tickets (personne_id, course_id, niveau, categorie, resume)
  values (p_livreur, v_course, 2, 'probleme_livreur', coalesce(p_resume, 'Problème signalé par le livreur'));
  return jsonb_build_object('ok', true, 'course_id', v_course);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Menu du livreur (section 11.3)
-- ---------------------------------------------------------------------------------------------------------------

create function public.bot_menu_info(p_livreur uuid) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v_solde  bigint := public.solde_compte('livreur:' || p_livreur);
  v_caution_max bigint := (select (valeur #>> '{}')::bigint from public.parametres_actifs where cle = 'argent.caution_max');
  v_debut  timestamptz := date_trunc('day', now() at time zone 'Africa/Brazzaville') at time zone 'Africa/Brazzaville';
  v_l public.livreurs%rowtype;
begin
  select * into v_l from public.livreurs where personne_id = p_livreur;
  if not found then return jsonb_build_object('ok', false, 'code', 'livreur_inconnu'); end if;
  return jsonb_build_object(
    'ok', true,
    'solde', v_solde,
    'caution', greatest(0, least(v_solde, v_caution_max)),
    'especes_dues', greatest(0, -v_solde),
    'gains_du_jour', coalesce((select sum(montant) from public.ecritures
                                where compte = 'livreur:' || p_livreur and type like 'gain\_%' and cree_le >= v_debut), 0),
    'courses_du_jour', (select count(*) from public.evenements_course e join public.courses c on c.id = e.course_id
                         where c.livreur_id = p_livreur and e.vers_statut = 'livree' and e.cree_le >= v_debut),
    'score', v_l.score,
    'statut', v_l.statut,
    'disponibilite', v_l.disponibilite,
    'momo', v_l.momo);
end $$;

-- La course en cours du livreur, avec ce qu'il a le droit de voir : numéro de l'expéditeur pendant la course seulement
-- (section 9.2, démarchage), et un lien d'itinéraire vers le point à rejoindre.
create function public.bot_course_info(p_livreur uuid) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v_c public.courses%rowtype;
  v_d public.devis%rowtype;
  v_exp text;
  v_cible geography;
begin
  select * into v_c from public.courses where livreur_id = p_livreur
     and statut in ('acceptee', 'au_depart', 'recuperee', 'a_destination') order by cree_le desc limit 1;
  if not found then return jsonb_build_object('ok', false, 'code', 'aucune_course'); end if;
  select * into v_d from public.devis where id = v_c.devis_id;
  select telephone::text into v_exp from public.personnes where id = v_c.expediteur_id;
  v_cible := case when v_c.statut in ('acceptee', 'au_depart') then v_d.depart else v_d.arrivee end;
  return jsonb_build_object(
    'ok', true,
    'course_id', v_c.id,
    'numero', v_c.numero,
    'statut', v_c.statut,
    'zone_depart', v_d.detail #>> '{zones,depart}',
    'zone_arrivee', v_d.detail #>> '{zones,arrivee}',
    'expediteur_tel', v_exp,
    'cible_lon', st_x(v_cible::geometry),
    'cible_lat', st_y(v_cible::geometry));
end $$;

-- Les administrateurs joignables (rôle admin et compte Telegram lié).
create function public.bot_admins() returns jsonb
language sql stable set search_path = public, extensions, pg_temp as $$
  select coalesce(jsonb_agg(id), '[]'::jsonb) from public.personnes where 'admin' = any (roles) and telegram_id is not null;
$$;

-- Retrouve une personne par son numéro (parrain) ; renvoie aussi son niveau de livreur s'il en a un.
create function public.bot_trouver_personne(p_telephone text) returns jsonb
language sql stable set search_path = public, extensions, pg_temp as $$
  select coalesce(
    (select jsonb_build_object('id', p.id, 'livreur_statut', l.statut)
       from public.personnes p left join public.livreurs l on l.personne_id = p.id
      where p.telephone = p_telephone),
    'null'::jsonb);
$$;

-- Droits : le serveur seulement.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and (p.proname like 'bot\_%' or p.proname like 'inscription\_%' or p.proname like 'livreur\_%'
            or p.proname in ('creer_proposition', 'empreinte_code', 'mettre_hors_ligne_inactifs'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
