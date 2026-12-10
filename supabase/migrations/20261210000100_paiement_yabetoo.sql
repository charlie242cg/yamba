-- Étape 9 : paiement en ligne (Yabetoo), vérification serveur, listes de versements à payer à la main.
--
-- Règles de fond (section 6) :
--   * le montant d'un paiement vient du devis enregistré, jamais d'un message ;
--   * un paiement n'est « confirmé » qu'après revérification auprès de Yabetoo (faite par le serveur, voir le cœur) ;
--   * le serveur ne sait pas envoyer d'argent : les versements et remboursements sont payés à la main,
--     puis la référence de la transaction est saisie ici ; sans référence, rien n'est marqué payé.

insert into public.parametres (cle, valeur, motif) values
  ('paiement.expiration_min',         '15', 'Section 6.1 : la demande de paiement expire après 15 minutes'),
  ('paiement.verification_apres_min', '2',  'Étape 9 : un paiement en attente est revérifié auprès de Yabetoo après ce délai (filet de sécurité du webhook)')
on conflict do nothing;

alter table public.paiements
  add column operateur text check (operateur in ('mtn', 'airtel')),
  add column charge_yabetoo text;
comment on column public.paiements.reference_yabetoo is 'Identifiant de l''intention de paiement chez Yabetoo (pi_…), stable : sert à rapprocher les notifications.';
comment on column public.paiements.charge_yabetoo is 'Identifiant de la charge (ch_…), connu une fois le paiement réussi.';

-- ---------------------------------------------------------------------------------------------------------------
-- Création d'une demande de paiement
-- ---------------------------------------------------------------------------------------------------------------

-- Le montant est lu dans le devis de la course : le client ne peut pas le choisir. Une seule demande à la fois par course
-- (anti double prélèvement) ; après un échec ou l'expiration, on peut en refaire une.
create function public.paiement_creer(p_course uuid, p_payeur_tel text, p_operateur text) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_c   public.courses%rowtype;
  v_d   public.devis%rowtype;
  v_exp integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'paiement.expiration_min');
  v_id  uuid;
begin
  if p_operateur not in ('mtn', 'airtel') then return jsonb_build_object('ok', false, 'code', 'operateur_inconnu'); end if;
  select * into v_c from public.courses where id = p_course for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'course_inconnue'); end if;
  if v_c.statut <> 'attente_paiement' or v_c.mode_paiement_course is distinct from 'en_ligne' then
    return jsonb_build_object('ok', false, 'code', 'statut', 'statut', v_c.statut);
  end if;
  if exists (select 1 from public.paiements where course_id = p_course and statut = 'confirme') then
    return jsonb_build_object('ok', false, 'code', 'deja_paye');
  end if;
  if exists (select 1 from public.paiements
              where course_id = p_course and statut = 'en_attente' and cree_le > now() - make_interval(mins => v_exp)) then
    return jsonb_build_object('ok', false, 'code', 'deja_en_cours');
  end if;
  select * into v_d from public.devis where id = v_c.devis_id;
  insert into public.paiements (course_id, payeur_tel, montant, operateur)
  values (p_course, p_payeur_tel::public.telephone, v_d.prix, p_operateur)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'paiement', v_id, 'montant', v_d.prix, 'numero', v_c.numero);
end $$;

-- Mémorise l'identifiant Yabetoo AVANT de confirmer : si la confirmation se perd, la notification retrouve le paiement.
create function public.paiement_lier_reference(p_paiement uuid, p_reference text) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
begin
  update public.paiements set reference_yabetoo = p_reference
   where id = p_paiement and reference_yabetoo is null and statut = 'en_attente';
  if not found then return jsonb_build_object('ok', false, 'code', 'deja_lie_ou_clos'); end if;
  return jsonb_build_object('ok', true);
end $$;

create function public.paiement_lire(p_id uuid default null, p_reference text default null) returns jsonb
language sql stable set search_path = public, extensions, pg_temp as $$
  select coalesce((
    select jsonb_build_object(
      'id', p.id, 'course', p.course_id, 'statut', p.statut, 'montant', p.montant, 'payeur_tel', p.payeur_tel,
      'operateur', p.operateur, 'reference', p.reference_yabetoo, 'charge', p.charge_yabetoo, 'cree_le', p.cree_le,
      'course_statut', c.statut)
      from public.paiements p join public.courses c on c.id = p.course_id
     where (p_id is not null and p.id = p_id) or (p_id is null and p_reference is not null and p.reference_yabetoo = p_reference)
     limit 1), jsonb_build_object('inconnu', true));
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Résultat d'un paiement (appelé APRÈS la revérification auprès de Yabetoo)
-- ---------------------------------------------------------------------------------------------------------------

