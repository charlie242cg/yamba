set search_path = public, extensions;

-- Étape 8 : parcours client (WhatsApp, SMS), tickets et escalade, notes, choix quand aucun livreur n'accepte,
-- page de suivi. Comme pour le bot livreur, toute action passe par une fonction qui vérifie qui agit et verrouille la
-- course. Les fonctions renvoient du jsonb : { "ok": true|false, "code": "...", ... }.
-- Rien ici ne calcule d'argent : les écritures sont calculées par le cœur (TypeScript) et seulement enregistrées ici.

insert into public.parametres (cle, valeur, motif) values
  ('client.choix_sans_livreur_min',  '30',  'Section 8.3 : sans réponse en 30 min, la somme passe en crédit Yamba'),
  ('client.rayon_verification_km',   '8',   'Section 4 : un livreur doit être en ligne dans ce rayon avant de demander un paiement'),
  ('client.attente_livreur_h',       '24',  'Section 8.3 : « Me prévenir » vaut 24 h'),
  ('client.position_ancienne_min',   '5',   'Section 8.5 : au-delà, la page de suivi affiche « dernière position il y a X min »'),
  ('client.etat_conversation_h',     '2',   'Une commande abandonnée en cours de route est oubliée après ce délai')
on conflict do nothing;

alter table public.courses
  add column jeton_suivi        text not null unique
    default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  add column choix_propose_le   timestamptz;
comment on column public.courses.jeton_suivi is
  'Jeton non devinable de la page de suivi (section 8.5). Ne donne accès qu''à un résumé, jamais à un numéro de téléphone.';

alter table public.livreurs
  add column versements_geles boolean not null default false;
comment on column public.livreurs.versements_geles is
  'Alarme de niveau 3 (section 10.3) : aucun versement tant qu''un administrateur n''a pas levé le gel. À respecter par la liste des versements.';

-- État d'une conversation client en cours (commande en préparation, choix à faire). Une ligne par personne.
create table public.conversations_client (
  personne_id  uuid primary key references public.personnes (id),
  etape        text not null,
  donnees      jsonb not null default '{}',
  expire_le    timestamptz,
  cree_le      timestamptz not null default now(),
  modifie_le   timestamptz not null default now()
);
alter table public.conversations_client enable row level security;
create trigger poser_modifie_le before update on public.conversations_client
  for each row execute function public.poser_modifie_le();
grant select, insert, update, delete on public.conversations_client to service_role;

-- Commandes perdues faute de livreur, par zone et par heure (section 8.3 : pour savoir où recruter).
create table public.commandes_perdues (
  id          uuid primary key default gen_random_uuid(),
  course_id   uuid references public.courses (id),
  zone        text,
  ville       public.ville,
  moment      text not null check (moment in ('avant_paiement', 'apres_paiement')),
  cree_le     timestamptz not null default now(),
  modifie_le  timestamptz not null default now()
);
create index on public.commandes_perdues (cree_le);
alter table public.commandes_perdues enable row level security;
create trigger poser_modifie_le before update on public.commandes_perdues
  for each row execute function public.poser_modifie_le();
grant select, insert on public.commandes_perdues to service_role;

-- Une course qui passe « sans livreur » est comptée dans sa zone de départ.
create function public.compter_commande_perdue() returns trigger
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_zone text; v_ville public.ville;
begin
  if new.vers_statut = 'sans_livreur' then
    select z.nom, z.ville into v_zone, v_ville
    from public.courses c join public.devis d on d.id = c.devis_id
    cross join lateral public.zone_du_point(st_x(d.depart::geometry), st_y(d.depart::geometry)) z
    where c.id = new.course_id;
    insert into public.commandes_perdues (course_id, zone, ville, moment) values (new.course_id, v_zone, v_ville, 'apres_paiement');
  end if;
  return new;
end $$;
create trigger compter_commande_perdue after insert on public.evenements_course
  for each row execute function public.compter_commande_perdue();

-- ---------------------------------------------------------------------------------------------------------------
-- État de conversation
-- ---------------------------------------------------------------------------------------------------------------

