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

## Attribution des courses (étape 7)

- **Le choix du livreur est une fonction pure** (`packages/coeur/src/attribution/classement.ts`) : mêmes entrées, même ordre.
  La base ne fait que fournir les données (`attribution_candidats`) et verrouiller (propositions, expiration).
  1. Candidats : disponibles, position de moins de 5 min, bon véhicule, ni suspendus ni exclus.
  2. Argent : si la course comporte des espèces, `espèces portées + espèces de la course ≤ plafond` ; si une valeur
     est déclarée, la caution gagnée doit la couvrir. Une course payée en ligne n'a aucun filtre d'espèces.
  3. Rayon : 3 km autour du départ ; personne, alors 5 km ; personne, alors 8 km (les rayons sont des paramètres).
  4. Rang : `distance_km − score / 25` (un point de score vaut 40 m). Le plus petit passe d'abord.
- **Un livreur à la fois.** Une seule proposition ouverte par course (verrou en base : deux passages simultanés ne
  peuvent pas la proposer à deux livreurs) et un livreur qui a une proposition ouverte n'en reçoit pas une deuxième.
  Un livreur qui a déjà reçu une course ne la revoit jamais (refus ou silence).
- **Déroulement** (`attribution.avancer(course)`, rejouable sans risque) : proposition ouverte depuis 20 s → même
  message par SMS (une seule fois) ; depuis 60 s → fermée, livreur suivant ; refus → livreur suivant tout de suite.
  Après 3 propositions parties sans succès, ou 15 min de recherche : la course passe « sans livreur » et
  l'administrateur est alerté. Un livreur que personne ne peut joindre (ni Telegram ni SMS) est fermé aussitôt et
  ne compte pas dans les 3.
- **Planificateur** : `POST /api/attribution` avec l'en-tête `x-cron-secret` (variable `CRON_SECRET`), à appeler toutes
  les ~5 secondes. Sans le bon secret : 401. **Branché sur la base en ligne** par `supabase/planificateur.sql` (pg_cron + pg_net, secret et
  adresse dans le Vault de Supabase). Le temps est compté par la base de
  données, pas par l'horloge du serveur web.
- **Score** (7.2) : `40 × note/5 + 25 × ponctualité + 20 × acceptation + 15 × (1 − annulation)` sur les 50 dernières
  courses ; 70 fixe pendant les 20 premières ; un incident grave retire 30 points. **Niveaux** (7.3) : nouveau, confirmé,
  premium (score ≥ 85 sur 50 courses), sous surveillance (score < 50). Le recalcul se fait après chaque livraison ;
  suspendu, exclu et en attente ne changent jamais tout seuls. Un livreur sous surveillance peut travailler : seule
  une décision humaine le suspend.
- **Temps estimé** (7.4) : approche + trajet + 3 min, arrondi aux 5 min, fixé à l'acceptation ; il sert à mesurer la
  ponctualité.
- **Test d'acceptation** : 20 livreurs simulés × 600 courses (jour, nuit, espèces, valeur déclarée), comparés à une
  version de la formule écrite à la main dans le test ; aucun plafond d'espèces n'est dépassé. J'ai cassé exprès la
  formule du rang, le filtre d'espèces, les rayons et la limite des 5 min : les tests l'ont vu à chaque fois.
- **Corrigé au passage** : une course abandonnée avant le retrait ne pouvait pas être acceptée par un second livreur
  (erreur de base de données). L'ancienne acceptation reste dans l'historique et compte comme abandon.
- **Choisis par Claude, à confirmer** : vitesse de la moto pour le temps d'approche (25 km/h) ; un incident grave
  compte 90 jours ; un indicateur sans mesure compte pour 70 % de son poids.
- **Pas encore fait** : la priorité des Premium sur les commerçants ; la garantie bloquée par un parrain (comptée à 0 pour l'instant, donc
  par prudence) ; le calcul des gains exacts dans le message de proposition (part du livreur = prix moins commission,
  sans promotion).

## Commande WhatsApp et IA (étape 8)

