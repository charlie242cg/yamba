set search_path = public, extensions;

-- Étape 3 : états d'une course, transitions contrôlées, journal automatique.
-- Règle : l'état d'une course ne change que par un passage autorisé, et chaque passage laisse une trace
-- dans evenements_course (en ajout seul). Le contrôle est un déclencheur sur la table courses : il
-- s'applique même à un UPDATE direct, personne ne peut le contourner par oubli.
-- La liste ci-dessous doit rester identique à TRANSITIONS dans packages/coeur/src/transitions.ts
-- (un test le vérifie).

create table public.transitions_course (
  de          public.statut_course not null,
  vers        public.statut_course not null,
  acteurs     public.acteur[] not null check (cardinality(acteurs) > 0),
  motif       text not null,
  cree_le     timestamptz not null default now(),
  modifie_le  timestamptz not null default now(),
  primary key (de, vers),
  check (de <> vers)
);
alter table public.transitions_course enable row level security;
create trigger poser_modifie_le before update on public.transitions_course
  for each row execute function public.poser_modifie_le();

insert into public.transitions_course (de, vers, acteurs, motif) values
  -- Le chemin normal
  ('brouillon', 'devis', '{systeme}', 'Départ et arrivée reçus, devis calculé'),
  ('devis', 'attente_paiement', '{client,systeme}', 'Le client choisit « Payer » (lien Yabetoo)'),
  ('devis', 'recherche', '{systeme}', 'Course en espèces : pas d''attente de paiement (section 4)'),
  ('attente_paiement', 'recherche', '{systeme}', 'Paiement confirmé par Yabetoo, revérifié par le serveur'),
  ('recherche', 'acceptee', '{livreur,systeme}', 'Un livreur accepte la proposition'),
  ('acceptee', 'au_depart', '{livreur}', '« Arrivé au départ » (contrôle GPS)'),
  ('au_depart', 'recuperee', '{livreur}', '« Colis récupéré »'),
  ('recuperee', 'a_destination', '{livreur}', '« Arrivé à destination » (contrôle GPS)'),
  ('a_destination', 'livree', '{livreur,systeme}', 'Code de remise vérifié'),
  -- Annulations (section 8.2)
  ('brouillon', 'annulee', '{client,systeme,admin}', 'Abandon avant devis'),
  ('devis', 'annulee', '{client,systeme,admin}', 'Devis refusé ou expiré'),
  ('attente_paiement', 'annulee', '{client,systeme,admin}', 'Lien de paiement expiré (15 min) ou annulé'),
  ('recherche', 'annulee', '{client,systeme,admin}', 'Annulation avant qu''un livreur accepte : remboursement intégral'),
  ('acceptee', 'annulee', '{client,systeme,admin}', 'Annulation après acceptation (frais selon la section 8.2)'),
  ('au_depart', 'annulee', '{client,systeme,admin}', 'Annulation, ou colis refusé par le livreur (section 9.4)'),
  -- Aucun livreur (section 8.3)
  ('recherche', 'sans_livreur', '{systeme}', '3 propositions sans succès ou 15 min sans livreur'),
  ('sans_livreur', 'recherche', '{client,systeme,admin}', 'Le client choisit de continuer d''attendre (nouvelle relance de 15 min)'),
  ('sans_livreur', 'annulee', '{client,systeme,admin}', 'Remboursement ou crédit Yamba (+ 200 FCFA)'),
  -- Le livreur abandonne avant le retrait (section 8.4)
  ('acceptee', 'recherche', '{livreur,systeme,admin}', 'Abandon : la course repart en recherche avec priorité'),
  ('au_depart', 'recherche', '{livreur,systeme,admin}', 'Abandon avant retrait : la course repart en recherche avec priorité'),
  -- Retour à l'expéditeur (sections 8.1 et 8.2)
  ('recuperee', 'retour', '{client,systeme,admin}', 'Annulation après retrait : le colis revient'),
  ('a_destination', 'retour', '{client,systeme,admin}', 'Destinataire absent : retour choisi, ou automatique après 5 min'),
  ('retour', 'retournee', '{livreur,systeme,admin}', 'Colis rendu à l''expéditeur'),
  -- Incidents (sections 8.5 et 8.7)
  ('recuperee', 'incident', '{livreur,systeme,admin}', '60 min sans livreur avec un colis récupéré, colis perdu'),
  ('a_destination', 'incident', '{livreur,systeme,admin}', 'Problème à la remise'),
  ('retour', 'incident', '{systeme,admin}', 'Retour impossible'),
  ('incident', 'livree', '{admin}', 'Enquête : le colis a bien été remis (décision humaine)'),
  ('incident', 'retournee', '{admin}', 'Enquête : le colis est revenu à l''expéditeur (décision humaine)'),
  ('incident', 'annulee', '{admin}', 'Enquête : course annulée (décision humaine)');

-- Table de référence : le serveur la lit, mais seule une migration la modifie.
revoke insert, update, delete, truncate on public.transitions_course from service_role;

-- Une course naît toujours en brouillon.
create function public.controler_creation_course() returns trigger
language plpgsql as $$
begin
  if new.statut <> 'brouillon' then
    raise exception 'Une course naît en brouillon (reçu : %)', new.statut using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger controler_creation before insert on public.courses
  for each row execute function public.controler_creation_course();

-- Lit puis efface un réglage transmis par changer_statut (jamais de valeur qui traîne dans la transaction).
create function public.reglage_une_fois(p_nom text) returns text
language plpgsql as $$
declare
  v text := nullif(current_setting(p_nom, true), '');
