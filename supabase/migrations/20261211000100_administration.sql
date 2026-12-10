-- Étape 10 : administration et lancement.
-- 1) Données nécessaires pour inscrire une course livrée dans le grand livre.
-- 2) Réglage du soir lisible par le serveur.
-- 3) Réconciliation du soir, alertes administrateur, rapport du jour.

-- ---------------------------------------------------------------------------------------------
-- 1. Comptabilisation d'une course livrée
-- ---------------------------------------------------------------------------------------------

-- Tout ce que le code d'argent doit connaître d'une course livrée (rien n'est calculé ici).
create function public.compta_course_info(p_course uuid) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare
  c public.courses;
  d public.devis;
  l public.livreurs;
  v_nb integer;
  v_livre timestamptz;
begin
  select * into c from public.courses where id = p_course;
  if not found then return jsonb_build_object('ok', false, 'code', 'course_inconnue'); end if;
  if c.statut <> 'livree' then return jsonb_build_object('ok', false, 'code', 'pas_livree'); end if;
  if c.livreur_id is null or c.mode_paiement_course is null or c.devis_id is null then
    return jsonb_build_object('ok', false, 'code', 'donnees_incompletes');
  end if;
  select * into d from public.devis where id = c.devis_id;
  select * into l from public.livreurs where personne_id = c.livreur_id;
  -- Le niveau se juge à l'instant de la livraison, pas à celui où l'écriture est faite (rattrapage possible).
  select coalesce(min(cree_le), c.modifie_le) into v_livre from public.evenements_course
   where course_id = c.id and vers_statut = 'livree';

  -- Courses livrées avant celle-ci : sert au bonus de parrainage (les 50 premières du filleul).
  select count(*) into v_nb from public.courses
   where livreur_id = c.livreur_id and statut = 'livree' and id <> c.id
     and (cree_le, id) < (c.cree_le, c.id);

  return jsonb_build_object(
    'ok', true,
    'course_id', c.id,
    'livreur_id', c.livreur_id,
    'statut_livreur', l.statut,
    'jours_activation', coalesce(floor(extract(epoch from v_livre - l.active_le) / 86400)::int, 0),
    'nb_courses', v_nb,
    'parrain_id', l.parrain_id,
    'prix', d.prix,
    'promo', coalesce((d.detail ->> 'promo')::bigint, 0),
    'prix_affiche', coalesce((d.detail ->> 'prixAffiche')::bigint, d.prix + coalesce((d.detail ->> 'promo')::bigint, 0)),
    'mode_course', c.mode_paiement_course,
    'expediteur_id', c.expediteur_id,
    'mode_article', c.mode_paiement_article,
    'montant_article', c.montant_article,
    'paye_en_ligne', coalesce((select sum(montant) from public.paiements where course_id = c.id and statut = 'confirme'), 0),
    'commercant_id', c.commercant_id
  );
end $$;

-- Courses livrées dont le grand livre n'a pas encore reçu l'écriture de livraison.
create function public.courses_a_comptabiliser(p_limite integer default 100) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select coalesce(jsonb_agg(x.id order by x.cree_le), '[]'::jsonb)
    from (select c.id, c.cree_le from public.courses c
           where c.statut = 'livree'
             and not exists (select 1 from public.ecritures e where e.cle_unique like 'livraison:' || c.id || '%')
           order by c.cree_le
           limit greatest(p_limite, 1)) x;
$$;

-- ---------------------------------------------------------------------------------------------
-- 2. Règlement du soir : lecture et création de versements par le serveur
-- ---------------------------------------------------------------------------------------------

create function public.reglement_lignes() returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'livreur_id', l.personne_id,
           'solde', coalesce(s.solde, 0),
           'en_attente', coalesce(v.en_attente, 0),
           'momo', l.momo) order by l.personne_id), '[]'::jsonb)
    from public.livreurs l
    left join public.soldes_comptes s on s.compte = 'livreur:' || l.personne_id
    left join (select beneficiaire_id, sum(montant) as en_attente
                 from public.versements
                where type = 'versement' and statut in ('du', 'en_liste')
                group by beneficiaire_id) v on v.beneficiaire_id = l.personne_id
   where l.statut not in ('en_attente', 'exclu');