- **Parcours complet du client** (`packages/coeur/src/client/bot.ts`) : consentement, départ, arrivée, numéro du
  destinataire, devis, paiement, suivi, note, tickets. Boutons ou texte libre, les deux marchent. Un vocal est
  transcrit puis traité comme un texte.
- **Rôle de l'IA : proposer, jamais décider.** Elle renvoie une intention parmi une liste fermée. Le code décide.
  Elle n'a que 5 outils, tous sans effet sur l'argent (lire un devis, lire l'état d'une course, lire la fiche du
  client, créer un brouillon, ouvrir un ticket). Un test lit son code et vérifie qu'il ne touche ni au grand livre ni
  aux paiements. Toute réponse de l'IA passe par un filtre : promesse d'argent ou numéro de téléphone remplacés par
  « Je transmets votre demande à un conseiller ».
- **Panne de l'IA** : après 8 secondes, ou si elle n'est pas configurée, un interprète local par mots-clés prend le
  relais (mode dégradé, section 8.6). Chaque appel est écrit dans `journal_ia`, avec son coût.
- **Gestes d'argent en texte libre** (crédit, remboursement, annulation) : le système redemande toujours
  « Répondez 1 pour confirmer ». Les boutons, eux, sont déjà explicites.
- **Aucun livreur trouvé** : avant paiement, aucun argent n'est demandé. Après paiement et 15 minutes, le client
  choisit : attendre, être remboursé, ou prendre un crédit Yamba (+200 FCFA). Sans réponse en 30 minutes, il reçoit
  le crédit. Le calcul est fait dans le cœur, puis appliqué d'un seul bloc par la base.
- **Page de suivi** `/suivi/<jeton>` : le jeton fait 64 caractères, la page n'affiche aucun numéro de téléphone.
- **Tickets** à 3 niveaux : le niveau 3 gèle la course, met le livreur hors ligne, bloque ses versements
  (`livreurs.versements_geles`) et alerte l'administrateur.
- **Réception** : `POST /api/whatsapp` et `POST /api/sms`, protégés par un secret (`WHATSAPP_WEBHOOK_SECRET`,
  `SMS_WEBHOOK_SECRET`). Le tick de l'attribution (`/api/attribution`) lance aussi les tâches du client ; avec
  `?budget=1` (une fois par heure) il contrôle le coût de l'IA par course.
- **IA réelle** : variables `IA_API_URL`, `IA_API_KEY`, `IA_MODELE`, `IA_COUT_FCFA_PAR_MILLION_JETONS`, à mettre
  uniquement sur le serveur en ligne. Le format attendu est celui de « chat completions ».

### Ce qui n'est pas fait ou pas vérifié

- **Critère des 50 messages** : le corpus de `ia/evaluation.ts` est écrit par nous. L'interprète local en comprend
  45 sur 50, mais ce n'est pas la mesure demandée. Il faut la refaire avec la vraie IA, sur 50 vrais messages anonymisés.
- **L'adaptateur d'IA n'a jamais parlé à un vrai fournisseur** (aucune clé). Il est testé avec un faux `fetch`.
- **Formats WhatsApp et SMS supposés** (voir `adaptateurs/`) : à vérifier avec leurs vraies notifications.
- **Envoi réel WhatsApp et SMS** : pas écrit. **Transcription des vocaux** : pas écrite.
- **Paiement en ligne** : voir l'étape 9 ci-dessous. Sans clés Yabetoo, le bot annonce que le paiement en ligne est
  indisponible, et les espèces ne sont acceptées que pour un client « fiable » (plafond 30 000 FCFA).
- **Annulation après paiement ou livreur en route** : un ticket est ouvert, aucun montant n'est calculé
  automatiquement. `versements_geles` est respecté par les listes de versements (étape 9).
- **Adresses en texte** : résolues au centre de la zone, et annoncées comme approximatives.
- **« Programmer »** : réservé à la V2. Priorité des Premium et garantie du parrain : toujours à faire.
- **Textes provisoires** (consentement, messages) : à relire.

## Paiement Yabetoo et listes à payer à la main (étape 9)