create function public.client_etat_lire(p_personne uuid) returns jsonb
language sql stable set search_path = public, extensions, pg_temp as $$
  select coalesce(
    (select jsonb_build_object('etape', etape, 'donnees', donnees)
       from public.conversations_client
      where personne_id = p_personne and (expire_le is null or expire_le > now())),
    'null'::jsonb);
$$;

create function public.client_etat_ecrire(p_personne uuid, p_etape text, p_donnees jsonb, p_expire_s integer default null)
returns jsonb language sql set search_path = public, extensions, pg_temp as $$
  insert into public.conversations_client (personne_id, etape, donnees, expire_le)
  values (p_personne, p_etape, coalesce(p_donnees, '{}'),
          case when p_expire_s is null then null else now() + make_interval(secs => p_expire_s) end)
  on conflict (personne_id) do update
    set etape = excluded.etape, donnees = excluded.donnees, expire_le = excluded.expire_le
  returning jsonb_build_object('ok', true);
$$;

create function public.client_etat_effacer(p_personne uuid) returns jsonb
language sql set search_path = public, extensions, pg_temp as $$
  with d as (delete from public.conversations_client where personne_id = p_personne returning 1)
  select jsonb_build_object('ok', true);
$$;

-- Personnes qui ont demandé « Me prévenir » (section 8.3) et dont la demande n'a pas expiré.
create function public.client_attentes_livreur() returns jsonb
language sql stable set search_path = public, extensions, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('personne', personne_id, 'donnees', donnees)), '[]'::jsonb)
    from public.conversations_client
   where etape = 'attente_livreur' and (expire_le is null or expire_le > now());
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Ce que le bot doit savoir d'un client (fiche de confiance, consentements, course en cours)
-- ---------------------------------------------------------------------------------------------------------------

create function public.client_contexte(p_personne uuid) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_f       public.fiches_confiance%rowtype;
  v_nb      integer;
  v_max     integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'confiance.annulations_avant_blocage');
  v_fen     integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'confiance.annulations_fenetre_h');
  v_course  public.courses%rowtype;
  v_a_noter uuid;
  v_nom     text;
begin
  select nom into v_nom from public.personnes where id = p_personne;
  if not found then return jsonb_build_object('ok', false, 'code', 'personne_inconnue'); end if;
  insert into public.fiches_confiance (personne_id) values (p_personne) on conflict do nothing;
  select * into v_f from public.fiches_confiance where personne_id = p_personne;

  -- Plus de 3 commandes annulées par le client en 24 h : blocage temporaire (section 9.2).
  select count(*) into v_nb
    from public.evenements_course e join public.courses c on c.id = e.course_id
   where c.expediteur_id = p_personne and e.vers_statut = 'annulee' and e.par = 'client'
     and e.le > now() - make_interval(hours => v_fen);

  select * into v_course from public.courses
   where expediteur_id = p_personne and statut not in ('annulee', 'livree', 'retournee')
   order by cree_le desc limit 1;

  select c.id into v_a_noter from public.courses c
   where c.expediteur_id = p_personne and c.statut = 'livree' and c.livreur_id is not null
     and not exists (select 1 from public.notes n where n.course_id = c.id and n.de = p_personne)
   order by c.cree_le desc limit 1;

  return jsonb_build_object(
    'ok', true,
    'nom', v_nom,
    'statut_confiance', v_f.statut,
    'courses_reussies', v_f.courses_reussies,
    'dette', v_f.dette,
    'annulations_24h', v_nb,
    'bloque_temporaire', v_nb > v_max,
    'consentements', jsonb_build_object(
      'cgu', exists (select 1 from public.consentements where personne_id = p_personne and texte = 'cgu'),
      'colis_interdits', exists (select 1 from public.consentements where personne_id = p_personne and texte = 'colis_interdits')),
    'course_active', case when v_course.id is null then null else jsonb_build_object(
      'id', v_course.id, 'numero', v_course.numero, 'statut', v_course.statut, 'jeton', v_course.jeton_suivi) end,
    'course_a_noter', v_a_noter);
end $$;

create function public.client_consentir(p_personne uuid, p_texte public.type_consentement, p_version text, p_canal public.canal)
returns jsonb language plpgsql set search_path = public, extensions, pg_temp as $$
begin
  insert into public.consentements (personne_id, texte, version, canal)
  values (p_personne, p_texte, p_version, p_canal) on conflict (personne_id, texte, version) do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Avant le devis : livreurs proches, zone d'un quartier écrit en texte, brouillon