-- p_montant_yabetoo : le montant relu chez Yabetoo (s'il est connu). Un montant différent ne confirme rien.
-- Un paiement réussi arrivé après l'annulation de la course reste enregistré (l'argent est bien reçu), mais
-- aucun mouvement automatique : un ticket est ouvert et un conseiller décide du remboursement.
create function public.paiement_confirmer(p_paiement uuid, p_charge text default null, p_montant_yabetoo bigint default null)
returns jsonb language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_p public.paiements%rowtype;
  v_c public.courses%rowtype;
begin
  select * into v_p from public.paiements where id = p_paiement for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'inconnu'); end if;
  if v_p.statut = 'confirme' then return jsonb_build_object('ok', true, 'deja', true, 'course', v_p.course_id); end if;
  if v_p.reference_yabetoo is null then return jsonb_build_object('ok', false, 'code', 'sans_reference'); end if;
  if p_montant_yabetoo is not null and p_montant_yabetoo <> v_p.montant then
    return jsonb_build_object('ok', false, 'code', 'montant_different', 'attendu', v_p.montant, 'recu', p_montant_yabetoo);
  end if;

  update public.paiements
     set statut = 'confirme', verifie_le = now(), charge_yabetoo = coalesce(p_charge, charge_yabetoo)
   where id = p_paiement;

  select * into v_c from public.courses where id = v_p.course_id for update;
  if v_c.statut = 'attente_paiement' then
    perform public.changer_statut(v_c.id, 'recherche', 'systeme', null, jsonb_build_object('paiement', p_paiement));
    return jsonb_build_object('ok', true, 'course', v_c.id, 'suite', 'recherche');
  end if;
  perform public.ticket_ouvrir(v_c.expediteur_id, v_c.id, 2, 'paiement_tardif',
    'Paiement de ' || v_p.montant || ' FCFA confirmé alors que la course ' || v_c.numero || ' est à l''état ' || v_c.statut
    || ' : à rembourser ou à rattacher, décision d''un conseiller.');
  return jsonb_build_object('ok', true, 'course', v_c.id, 'suite', 'tardif', 'statut', v_c.statut);
end $$;

-- Échec constaté chez Yabetoo (refus, code erroné, solde insuffisant).
create function public.paiement_echouer(p_paiement uuid) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare v_p public.paiements%rowtype;
begin
  select * into v_p from public.paiements where id = p_paiement for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'inconnu'); end if;
  if v_p.statut <> 'en_attente' then return jsonb_build_object('ok', true, 'deja', true, 'statut', v_p.statut, 'course', v_p.course_id); end if;
  update public.paiements set statut = 'echoue', verifie_le = now() where id = p_paiement;
  return jsonb_build_object('ok', true, 'course', v_p.course_id);
end $$;

-- Délai dépassé sans réussite : le paiement expire et la course est annulée (rien n'a été encaissé).
create function public.paiement_expirer(p_paiement uuid) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare
  v_p public.paiements%rowtype;
  v_c public.courses%rowtype;
begin
  select * into v_p from public.paiements where id = p_paiement for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'inconnu'); end if;
  if v_p.statut <> 'en_attente' then return jsonb_build_object('ok', true, 'deja', true, 'statut', v_p.statut, 'course', v_p.course_id); end if;
  update public.paiements set statut = 'expire', verifie_le = now() where id = p_paiement;
  select * into v_c from public.courses where id = v_p.course_id for update;
  if v_c.statut = 'attente_paiement'
     and not exists (select 1 from public.paiements where course_id = v_c.id and statut in ('confirme', 'en_attente')) then
    perform public.changer_statut(v_c.id, 'annulee', 'systeme', null, jsonb_build_object('raison', 'paiement_expire'));
    return jsonb_build_object('ok', true, 'course', v_c.id, 'annulee', true);
  end if;
  return jsonb_build_object('ok', true, 'course', v_c.id, 'annulee', false);
end $$;

-- Paiements encore en attente : ceux à revérifier (filet de sécurité de la notification) et ceux dont le délai est dépassé.
create function public.paiements_en_attente(p_maintenant timestamptz default null) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v_now timestamptz := coalesce(p_maintenant, now());
  v_exp integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'paiement.expiration_min');
  v_ver integer := (select (valeur #>> '{}')::int from public.parametres_actifs where cle = 'paiement.verification_apres_min');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', p.id, 'course', p.course_id, 'reference', p.reference_yabetoo,
             'a_verifier', p.reference_yabetoo is not null and p.cree_le + make_interval(mins => v_ver) <= v_now,
             'expire', p.cree_le + make_interval(mins => v_exp) <= v_now) order by p.cree_le)
      from public.paiements p where p.statut = 'en_attente'), '[]'::jsonb);
end $$;