$$;

create function public.reglement_creer_versement(
  p_livreur uuid, p_numero text, p_montant bigint, p_creneau timestamptz, p_cle text
) returns boolean
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_id uuid;
begin
  insert into public.versements (beneficiaire_id, numero, montant, type, statut, creneau, cle_unique)
  values (p_livreur, p_numero, p_montant, 'versement', 'du', p_creneau, p_cle)
  on conflict (cle_unique) do nothing
  returning id into v_id;
  return v_id is not null;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 3. Alertes administrateur et réconciliation
-- ---------------------------------------------------------------------------------------------

create table public.alertes_admin (
  id          uuid primary key default gen_random_uuid(),
  gravite     smallint not null check (gravite between 1 and 3),   -- 3 = à traiter tout de suite
  type        text not null,
  message     text not null,
  detail      jsonb not null default '{}',
  cle_unique  text unique,                                          -- une même alerte n'est créée qu'une fois
  statut      text not null default 'ouverte' check (statut in ('ouverte', 'traitee')),
  traitee_par uuid references public.personnes (id),
  traitee_le  timestamptz,
  cree_le     timestamptz not null default now(),
  modifie_le  timestamptz not null default now()
);
create index on public.alertes_admin (statut, gravite);
alter table public.alertes_admin enable row level security;

create function public.alerte_creer(p_gravite smallint, p_type text, p_message text, p_detail jsonb, p_cle text)
returns boolean
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_id uuid;
begin
  insert into public.alertes_admin (gravite, type, message, detail, cle_unique)
  values (p_gravite, p_type, p_message, coalesce(p_detail, '{}'), p_cle)
  on conflict (cle_unique) do nothing
  returning id into v_id;
  return v_id is not null;
end $$;

create function public.alerte_traiter(p_alerte uuid, p_admin uuid) returns boolean
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if not exists (select 1 from public.personnes where id = p_admin and 'admin' = any (roles)) then
    raise exception 'Réservé aux administrateurs' using errcode = '42501';
  end if;
  update public.alertes_admin
     set statut = 'traitee', traitee_par = p_admin, traitee_le = now(), modifie_le = now()
   where id = p_alerte and statut = 'ouverte';
  return found;
end $$;

-- Réconciliation du soir (section 12) : le grand livre, les paiements et les versements doivent s'accorder.
-- Renvoie la liste des écarts ; une liste vide veut dire « sans écart ».
create function public.reconciliation(p_jour date default (now() at time zone 'Africa/Brazzaville')::date)
returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare
  v_ecarts jsonb := '[]'::jsonb;
  r record;
  v_debut timestamptz := (p_jour::timestamp at time zone 'Africa/Brazzaville');
  v_fin   timestamptz := ((p_jour + 1)::timestamp at time zone 'Africa/Brazzaville');
  v_livrees integer;
  v_comptabilisees integer;