- **Pas de lien : une demande sur le téléphone.** Yabetoo fonctionne de serveur à serveur : le bot demande « MTN ou
  Airtel ? », le serveur crée l'intention de paiement, puis la confirme, et le client reçoit une demande Mobile Money
  sur son téléphone (le payeur est l'expéditeur ou le destinataire, au choix de l'expéditeur). C'est un écart voulu avec
  le cahier, qui parlait d'un lien : le guide d'intégration fourni décrit ce mode.
- **Le montant vient toujours du devis enregistré.** La fonction SQL `paiement_creer` n'accepte aucun montant. Une seule
  demande à la fois par course (anti double prélèvement) ; 15 minutes de validité (`paiement.expiration_min`).
- **Un paiement n'est « confirmé » qu'après revérification chez Yabetoo** (`service.verifier`, seul chemin de
  confirmation) : ni le message du client, ni le corps de la notification, ni la réponse de la confirmation ne
  suffisent. Le statut ET le montant relus doivent correspondre.
- **Trois chemins, un seul effet** : la réponse de la confirmation, la notification `POST /api/yabetoo` (signature
  HMAC-SHA256 sur le corps brut, fenêtre de 5 minutes, comparaison en temps constant) et le passage périodique
  (`/api/attribution` revérifie après 2 minutes, expire après 15). Rejouer l'un ou l'autre ne change rien.
- **Jamais d'expiration sans réponse de Yabetoo.** S'il est injoignable à l'heure d'expirer, on attend : un paiement
  peut avoir réussi sans que nous le sachions. Une coupure réseau pendant la confirmation ne marque pas « échoué » non plus.
- **Paiement réussi après l'expiration** : l'argent reçu est enregistré (`confirme`), la course reste annulée, aucun
  mouvement automatique, un ticket de niveau 2 « paiement_tardif » est ouvert et les administrateurs sont alertés.
- **Le serveur n'envoie jamais d'argent.** Le client Yabetoo (`paiement/yabetoo.ts`) n'a que trois opérations : créer,
  confirmer, relire. Un test vérifie ses trois seules adresses, et qu'aucun fichier du cœur ni du site ne contient
  d'appel de remboursement, de versement ou de transfert.
- **Listes à payer à la main** (`versements_a_payer`) : le numéro doit être celui enregistré (livreur, commerçant) ou, pour
  un remboursement, celui du payeur. Sinon la ligne passe dans `a_verifier` et la base refuse de la marquer payée.
  Les livreurs dont les versements sont gelés (ticket de niveau 3) n'y figurent pas non plus.
- **Saisie de la référence** (`enregistrerVersementPaye`) : réservée à un administrateur ; le versement passe à
  « payé » et le grand livre est écrit dans la même transaction. Sans référence, rien n'est payé ; une référence ne sert
  qu'une fois ; la base refuse des écritures qui ne retirent pas exactement le montant du compte du bénéficiaire.
- **Variables** (serveur en ligne seulement, jamais dans le dépôt) : `YABETOO_SECRET_KEY`, `YABETOO_WEBHOOK_SECRET`,
  `YABETOO_EMAIL_RECU`, `YABETOO_BASE_URL` (bac à sable par défaut ; la production se choisit en changeant cette seule
  adresse). Sans clé et adresse de reçu, le paiement en ligne reste fermé. Enregistrer chez Yabetoo l'adresse
  `https://<domaine>/api/yabetoo`.
- **Durée** : la confirmation chez Yabetoo prend 30 à 60 s et tourne après la réponse au client (`after()`), donc les
  routes `/api/whatsapp`, `/api/sms` et `/api/yabetoo` déclarent `maxDuration = 60`.

### Ce qui n'est pas fait ou pas vérifié (étape 9)

- **Aucun paiement réel n'a été fait.** Le critère « encaissement réel de 100 FCFA vérifié » reste à faire avec vos
  clés du bac à sable puis de production. Tout le reste est testé contre une fausse Yabetoo.