-- Ce qu'il faut pour écrire au client après un résultat de paiement.
create function public.paiement_notification_info(p_paiement uuid) returns jsonb
language sql stable set search_path = public, extensions, pg_temp as $$
  select coalesce((
    select jsonb_build_object(
      'course', c.id, 'numero', c.numero, 'client', c.expediteur_id, 'jeton', c.jeton_suivi, 'prix', p.montant,
      'payeur_tel', p.payeur_tel, 'statut_course', c.statut)
      from public.paiements p join public.courses c on c.id = p.course_id where p.id = p_paiement), jsonb_build_object('inconnu', true));
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Listes à payer à la main (versements aux livreurs et commerçants, remboursements aux clients)
-- ---------------------------------------------------------------------------------------------------------------

-- Le numéro à payer doit être celui enregistré (livreur ou commerçant) ou celui du payeur (remboursement).
create function public.versement_numero_conforme(p_versement uuid) returns boolean
language sql stable set search_path = public, extensions, pg_temp as $$
  select case
    when v.type = 'remboursement' then
      exists (select 1 from public.paiements p where p.id = v.paiement_id and p.payeur_tel = v.numero)
    else
      exists (select 1 from public.livreurs l where l.personne_id = v.beneficiaire_id and l.momo = v.numero)
      or exists (select 1 from public.commercants k where k.personne_id = v.beneficiaire_id and k.momo = v.numero)
  end
  from public.versements v where v.id = p_versement;
$$;

-- Le compte du grand livre que ce versement fait baisser : le client (remboursement), le commerçant ou le livreur.
create function public.versement_compte(p_versement uuid) returns text
language sql stable set search_path = public, extensions, pg_temp as $$
  select case
    when v.type = 'remboursement' then 'client:' || v.beneficiaire_id
    when exists (select 1 from public.commercants k where k.personne_id = v.beneficiaire_id)
         and not exists (select 1 from public.livreurs l where l.personne_id = v.beneficiaire_id) then
      'commercant:' || (select k.id from public.commercants k where k.personne_id = v.beneficiaire_id order by k.cree_le limit 1)
    else 'livreur:' || v.beneficiaire_id end
  from public.versements v where v.id = p_versement;
$$;

create function public.versement_lire(p_versement uuid) returns jsonb
language sql stable set search_path = public, extensions, pg_temp as $$
  select coalesce((
    select jsonb_build_object('id', v.id, 'type', v.type, 'beneficiaire', v.beneficiaire_id, 'montant', v.montant,
                              'statut', v.statut, 'compte', public.versement_compte(v.id))
      from public.versements v where v.id = p_versement), jsonb_build_object('inconnu', true));
$$;

-- Liste à payer : seulement les lignes conformes. Les autres sont signalées à part, jamais payables d'ici.
create function public.versements_a_payer(p_jusqua timestamptz default null) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare
  v_a_payer jsonb;
  v_anom    jsonb;
begin
  with l as (
    select v.id, v.type, v.beneficiaire_id, p.nom, v.numero, v.montant, v.creneau,
           public.versement_numero_conforme(v.id) as conforme,
           coalesce((select li.versements_geles from public.livreurs li where li.personne_id = v.beneficiaire_id), false) as gele
      from public.versements v join public.personnes p on p.id = v.beneficiaire_id
     where v.statut in ('du', 'en_liste') and (p_jusqua is null or v.creneau is null or v.creneau <= p_jusqua))
  select
    coalesce(jsonb_agg(jsonb_build_object('id', id, 'type', type, 'beneficiaire', beneficiaire_id, 'nom', nom,
             'numero', numero, 'montant', montant, 'creneau', creneau) order by creneau nulls last, id) filter (where conforme and not gele), '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object('id', id, 'type', type, 'beneficiaire', beneficiaire_id, 'numero', numero,
             'montant', montant, 'motif', case when not conforme then 'numero_non_conforme' else 'versements_geles' end)
             order by id) filter (where not conforme or gele), '[]'::jsonb)
    into v_a_payer, v_anom
    from l;
  return jsonb_build_object(
    'a_payer', v_a_payer,
    'a_verifier', v_anom,
    'total', coalesce((select sum((x ->> 'montant')::bigint) from jsonb_array_elements(v_a_payer) x), 0));
end $$;

-- Saisie de la référence d'une transaction payée à la main. Atomique : le versement passe à « payé » et le grand
-- livre est écrit en même temps. Les écritures sont calculées par le cœur ; la base vérifie qu'elles ne touchent que
-- le compte du bénéficiaire, pour le montant exact.
create function public.versement_marquer_paye(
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

-- ---------------------------------------------------------------------------------------------------------------
-- Droits : le serveur seulement
-- ---------------------------------------------------------------------------------------------------------------

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and (p.proname like 'paiement\_%' or p.proname like 'paiements\_%' or p.proname like 'versement%')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