begin
  -- 1. Chaque course livrée du jour a ses écritures.
  select count(*) into v_livrees from public.courses c
   where c.statut = 'livree' and c.modifie_le >= v_debut and c.modifie_le < v_fin;
  select count(*) into v_comptabilisees from public.courses c
   where c.statut = 'livree' and c.modifie_le >= v_debut and c.modifie_le < v_fin
     and exists (select 1 from public.ecritures e where e.cle_unique like 'livraison:' || c.id || '%');
  if v_livrees <> v_comptabilisees then
    v_ecarts := v_ecarts || jsonb_build_object('type', 'course_non_comptabilisee',
      'nombre', v_livrees - v_comptabilisees);
  end if;

  -- 2. Chaque course livrée payée en ligne : le paiement confirmé couvre le prix.
  for r in
    select c.id, c.numero, d.prix, coalesce(sum(p.montant) filter (where p.statut = 'confirme'), 0) as paye
      from public.courses c
      join public.devis d on d.id = c.devis_id
      left join public.paiements p on p.course_id = c.id
     where c.statut = 'livree' and c.mode_paiement_course = 'en_ligne'
       and c.modifie_le >= v_debut and c.modifie_le < v_fin
     group by c.id, c.numero, d.prix, c.mode_paiement_article, c.montant_article
    having coalesce(sum(p.montant) filter (where p.statut = 'confirme'), 0)
           < d.prix + case when c.mode_paiement_article = 'prepaye' then c.montant_article else 0 end
  loop
    v_ecarts := v_ecarts || jsonb_build_object('type', 'livree_sans_paiement', 'course', r.numero,
      'prix', r.prix, 'paye', r.paye);
  end loop;

  -- 3. Lot par lot : la somme des écritures d'une livraison en ligne vaut le montant payé (prix - promo),
  --    et vaut 0 pour des espèces (le livreur est débité de ce qu'il encaisse).
  for r in
    select c.numero, c.mode_paiement_course as mode,
           d.prix + case when c.mode_paiement_article = 'prepaye' then c.montant_article else 0 end as prix,
           coalesce(sum(e.montant) filter (where e.type not like 'bonus_%' and e.type not like 'cout_bonus_%'), 0) as somme
      from public.courses c
      join public.devis d on d.id = c.devis_id
      join public.ecritures e on e.course_id = c.id and e.cle_unique like 'livraison:' || c.id || '%'
     where c.statut = 'livree' and c.modifie_le >= v_debut and c.modifie_le < v_fin
     group by c.numero, c.mode_paiement_course, d.prix, c.mode_paiement_article, c.montant_article
    having (c.mode_paiement_course = 'especes' and coalesce(sum(e.montant) filter (where e.type not like 'bonus_%' and e.type not like 'cout_bonus_%'), 0) <> 0)
        or (c.mode_paiement_course = 'en_ligne'
            and coalesce(sum(e.montant) filter (where e.type not like 'bonus_%' and e.type not like 'cout_bonus_%'), 0)
                <> d.prix + case when c.mode_paiement_article = 'prepaye' then c.montant_article else 0 end)
  loop
    v_ecarts := v_ecarts || jsonb_build_object('type', 'lot_desequilibre', 'course', r.numero,
      'mode', r.mode, 'attendu', case when r.mode = 'en_ligne' then r.prix else 0 end, 'obtenu', r.somme);
  end loop;

  -- 4. Un versement payé a bien sa sortie dans le grand livre : même compte, même référence, même montant.
  for r in
    select v.id, v.montant from public.versements v
     where v.statut = 'paye'
       and v.montant <> coalesce((select -sum(e.montant) from public.ecritures e
                                   where e.compte = public.versement_compte(v.id)
                                     and e.cle_unique like '%:' || v.reference_transaction || '|%'), 0)
  loop
    v_ecarts := v_ecarts || jsonb_build_object('type', 'versement_sans_ecriture', 'versement', r.id, 'montant', r.montant);
  end loop;

  -- 5. Paiements en attente depuis trop longtemps.
  for r in
    select p.id, p.montant from public.paiements p
     where p.statut = 'en_attente' and p.cree_le < now() - interval '1 hour'
  loop
    v_ecarts := v_ecarts || jsonb_build_object('type', 'paiement_bloque', 'paiement', r.id, 'montant', r.montant);
  end loop;

  return jsonb_build_object(
    'jour', p_jour,
    'livrees', v_livrees,
    'comptabilisees', v_comptabilisees,
    'ecarts', v_ecarts,
    'sans_ecart', jsonb_array_length(v_ecarts) = 0);
end $$;


create function public.alertes_ouvertes(p_limite integer default 20) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(a) order by a.gravite desc, a.cree_le), '[]'::jsonb)
    from (select id, gravite, type, message, cree_le from public.alertes_admin
           where statut = 'ouverte' order by gravite desc, cree_le limit greatest(p_limite, 1)) a;
$$;

-- Rapport du jour (section 12) : tout est lu dans la base, rien n'est calculé à la main ailleurs.
create function public.rapport_jour(p_jour date default (now() at time zone 'Africa/Brazzaville')::date)
returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare
  v_debut timestamptz := (p_jour::timestamp at time zone 'Africa/Brazzaville');
  v_fin   timestamptz := ((p_jour + 1)::timestamp at time zone 'Africa/Brazzaville');