- **Formes de réponse de Yabetoo** : elles viennent du guide fourni (observées en bac à sable), pas d'un appel réel de
  ce projet. Le code accepte plusieurs variantes. Si Yabetoo ne renvoie pas de montant, le paiement est confirmé sans
  comparaison (le montant a été fixé par nous à la création) ; s'il en renvoie un différent, rien n'est validé.
- **Frais Yabetoo** par encaissement : non intégrés au prix ni à la commission (cahier, section 17).
- **Nom du titulaire du numéro Mobile Money** d'un livreur (vérification à l'inscription) : toujours manuelle.
- **Pas de saisie des références par WhatsApp ou Telegram** : les fonctions existent (cœur + base), le bot administrateur
  qui les appelle arrive à l'étape 10, avec les rapports et la réconciliation du soir.
- **Remboursement « tardif »** et **annulation après paiement** : décidés à la main par un conseiller (ticket).
- **Opérateur** : demandé au client (MTN ou Airtel), jamais deviné d'après le préfixe du numéro.
- **Textes** (demande de paiement, échec, délai dépassé, paiement tardif) : provisoires, à relire.

## Administration et lancement (étape 10)

Code : `packages/coeur/src/administration/`, migration `20261211000100_administration.sql`, route `/api/planifie`,
script `scripts/sauvegarde.mjs`. Tests : `tests/db/administration.test.ts`.

- **Grand livre à la livraison.** Jusqu'ici, rien n'écrivait l'argent d'une course livrée dans le grand livre en
  production (seuls les tests le faisaient). Désormais, dès qu'un livreur livre, le gain, la commission, la réserve, les
  espèces tenues, l'article du commerçant et le bonus de parrainage sont inscrits (`comptabiliserLivraison`). Le suivi
  de chaque minute rattrape toute course oubliée. Rejouer ne crée jamais de doublon.
  - L'**article prépayé** n'est inscrit que si le client l'a vraiment payé (le paiement doit couvrir course + article).
    Sinon rien n'est inscrit et l'administrateur est alerté : Yamba ne doit pas à un commerçant ce qu'elle n'a pas reçu.
- **Tâches planifiées** : `POST /api/planifie?tache=<nom>` avec l'en-tête `x-cron-secret` (même `CRON_SECRET` que
  l'attribution), heure de Brazzaville :

  | Tâche | Quand | Rôle |
  |---|---|---|
  | `suivi` | chaque minute | inscrit les livraisons, contrôle la santé, alerte une seule fois par problème |
  | `veille` | 20 h | la veille d'un jour de paiement : liste à payer pour l'administrateur, « Versement prévu » aux livreurs |
  | `soir` | 23 h | règlement (calcule, ne paie jamais), réconciliation, rapport du jour |
  | `purge` | 3 h | efface positions (90 jours) et messages (12 mois) trop anciens |

- **Réconciliation du soir** (`reconciliation`) : chaque course livrée a ses écritures ; une course payée en ligne a un
  paiement confirmé qui couvre son prix ; la somme des écritures d'une livraison vaut ce que le client a payé (0 pour des
  espèces) ; chaque versement payé a sa sortie dans le grand livre ; aucun paiement n'est bloqué depuis plus d'une heure.
  Un écart crée une alerte grave et part chez l'administrateur.
- **Commandes de l'administrateur** (Telegram, uniquement pour les comptes administrateur ; les autres n'obtiennent
  aucune réponse) : `/versements`, `/paye <code> <référence>`, `/rapport`, `/reconciliation`, `/alertes`, `/traite <code>`,
  `/sante`, `/aide`. `/paye` refuse tout versement supérieur au solde du compte (`solde_insuffisant`).
- **Sauvegardes** : `npm run db:sauvegarde` écrit `sauvegardes/yamba-<date>.sql` (dossier ignoré par git : données
  personnelles). `npm run db:verifier-sauvegarde` la restaure dans une base jetable et compare les comptes et le solde
  total du grand livre. En ligne : mettre `DATABASE_URL` et avoir `pg_dump`.

### Ce qui n'est pas fait ou pas vérifié (étape 10)

