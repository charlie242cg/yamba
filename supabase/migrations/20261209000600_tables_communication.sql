-- Communication et suivi : notes, tickets, messages, consentements, modèles de messages, journal IA.

create table public.notes (
  id          uuid primary key default gen_random_uuid(),
  course_id   uuid not null references public.courses (id),
  de          uuid not null references public.personnes (id),
  pour        uuid not null references public.personnes (id),
  valeur      smallint not null check (valeur between 1 and 5),
  motif       text,
  cree_le     timestamptz not null default now(),
  modifie_le  timestamptz not null default now(),
  unique (course_id, de)
);

create table public.tickets (
  id           uuid primary key default gen_random_uuid(),
  personne_id  uuid references public.personnes (id),
  course_id    uuid references public.courses (id),
  niveau       smallint not null check (niveau between 1 and 3),
  categorie    text,
  resume       text,
  statut       public.statut_ticket not null default 'ouvert',
  reponse      text,
  cree_le      timestamptz not null default now(),
  modifie_le   timestamptz not null default now()
);
create index on public.tickets (statut, niveau);

create table public.messages (
  id             uuid primary key default gen_random_uuid(),
  personne_id    uuid references public.personnes (id),
  canal          public.canal not null,
  sens           public.sens_message not null,
  contenu        text,
  media          jsonb,
  id_externe     text,
  statut_envoi   text,
  cout           numeric(10, 4),
  cree_le        timestamptz not null default now(),
  modifie_le     timestamptz not null default now()
);
-- Un id_externe déjà vu est ignoré (section 3, routeur de canaux).
create unique index messages_id_externe_unique
  on public.messages (canal, sens, id_externe) where id_externe is not null;
create index on public.messages (personne_id, cree_le desc);

create table public.consentements (
  id           uuid primary key default gen_random_uuid(),
  personne_id  uuid not null references public.personnes (id),
  texte        public.type_consentement not null,
  version      text not null,
  accepte_le   timestamptz not null default now(),
  canal        public.canal not null,
  cree_le      timestamptz not null default now(),
  modifie_le   timestamptz not null default now(),
  unique (personne_id, texte, version)
);

create table public.modeles_messages (
  cle         text not null,
  canal       public.canal not null,
  langue      text not null default 'fr' check (langue in ('fr', 'ln', 'kg')),
  texte       text not null,
  cree_le     timestamptz not null default now(),
  modifie_le  timestamptz not null default now(),
  primary key (cle, canal, langue)
);
comment on table public.modeles_messages is 'Section 12 : modifiables sans déploiement.';

create table public.journal_ia (
  id          uuid primary key default gen_random_uuid(),
  tache       text not null,
  modele      text not null,
  entree      jsonb,
  sortie      jsonb,
  duree_ms    integer check (duree_ms >= 0),
  cout        numeric(10, 4),
  cree_le     timestamptz not null default now(),
  modifie_le  timestamptz not null default now()
);
create index on public.journal_ia (cree_le desc);
