# Yamba

Plateforme de livraison à la demande à Brazzaville. Spécification : [Yamba — Cahier des charges v1.md](<Yamba — Cahier des charges v1.md>).

## Structure

| Dossier | Rôle |
| --- | --- |
| `apps/web` | Next.js : site, page de suivi, administration, routes de notifications |
| `packages/coeur` | Cœur : prix, attribution, portefeuille, états. TypeScript pur, sans réseau |
| `supabase/` | Migrations SQL (schéma, paramètres, sécurité), configuration locale |
| `tests/db` | Tests de la base (RLS, grand livre, paramètres, contraintes) |
| `yamba-identite` | Logos et favicons (copiés dans `apps/web/public`) |

## Prérequis (Windows)

Node.js 22+, Git, Docker Desktop (moteur WSL 2) et le Supabase CLI. Docker doit tourner.
Si `docker` n'est pas reconnu dans le terminal : ajouter `C:\Program Files\Docker\Docker\resources\bin` au PATH.

## Commandes

```
npm install
npm run db:start     # lance Supabase local (Postgres + PostGIS) et applique les migrations
npm run db:reset     # vide la base et rejoue toutes les migrations (doit toujours réussir)
npm test             # tests du cœur + tests de la base
npm run dev          # site sur http://localhost:3000
```

Les clés locales s'affichent avec `supabase status`. Copier `.env.example` en `apps/web/.env.local`.
**Aucune clé de production sur le PC de développement.**

## Conventions

- Tables et colonnes en `snake_case` sans accents (`ecritures`, `cree_le`, `destinataire_tel`).
- Montants en entiers FCFA, dates en `timestamptz`, téléphones en E.164 (`+242...`).
- `ecritures`, `evenements_course` et `parametres` sont en ajout seul (UPDATE, DELETE, TRUNCATE refusés).
- `paiements` et `versements` : le statut évolue, jamais la somme ni le bénéficiaire, jamais de suppression.
- Aucun chiffre du cahier des charges en dur dans le code : tout est dans la table `parametres`
  (une modification ajoute une version ; `parametres_actifs` donne les valeurs en vigueur).
- Le navigateur n'a aucun droit sur le schéma `public` : tout passe par le serveur (clé de service).
