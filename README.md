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

## Grand livre et portefeuille livreur (étape 4)

- **Le code calcule, la base enregistre.** `packages/coeur/src/argent/` produit des lots d'écritures (une
  écriture = un compte, un montant signé, une clé unique). `poster_ecritures(jsonb)` les enregistre en bloc :
  tout ou rien, et rejouer le même lot ne crée rien. Rejouer une clé avec un autre montant est une erreur.
- **Les soldes sont des sommes** : vue `soldes_comptes`, fonction `solde_compte(compte)`. Aucun champ « solde ».
- **Comptes** : `livreur:<id>`, `commercant:<id>`, `client:<id>`, `reserve`, `commission`, `promo` (coûts à
  la charge de Yamba : promotions, bonus). La somme de toutes les écritures d'un événement est l'argent réellement
  encaissé par Yamba (0 pour une course en espèces).
- **Commission** : 15 % (13 % Premium, 0 % les 30 premiers jours), dont 5 % vont à la réserve. Calcul en entiers,
  la moitié monte, aucune virgule flottante.
- **Annulation** (section 8.2) : livreur en route = 50 % de la course, minimum 500 FCFA, jamais plus que le prix ;
  colis récupéré = course payée en entier + retour à 50 % du prix de la course.
- **Plafond d'espèces** = caution gagnée (≤ 20 000) + confiance (3 000 / 5 000 / 10 000 / 20 000, divisée par
  deux de 22 h à 6 h) + garantie du parrain (≤ 10 000).
- **Règlement de 23 h** (`executerReglement`) : calcule l'excédent au-dessus de 20 000 FCFA et crée des
  versements « dû » pour lundi ou jeudi à 10 h. **Il ne paie jamais** : l'administrateur paie à la main, saisit
  la référence, puis `ecrituresVersementLivreur` retire la somme du portefeuille. Rejouable (clé par jour et livreur).
- Tests : `packages/coeur/src/argent/argent.test.ts` (calculs) et `tests/db/portefeuille.test.ts` (39 scénarios
  aux soldes calculés à la main, doubles traitements, tout-ou-rien, règlement, sécurité, cohérence des paramètres).
- **Ports locaux** : Supabase utilise 55320 à 55329. Les ports 543xx tombaient dans une plage que Windows
  réserve après certains redémarrages et empêchaient Docker de démarrer la base.

## Routeur de canaux (étape 5)

- **Un seul format de message** (`MessageUnifie`) : téléphone, canal, texte, média, position, bouton, identifiant
  externe, date de réception. Chaque fournisseur a un adaptateur d'entrée dans `packages/coeur/src/canaux/adaptateurs/`
  (`telegram.ts`, `whatsapp.ts`, `passerelle-sms.ts`). Un test vérifie que le nom du fournisseur WhatsApp
  n'apparaît nulle part ailleurs : **changer de fournisseur ne touche que `whatsapp.ts`**.
- **Entrée** : `routeur.recevoir(message)` enregistre le message (fonction SQL, en un bloc), retrouve ou crée la
  personne par son numéro, ignore un identifiant déjà vu, ouvre la fenêtre WhatsApp. Une réponse « 1 », « 2 »… par
  SMS est rattachée à la dernière question posée à ce numéro, une seule fois ; « 2 merci » n'est jamais deviné.