begin
  perform set_config(p_nom, '', true);
  return v;
end $$;

-- Première ligne du journal : la création de la course.
create function public.journaliser_creation_course() returns trigger
language plpgsql as $$
declare
  v_par public.acteur := coalesce(public.reglage_une_fois('yamba.par'), 'systeme')::public.acteur;
begin
  insert into public.evenements_course (course_id, de_statut, vers_statut, par, detail)
  values (new.id, null, new.statut, v_par, jsonb_build_object('creation', true));
  return new;
end $$;
create trigger journaliser_creation after insert on public.courses
  for each row execute function public.journaliser_creation_course();

-- Cœur du contrôle : tout changement de statut passe ici, que l'on appelle changer_statut() ou non.
create function public.controler_changement_statut() returns trigger
language plpgsql as $$
declare
  v_acteurs   public.acteur[];
  v_par       public.acteur := coalesce(public.reglage_une_fois('yamba.par'), 'systeme')::public.acteur;
  v_detail    jsonb := coalesce(public.reglage_une_fois('yamba.detail'), '{}')::jsonb;
  v_position  text := public.reglage_une_fois('yamba.position');
  v_devis     public.devis%rowtype;
  v_evenement uuid;
begin
  if new.statut is not distinct from old.statut then
    return new;
  end if;

  select t.acteurs into v_acteurs
  from public.transitions_course t where t.de = old.statut and t.vers = new.statut;
  if not found then
    raise exception 'Transition interdite : % -> %', old.statut, new.statut using errcode = 'P0001';
  end if;
  if not (v_par = any (v_acteurs)) then
    raise exception 'Acteur % non autorisé pour % -> %', v_par, old.statut, new.statut using errcode = 'P0001';
  end if;

  -- Conditions qui protègent l'argent et la logique du parcours (sections 4 et 6.1).
  if new.statut = 'devis' and new.devis_id is null then
    raise exception 'Un devis est requis pour passer à l''état devis' using errcode = 'P0001';
  end if;

  if old.statut = 'devis' and new.statut in ('attente_paiement', 'recherche') then
    select * into v_devis from public.devis where id = new.devis_id;
    if not found or v_devis.expire_le <= now() then
      raise exception 'Devis absent ou expiré (valable 15 min)' using errcode = 'P0001';
    end if;
    if new.statut = 'attente_paiement' and new.mode_paiement_course is distinct from 'en_ligne' then
      raise exception 'Le paiement en ligne exige le mode de paiement « en_ligne »' using errcode = 'P0001';
    end if;
    if new.statut = 'recherche' and new.mode_paiement_course is distinct from 'especes' then
      raise exception 'Chercher un livreur sans paiement en ligne exige le mode « especes »' using errcode = 'P0001';
    end if;
  end if;

  if old.statut = 'attente_paiement' and new.statut = 'recherche' then
    if not exists (
      select 1
      from public.paiements p
      join public.devis d on d.id = new.devis_id
      where p.course_id = new.id and p.statut = 'confirme' and p.montant >= d.prix
    ) then
      raise exception 'Aucun paiement confirmé couvrant le prix : la recherche ne démarre pas' using errcode = 'P0001';
    end if;
  end if;

  if new.statut in ('acceptee', 'au_depart', 'recuperee', 'a_destination', 'livree') and new.livreur_id is null then
    raise exception 'Un livreur est requis pour l''état %', new.statut using errcode = 'P0001';
  end if;

  -- Le livreur abandonne avant le retrait : la course repart en recherche sans livreur.
  if new.statut = 'recherche' and old.statut in ('acceptee', 'au_depart') then
    new.livreur_id := null;
  end if;

  insert into public.evenements_course (course_id, de_statut, vers_statut, par, position, detail)
  values (new.id, old.statut, new.statut, v_par, v_position::geography, v_detail)
  returning id into v_evenement;
  perform set_config('yamba.dernier_evenement', v_evenement::text, true);

  return new;
end $$;
create trigger controler_changement_statut before update of statut on public.courses
  for each row execute function public.controler_changement_statut();

-- Point d'entrée recommandé : verrouille la course, transmet qui agit et où, renvoie la ligne du journal.
create function public.changer_statut(
  p_course_id  uuid,
  p_vers       public.statut_course,
  p_par        public.acteur,
  p_position   geography default null,
  p_detail     jsonb default '{}',
  p_livreur_id uuid default null
) returns public.evenements_course
language plpgsql as $$
declare
  v_course    public.courses%rowtype;
  v_evenement public.evenements_course;
begin
  -- Verrou de la ligne : deux changements simultanés se suivent, ils ne se croisent pas.
  select * into v_course from public.courses where id = p_course_id for update;
  if not found then
    raise exception 'Course introuvable : %', p_course_id using errcode = 'P0001';
  end if;
  if v_course.statut = p_vers then
    raise exception 'La course est déjà à l''état %', p_vers using errcode = 'P0001';
  end if;

  perform set_config('yamba.par', p_par::text, true);
  perform set_config('yamba.detail', coalesce(p_detail, '{}'::jsonb)::text, true);
  perform set_config('yamba.position', coalesce(st_asewkt(p_position), ''), true);

  update public.courses
  set statut = p_vers, livreur_id = coalesce(p_livreur_id, livreur_id)
  where id = p_course_id;

  select * into v_evenement from public.evenements_course
  where id = current_setting('yamba.dernier_evenement')::uuid;
  return v_evenement;
end $$;
