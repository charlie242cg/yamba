set search_path = public, extensions;

-- Courses : devis, courses, incidents, journal des événements, propositions, arrêts.

create table public.devis (
  id                  uuid primary key default gen_random_uuid(),
  depart              geography(Point, 4326) not null,
  arrivee             geography(Point, 4326) not null,
  vehicule            public.type_vehicule not null default 'moto',
  options             jsonb not null default '{}',
  distance_km         numeric(7, 2) not null check (distance_km >= 0),
  detail              jsonb not null default '{}',
  prix                public.fcfa not null check (prix >= 0),
  parametres_version  bigint not null,         -- version des paramètres utilisée (voir 0700)
  expire_le           timestamptz not null,
  cree_le             timestamptz not null default now(),
  modifie_le          timestamptz not null default now()
);
comment on column public.devis.parametres_version is
  'Plus grande version de la table parametres au moment du calcul : retrouve exactement les valeurs utilisées.';

create sequence public.course_numero_seq;

create table public.courses (
  id                     uuid primary key default gen_random_uuid(),
  numero                 text not null unique
                         default ('YB-' || lpad(nextval('public.course_numero_seq')::text, 6, '0')),
  expediteur_id          uuid not null references public.personnes (id),
  destinataire_tel       public.telephone,
  commercant_id          uuid references public.commercants (id),
  livreur_id             uuid references public.livreurs (personne_id),
  devis_id               uuid references public.devis (id),
  statut                 public.statut_course not null default 'brouillon',
  mode_paiement_course   public.mode_paiement_course,
  mode_paiement_article  public.mode_paiement_article not null default 'aucun',
  montant_article        public.fcfa not null default 0 check (montant_article >= 0),
  valeur_declaree        public.fcfa check (valeur_declaree >= 0),
  code_remise_hash       text,                 -- le code en clair n'est jamais stocké
  canal_origine          public.canal not null,
  programmee_le          timestamptz,
  cree_le                timestamptz not null default now(),
  modifie_le             timestamptz not null default now()
);
comment on column public.courses.statut is
  'Ne doit changer que par changer_statut() (étape 3) ; les transitions y sont contrôlées.';
create index on public.courses (expediteur_id);
create index on public.courses (livreur_id);
create index on public.courses (statut);

create table public.incidents (
  id           uuid primary key default gen_random_uuid(),
  personne_id  uuid not null references public.personnes (id),
  course_id    uuid references public.courses (id),
  type         text not null,
  motif        text,
  decide_par   text,
  cree_le      timestamptz not null default now(),
  modifie_le   timestamptz not null default now()
);
create index on public.incidents (personne_id);

create table public.evenements_course (
  id           uuid primary key default gen_random_uuid(),
  course_id    uuid not null references public.courses (id),
  de_statut    public.statut_course,
  vers_statut  public.statut_course not null,
  par          public.acteur not null,
  position     geography(Point, 4326),
  detail       jsonb not null default '{}',
  le           timestamptz not null default now(),
  cree_le      timestamptz not null default now(),
  modifie_le   timestamptz not null default now()
);
comment on table public.evenements_course is 'Journal complet, jamais modifié ni supprimé.';
create index on public.evenements_course (course_id, le);

create table public.propositions (
  id           uuid primary key default gen_random_uuid(),
  course_id    uuid not null references public.courses (id),
  livreur_id   uuid not null references public.livreurs (personne_id),
  envoyee_le   timestamptz not null default now(),
  reponse      public.reponse_proposition,
  repondu_le   timestamptz,
  cree_le      timestamptz not null default now(),
  modifie_le   timestamptz not null default now(),
  -- Un livreur ne revoit jamais une course qu'il a déjà reçue (section 7.1, point 6).
  unique (course_id, livreur_id)
);
-- Verrou de dernier recours : au plus une acceptation par course (section 7.1, point 7).
create unique index propositions_une_acceptation_par_course
  on public.propositions (course_id) where reponse = 'acceptee';

create table public.arrets (
  id                uuid primary key default gen_random_uuid(),
  course_id         uuid not null references public.courses (id),
  ordre             integer not null check (ordre >= 1),
  point             geography(Point, 4326) not null,
  destinataire_tel  public.telephone,
  statut            text not null default 'en_attente' check (statut in ('en_attente', 'livre', 'annule')),
  cree_le           timestamptz not null default now(),
  modifie_le        timestamptz not null default now(),
  unique (course_id, ordre)
);