begin
  return jsonb_build_object(
    'jour', p_jour,
    'courses_creees',   (select count(*) from public.courses where cree_le >= v_debut and cree_le < v_fin),
    'courses_livrees',  (select count(*) from public.courses where statut = 'livree' and modifie_le >= v_debut and modifie_le < v_fin),
    'courses_annulees', (select count(*) from public.courses where statut = 'annulee' and modifie_le >= v_debut and modifie_le < v_fin),
    'courses_sans_livreur', (select count(*) from public.courses where statut = 'sans_livreur' and modifie_le >= v_debut and modifie_le < v_fin),
    'chiffre_affaires', (select coalesce(sum(d.prix), 0) from public.courses c join public.devis d on d.id = c.devis_id
                          where c.statut = 'livree' and c.modifie_le >= v_debut and c.modifie_le < v_fin),
    'encaisse_en_ligne', (select coalesce(sum(montant), 0) from public.paiements
                           where statut = 'confirme' and verifie_le >= v_debut and verifie_le < v_fin),
    'commission', (select coalesce(sum(montant), 0) from public.ecritures
                    where compte = 'commission' and cree_le >= v_debut and cree_le < v_fin),
    'especes_chez_livreurs', (select coalesce(-sum(solde) filter (where solde < 0), 0) from public.soldes_comptes where compte like 'livreur:%'),
    'a_verser_livreurs', (select coalesce(sum(montant), 0) from public.versements where type = 'versement' and statut in ('du', 'en_liste')),
    'remboursements_a_payer', (select coalesce(sum(montant), 0) from public.versements where type = 'remboursement' and statut in ('du', 'en_liste')),
    'tickets_ouverts', (select count(*) from public.tickets where statut <> 'clos'),
    'alertes_ouvertes', (select count(*) from public.alertes_admin where statut = 'ouverte'),
    'livreurs_actifs', (select count(*) from public.livreurs where statut in ('nouveau', 'confirme', 'premium')),
    'livreurs_en_ligne', (select count(*) from public.livreurs where disponibilite <> 'hors_ligne')
  );
end $$;