- **Sortie** : `routeur.envoyer({ personneId, modele, variables, priorite })`. Le cœur ne choisit jamais le canal.
  Client et commerçant : WhatsApp si la fenêtre est ouverte (moins de 24 h après son dernier message, 7 jours si la
  conversation vient d'une publicité), sinon SMS, sinon page de suivi. Livreur et administrateur : Telegram.
  Si le canal choisi échoue, le SMS prend le relais (l'échec est gardé).
- **Secours des propositions** : une proposition de course à un livreur part par Telegram ; `executerSecours(id)`
  envoie le même message par SMS (liste numérotée) si le livreur n'a pas répondu. Rejouable, jamais envoyé deux fois.
  C'est l'étape 7 (attribution) qui l'appellera après 20 s.
- **Modèles** : `canaux/modeles.ts`. Une variable manquante est une erreur, jamais un message avec « {code} ».
- **Faux services** : `canaux/faux.ts` (fournisseurs simulés, accès en mémoire). Les **mêmes scénarios** (`contrat.ts`)
  sont joués contre la mémoire (`canaux.test.ts`) et contre la vraie base (`tests/db/canaux.test.ts`).
- **À vérifier avant la mise en service** : je n'ai pas la documentation de Zernio ni de l'application de passerelle
  SMS. Les formes de leurs notifications (`whatsapp.ts`, `passerelle-sms.ts`) sont des **hypothèses** signalées en
  tête de fichier. Aucun envoi réel (WhatsApp, SMS, Telegram) n'est branché : seuls les faux fournisseurs existent.

## Bot livreur Telegram (étape 6)

- **Le bot ne touche jamais aux tables.** Chaque action passe par une fonction SQL (`supabase/migrations/…_bot_livreur.sql`)
  qui vérifie qui agit et verrouille la course. Le code du bot (`packages/coeur/src/bot-livreur/`) ne fait qu'appeler
  ces fonctions (`base.ts`) et répondre. Même code dans les tests (Postgres direct) et sur le site (API Supabase).
- **Inscription** (section 11.1) : partage du numéro Telegram, nom, date de naissance (18 ans minimum), Mobile Money,
  6 photos de pièces, 8 messages de formation, quiz de 10 questions (8 bonnes réponses, 3 essais), charte, parrain
  facultatif. Le dossier complet part à l'administrateur avec deux boutons « Valider » / « Refuser ». Seul un
  administrateur dont le compte Telegram est lié peut décider.
- **Course** : proposition avec boutons (60 s), acceptation atomique (**un seul livreur** obtient la course, les autres
  reçoivent « déjà prise »), puis les étapes « arrivé au départ », « colis récupéré », « arrivé à destination » avec
  contrôle GPS (150 m), et le code de remise à 4 chiffres. Trois codes faux de suite bloquent la remise 10 minutes.
- **Le code de remise** est créé au moment de l'acceptation et envoyé à l'expéditeur seulement. La base ne garde que
  son empreinte. Le livreur ne le voit jamais.
- **Numéro de l'expéditeur** : visible par le livreur pendant la course seulement (section 9.2, démarchage).
- **SMS de secours** : `1` accepter, `2` colis récupéré, `3 4821` livré avec le code, `0` problème. Sans position
  récente, l'étape est acceptée mais marquée « à vérifier ». L'inscription ne se fait **que** par Telegram.
- **Menu** : Je travaille / J'arrête / Mes gains du jour / Mon solde et ma caution / Mon score / Aide.
- **Webhook** : `apps/web/app/api/telegram/route.ts`. Le secret de l'en-tête est vérifié (401 sinon). Une fois vérifié,
  la réponse est toujours 200, même en cas d'erreur de traitement (sinon Telegram renvoie en boucle). Un message déjà vu
  est ignoré.
- **Mise en service réelle** (à faire par vous, aucune clé n'est dans le dépôt) :
  1. Créer le bot avec @BotFather et copier le jeton.
  2. Inventer un secret aléatoire. Mettre `TELEGRAM_BOT_TOKEN` et `TELEGRAM_WEBHOOK_SECRET` dans l'environnement du
     **serveur en ligne** (jamais sur le PC de développement, jamais dans git).
  3. Enregistrer l'adresse : `https://api.telegram.org/bot<JETON>/setWebhook?url=<ADRESSE>/api/telegram&secret_token=<SECRET>`.
  4. Lier le compte Telegram de l'administrateur (champ `telegram_id` de sa fiche) pour qu'il reçoive les dossiers.
- **Pas encore fait** : l'envoi réel n'a jamais été testé contre Telegram (les tests utilisent un faux `fetch`).
  L'attribution (étape 7) appellera `bot.proposerCourse(…)`. Textes de formation, quiz et charte : **provisoires**,
  à relire avant le lancement.

## À faire à l'étape 8 (IA)

- **Réponses libres par SMS** : si la réponse à une question à boutons n'est pas un numéro (« oui », « j'accepte »),
  le routeur la passe à l'IA avec la question en cours pour en déduire le choix. Pour une action importante
  (accepter une course, confirmer, annuler), le système redemande « Répondez 1 pour confirmer » : l'IA aide à
  comprendre, elle ne décide jamais seule d'un geste qui touche à l'argent.
- Sur WhatsApp et Telegram, le texte libre et les vocaux passent par l'IA ; les boutons restent un raccourci.

## Conventions

- Tables et colonnes en `snake_case` sans accents (`ecritures`, `cree_le`, `destinataire_tel`).
- Montants en entiers FCFA, dates en `timestamptz`, téléphones en E.164 (`+242...`).
- `ecritures`, `evenements_course` et `parametres` sont en ajout seul (UPDATE, DELETE, TRUNCATE refusés).
- `paiements` et `versements` : le statut évolue, jamais la somme ni le bénéficiaire, jamais de suppression.
- Aucun chiffre du cahier des charges en dur dans le code : tout est dans la table `parametres`
  (une modification ajoute une version ; `parametres_actifs` donne les valeurs en vigueur).
- Le navigateur n'a aucun droit sur le schéma `public` : tout passe par le serveur (clé de service).
