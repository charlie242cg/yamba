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

Un test supplémentaire vérifie l'accès Supabase du site (API HTTP). Il ne tourne que si les clés locales
sont dans l'environnement, par exemple dans PowerShell (rien n'est écrit dans le dépôt) :

```
$st = supabase status -o env
foreach ($l in $st) { if ($l -match '^API_URL="?([^"]+)"?$') { $env:SUPABASE_URL = $Matches[1] }; if ($l -match '^SERVICE_ROLE_KEY="?([^"]+)"?$') { $env:SUPABASE_SERVICE_ROLE_KEY = $Matches[1] } }
npm run test:db
```

Les clés locales s'affichent avec `supabase status`. Copier `.env.example` en `apps/web/.env.local`.
**Aucune clé de production sur le PC de développement.**

## Prix, zones et devis (étape 2)

- **Deux villes : Brazzaville et Pointe-Noire**, séparées : départ et arrivée d'une course doivent être dans
  la même ville (décision hors cahier des charges v1, qui ne parlait que de Brazzaville).
- `calculerPrix` (`packages/coeur/src/prix/calculer.ts`) : fonction pure, formule de la section 5. Tous les
  chiffres viennent de la table `parametres` ; changer un paramètre change le prix sans déploiement.
- `creerDevis` (`packages/coeur/src/devis.ts`) : trouve les zones, calcule, enregistre le devis avec la version
  des paramètres utilisée (un devis se recalcule au franc près avec `parametres_a_version`).
  Hors zone, villes différentes ou véhicule inactif : refus, rien n'est enregistré (passage à l'humain).
- **Zones** : 15 arrondissements (9 + 6) tirés d'OpenStreetMap (© contributeurs OpenStreetMap, licence ODbL).
  `node scripts/zones/telecharger-zones.mjs` puis `node scripts/zones/generer-migration.mjs` les mettent à jour.
  Contours simplifiés d'environ 20 m : un point dans un interstice reçoit la zone voisine si elle est à moins de
  `zones.tolerance_frontiere_m` (100 m par défaut).
- **Zones « éloignées »** : aucune pour l'instant (à choisir, section 17). Pour en marquer une :
  `update zones set eloignee = true where nom = 'Madibou';`
- V1 = moto uniquement : `prix.vehicules_actifs` vaut `["moto"]` ; voiture et camionnette s'activent par ce paramètre.

## États d'une course et journal (étape 3)

- Une course ne change d'état que par un passage de la table `transitions_course` (29 passages), déduite
  des sections 4, 7, 8 et 13. Le schéma de la section 4 étant un dessin, **la liste est à faire valider**.
  Elle existe en deux exemplaires identiques : `packages/coeur/src/transitions.ts` et la table Postgres
  (un test vérifie qu'ils ne dérivent pas). Ajouter un passage = une migration + une ligne dans le cœur.
- `changer_statut(course, vers, par, position, détail, livreur)` : verrouille la course, contrôle, journalise,
  renvoie la ligne du journal. Le contrôle est un déclencheur sur `courses` : même un `UPDATE` direct est
  contrôlé et journalisé.
- Chaque passage vérifie aussi qui l'a déclenché (`systeme`, `livreur`, `client`, `admin`) et des conditions
  qui protègent l'argent : devis valable, mode de paiement cohérent, **paiement confirmé couvrant le prix
  avant la recherche d'un livreur**, livreur présent dès l'acceptation, livreur retiré si abandon avant retrait.
- `evenements_course` : une ligne par changement (de, vers, qui, où, détail), en ajout seul.

## Conventions

- Tables et colonnes en `snake_case` sans accents (`ecritures`, `cree_le`, `destinataire_tel`).
- Montants en entiers FCFA, dates en `timestamptz`, téléphones en E.164 (`+242...`).
- `ecritures`, `evenements_course` et `parametres` sont en ajout seul (UPDATE, DELETE, TRUNCATE refusés).
- `paiements` et `versements` : le statut évolue, jamais la somme ni le bénéficiaire, jamais de suppression.
- Aucun chiffre du cahier des charges en dur dans le code : tout est dans la table `parametres`
  (une modification ajoute une version ; `parametres_actifs` donne les valeurs en vigueur).
- Le navigateur n'a aucun droit sur le schéma `public` : tout passe par le serveur (clé de service).
