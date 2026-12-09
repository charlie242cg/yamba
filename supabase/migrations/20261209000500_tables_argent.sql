-- Argent : paiements, grand livre (écritures), versements.
-- Le serveur n'envoie jamais d'argent (section 6.5) : ces tables ne font que tenir les comptes.

create table public.paiements (
  id                 uuid primary key default gen_random_uuid(),
  course_id          uuid references public.courses (id),
  payeur_tel         public.telephone not null,
  montant            public.fcfa not null check (montant > 0),
  reference_yabetoo  text unique,
  statut             public.statut_paiement not null default 'en_attente',
  verifie_le         timestamptz,
  cree_le            timestamptz not null default now(),
  modifie_le         timestamptz not null default now(),
  -- Un paiement confirmé a forcément été revérifié auprès de Yabetoo (section 6.1).
  check (statut <> 'confirme' or (verifie_le is not null and reference_yabetoo is not null))
);
create index on public.paiements (course_id);

-- Grand livre : les soldes sont la somme des écritures, jamais un champ modifié.
create table public.ecritures (
  id           uuid primary key default gen_random_uuid(),
  compte       text not null check (
                 compte ~ '^(livreur|commercant|client):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                 or compte in ('reserve', 'commission', 'promo')),
  montant      public.fcfa not null check (montant <> 0),   -- signé : + crédite, - débite
  type         text not null,
  course_id    uuid references public.courses (id),
  paiement_id  uuid references public.paiements (id),
  cle_unique   text not null unique,           -- un double traitement ne crée aucune écriture
  cree_le      timestamptz not null default now(),
  modifie_le   timestamptz not null default now()
);
create index on public.ecritures (compte);
create index on public.ecritures (course_id);

create table public.versements (
  id                     uuid primary key default gen_random_uuid(),
  beneficiaire_id        uuid not null references public.personnes (id),
  numero                 public.telephone not null,       -- numéro mobile money à payer
  montant                public.fcfa not null check (montant > 0),
  type                   public.type_versement not null,
  paiement_id            uuid references public.paiements (id),  -- transaction à rembourser
  statut                 public.statut_versement not null default 'du',
  creneau                timestamptz,
  paye_par               uuid references public.personnes (id),
  reference_transaction  text,
  cle_unique             text not null unique,
  cree_le                timestamptz not null default now(),
  modifie_le             timestamptz not null default now(),
  -- « Sans référence, rien n'est marqué payé » (section 6.5).
  check (statut <> 'paye' or (reference_transaction is not null and paye_par is not null)),
  -- Un remboursement vise toujours une transaction précise.
  check (type <> 'remboursement' or paiement_id is not null)
);
-- Un remboursement une seule fois par transaction (section 6.5).
create unique index versements_un_remboursement_par_paiement
  on public.versements (paiement_id) where type = 'remboursement' and statut <> 'retire';
create unique index versements_reference_unique
  on public.versements (reference_transaction) where reference_transaction is not null;
create index on public.versements (beneficiaire_id);
create index on public.versements (statut, creneau);
