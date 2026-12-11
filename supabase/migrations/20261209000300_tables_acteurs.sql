set search_path = public, extensions;

-- Acteurs : personnes, fiche de confiance, livreurs, documents, positions, commerçants, zones.
-- Toutes les tables portent cree_le et modifie_le (le déclencheur de modifie_le est posé dans 0800).

create table public.personnes (
  id                    uuid primary key default gen_random_uuid(),
  telephone             public.telephone not null unique,
  nom                   text,
  langue                text not null default 'fr' check (langue in ('fr', 'ln', 'kg')),
  roles                 text[] not null default '{client}'
                        check (roles <@ array['client', 'livreur', 'commercant', 'admin']),
  wa_derniere_entree_le timestamptz,          -- règle des 24 h WhatsApp (section 2)
  sms_ok                boolean not null default true,
  telegram_id           bigint unique,
  cree_le               timestamptz not null default now(),
  modifie_le            timestamptz not null default now()
);
comment on table public.personnes is 'Une personne = un numéro de téléphone, identité commune à tous les canaux.';

create table public.fiches_confiance (
  personne_id       uuid primary key references public.personnes (id),
  statut            public.statut_confiance not null default 'nouveau',
  courses_reussies  integer not null default 0 check (courses_reussies >= 0),
  dette             public.fcfa not null default 0 check (dette >= 0),
  numeros_lies      public.telephone[] not null default '{}',
  cree_le           timestamptz not null default now(),
  modifie_le        timestamptz not null default now()
);

create table public.livreurs (
  personne_id     uuid primary key references public.personnes (id),
  statut          public.statut_livreur not null default 'en_attente',
  disponibilite   public.disponibilite_livreur not null default 'hors_ligne',
  vehicule        public.type_vehicule not null default 'moto',
  plaque          text,
  momo            public.telephone,            -- numéro mobile money de versement
  parrain_id      uuid references public.livreurs (personne_id),
  score           numeric(5, 2) not null default 70 check (score between 0 and 100),
  active_le       timestamptz,
  cree_le         timestamptz not null default now(),
  modifie_le      timestamptz not null default now(),
  check (parrain_id is distinct from personne_id)
);

create table public.documents_livreur (
  id          uuid primary key default gen_random_uuid(),
  livreur_id  uuid not null references public.livreurs (personne_id),
  type        text not null check (type in
                ('piece_recto', 'piece_verso', 'permis', 'carte_grise', 'selfie_moto', 'plaque')),
  fichier     text not null,                   -- chemin dans le stockage privé Supabase
  avis_ia     text,
  valide_par  uuid references public.personnes (id),
  valide_le   timestamptz,
  cree_le     timestamptz not null default now(),
  modifie_le  timestamptz not null default now()
);
create index on public.documents_livreur (livreur_id);

create table public.positions (
  id          uuid primary key default gen_random_uuid(),
  livreur_id  uuid not null references public.livreurs (personne_id),
  point       geography(Point, 4326) not null,
  precision_m real,
  recue_le    timestamptz not null default now(),
  cree_le     timestamptz not null default now(),
  modifie_le  timestamptz not null default now()
);
comment on table public.positions is 'Effacées après 90 jours (paramètre donnees.conservation_positions_jours).';
create index on public.positions using gist (point);
create index on public.positions (livreur_id, recue_le desc);

create table public.commercants (
  id            uuid primary key default gen_random_uuid(),
  personne_id   uuid not null references public.personnes (id),
  nom           text not null,
  categorie     text,
  point_retrait geography(Point, 4326),
  horaires      jsonb not null default '{}',
  politique     jsonb not null default '{}',   -- section 9.3
  palier_mois   integer not null default 0 check (palier_mois >= 0),
  momo          public.telephone,
  valide_le     timestamptz,                   -- validation par l'administrateur
  cree_le       timestamptz not null default now(),
  modifie_le    timestamptz not null default now()
);
create index on public.commercants (personne_id);

create table public.zones (
  id          uuid primary key default gen_random_uuid(),
  nom         text not null unique,
  polygone    geography(MultiPolygon, 4326) not null,
  eloignee    boolean not null default false,
  active      boolean not null default true,
  cree_le     timestamptz not null default now(),
  modifie_le  timestamptz not null default now()
);
create index on public.zones using gist (polygone);