-- Contrôle de santé : ce qui doit alerter un humain (modes dégradés, section 15).
create function public.sante(p_maintenant timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare
  v_pb jsonb := '[]'::jsonb;
  n integer;
begin
  select count(*) into n from public.paiements where statut = 'en_attente' and cree_le < p_maintenant - interval '20 minutes';
  if n > 0 then v_pb := v_pb || jsonb_build_object('code', 'paiements_bloques', 'nombre', n); end if;

  select count(*) into n from public.courses where statut = 'recherche' and modifie_le < p_maintenant - interval '10 minutes';
  if n > 0 then v_pb := v_pb || jsonb_build_object('code', 'recherche_trop_longue', 'nombre', n); end if;

  select count(*) into n from public.courses where statut = 'livree'
     and modifie_le < p_maintenant - interval '10 minutes'
     and not exists (select 1 from public.ecritures e where e.cle_unique like 'livraison:' || courses.id || '%');
  if n > 0 then v_pb := v_pb || jsonb_build_object('code', 'livraisons_non_comptabilisees', 'nombre', n); end if;

  select count(*) into n from public.messages where sens = 'sortant' and statut_envoi = 'echec' and cree_le > p_maintenant - interval '1 hour';
  if n >= 5 then v_pb := v_pb || jsonb_build_object('code', 'envois_en_echec', 'nombre', n); end if;

  select count(*) into n from public.alertes_admin where statut = 'ouverte' and gravite = 3;
  if n > 0 then v_pb := v_pb || jsonb_build_object('code', 'alertes_graves_ouvertes', 'nombre', n); end if;

  return jsonb_build_object('ok', jsonb_array_length(v_pb) = 0, 'problemes', v_pb, 'a', p_maintenant);
end $$;

-- Purge des données qui ne doivent pas être gardées (section 14) : positions et messages anciens.
create function public.purger_donnees(p_maintenant timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_jours integer := (select (valeur #>> '{}')::integer from public.parametres_actifs where cle = 'donnees.conservation_positions_jours');
  v_mois  integer := (select (valeur #>> '{}')::integer from public.parametres_actifs where cle = 'donnees.conservation_messages_mois');
  n_pos integer; n_msg integer;
begin
  if v_jours is null or v_mois is null then raise exception 'Paramètres de conservation absents'; end if;
  delete from public.positions where recue_le < p_maintenant - make_interval(days => v_jours);
  get diagnostics n_pos = row_count;
  delete from public.messages where cree_le < p_maintenant - make_interval(months => v_mois);
  get diagnostics n_msg = row_count;
  return jsonb_build_object('positions', n_pos, 'messages', n_msg);
end $$;

-- ---------------------------------------------------------------------------------------------
-- 4. Versement : jamais plus que le solde du compte
-- ---------------------------------------------------------------------------------------------
create or replace function public.versement_marquer_paye(
  p_versement uuid, p_reference text, p_admin uuid, p_ecritures jsonb
) returns jsonb language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_v       public.versements%rowtype;
  v_compte  text;
  v_total   bigint;
  v_hors    integer;
begin
  if p_reference is null or length(btrim(p_reference)) < 3 then return jsonb_build_object('ok', false, 'code', 'reference_manquante'); end if;
  if not exists (select 1 from public.personnes where id = p_admin and 'admin' = any (roles)) then
    return jsonb_build_object('ok', false, 'code', 'pas_administrateur');
  end if;
  select * into v_v from public.versements where id = p_versement for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'inconnu'); end if;
  if v_v.statut = 'paye' then return jsonb_build_object('ok', false, 'code', 'deja_paye'); end if;
  if v_v.statut = 'retire' then return jsonb_build_object('ok', false, 'code', 'retire'); end if;
  if not public.versement_numero_conforme(p_versement) then return jsonb_build_object('ok', false, 'code', 'numero_non_conforme'); end if;
  if exists (select 1 from public.livreurs where personne_id = v_v.beneficiaire_id and versements_geles) then
    return jsonb_build_object('ok', false, 'code', 'versements_geles');
  end if;

  v_compte := public.versement_compte(p_versement);
  if jsonb_typeof(p_ecritures) is distinct from 'array' then return jsonb_build_object('ok', false, 'code', 'ecritures_invalides'); end if;
  select coalesce(sum((x ->> 'montant')::bigint) filter (where x ->> 'compte' = v_compte), 0),
         count(*) filter (where x ->> 'compte' is distinct from v_compte)
    into v_total, v_hors from jsonb_array_elements(p_ecritures) x;
  if v_hors > 0 or v_total <> -v_v.montant then return jsonb_build_object('ok', false, 'code', 'ecritures_invalides'); end if;

  -- On ne paie jamais plus que ce que le compte contient (livreur ou commerçant) : sinon le solde passerait en négatif.
  if v_compte not like 'client:%' and public.solde_compte(v_compte) < v_v.montant then
    return jsonb_build_object('ok', false, 'code', 'solde_insuffisant');
  end if;

  begin
    update public.versements
       set statut = 'paye', reference_transaction = btrim(p_reference), paye_par = p_admin
     where id = p_versement;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'code', 'reference_deja_utilisee');
  end;
  perform public.poster_ecritures(p_ecritures);
  return jsonb_build_object('ok', true, 'montant', v_v.montant, 'type', v_v.type, 'compte', v_compte);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Droits : le serveur seul (clé de service) appelle ces fonctions.
-- ---------------------------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('compta_course_info', 'courses_a_comptabiliser', 'reglement_lignes',
                         'reglement_creer_versement', 'alerte_creer', 'alerte_traiter', 'reconciliation',
                         'alertes_ouvertes', 'rapport_jour', 'sante', 'purger_donnees', 'versement_marquer_paye')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

revoke all on public.alertes_admin from anon, authenticated;
grant select, insert, update on public.alertes_admin to service_role;