-- ---------------------------------------------------------------------------------------------------------------

-- Combien de livreurs disponibles, avec une position récente, dans le rayon autour d'un point.
create function public.client_livreurs_proches(p_lon double precision, p_lat double precision, p_rayon_km numeric default null)
returns jsonb language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v_rayon numeric := coalesce(p_rayon_km, (select (valeur #>> '{}')::numeric from public.parametres_actifs where cle = 'client.rayon_verification_km'));
  v_age   numeric := (select (valeur #>> '{}')::numeric from public.parametres_actifs where cle = 'attribution.position_max_age_min');
  v_pt    geography := st_setsrid(st_makepoint(p_lon, p_lat), 4326)::geography;
  v_nb    integer;
begin
  select count(*) into v_nb
    from public.livreurs l
    cross join lateral (select point, recue_le from public.positions where livreur_id = l.personne_id order by recue_le desc limit 1) p
   where l.disponibilite = 'disponible'
     and l.statut in ('nouveau', 'confirme', 'premium', 'surveillance')
     and p.recue_le > now() - make_interval(mins => v_age::int)
     and st_dwithin(p.point, v_pt, v_rayon * 1000);
  return jsonb_build_object('ok', true, 'nombre', v_nb, 'rayon_km', v_rayon);
end $$;

-- Centre d'un quartier ou arrondissement écrit en texte (sans accents ni majuscules). Approximatif : le bot le dit.
create function public.client_zone_centre(p_nom text, p_ville public.ville default null) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v_n text := regexp_replace(translate(lower(p_nom), 'àâäéèêëîïôöùûüç', 'aaaeeeeiioouuuc'), '[^a-z0-9]+', '', 'g');
  v_nom text; v_ville public.ville; v_lon double precision; v_lat double precision;
begin
  select z.nom, z.ville, st_x(st_pointonsurface(z.polygone::geometry)), st_y(st_pointonsurface(z.polygone::geometry))
    into v_nom, v_ville, v_lon, v_lat
    from public.zones z
   where z.active and (p_ville is null or z.ville = p_ville)
     and regexp_replace(translate(lower(z.nom), 'àâäéèêëîïôöùûüç', 'aaaeeeeiioouuuc'), '[^a-z0-9]+', '', 'g') = v_n
   order by z.nom limit 1;
  if not found then return jsonb_build_object('ok', false, 'code', 'zone_inconnue'); end if;
  return jsonb_build_object('ok', true, 'nom', v_nom, 'ville', v_ville, 'lon', v_lon, 'lat', v_lat);
end $$;

create function public.client_creer_brouillon(
  p_personne uuid, p_canal public.canal, p_destinataire_tel text default null, p_valeur_declaree bigint default null
) returns jsonb language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_ctx jsonb := public.client_contexte(p_personne);
  v_id  uuid;
  v_c   public.courses%rowtype;
begin
  if v_ctx ->> 'statut_confiance' = 'bloque' then return jsonb_build_object('ok', false, 'code', 'bloque'); end if;
  if (v_ctx ->> 'bloque_temporaire')::boolean then return jsonb_build_object('ok', false, 'code', 'bloque_temporaire'); end if;
  if not ((v_ctx #>> '{consentements,cgu}')::boolean and (v_ctx #>> '{consentements,colis_interdits}')::boolean) then
    return jsonb_build_object('ok', false, 'code', 'consentement');
  end if;

  -- Une seule commande en préparation à la fois : les brouillons et devis abandonnés sont fermés par le système.
  for v_id in select id from public.courses where expediteur_id = p_personne and statut in ('brouillon', 'devis') loop
    perform public.changer_statut(v_id, 'annulee', 'systeme', null, jsonb_build_object('raison', 'nouvelle_commande'));
  end loop;

  insert into public.courses (expediteur_id, destinataire_tel, canal_origine, valeur_declaree)
  values (p_personne, p_destinataire_tel, p_canal, p_valeur_declaree)
  returning * into v_c;
  return jsonb_build_object('ok', true, 'course', v_c.id, 'numero', v_c.numero, 'jeton', v_c.jeton_suivi);
end $$;

-- Rattache le devis à la course et la fait passer à « devis ».
create function public.client_attacher_devis(p_course uuid, p_personne uuid, p_devis uuid) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare v_c public.courses%rowtype;
begin
  select * into v_c from public.courses where id = p_course for update;
  if not found or v_c.expediteur_id <> p_personne then return jsonb_build_object('ok', false, 'code', 'course_inconnue'); end if;
  if v_c.statut <> 'brouillon' then return jsonb_build_object('ok', false, 'code', 'statut', 'statut', v_c.statut); end if;
  update public.courses set devis_id = p_devis where id = p_course;
  perform public.changer_statut(p_course, 'devis', 'systeme');
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Choix du paiement (section 9.1 : espèces seulement pour un client fiable)
-- ---------------------------------------------------------------------------------------------------------------

create function public.client_choisir_paiement(p_course uuid, p_personne uuid, p_mode text) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_c       public.courses%rowtype;
  v_d       public.devis%rowtype;
  v_f       public.fiches_confiance%rowtype;
  v_plafond bigint := (select (valeur #>> '{}')::bigint from public.parametres_actifs where cle = 'confiance.especes_client_fiable');
begin
  if p_mode not in ('en_ligne', 'especes') then return jsonb_build_object('ok', false, 'code', 'mode_inconnu'); end if;
  select * into v_c from public.courses where id = p_course for update;
  if not found or v_c.expediteur_id <> p_personne then return jsonb_build_object('ok', false, 'code', 'course_inconnue'); end if;
  if v_c.statut <> 'devis' then return jsonb_build_object('ok', false, 'code', 'statut', 'statut', v_c.statut); end if;
  select * into v_d from public.devis where id = v_c.devis_id;
  if v_d.expire_le <= now() then return jsonb_build_object('ok', false, 'code', 'devis_expire'); end if;

  if p_mode = 'especes' then
    select * into v_f from public.fiches_confiance where personne_id = p_personne;
    if v_f.statut is distinct from 'fiable' then return jsonb_build_object('ok', false, 'code', 'especes_refuse'); end if;
    if v_d.prix > v_plafond then return jsonb_build_object('ok', false, 'code', 'especes_plafond', 'plafond', v_plafond); end if;
    update public.courses set mode_paiement_course = 'especes' where id = p_course;
    perform public.changer_statut(p_course, 'recherche', 'systeme');
  else
    update public.courses set mode_paiement_course = 'en_ligne' where id = p_course;
    perform public.changer_statut(p_course, 'attente_paiement', 'client');
  end if;
  return jsonb_build_object('ok', true, 'numero', v_c.numero, 'prix', v_d.prix, 'mode', p_mode);
end $$;

-- Annulation d'une course qui n'a encore rien coûté. Après un paiement confirmé ou un livreur en route,
-- l'argent entre en jeu : le bot ouvre un ticket et un conseiller décide (section 8.2).
create function public.client_annuler(p_course uuid, p_personne uuid) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare v_c public.courses%rowtype;
begin
  select * into v_c from public.courses where id = p_course for update;
  if not found or v_c.expediteur_id <> p_personne then return jsonb_build_object('ok', false, 'code', 'course_inconnue'); end if;
  if v_c.statut not in ('brouillon', 'devis', 'attente_paiement') then
    return jsonb_build_object('ok', false, 'code', 'a_traiter', 'statut', v_c.statut);
  end if;
  if exists (select 1 from public.paiements where course_id = p_course and statut = 'confirme') then
    return jsonb_build_object('ok', false, 'code', 'a_traiter', 'statut', v_c.statut);
  end if;
  perform public.changer_statut(p_course, 'annulee', 'client', null, jsonb_build_object('raison', 'demande_client'));
  return jsonb_build_object('ok', true, 'numero', v_c.numero);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Notes et tickets
-- ---------------------------------------------------------------------------------------------------------------

create function public.client_noter(p_course uuid, p_personne uuid, p_valeur integer, p_motif text default null) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare v_c public.courses%rowtype;
begin
  if p_valeur not between 1 and 5 then return jsonb_build_object('ok', false, 'code', 'note_invalide'); end if;
  select * into v_c from public.courses where id = p_course;
  if not found or v_c.expediteur_id <> p_personne then return jsonb_build_object('ok', false, 'code', 'course_inconnue'); end if;
  if v_c.statut <> 'livree' or v_c.livreur_id is null then return jsonb_build_object('ok', false, 'code', 'pas_livree'); end if;
  insert into public.notes (course_id, de, pour, valeur, motif)
  values (p_course, p_personne, v_c.livreur_id, p_valeur, nullif(p_motif, ''))
  on conflict (course_id, de) do nothing;
  if not found then return jsonb_build_object('ok', false, 'code', 'deja_note'); end if;
  return jsonb_build_object('ok', true, 'livreur', v_c.livreur_id);
end $$;

-- Ouvre un ticket. Le même motif sur la même course ne crée pas un deuxième ticket ouvert.
-- Niveau 3 (alarme) : défaut prudent appliqué tout de suite (section 10.3) : course gelée si elle peut l'être, livreur
-- retiré des propositions, aucun versement. Rien de tout cela ne touche au grand livre.
create function public.ticket_ouvrir(
  p_personne uuid, p_course uuid, p_niveau integer, p_categorie text, p_resume text
) returns jsonb language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_id      uuid;
  v_c       public.courses%rowtype;
  v_effets  text[] := '{}';
  v_deja    boolean := false;
begin
  if p_niveau not between 1 and 3 then return jsonb_build_object('ok', false, 'code', 'niveau_invalide'); end if;
  select id into v_id from public.tickets
   where personne_id is not distinct from p_personne and course_id is not distinct from p_course
     and categorie is not distinct from p_categorie and statut <> 'clos' limit 1;
  if v_id is not null then
    v_deja := true;
    update public.tickets set niveau = greatest(niveau, p_niveau::smallint) where id = v_id and niveau < p_niveau;
  else
    insert into public.tickets (personne_id, course_id, niveau, categorie, resume)
    values (p_personne, p_course, p_niveau, p_categorie, left(p_resume, 500)) returning id into v_id;
  end if;

  if p_niveau = 3 and p_course is not null then
    select * into v_c from public.courses where id = p_course for update;
    if found then
      if exists (select 1 from public.transitions_course where de = v_c.statut and vers = 'incident' and 'systeme' = any (acteurs)) then
        perform public.changer_statut(p_course, 'incident', 'systeme', null, jsonb_build_object('raison', 'alarme', 'ticket', v_id));
        v_effets := array_append(v_effets, 'course_gelee');
      end if;
      if v_c.livreur_id is not null then
        update public.livreurs set disponibilite = 'hors_ligne', versements_geles = true where personne_id = v_c.livreur_id;
        v_effets := array_append(array_append(v_effets, 'livreur_retire'), 'versements_geles');
      end if;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'ticket', v_id, 'deja', v_deja, 'effets', to_jsonb(v_effets));
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Aucun livreur n'accepte (section 8.3)
-- ---------------------------------------------------------------------------------------------------------------

-- Ce qu'il faut pour calculer le remboursement ou le crédit, et pour savoir à qui parler.
create function public.client_sans_livreur_info(p_course uuid) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v_c public.courses%rowtype;
  v_d public.devis%rowtype;
  v_p public.paiements%rowtype;
begin
  select * into v_c from public.courses where id = p_course;
  if not found then return jsonb_build_object('ok', false, 'code', 'course_inconnue'); end if;
  select * into v_d from public.devis where id = v_c.devis_id;
  select * into v_p from public.paiements where course_id = p_course and statut = 'confirme' order by cree_le limit 1;
  return jsonb_build_object(
    'ok', true, 'statut', v_c.statut, 'numero', v_c.numero, 'client', v_c.expediteur_id,
    'mode', v_c.mode_paiement_course,
    'prix_affiche', coalesce((v_d.detail ->> 'prixAffiche')::bigint, v_d.prix + coalesce((v_d.detail ->> 'promo')::bigint, 0)),
    'promo', coalesce((v_d.detail ->> 'promo')::bigint, 0), 'prix', v_d.prix,
    'paiement', case when v_p.id is null then null else jsonb_build_object('id', v_p.id, 'montant', v_p.montant, 'payeur_tel', v_p.payeur_tel) end,
    'depuis', (select max(le) from public.evenements_course where course_id = p_course and vers_statut = 'sans_livreur'));
end $$;

-- Courses « sans livreur » : celles qui attendent qu'on propose le choix, et celles dont le délai de réponse est dépassé.
create function public.client_courses_sans_livreur(p_maintenant timestamptz default null) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v_now   timestamptz := coalesce(p_maintenant, now());
  v_delai integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'client.choix_sans_livreur_min');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'course', c.id, 'client', c.expediteur_id, 'propose', c.choix_propose_le is not null,
             'delai_depasse', c.choix_propose_le is not null and c.choix_propose_le + make_interval(mins => v_delai) <= v_now))
      from public.courses c where c.statut = 'sans_livreur'), '[]'::jsonb);
end $$;

create function public.client_choix_propose(p_course uuid, p_maintenant timestamptz default null) returns jsonb
language sql set search_path = public, extensions, pg_temp as $$
  update public.courses set choix_propose_le = coalesce(p_maintenant, now()) where id = p_course and statut = 'sans_livreur'
  returning jsonb_build_object('ok', true);
$$;

-- Applique le choix du client en UNE transaction : écritures du grand livre (calculées par le cœur), versement à payer
-- à la main si remboursement, puis changement d'état. Rejouable : une course déjà réglée renvoie « deja_traite ».
--   p_choix : 'attendre' | 'credit' | 'remboursement' | 'annuler'
--   p_par   : 'client' (il a répondu) ou 'systeme' (délai de 30 min dépassé)
create function public.client_sans_livreur_appliquer(
  p_course uuid, p_choix text, p_par public.acteur, p_ecritures jsonb default '[]', p_versement jsonb default null
) returns jsonb language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_c public.courses%rowtype;
begin
  if p_choix not in ('attendre', 'credit', 'remboursement', 'annuler') then return jsonb_build_object('ok', false, 'code', 'choix_inconnu'); end if;
  if p_par not in ('client', 'systeme') then return jsonb_build_object('ok', false, 'code', 'acteur_invalide'); end if;
  select * into v_c from public.courses where id = p_course for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'course_inconnue'); end if;
  if v_c.statut <> 'sans_livreur' then return jsonb_build_object('ok', false, 'code', 'deja_traite', 'statut', v_c.statut); end if;

  if p_choix = 'attendre' then
    update public.courses set choix_propose_le = null where id = p_course;
    perform public.changer_statut(p_course, 'recherche', p_par, null, jsonb_build_object('choix', 'attendre'));
    return jsonb_build_object('ok', true, 'choix', 'attendre');
  end if;

  if jsonb_array_length(coalesce(p_ecritures, '[]')) > 0 then
    perform public.poster_ecritures(p_ecritures);
  end if;
  if p_choix = 'remboursement' then
    if p_versement is null then return jsonb_build_object('ok', false, 'code', 'versement_manquant'); end if;
    insert into public.versements (beneficiaire_id, numero, montant, type, paiement_id, cle_unique)
    values (v_c.expediteur_id, p_versement ->> 'numero', (p_versement ->> 'montant')::bigint, 'remboursement',
            (p_versement ->> 'paiement_id')::uuid, p_versement ->> 'cle_unique')
    on conflict (cle_unique) do nothing;
  end if;
  perform public.changer_statut(p_course, 'annulee', p_par, null, jsonb_build_object('choix', p_choix));
  return jsonb_build_object('ok', true, 'choix', p_choix);
end $$;

-- Avant paiement : aucun livreur dans le rayon. La demande est comptée (par zone et par heure) pour le rapport.
create function public.client_noter_commande_perdue(p_lon double precision, p_lat double precision) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare v_z record;
begin
  select * into v_z from public.zone_du_point(p_lon, p_lat);
  insert into public.commandes_perdues (zone, ville, moment) values (v_z.nom, v_z.ville, 'avant_paiement');
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Page de suivi (section 8.5). Elle ne montre ni numéro de téléphone ni adresse précise.
-- ---------------------------------------------------------------------------------------------------------------

create function public.suivi_course(p_jeton text) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v_c     public.courses%rowtype;
  v_d     public.devis%rowtype;
  v_nom   text;
  v_note  numeric;
  v_lon   double precision;
  v_lat   double precision;
  v_age   numeric;
  v_vieux integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'client.position_ancienne_min');
begin
  select * into v_c from public.courses where jeton_suivi = p_jeton;
  if not found then return jsonb_build_object('ok', false, 'code', 'introuvable'); end if;
  select * into v_d from public.devis where id = v_c.devis_id;
  if v_c.livreur_id is not null then
    select split_part(coalesce(nom, 'Livreur'), ' ', 1) into v_nom from public.personnes where id = v_c.livreur_id;
    select round(avg(valeur)::numeric, 1) into v_note from (
      select valeur from public.notes where pour = v_c.livreur_id order by cree_le desc limit 50) x;
    if v_c.statut in ('acceptee', 'au_depart', 'recuperee', 'a_destination') then
      select st_x(point::geometry), st_y(point::geometry), round((extract(epoch from now() - recue_le) / 60)::numeric, 1)
        into v_lon, v_lat, v_age from public.positions where livreur_id = v_c.livreur_id order by recue_le desc limit 1;
    end if;
  end if;
  return jsonb_build_object(
    'ok', true, 'numero', v_c.numero, 'statut', v_c.statut,
    'zone_depart', v_d.detail #>> '{zones,depart}', 'zone_arrivee', v_d.detail #>> '{zones,arrivee}',
    'heure_estimee', v_c.heure_estimee,
    'livreur', case when v_c.livreur_id is null then null else jsonb_build_object('prenom', v_nom, 'note', v_note) end,
    'position', case when v_lon is null then null else jsonb_build_object(
      'lon', v_lon, 'lat', v_lat, 'age_min', v_age, 'ancienne', v_age >= v_vieux) end,
    'etapes', (select coalesce(jsonb_agg(jsonb_build_object('statut', vers_statut, 'le', le) order by le), '[]'::jsonb)
                 from public.evenements_course where course_id = v_c.id));
end $$;

-- Dernier statut d'une course, pour « Où est mon colis ? » : la dernière course du client, ou celle d'un numéro donné.
create function public.client_course_pour_suivi(p_personne uuid, p_numero text default null) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare v_c public.courses%rowtype;
begin
  select * into v_c from public.courses
   where expediteur_id = p_personne and (p_numero is null or numero = p_numero)
   order by cree_le desc limit 1;
  if not found then return jsonb_build_object('ok', false, 'code', 'aucune_course'); end if;
  return jsonb_build_object('ok', true, 'id', v_c.id, 'numero', v_c.numero, 'statut', v_c.statut, 'jeton', v_c.jeton_suivi,
    'livreur_prenom', (select split_part(coalesce(nom, 'Livreur'), ' ', 1) from public.personnes where id = v_c.livreur_id),
    'heure_estimee', v_c.heure_estimee);
end $$;

-- Coût moyen de l'IA par course livrée sur 7 jours (section 10.4 : alerte au-delà de 20 FCFA).
create function public.ia_cout_par_course_7j() returns jsonb
language sql stable set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object(
    'cout_total', coalesce((select sum(cout) from public.journal_ia where cree_le > now() - interval '7 days'), 0),
    'courses', (select count(*) from public.evenements_course where vers_statut = 'livree' and le > now() - interval '7 days'));
$$;

create function public.ia_journaliser(
  p_tache text, p_modele text, p_entree jsonb, p_sortie jsonb, p_duree_ms integer, p_cout numeric
) returns jsonb language sql set search_path = public, extensions, pg_temp as $$
  insert into public.journal_ia (tache, modele, entree, sortie, duree_ms, cout)
  values (p_tache, p_modele, p_entree, p_sortie, greatest(p_duree_ms, 0), p_cout)
  returning jsonb_build_object('ok', true);
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Droits : le serveur seulement
-- ---------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  for f in
    select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and (p.proname like 'client\_%' or p.proname like 'ticket\_%' or p.proname like 'suivi\_%' or p.proname like 'ia\_%')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke all on function public.compter_commande_perdue() from public, anon, authenticated;