- **Aucune semaine de courses réelles** n'a eu lieu : c'est le critère d'acceptation de l'étape. Tout est testé sur des
  courses de test.
- **Planificateur** : branché sur la base en ligne par `supabase/planificateur.sql` (à rejouer si l'adresse du site ou `CRON_SECRET` change).
- **Suppléments d'attente et de retour** : aucun état de course ne les enregistre encore, ils ne sont donc pas inscrits
  dans le grand livre. Une **annulation avec frais** (livreur en route) et un **colis retourné** non plus : à traiter
  à la main tant que ce n'est pas branché.
- **Mode dégradé de Yabetoo** : si Yabetoo tombe, les paiements bloqués sont signalés (`sante`), mais le bot ne bascule
  pas automatiquement sur « espèces seulement ».
- **Authentification renforcée de l'administrateur** (double vérification) et **limite de 30 messages par minute** :
  non faites. Une commande n'est acceptée que du compte Telegram lié à une fiche administrateur.
- **La restauration** a été vérifiée sur la base locale seulement, pas sur la base en ligne.
- **Textes** des messages d'administration : provisoires, à relire.

## Conventions

- Tables et colonnes en `snake_case` sans accents (`ecritures`, `cree_le`, `destinataire_tel`).
- Montants en entiers FCFA, dates en `timestamptz`, téléphones en E.164 (`+242...`).
- `ecritures`, `evenements_course` et `parametres` sont en ajout seul (UPDATE, DELETE, TRUNCATE refusés).
- `paiements` et `versements` : le statut évolue, jamais la somme ni le bénéficiaire, jamais de suppression.
- Aucun chiffre du cahier des charges en dur dans le code : tout est dans la table `parametres`
  (une modification ajoute une version ; `parametres_actifs` donne les valeurs en vigueur).
- Le navigateur n'a aucun droit sur le schéma `public` : tout passe par le serveur (clé de service).


## WhatsApp (Zernio) et IA (DeepSeek) : ce qui est branché (étape de mise en service)

- **Réception WhatsApp** : `POST /api/whatsapp`. Authentifiée par la signature `X-Zernio-Signature` (HMAC-SHA256 du corps
  brut), secret = `WHATSAPP_WEBHOOK_SECRET` (celui que Zernio donne à l'enregistrement du webhook). Les événements qui ne
  nous concernent pas (réponse d'un humain, appel, autre numéro) reçoivent 200 : une erreur renvoyée à Zernio peut
  faire suspendre toutes ses livraisons. Format : `adaptateurs/whatsapp.ts` (enveloppe confirmée par la fiche d'un projet
  qui l'utilise en production ; pièces jointes et position reconstruites, à confirmer sur une vraie notification).
- **IA** : `IA_API_URL=https://api.deepseek.com/v1`, `IA_MODELE=deepseek-chat`, `IA_API_KEY`. Délai 24 s, un seul nouvel essai
  (429, 5xx, coupure) après 2 s ; jamais pour un refus (clé, crédit).
- **Envoi WhatsApp** (`WHATSAPP_API_KEY`, `WHATSAPP_COMPTE_ID`) : un texte dans la conversation que le client a ouverte (fenêtre
  de 24 h). Pas de boutons : un message à boutons part en liste numérotée (« Répondez 1, 2 ou 3 », les liens en lignes
  « libellé : adresse »), et un « 2 » reçu est rattaché à la dernière question (jamais « 2 merci »). La conversation de
  chaque client est retenue à chaque message reçu (`personnes.wa_conversation_id`). Trois essais au plus, avec clé d'idempotence,
  uniquement sur 429, 5xx ou coupure. Sans conversation connue ou hors fenêtre, l'envoi échoue proprement : SMS ou page de suivi.
- **Pas encore fait** : les messages à l'initiative de Yamba hors fenêtre de 24 h (modèles à faire valider chez Meta),
  la mise en pause du bot quand un humain répond (`message.sent`), la transcription des vocaux (Groq `whisper-large-v3`
  dans l'autre projet), le coût réel par appel (`usage` n'est lu que pour le coût total), l'envoi par la passerelle SMS.
