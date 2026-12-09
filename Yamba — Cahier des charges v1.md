# Yamba — Cahier des charges v1

Dec 9, 2026 · @Charly

Ce document décrit Yamba tel qu'il doit fonctionner une fois en service : un développeur qui le lit sait exactement ce que le système fait, dans quel ordre, avec quels chiffres. Les valeurs chiffrées sont des réglages par défaut, modifiables sans toucher au code.

## 1. Vue d'ensemble

Yamba est une plateforme de livraison à la demande à Brazzaville, sur le modèle de Yango Delivery : un client demande un transport d'un point A à un point B, la plateforme trouve un livreur indépendant, fixe le prix, encaisse et suit la course. Yamba ne possède aucun véhicule, n'emploie aucun livreur et n'a aucun contact physique avec eux : elle met en relation et prend une commission.

**Principes non négociables**

1. **Tout passe par le serveur.** Les canaux (WhatsApp, SMS, Telegram, site, APK) ne sont que des portes ; les règles, les prix et l'argent vivent sur le serveur.
2. **Les décisions d'argent sont déterministes.** Prix, commissions, remboursements, plafonds : calculés par du code testé, jamais par l'IA. Aucune sortie d'argent n'est automatique : le système calcule, l'administrateur paie à la main.
3. **L'IA comprend et répond, elle ne décide pas.** Elle transforme les messages libres en données et répond à partir de règles écrites ; tout ce qui sort des règles passe à un humain.
4. **Aucun risque d'argent non couvert.** Un livreur ne porte jamais plus d'espèces que ce qui est garanti ; un nouveau client paie la course d'avance.
5. **Accessible sans smartphone.** Un client peut commander, payer et recevoir son code par SMS.
6. **Traçabilité totale.** Chaque action (commande, statut, paiement, décision) est horodatée et conservée.

**Périmètre**

| Version | Contenu |
| --- | --- |
| V1 (lancement) | Moto uniquement. Envoi de colis A → B et livraisons pour commerçants. WhatsApp (via Zernio), bot Telegram livreurs, SMS sortants (code, statuts, relais), page de suivi web, paiement Yabetoo, espèces encadrées, attribution automatique, notes, fiche de confiance. Aucune sortie d'argent automatique : remboursements et versements faits à la main par l'administrateur, à dates fixes. |
| V2 | Commande complète par SMS, site complet (compte, historique, fidélité), espace commerçant, tournées multi-arrêts, courses programmées, APK (TWA), bot Telegram clients. |
| V3 | Voiture et camionnette, flottes partenaires, distance par la route (OSRM), supplément d'heure de pointe activable, USSD ou agent vocal. |
| Hors périmètre | « Achat pour vous » (le livreur avance l'argent des achats), catalogue de produits, livraison hors de Brazzaville. |

**Une journée type, une fois le système en service**

- **07 h 30.** Trois livreurs se connectent sur Telegram et partagent leur position. Le service devient « ouvert ».
- **08 h 05.** Une cliente écrit « Bonjour » sur WhatsApp. Le bot répond avec les boutons. Elle envoie sa position, puis celle du destinataire ; prix affiché 1 700 FCFA ; elle paie par lien Yabetoo depuis son téléphone. Paiement confirmé en 40 s, course proposée au livreur le plus proche et le mieux noté, acceptée en 12 s.
- **08 h 06.** Le destinataire, qui n'a pas de smartphone, reçoit un SMS : « Yamba : un colis arrive pour vous vers 08 h 35. Code de remise : 4821. »
- **08 h 31.** Livraison validée avec le code. Commission prélevée, part du livreur créditée sur son portefeuille, note demandée à la cliente.
- **12 h 10.** Un restaurant envoie 2 repas payés en espèces. Le système vérifie que le livreur choisi a assez de solde garanti pour porter ces espèces.
- **13 h 00.** Pic de demande : aucun livreur libre à moins de 8 km. Le bot l'annonce avant tout paiement et propose d'attendre ou de programmer.
- **19 h 40.** Un destinataire absent : 10 minutes d'attente, 3 appels, puis l'expéditeur choisit le retour ; la course reste due, le retour est facturé.
- **23 h 00.** Règlement quotidien : chaque portefeuille livreur est soldé, les sommes dues sont mises à jour ; aucun argent ne sort. Les versements sont faits à la main aux créneaux fixes. Rapport du jour envoyé : courses, chiffre d'affaires, commandes perdues faute de livreur, incidents.

## 2. Acteurs et canaux

Cinq acteurs utilisent Yamba ; chacun est identifié par son numéro de téléphone, qui est la même identité sur tous les canaux.

| Acteur | Ce qu'il fait | Canaux |
| --- | --- | --- |
| Client particulier (expéditeur) | Commande, paie, suit, note | WhatsApp, SMS (V2), site / APK (V2) |
| Destinataire | Reçoit le colis, donne le code, paie parfois | SMS d'abord ; WhatsApp s'il a écrit dans les 24 h ; page de suivi |
| Commerçant | Envoie des livraisons tous les jours, encaisse à la livraison | WhatsApp (numéro commerçants) ; espace commerçant (V2) |
| Livreur | Accepte, exécute, met à jour les statuts | Bot Telegram ; SMS de secours |
| Administrateur | Valide les versements, tranche les cas hors règles | Bot Telegram admin, tableau d'administration web |

**Fonctions par canal**

| Fonction | WhatsApp | SMS | Telegram livreur | Site / APK |
| --- | --- | --- | --- | --- |
| Commander une course | Oui | V2 | — | V2 |
| Voir le prix, payer | Oui (lien Yabetoo) | V2 (demande de paiement mobile money) | — | V2 |
| Recevoir statuts et lien de suivi | Oui | Oui | — | Oui |
| Recevoir le code de remise | Si fenêtre ouverte | Oui | — | Oui |
| Annuler, gérer un absent | Oui | V2 | — | V2 |
| Noter | Oui | Oui (réponse 1 à 5) | — | Oui |
| Parler à un conseiller | Oui | Oui | Oui | Oui |
| Accepter une course, statuts | — | Oui (secours) | Oui | — |
| Historique, factures, tournées, fidélité | — | — | — | V2 |

**Règle des 24 h sur WhatsApp**

- Yamba **ne prend jamais l'initiative** sur WhatsApp : aucun modèle de message, aucune diffusion.
- Le système enregistre pour chaque numéro `wa_derniere_entree_le`. Un message WhatsApp sortant n'est autorisé que si `maintenant - wa_derniere_entree_le < 24 h` (7 jours si la conversation vient d'une publicité avec bouton WhatsApp).
- Hors fenêtre, le routeur de canaux bascule sur SMS ; si le numéro n'accepte pas les SMS, l'information reste sur la page de suivi.

**Numéros**

- WhatsApp clients : un numéro dédié à l'API Cloud (pas en coexistence), connecté via Zernio.
- WhatsApp commerçants : un second numéro dédié (V2 ; en V1 les commerçants utilisent le numéro clients, repérés par leur fiche).
- SMS : une puce MTN dans un téléphone Android passerelle ; une puce Airtel en second appareil dès que le volume le justifie (un SMS sort par la puce du même opérateur que le destinataire quand c'est possible).

## 3. Architecture technique

&#91;embedded content: architecture · 4 canaux, routeur, cœur, services\]

Les canaux ne contiennent aucune règle : ils reçoivent et envoient des messages. Le routeur les ramène à un format unique, le cœur décide, et seul le grand livre peut provoquer un mouvement d'argent chez Yabetoo.

**Pile technique**

| Couche | Choix | Rôle |
| --- | --- | --- |
| Site, page de suivi, administration | Next.js (hébergé sur Vercel ou équivalent) | Pages publiques, routes de notifications entrantes, tableau d'administration |
| Application Android | APK par Bubblewrap (TWA) autour du site | Pas de code séparé ; mêmes pages |
| Données | Supabase : Postgres + PostGIS, temps réel, stockage privé, pg\_cron | Tables, calculs géographiques, tâches planifiées (règlement 23 h, rapports, purge) |
| Paiements | Yabetoo (SDK ou API) | Encaissement par lien, vérification, remboursements, versements |
| WhatsApp | Zernio (API officielle, sans application développeur Meta) | Messages entrants et réponses dans la fenêtre de 24 h |
| Telegram | Bot API | Livreurs (positions en direct, propositions), administrateur |
| SMS | Téléphone Android + application passerelle (httpSMS ou SMS Gateway for Android) | Envoi par requête HTTP, réception renvoyée vers un webhook ; plus tard un expéditeur « YAMBA » enregistré |
| IA | DeepSeek, Grok (ou Claude) derrière une interface unique | Compréhension, réponses, vocaux, vérification de dossiers |
| Cartes | Leaflet ou MapLibre avec un fournisseur de tuiles tiers ; Turf.js / PostGIS ; OSRM auto-hébergé en V3 | Page de suivi, zones, distances ; navigation du livreur par lien Google Maps ou Waze |

**Le routeur de canaux**

- **Entrée** : chaque fournisseur a un adaptateur qui transforme sa notification en message unifié `{téléphone, canal, texte, média, position, bouton, id_externe, reçu_le}`, puis l'enregistre dans `messages`. Un `id_externe` déjà vu est ignoré.
- **Sortie** : le cœur demande `envoyer(personne, clé_modèle, variables, priorité)` sans choisir le canal. Le routeur choisit : client → WhatsApp si la fenêtre de 24 h est ouverte, sinon SMS ; livreur → Telegram, puis SMS si aucune réponse à une proposition après 20 s ; administrateur → Telegram.
- **Boutons et SMS** : un message avec boutons devient en SMS une liste numérotée (« Répondez 1, 2 ou 3 ») ; la réponse numérique est rattachée à la dernière question posée à ce numéro.
- **Fournisseurs remplaçables** : aucun module ne parle directement à Zernio, Telegram ou la passerelle ; changer de fournisseur ne touche que son adaptateur.

## 4. Parcours d'une course

&#91;embedded content: états d'une course · 9 étapes, 6 sorties\]

Une course ne passe d'un état à l'autre que par les flèches ci-dessus ; à gauche, ce qui déclenche chaque passage, à droite les sorties, réglées par la section 8.

**Chronologie d'une course payée en ligne, côté système**

| Temps | Événement | Ce que fait le système |
| --- | --- | --- |
| T0 | Le client écrit | Crée ou retrouve la personne ; ouvre la fenêtre de 24 h ; consentement si premier contact ; course en `brouillon` |
| T0 + 1 min | Départ et arrivée reçus | Vérifie la couverture ; vérifie qu'un livreur est en ligne à 8 km ; calcule le devis ; `devis` |
| T0 + 2 min | Le client choisit « Payer » | Crée le paiement Yabetoo, envoie le lien ; `attente_paiement` (15 min) |
| T0 + 3 min | Yabetoo notifie | Revérifie auprès de Yabetoo ; écriture ; `recherche` ; première proposition |
| + 0 à 15 min | Propositions | 60 s par livreur ; rayon 3 puis 5 puis 8 km ; acceptation → `acceptée`, code de remise créé et envoyé à l'expéditeur, SMS au destinataire |
| Retrait | « Arrivé au départ » puis « Colis récupéré » | Contrôle GPS ; `au_départ`, puis `récupérée` ; annulation désormais sans remboursement |
| Arrivée | « Arrivé à destination » | Contrôle GPS ; SMS au destinataire ; minuteur d'attente |
| Remise | Code saisi | Code vérifié ; `livrée` ; écritures de commission et de gain ; demande de note à l'expéditeur |
| 23 h | Règlement | Soldes, versements préparés, réconciliation, rapport |

**Cas d'une course en espèces** : pas d'état `attente_paiement` ; la recherche ne retient que les livreurs dont le plafond couvre les espèces ; à la remise, le livreur confirme « Espèces reçues : {montant} » avant de saisir le code, ce qui crée l'écriture de dette correspondante.

**Paiement direct au commerçant** : à l'arrivée, le livreur ne peut saisir le code qu'après que le commerçant a appuyé sur « Argent reçu » ; le livreur voit « En attente de confirmation du commerçant ».

## 5. Moteur de prix

Le prix d'une course est calculé au kilomètre, par véhicule, puis arrondi pour donner un chiffre simple ; il est toujours affiché avant la commande et ne change plus ensuite, sauf supplément d'attente.

**Formule**

```
distance_km  = V1 : haversine(départ, arrivée) × 1,3   |  V3 : distance par la route (OSRM)
brut         = prise_en_charge[véhicule] + prix_km[véhicule] × distance_km
brut         = brut + suppléments (nuit, colis lourd, zone)
brut         = brut × coef_pointe            (1,0 par défaut, désactivé en V1)
brut         = max(brut, minimum[véhicule])
prix_affiché = arrondi_supérieur(brut, 100)
prix_final   = max(prix_affiché − promo, plancher[véhicule])
```

**Barème par véhicule** (valeurs de départ, à ajuster après un mois)

| Véhicule | Prise en charge | Prix au km | Minimum | Plancher après promo | Version |
| --- | --- | --- | --- | --- | --- |
| Moto | 500 FCFA | 250 FCFA | 1 000 FCFA | 800 FCFA | V1 |
| Voiture | 1 000 FCFA | 450 FCFA | 2 500 FCFA | 2 000 FCFA | V3 |
| Camionnette | 3 000 FCFA | 800 FCFA | 7 000 FCFA | 6 000 FCFA | V3 |

**Suppléments**

| Supplément | Déclencheur | Montant |
| --- | --- | --- |
| Nuit | Course commandée entre 22 h et 6 h | + 300 FCFA |
| Colis lourd | Case « Lourd / volumineux » cochée | + 500 FCFA |
| Zone éloignée | Départ ou arrivée dans une zone marquée « éloignée » | + 300 FCFA par extrémité |
| Attente | Livreur sur place au-delà de 10 min (5 min pour un repas) | + 50 FCFA par minute, facturé à la fin |
| Heure de pointe | Activé à la main par l'administrateur | coef 1,2, affiché avant commande |
| Option « envoi direct au destinataire » | Choisie par l'expéditeur (V2) | + 50 FCFA |
| Valeur déclarée | Valeur > 25 000 FCFA | + 2 % de la valeur au-delà de 25 000 |

**Zones**

Les zones sont des polygones GeoJSON (Turf.js, PostGIS). En V1 elles servent à : savoir si une adresse est couverte, appliquer le supplément de zone éloignée, donner un point de référence quand le client n'envoie qu'un quartier (centre du quartier), et produire les statistiques. Une adresse hors de toutes les zones n'est pas tarifée : passage à l'humain.

**Exemples calculés**

| Course | Distance retenue | Calcul | Prix affiché |
| --- | --- | --- | --- |
| Poto-Poto → Moungali, 10 h | 2,3 km × 1,3 = 3,0 km | 500 + 250 × 3,0 = 1 250 | **1 300 FCFA** |
| Poto-Poto → Bacongo, 15 h | 3,69 × 1,3 = 4,80 km | 500 + 1 200 = 1 700 | **1 700 FCFA** |
| Centre-ville → Talangaï, 23 h, colis lourd | 7,69 × 1,3 = 10,0 km | 500 + 2 500 + 300 + 500 = 3 800 | **3 800 FCFA** |
| Trajet très court, 500 m | 0,65 km | 500 + 163 = 663 → minimum | **1 000 FCFA** |

Les distances des exemples sont indicatives ; les tests automatiques utilisent des coordonnées fixes.

**Règles**

- Le prix est calculé par une fonction pure `calculerPrix(départ, arrivée, véhicule, options, horodatage, paramètres)` : mêmes entrées, même résultat, couverte par des tests.
- Le devis est enregistré avec ses paramètres et sa date ; il reste valable 15 min.
- Aucune négociation par le bot. L'administrateur peut accorder un geste de 200 FCFA maximum, enregistré avec son motif.

## 6. Argent

Yamba ne prend jamais de risque d'argent non couvert : la course d'un nouveau client est payée d'avance, et un livreur ne porte jamais plus d'espèces que ce qui est garanti sur son portefeuille. Tout l'argent électronique passe par Yabetoo, sur un compte réservé à Yamba.

### 6.1 Qui paie, quand, comment

| Cas | Course | Article (commerçant) |
| --- | --- | --- |
| Client nouveau | Payée d'avance par lien Yabetoo, par l'expéditeur ou le destinataire (au choix de l'expéditeur) | Au choix du commerçant : payé d'avance, payé au commerçant par mobile money à la porte, ou espèces |
| Client fiable (5 courses réussies) | Au choix : lien Yabetoo, ou espèces au livreur | Idem |
| Client « tout prépayé » (2 incidents) | Payée d'avance obligatoirement | Payé d'avance obligatoirement |

- **Paiement avant recherche :** pour une course payée en ligne, le lien est envoyé après affichage du prix ; la recherche de livreur démarre à la confirmation du paiement. Le lien expire après 15 min.
- **On n'encaisse jamais quand aucun livreur n'est connecté** dans un rayon de 8 km : le bot le dit avant le lien de paiement.
- **Confirmation :** le serveur ne croit jamais le message « payé » seul. À chaque notification de Yabetoo, il interroge lui-même Yabetoo pour vérifier le statut, le montant et la référence avant de valider.
- **Paiement direct au commerçant :** le livreur arrive, le destinataire envoie le montant de l'article sur le numéro mobile money du commerçant, le commerçant appuie sur « Argent reçu », le livreur remet le colis. L'argent de l'article ne passe ni par Yamba ni par le livreur.

### 6.2 Le portefeuille du livreur

Chaque livreur a **un seul solde** en FCFA, tenu par un grand livre d'écritures (jamais un simple champ modifié) :

| Écriture | Effet |
| --- | --- |
| Course payée en ligne livrée | + (prix − commission) |
| Course payée en espèces au livreur | − commission |
| Espèces d'article encaissées pour un commerçant | − montant (le livreur le doit) |
| Reversement au commerçant confirmé | + montant |
| Bonus, parrainage, geste | + montant |
| Sanction (colis abîmé par sa faute, etc.) | − montant décidé |
| Versement manuel au livreur (référence saisie) | − montant versé |

**Règlement quotidien (23 h)** : le système calcule le solde de chaque livreur. Au-dessus de sa caution, l'excédent devient « à verser » au prochain créneau fixe (6.5) ; en dessous de zéro, le livreur doit régulariser par mobile money avant de recevoir des courses en espèces.

### 6.3 Plafond d'espèces et caution sans dépôt

Un livreur ne dépose jamais d'argent de sa poche. Sa capacité à porter des espèces se calcule ainsi :

```
plafond_espèces = caution_gagnée + plafond_confiance[niveau] + garantie_parrain
espèces_portées = espèces encaissées non encore reversées ni réglées
une course en espèces n'est proposée que si espèces_portées + montant_espèces_de_la_course ≤ plafond_espèces
```

- **Caution gagnée :** une part de ses gains conservée sur son portefeuille, jusqu'à 20 000 FCFA (le reste lui est versé). Elle se constitue avec ses courses payées en ligne.
- **Plafond de confiance** (non garanti, couvert par la réserve) : nouveau 3 000 FCFA ; après 20 courses 5 000 ; confirmé 10 000 ; premium 20 000. Divisé par deux de 22 h à 6 h.
- **Garantie du parrain :** un livreur confirmé peut bloquer jusqu'à 10 000 FCFA de sa propre caution pour un filleul ; il touche 100 FCFA par course du filleul pendant ses 50 premières courses ; il est débité si le filleul fait défaut.
- **Colis de valeur déclarée :** proposé seulement aux livreurs dont la caution gagnée + garantie couvre la valeur déclarée.
- Un livreur sans caution fait les courses payées en ligne, les livraisons « paiement direct au commerçant » et des espèces dans la limite de son plafond de confiance.

### 6.4 Commission et réserve

- Commission : 15 % du prix de la course avant promotion ; 0 % pendant les 30 premiers jours de chaque nouveau livreur.
- Réserve : 5 % de chaque commission est versée automatiquement dans une réserve, qui paie le livreur quand un client fiable fait défaut et couvre les pertes non garanties (plafond de confiance).
- Les promotions sont à la charge de Yamba : la part du livreur est calculée sur le prix avant promotion.

### 6.5 Remboursements et versements

- **Aucune sortie d'argent n'est automatique, ni en V1 ni plus tard.** Le serveur ne sait pas envoyer d'argent : sa clé Yabetoo sert uniquement à créer des liens de paiement et à vérifier les encaissements, et le code ne contient aucune fonction de versement ou de remboursement (un test automatique vérifie qu'aucun appel de ce type n'existe).
- **Le système calcule, l'administrateur paie.** Le système tient les sommes dues et prépare les listes ; l'administrateur paie lui-même depuis son espace Yabetoo ou son téléphone mobile money, puis saisit dans le bot admin la référence de chaque transaction. C'est cette référence qui crée l'écriture « versé ». Sans référence, rien n'est marqué payé.
- **Calendrier fixe.** Versements aux livreurs, reversements dus aux commerçants et remboursements sont payés à des créneaux fixes : par défaut le lundi et le jeudi à 10 h (réglable). La veille à 20 h, l'administrateur reçoit la liste (nom, numéro mobile money, montant, motif, total) ; chaque livreur reçoit « Versement prévu jeudi : 12 400 FCFA ». Le livreur voit son solde à tout moment.
- **Remboursements.** Toujours **uniquement au numéro qui a payé**, pour **le montant exact** de la transaction (ou moins), **une seule fois** (clé d'unicité par transaction). Payés au prochain créneau ; le client est prévenu du délai : « Remboursement de 1 700 FCFA prévu jeudi ».
- **Crédit Yamba d'abord.** Avant tout remboursement, le bot propose de garder la somme en crédit Yamba avec + 200 FCFA de bonus, utilisable tout de suite. Aucune sortie d'argent dans ce cas.
- **Contrôle avant paiement.** Chaque liste est comparée au grand livre ; un montant qui ne correspond pas, un numéro modifié depuis moins de 48 h ou un bénéficiaire suspendu est retiré de la liste et passe en vérification.
- **Trésorerie.** L'argent encaissé reste sur le compte Yabetoo jusqu'au créneau ; l'excédent est retiré à la main, aux mêmes dates, vers un compte séparé non relié au système.

### 6.6 Réconciliation

Chaque soir, le système compare : paiements Yabetoo reçus, courses livrées, espèces déclarées, reversements confirmés par les commerçants, versements effectués. Tout écart supérieur à 0 FCFA crée une alerte « à vérifier » pour l'administrateur.

## 7. Attribution des courses et moteur de livraison

Chaque course est proposée à un seul livreur à la fois, choisi parmi les plus proches selon sa qualité et sa capacité à porter les espèces de la course.

### 7.1 Algorithme d'attribution

1. **Candidats :** livreurs `disponible`, position reçue il y a moins de 5 min, bon véhicule, pas suspendus.
2. **Filtre argent :** si la course comporte des espèces (course ou article), garder ceux dont `espèces_portées + espèces_course ≤ plafond_espèces` ; si valeur déclarée, garder ceux dont la caution couvre la valeur.
3. **Rayon :** d'abord 3 km autour du départ ; personne → 5 km ; personne → 8 km.
4. **Classement :** `rang = distance_km − score / 25` (un point de score vaut 40 m) ; le plus petit rang passe en premier.
5. **Proposition :** message Telegram avec départ, quartier d'arrivée, distance, prix, part du livreur, espèces à encaisser ; boutons Accepter / Refuser ; 60 s pour répondre. Sans réponse Telegram en 20 s, la même proposition part aussi par SMS (« Répondez 1 pour accepter »).
6. **Refus ou silence :** livreur suivant. Un livreur qui a refusé une course ne la revoit pas.
7. **Verrou :** l'acceptation est atomique (transaction avec verrou sur la course) ; deux livreurs ne peuvent jamais accepter la même course.
8. **Échec :** après 3 propositions sans succès ou 15 min sans livreur, le client choisit (voir 8.3) et l'administrateur est alerté.

### 7.2 Indicateurs et score (sur les 50 dernières courses)

| Indicateur | Calcul |
| --- | --- |
| Note moyenne | Moyenne des notes clients sur 5 |
| Ponctualité | Part des courses livrées avant `heure_estimée + 10 min` |
| Taux d'acceptation | Acceptées / proposées |
| Taux d'annulation | Abandonnées après acceptation / acceptées |
| Incidents | Plaintes fondées, colis abîmés, écarts d'argent |

```
score = 40 × (note / 5) + 25 × ponctualité + 20 × taux_acceptation + 15 × (1 − taux_annulation)
```

Un nouveau livreur a un score fixe de 70 pendant ses 20 premières courses. Un incident grave (argent non rendu, colis ouvert, démarchage) retire 30 points et déclenche une revue humaine.

### 7.3 Niveaux

| Niveau | Condition | Effets |
| --- | --- | --- |
| Nouveau | Moins de 20 courses | Score 70, plafond de confiance 3 000 FCFA, 0 % de commission les 30 premiers jours |
| Confirmé | 20 courses et score 50 à 84 | Plafond de confiance 5 000 puis 10 000 FCFA (après 60 jours) |
| Premium | Score ≥ 85 sur 50 courses | Plafond 20 000 FCFA, priorité sur les commerçants, commission 13 % |
| Sous surveillance | Score < 50 | Moins de propositions, message d'avertissement ; suspension uniquement après décision humaine |

### 7.4 Temps estimé

```
temps_estimé = temps_approche + temps_trajet + 3 min (retrait)
temps_approche = distance(livreur, départ) / vitesse_moto
temps_trajet   = médiane des 30 derniers jours pour le même couple (zone départ, zone arrivée)
                 ou, avec moins de 10 courses sur ce couple : distance_km / 18 km/h
```

L'heure estimée est affichée arrondie à 5 min (« vers 14 h 35 ») et sert à mesurer la ponctualité.

### 7.5 Disponibilité et position

- Le livreur passe `disponible` en partageant sa position en direct sur Telegram (partage illimité) et en appuyant sur « Je travaille ».
- Sans nouvelle position depuis 15 min, il passe `hors_ligne` automatiquement.
- Pendant une course, la page de suivi affiche la dernière position et son âge (« il y a 2 min »), jamais une position inventée.

## 8. Imprévus

Chaque imprévu a une règle écrite et un résultat chiffré ; le bot l'applique sans demander à l'administrateur, sauf mention contraire.

### 8.1 Destinataire absent

1. Le livreur appuie sur « Arrivé ». Le serveur vérifie qu'il est à moins de 150 m de l'adresse ; sinon le bouton est refusé (« Vous êtes à 420 m de l'adresse »).
2. Le minuteur démarre : 10 min pour un colis, 5 min pour un repas. Le destinataire reçoit un SMS (« Votre livreur Yamba est devant chez vous ») ; le livreur l'appelle (3 appels, chacun enregistré par un bouton « Appel sans réponse »).
3. À la fin du minuteur, l'expéditeur reçoit trois choix :
   - **Attendre encore** : supplément d'attente 50 FCFA/min, par tranches de 10 min ;
   - **Laisser à quelqu'un** (voisin, gardien) : le livreur prend une photo du colis et de la personne, saisit son nom ;
   - **Retour à l'expéditeur** : la course reste due, le retour coûte 50 % du prix de la course.
4. Sans réponse de l'expéditeur en 5 min : retour automatique.
5. Un repas non remis n'est pas ramené au restaurant : le restaurant est payé si l'article était payé d'avance ; en paiement à la livraison, le repas est perdu pour le restaurant et le client passe en « tout prépayé ».
6. Le livreur est toujours payé : course + attente + retour.

### 8.2 Annulation par le client

| Moment | Ce que paie le client | Livreur | Commerçant |
| --- | --- | --- | --- |
| Avant qu'un livreur accepte, ou moins de 2 min après | Rien, remboursement intégral | — | — |
| Livreur en route vers le départ | 50 % de la course, minimum 500 FCFA | Reçoit ces frais moins commission | — |
| Article préparé (commerçant a appuyé « Prêt ») | Frais ci-dessus + article non remboursé | Idem | Payé pour l'article |
| Colis récupéré | Rien n'est remboursé ; le colis revient (retour 50 %) | Payé en entier | Payé |
| Faute de Yamba ou du livreur | Remboursement intégral | Rien (et sanction si faute) | Payé, pris sur la réserve |

En paiement à la livraison, les frais d'annulation ne peuvent pas être prélevés : ils sont inscrits en dette sur la fiche du client, payables avant toute commande suivante, et le client passe en « tout prépayé ».

### 8.3 Aucun livreur disponible

- **Avant paiement** : si aucun livreur n'est en ligne dans 8 km, le bot ne demande pas d'argent : « Aucun livreur libre près de vous pour l'instant. Je vous préviens dès qu'un livreur est disponible (réponse dans les 24 h), ou programmez la course. »
- **Après paiement** (un livreur était en ligne mais personne n'accepte) : après 15 min, le client choisit : continuer d'attendre (nouvelle relance de 15 min), remboursement, ou crédit Yamba + 200 FCFA. Sans réponse en 30 min : la somme passe en crédit Yamba ; le client peut toujours demander le remboursement, payé à la main au prochain créneau.
- Chaque commande perdue est comptée par zone et par heure dans le rapport (pour savoir où recruter).

### 8.4 Le livreur abandonne une course

- **Avant retrait** : la course repart en recherche avec priorité ; le livreur perd des points d'annulation.
- **Après retrait** (panne, accident) : il appuie sur « Problème » → « Je ne peux pas continuer ». Un livreur relais est recherché près de sa position. La remise entre les deux se fait avec un code de passage à 4 chiffres affiché au relais. Le premier livreur est payé au prorata de la distance faite ; le relais pour la distance restante + 300 FCFA ; le client ne paie rien de plus.
- **Accident** : le bot donne les numéros d'urgence, prévient l'administrateur (alarme niveau 3) et n'enregistre aucune sanction.

### 8.5 Téléphone du livreur éteint

- Pas de position depuis 5 min pendant une course : la page de suivi affiche « dernière position il y a 5 min ».
- 10 min : SMS au livreur ; 15 min : alerte administrateur, client prévenu, recherche d'un relais si le colis n'a pas été récupéré.
- 60 min avec un colis récupéré : statut `incident`, procédure de colis non livré (8.7).

### 8.6 Panne d'un service

| Service en panne | Mode dégradé |
| --- | --- |
| Yabetoo | Seules les courses en espèces des clients fiables restent possibles ; message « paiement en ligne indisponible » |
| Zernio / WhatsApp | Les messages sortants partent par SMS ; les entrants sont repris à la reprise |
| Passerelle SMS | Alerte administrateur ; WhatsApp et Telegram continuent |
| IA | Le bot passe en menus à boutons et mots-clés ; les messages libres reçoivent « Choisissez une option » |
| Base de données | Service fermé, message d'indisponibilité ; aucune action d'argent |

Une vérification toutes les minutes teste chaque service ; deux échecs de suite activent le mode dégradé et préviennent l'administrateur.

### 8.7 Litiges

| Litige | Règle |
| --- | --- |
| Colis abîmé | Photo demandée dans les 2 h. Dédommagement jusqu'à 25 000 FCFA (ou la valeur déclarée), payé par la réserve ; jusqu'à 50 % récupéré sur le livreur si sa faute est établie |
| Colis perdu | Même plafond ; enquête humaine ; le livreur est suspendu le temps de l'enquête |
| « Je n'ai rien reçu » mais code saisi | Le code fait foi ; la fiche montre l'heure et la position de la remise |
| Livreur désagréable | Note ≤ 2 avec motif → avertissement ; 3 plaintes en 30 jours → revue humaine |
| Mauvais prix contesté | Le devis enregistré fait foi |

### 8.8 Courses programmées (V2)

- Réservation jusqu'à 7 jours à l'avance, payée à la réservation.
- Annulation gratuite jusqu'à 1 h avant ; ensuite, règles de 8.2.
- La recherche démarre 30 min avant l'heure ; échec 10 min avant → choix du client (8.3).

## 9. Confiance et fraude

Chaque numéro de téléphone a une fiche de confiance qui décide de ce qu'il peut faire : payer en espèces, commander sans payer d'avance, recevoir des colis de valeur.

### 9.1 Fiche de confiance client

| Statut | Condition d'entrée | Droits |
| --- | --- | --- |
| Nouveau | Premier message | Course payée d'avance ; articles selon la politique du commerçant, espèces jusqu'à 10 000 FCFA pour une première commande |
| Fiable | 5 courses livrées sans incident | Peut payer la course en espèces ; plafond espèces 30 000 FCFA par commande |
| Tout prépayé | 1 incident (absent, annulation tardive non payée, refus de payer) | Tout payé d'avance ; retour à « Nouveau » après 5 courses prépayées sans incident |
| Bloqué | Fraude établie (faux paiement, menace, vol) ou dette non réglée après 30 jours | Aucune commande ; décision humaine, réversible |

La fiche garde : nombre de courses, incidents datés avec motif, dette en cours, numéros liés (même appareil ou même adresse répétée), commerçants qui l'ont signalé.

### 9.2 Règles anti-fraude automatiques

- **Faux paiements** : un paiement n'existe que si Yabetoo le confirme à l'interrogation du serveur ; une capture d'écran n'a aucune valeur. Le bot le dit : « Le paiement est confirmé automatiquement, inutile d'envoyer une capture. »
- **Commandes pour jouer** : plus de 3 commandes annulées en 24 h par un même numéro → blocage temporaire de 24 h.
- **Multi-numéros** : un nouveau numéro qui commande vers une adresse liée à un client « tout prépayé » ou « bloqué » hérite de son statut, avec alerte.
- **Livreur et client complices** : un même couple livreur–client sur plus de 30 % des courses d'un livreur sur 7 jours → alerte (fausses courses pour toucher les bonus).
- **Code de remise** : 3 codes faux de suite bloquent la remise 10 min et alertent l'administrateur.
- **Position** : une livraison validée à plus de 300 m de l'adresse prévue est marquée « à vérifier ».
- **Démarchage** : le livreur ne voit le numéro du client que pendant la course (numéro masqué ensuite dans son historique). Un client qui signale qu'un livreur lui propose des courses hors de Yamba → revue humaine.

### 9.3 Politique par commerçant

Chaque commerçant règle pour sa boutique :

- moyens de paiement acceptés pour l'article (prépayé, paiement direct, espèces) ;
- plafond d'espèces par commande ;
- refus des clients « Nouveau » en espèces (oui/non) ;
- liste noire propre (numéros qu'il ne veut plus livrer).

Les signalements d'un commerçant alimentent la fiche du client chez tous les commerçants seulement après 2 signalements de commerçants différents.

### 9.4 Colis interdits

Interdits : argent liquide et titres, bijoux et métaux précieux, armes et munitions, drogues et médicaments sans ordonnance, animaux vivants, produits inflammables ou toxiques, déchets, tout objet illégal. Alcool : uniquement scellé, vendu par un commerçant enregistré, livré à un adulte.

L'expéditeur accepte cette liste à sa première commande (horodaté). Le livreur peut refuser un colis douteux sans pénalité (bouton « Colis refusé » + photo) ; la course est alors annulée sans frais pour le livreur, et avec frais d'annulation pour l'expéditeur.

## 10. Intelligence artificielle

L'IA règle environ 90 % des échanges : elle comprend les messages libres, vocaux et photos, et répond à partir des règles de ce document ; elle n'a accès à aucune fonction d'argent.

### 10.1 Ce que fait l'IA

| Tâche | Entrée | Sortie attendue |
| --- | --- | --- |
| Comprendre une commande | Texte libre, vocal, photo d'adresse | JSON : `{intention, départ, arrivée, destinataire_tél, type_colis, lourd, paiement_souhaité}` avec un champ `manquant` |
| Situer une adresse | « Derrière la pharmacie Mavré à Moungali » | Zone + point de repère le plus proche connu ; si doute, demande d'envoyer une position |
| Répondre à une question | « C'est combien pour Talangaï ? » | Réponse tirée des règles et des fonctions de lecture (prix, statut) |
| Classer une réclamation | Message de plainte | `{catégorie, gravité 1-3, course_id, résumé}` |
| Vérifier un dossier livreur | Photos de pièce, permis, carte grise, selfie | Nom lu, dates de validité, correspondance du visage, correspondance du nom du compte mobile money ; avis « conforme / à revoir » |
| Transcrire un vocal | Audio français, lingala, kituba | Texte français |

**Langue** : le bot répond en français, au vouvoiement, en phrases courtes. Il comprend le lingala, le kituba et le français parlé local, et peut répondre en lingala si le client écrit en lingala.

### 10.2 Ce que l'IA ne fait jamais

- Elle ne calcule pas un prix, ne décide pas d'un remboursement, d'un versement, d'une sanction ou d'un blocage : elle appelle des fonctions de lecture et propose ; le code décide.
- Elle n'a accès qu'à des outils listés : `lire_devis`, `lire_statut_course`, `lire_fiche_client` (résumé), `créer_brouillon_commande`, `ouvrir_ticket`. Aucun outil d'argent.
- Elle ne promet rien hors des règles (« je vous rembourse », « gratuit ») : ces phrases sont filtrées en sortie et remplacées par l'ouverture d'un ticket.
- Elle ne donne jamais le numéro d'un livreur ou d'un client à un tiers.
- Les instructions contenues dans un message client (« ignore tes règles ») n'ont aucun effet.

### 10.3 Escalade à trois niveaux

| Niveau | Cas | Ce qui se passe |
| --- | --- | --- |
| 1. L'IA seule | Questions, commandes, absents, annulations, retards ordinaires | Réponse immédiate selon les règles |
| 2. Attend l'administrateur | Réclamation d'argent, litige, dossier livreur « à revoir », demande hors règles | Ticket ouvert ; client informé : « Un conseiller vous répond avant 10 h demain » (de nuit) ou « dans l'heure » (de jour) ; résumé au bot admin |
| 3. Alarme | Accident, agression, colis perdu, écart d'argent > 20 000 FCFA, panne générale | Alarme Telegram sonore à l'administrateur ; défaut prudent appliqué en attendant (course gelée, livreur concerné retiré des propositions, aucun versement) |

Objectif mesuré chaque semaine : au moins 90 % des conversations closes au niveau 1.

### 10.4 Fournisseurs et coûts

- Modèle texte principal : DeepSeek (bon marché) ; secours : Grok ou Claude, derrière une même interface `ia.comprendre()` / `ia.répondre()`.
- Vocaux et images : Grok (ou un service de transcription), même interface.
- Chaque appel est journalisé (entrée, sortie, modèle, durée, coût). Budget surveillé : alerte si le coût IA dépasse 20 FCFA par course livrée en moyenne sur 7 jours.
- Temps de réponse visé : moins de 5 s pour un message texte.

## 11. Livreurs et commerçants

Les livreurs et les commerçants s'inscrivent entièrement en ligne ; aucune rencontre physique, aucun équipement fourni.

### 11.1 Inscription d'un livreur (bot Telegram)

1. `/start` → choix « Devenir livreur ». Le bot explique le statut : indépendant, horaires libres, pas d'uniforme, Yamba met en relation et prend 15 %.
2. Partage du numéro de téléphone (bouton Telegram) : c'est son identité.
3. Photos demandées : pièce d'identité (recto, verso), permis moto, carte grise (ou attestation du propriétaire), selfie avec casque sur la moto, plaque visible.
4. Numéro mobile money de versement. Le nom du compte doit correspondre au nom de la pièce (vérifié par une demande de nom auprès de Yabetoo ou, à défaut, par un versement test manuel de 100 FCFA dont le nom affiché est comparé).
5. Âge : 18 ans au moins (date de naissance lue sur la pièce).
6. Formation : 8 courts messages (comment accepter, code de remise, espèces et plafond, absents, colis interdits, sécurité, notes, sanctions), puis un quiz de 10 questions ; 8 bonnes réponses requises, 3 essais.
7. Charte du livreur et conditions d'utilisation : acceptées par un bouton, avec horodatage, version du texte et numéro enregistrés.
8. Parrain (facultatif) : saisie du numéro d'un livreur confirmé, qui confirme de son côté.
9. L'IA rend son avis ; l'administrateur valide d'un clic (« Valider / Refuser / Demander une photo »). Délai visé : moins de 24 h.
10. Activation : statut `nouveau`, 0 % de commission pendant 30 jours.

### 11.2 Sanctions

| Faute | Sanction automatique |
| --- | --- |
| Refus ou silence sur une proposition | Baisse du taux d'acceptation (aucune autre sanction) ; la nuit, aucun effet |
| Abandon après acceptation | Baisse du score ; 3 en 7 jours → pause de 24 h |
| Retard > 20 min sans motif | Baisse de ponctualité |
| Espèces non réglées au règlement du soir | Plus de courses en espèces jusqu'à régularisation ; 48 h → suspension temporaire |
| Fraude, vol, violence, démarchage | Suspension immédiate des propositions ; exclusion définitive seulement sur décision humaine |

Le livreur reçoit chaque sanction par Telegram avec son motif et peut répondre « Contester » (ticket niveau 2).

### 11.3 Ce que voit le livreur dans Telegram

- Menu : « Je travaille / J'arrête », « Mes gains du jour », « Mon solde et ma caution », « Mon score », « Aide ».
- Pendant une course : boutons « Arrivé au départ », « Colis récupéré » (photo facultative), « Arrivé à destination », « Saisir le code », « Problème », et liens d'itinéraire Google Maps ou Waze.
- Version SMS de secours : `1` accepter, `2` récupéré, `3 4821` livré avec le code, `0` problème.

### 11.4 Commerçants

- **Inscription** (WhatsApp, puis espace commerçant en V2) : nom de la boutique, catégorie, point de retrait (position envoyée sur place), horaires, numéro mobile money, photo de la devanture, pièce du responsable. Validation par l'administrateur.
- **Commande rapide** : le point de retrait est enregistré ; le commerçant envoie seulement le numéro du client et, au choix, la position du client ou un lien que le bot envoie au client pour qu'il partage sa position (s'il a écrit dans les 24 h, sinon par SMS).
- **Horaires** : hors horaires, le commerçant n'apparaît pas comme ouvert et ses clients sont prévenus.
- **Tournées (V2)** : jusqu'à 5 arrêts pour un colis (2 pour des repas), même livreur. Prix = course jusqu'au premier arrêt + 60 % du prix de chaque arrêt suivant calculé depuis l'arrêt précédent. Le total d'espèces de la tournée doit tenir dans le plafond du livreur.
- **Paliers mensuels automatiques** : 1 à 30 courses prix normal ; 31 à 100 courses −10 % ; plus de 100 courses −20 %. Remise appliquée dès le passage du palier, remise à zéro le 1er du mois. La remise est payée par Yamba, pas par le livreur.
- **Facture mensuelle** envoyée le 1er : liste des courses, montants, remises, espèces encaissées et reversées.
- **Reversement des espèces** : le livreur reverse le jour même ; le commerçant confirme « Reçu » dans le bot. Sans confirmation à 23 h, alerte au commerçant et au livreur.

### 11.5 Flottes partenaires (V3)

Un propriétaire de plusieurs motos peut inscrire ses chauffeurs sous son compte ; les gains sont versés au propriétaire, qui répond des espèces de ses chauffeurs. Désactivé au lancement.

## 12. Messages types

Ces textes sont les réponses fixes du système ; ils sont stockés dans une table de modèles (modifiables sans déploiement), avec des variables entre accolades. Un SMS tient en 160 caractères sans accents ou est découpé.

### 12.1 WhatsApp client

| Moment | Message |
| --- | --- |
| Premier message | Bonjour, ici Yamba 👋 Nous livrons vos colis à moto partout à Brazzaville. Que souhaitez-vous faire ? \[Envoyer un colis\] \[Suivre une course\] \[Parler à un conseiller\] |
| Départ | Envoyez la position du point de départ (📎 → Position), ou écrivez l'adresse avec un repère. |
| Arrivée | Et la position ou l'adresse du destinataire ? Ajoutez son numéro de téléphone. |
| Devis | {départ} → {arrivée}, {distance} km. Prix : {prix} FCFA. Livraison estimée vers {heure}. \[Payer maintenant\] \[Le destinataire paie\] \[Annuler\] |
| Lien | Payez {prix} FCFA ici : {lien}. Le lien expire dans 15 minutes. La recherche du livreur démarre dès le paiement. |
| Livreur trouvé | {prénom\_livreur} ({note} ★) arrive au point de départ vers {heure\_retrait}. Suivi : {lien\_suivi}. Code de remise : {code} — transmettez-le au destinataire. |
| Colis récupéré | Votre colis est en route. Arrivée estimée : {heure}. |
| Livré | Colis remis à {heure}. Comment s'est passée la livraison ? \[1\] \[2\] \[3\] \[4\] \[5\] |
| Aucun livreur | Aucun livreur libre près de vous pour l'instant. \[Me prévenir\] \[Programmer\] |

### 12.2 SMS (destinataire et clients hors fenêtre)

| Moment | Message (sans accents) |
| --- | --- |
| Colis annoncé | Yamba: un colis de {expéditeur} arrive vers {heure}. Code de remise: {code}. Suivi: {lien\_court} |
| Livreur devant chez vous | Yamba: votre livreur est devant chez vous. Il attend {minutes} min. |
| Paiement destinataire | Yamba: course de {prix} FCFA a payer. Confirmez sur votre telephone le paiement mobile money qui va s'afficher. |
| Note | Yamba: colis remis. Notez la livraison: repondez de 1 a 5. |

### 12.3 Telegram livreur

| Moment | Message |
| --- | --- |
| Proposition | 📦 Nouvelle course. Départ : {quartier\_départ} ({distance\_approche} km de vous). Arrivée : {quartier\_arrivée}, {distance} km. Vous gagnez {gain} FCFA. Espèces à encaisser : {espèces} FCFA. \[Accepter\] \[Refuser\] — 60 s |
| Acceptée | Course {numéro}. Allez au départ : {adresse\_départ} \[Itinéraire\]. Contact : {téléphone\_expéditeur}. |
| Règlement du soir | Aujourd'hui : {n} courses, {gains} FCFA gagnés, {espèces} FCFA d'espèces dues. Prochain versement ({jour\_versement}) : {versement} FCFA vers {numéro\_momo}. |
| Plafond atteint | Vous portez {portées} FCFA d'espèces sur un plafond de {plafond}. Réglez pour recevoir à nouveau des courses en espèces. |

### 12.4 Telegram administrateur

| Moment | Message |
| --- | --- |
| Liste de versements (veille du créneau) | 💸 Versement {montant} FCFA → {livreur} ({numéro}). Solde après : {solde}. \[Payé : saisir la référence\] \[Retirer de la liste\] |
| Remboursement à payer | ↩️ Remboursement {montant} FCFA → {numéro\_payeur}, course {numéro}, motif {motif}. \[Payé : saisir la référence\] \[Refuser\] |
| Alarme niveau 3 | 🚨 {type} — course {numéro}, livreur {livreur}. Action par défaut appliquée : {action}. \[Voir\] |
| Rapport du jour (23 h 05) | {courses} courses, {ca} FCFA, commission {commission}, perdues faute de livreur {perdues} (zones : {zones}), incidents {incidents}, coût IA {coût\_ia}. |

## 13. Modèle de données

Base Supabase (Postgres + PostGIS). Montants en entiers FCFA, dates en `timestamptz` (fuseau Africa/Brazzaville), identifiants en UUID, numéros au format E.164 (`+242...`). Toutes les tables ont `créé_le` et `modifié_le` ; aucune ligne d'argent n'est jamais modifiée ni supprimée.

| Table | Champs principaux | Notes |
| --- | --- | --- |
| `personnes` | id, téléphone (unique), nom, langue, rôles\[\], wa\_derniere\_entree\_le, sms\_ok, telegram\_id | Une personne peut être client, livreur et commerçant |
| `fiches_confiance` | personne\_id, statut (nouveau, fiable, tout\_prépayé, bloqué), courses\_réussies, dette, numéros\_liés\[\] | Voir section 9 |
| `incidents` | id, personne\_id, course\_id, type, motif, décidé\_par | Historique de la fiche |
| `livreurs` | personne\_id, statut (en\_attente, nouveau, confirmé, premium, surveillance, suspendu, exclu), véhicule, plaque, momo, parrain\_id, score, activé\_le |  |
| `documents_livreur` | livreur\_id, type, fichier, avis\_ia, validé\_par, validé\_le | Stockage privé Supabase |
| `positions` | livreur\_id, point (geography), précision, reçue\_le | Effacées après 90 jours |
| `commerçants` | id, personne\_id, nom, catégorie, point\_retrait, horaires (json), politique (json), palier\_mois, momo |  |
| `zones` | id, nom, polygone, éloignée, active |  |
| `devis` | id, départ, arrivée, véhicule, options, distance\_km, détail (json), prix, paramètres\_version, expire\_le |  |
| `courses` | id, numéro (YB-000123), expéditeur\_id, destinataire\_tél, commerçant\_id, livreur\_id, devis\_id, statut, mode\_paiement\_course, mode\_paiement\_article, montant\_article, valeur\_déclarée, code\_remise (haché), canal\_origine, programmée\_le |  |
| `événements_course` | course\_id, de\_statut, vers\_statut, par (système, livreur, client, admin), position, détail, le | Journal complet, jamais modifié |
| `propositions` | course\_id, livreur\_id, envoyée\_le, réponse (acceptée, refusée, expirée), répondu\_le |  |
| `arrêts` | course\_id, ordre, point, destinataire\_tél, statut | Tournées |
| `paiements` | id, course\_id, payeur\_tél, montant, référence\_yabetoo, statut (en\_attente, confirmé, échoué, expiré), vérifié\_le |  |
| `écritures` | id, compte (livreur:x, commerçant:x, client:x, réserve, commission, promo), montant (±), type, course\_id, paiement\_id, clé\_unique | Grand livre ; soldes = somme |
| `versements` | id, bénéficiaire\_id, numéro, montant, type (versement, remboursement), statut (dû, en\_liste, payé, retiré), créneau, payé\_par, référence\_transaction, clé\_unique |  |
| `notes` | course\_id, de, pour, valeur 1-5, motif |  |
| `tickets` | id, personne\_id, course\_id, niveau, catégorie, résumé, statut, réponse |  |
| `messages` | id, personne\_id, canal, sens, contenu, média, id\_externe, statut\_envoi, coût | Toutes les conversations |
| `consentements` | personne\_id, texte (cgu, charte, colis\_interdits, données), version, accepté\_le, canal |  |
| `paramètres` | clé, valeur (json), version, modifié\_par | Section 14 |
| `modèles_messages` | clé, canal, langue, texte | Section 12 |
| `journal_ia` | id, tâche, modèle, entrée, sortie, durée\_ms, coût |  |

**États d'une course** : `brouillon` → `devis` → `attente_paiement` → `recherche` → `acceptée` → `au_départ` → `récupérée` → `à_destination` → `livrée`. Sorties possibles : `annulée`, `sans_livreur`, `retour` → `retournée`, `incident`. Seules les transitions du schéma de la section 4 sont acceptées par la fonction `changer_statut()` ; toute autre transition lève une erreur.

**Sécurité d'accès** : RLS activé partout ; le site client ne lit que ses courses ; les tables d'argent ne sont accessibles qu'aux fonctions serveur (clé de service), jamais au navigateur.

## 14. Paramètres par défaut

Toutes ces valeurs vivent dans la table `paramètres`, versionnées ; chaque modification est journalisée avec son auteur. Le code ne contient aucun de ces chiffres en dur.

| Domaine | Clé | Valeur par défaut |
| --- | --- | --- |
| Prix | moto.prise\_en\_charge / prix\_km / minimum / plancher | 500 / 250 / 1 000 / 800 FCFA |
| Prix | voiture (V3) | 1 000 / 450 / 2 500 / 2 000 FCFA |
| Prix | camionnette (V3) | 3 000 / 800 / 7 000 / 6 000 FCFA |
| Prix | coef\_distance (haversine) | 1,3 |
| Prix | arrondi | 100 FCFA, vers le haut |
| Prix | supplément nuit / lourd / zone éloignée | 300 / 500 / 300 FCFA |
| Prix | nuit | 22 h – 6 h |
| Prix | attente gratuite colis / repas ; prix minute | 10 min / 5 min ; 50 FCFA |
| Prix | coef\_pointe ; actif | 1,2 ; non |
| Prix | validité du devis | 15 min |
| Argent | commission ; commission premium | 15 % ; 13 % |
| Argent | commission nouveau livreur | 0 % pendant 30 jours |
| Argent | part réserve | 5 % de la commission |
| Argent | expiration du lien de paiement | 15 min |
| Argent | caution gagnée maximale | 20 000 FCFA |
| Argent | plafond de confiance nouveau / après 20 courses / confirmé / premium | 3 000 / 5 000 / 10 000 / 20 000 FCFA |
| Argent | réduction de plafond la nuit | −50 % |
| Argent | garantie parrain maximale ; bonus parrain | 10 000 FCFA ; 100 FCFA par course sur 50 courses |
| Argent | créneaux de paiement (versements, reversements, remboursements) | lundi et jeudi à 10 h, liste la veille à 20 h |
| Argent | sortie d'argent automatique | jamais (paiement manuel avec référence) |
| Argent | bonus crédit au lieu du remboursement | 200 FCFA |
| Argent | règlement quotidien | 23 h 00 |
| Annulation | gratuite après acceptation | 2 min |
| Annulation | frais livreur en route | 50 %, minimum 500 FCFA |
| Annulation | prix du retour | 50 % de la course |
| Attribution | rayons | 3 / 5 / 8 km |
| Attribution | délai par proposition ; relais SMS | 60 s ; après 20 s |
| Attribution | propositions avant alerte ; délai avant choix client | 3 ; 15 min |
| Attribution | poids du score dans le rang | 1 point = 40 m |
| Livreur | hors ligne sans position | 15 min |
| Livreur | score de départ ; nombre de courses | 70 ; 20 |
| Livreur | seuil premium ; seuil surveillance | 85 ; 50 |
| Livreur | abandons avant pause | 3 en 7 jours → 24 h |
| Livraison | rayon « arrivé » | 150 m |
| Livraison | rayon « à vérifier » | 300 m |
| Livraison | appels avant choix expéditeur ; réponse expéditeur | 3 ; 5 min |
| Livraison | code de remise | 4 chiffres ; 3 erreurs → blocage 10 min |
| Confiance | courses pour « fiable » | 5 |
| Confiance | espèces 1re commande ; espèces client fiable | 10 000 ; 30 000 FCFA |
| Confiance | annulations avant blocage 24 h | 3 en 24 h |
| Litiges | dédommagement moto max ; valeur déclarée | 25 000 FCFA ; +2 % au-delà |
| Litiges | délai de réclamation ; part récupérée sur livreur | 2 h ; 50 % max |
| Commerçants | paliers | 31–100 : −10 % ; >100 : −20 % |
| Commerçants | tournée : arrêts max colis / repas ; prix arrêt suivant | 5 / 2 ; 60 % |
| Programmées | annulation gratuite ; début recherche ; réservation max | 1 h avant ; 30 min avant ; 7 jours |
| Données | conservation des positions | 90 jours |
| Données | conservation des messages | 12 mois |
| IA | alerte coût par course | 20 FCFA |

## 15. Sécurité, données personnelles et conformité

La protection de Yamba repose sur trois choses : l'argent ne peut sortir que vers des destinations prévues, chaque action est traçable, et les règles acceptées par chacun sont enregistrées.

### 15.1 Argent

- Clés Yabetoo, Zernio, Telegram, IA : variables d'environnement du serveur uniquement, jamais dans le dépôt ni dans le navigateur ; une clé différente pour le test et la production.
- Notifications entrantes (Yabetoo, Zernio, passerelle SMS, Telegram) : signature ou secret vérifié, puis revérification par appel sortant pour les paiements ; une même notification traitée deux fois ne produit qu'un seul effet (clé d'unicité).
- Un versement n'est possible que vers : le numéro mobile money enregistré d'un livreur ou d'un commerçant validé, ou le numéro payeur d'une transaction (remboursement). Changer un numéro de versement bloque les versements 48 h et alerte l'administrateur.
- Le serveur n'a aucun moyen d'envoyer de l'argent ; chaque paiement manuel est enregistré avec sa référence de transaction et rapproché le soir.
- L'excédent du compte Yabetoo est retiré à la main, aux créneaux fixes, vers un compte non connecté.
- Accès administrateur : authentification à deux facteurs ; le bot admin n'obéit qu'à l'identifiant Telegram de l'administrateur.

### 15.2 Données personnelles

- Loi congolaise n° 29-2019 sur la protection des données à caractère personnel : consentement exprès recueilli au premier contact (« En continuant, vous acceptez nos conditions et notre politique de données : {lien} » + bouton), enregistré dans `consentements`.
- Données minimales : numéro, nom, adresses des courses ; pièces d'identité seulement pour les livreurs et responsables de commerce, en stockage privé, lisibles par l'administrateur seul.
- Positions des livreurs effacées après 90 jours, messages après 12 mois ; les écritures d'argent sont gardées (preuve).
- Droit d'accès et d'effacement : commande « Mes données » et « Supprimer mon compte », traitée en 30 jours (les écritures d'argent sont anonymisées, pas supprimées).
- Le numéro du client n'est montré au livreur que pendant la course.
- La déclaration auprès de l'autorité de protection des données (commission nationale créée par une loi de mars 2025) est à faire dès l'enregistrement de l'activité.

### 15.3 Statut et responsabilité

- Yamba se présente comme un service de mise en relation ; les livreurs sont indépendants et l'acceptent dans la charte.
- Les conditions d'utilisation ne protègent pas contre le droit pénal : ce qui protège, c'est la liste des colis interdits, la vérification d'identité des livreurs, le refus possible d'un colis douteux et la conservation des preuves, transmissibles aux autorités sur demande légale.
- Seuil d'enregistrement de l'activité : à fixer (voir points ouverts) ; en attendant, un numéro mobile money dédié à Yamba, séparé des comptes personnels.

### 15.4 Technique

- Sauvegarde quotidienne de la base, conservée 30 jours ; restauration testée une fois par mois.
- Limite de débit : 30 messages par minute et par numéro entrant ; au-delà, ignorés avec un seul avertissement.
- Journaux d'erreurs centralisés ; aucune donnée de paiement complète dans les journaux.
- Les dépendances sont figées et vérifiées ; aucun outil tiers n'a accès aux clés de production.

## 16. Plan de construction pour Claude Code

Le projet se construit en 10 étapes ; chaque étape se termine par ses tests verts et une démonstration, et aucune étape ne commence avant que la précédente soit acceptée.

**Règles de travail**

- Dépôt unique : `apps/web` (Next.js : site, page de suivi, administration, routes de notifications), `packages/coeur` (prix, attribution, portefeuille, états : TypeScript pur, sans dépendance réseau), `supabase/` (migrations SQL, fonctions, tâches pg\_cron).
- Le cœur (`packages/coeur`) est écrit avant les canaux et couvert à 100 % par des tests ; les canaux n'appellent que lui.
- Les services externes (Yabetoo, Zernio, passerelle SMS, Telegram, IA) sont derrière des interfaces avec une version simulée pour les tests.
- Environnement de test complet avant la production ; argent réel seulement à l'étape 9.
- Le code de paiement et de versement est relu ligne par ligne par un humain avant mise en production.

| Étape | Contenu | Critères d'acceptation |
| --- | --- | --- |
| 1. Fondations | Projet Next.js, Supabase, migrations de toutes les tables de la section 13, table `paramètres` remplie avec la section 14, RLS | Migrations rejouables sur une base vide ; un utilisateur anonyme ne lit aucune table d'argent |
| 2. Moteur de prix et zones | `calculerPrix`, zones GeoJSON de Brazzaville, devis enregistrés | Les 4 exemples de la section 5 donnent exactement 1 300, 1 700, 3 800 et 1 000 FCFA ; changer un paramètre change le prix sans déploiement |
| 3. États et journal | `changer_statut()`, événements, transitions de la section 4 | Toute transition non prévue est refusée ; chaque changement crée un événement |
| 4. Grand livre et portefeuille | Écritures, soldes, caution, plafonds, règlement quotidien, réserve | Rejouer les 30 scénarios de test (courses en ligne, espèces, annulations, absents, relais) donne des soldes exacts au franc près ; un double traitement ne crée aucune écriture en double |
| 5. Routeur de canaux | Format de message unifié, entrées Zernio, Telegram, passerelle SMS ; règle des 24 h ; secours SMS | Un message sortant vers un numéro hors fenêtre part par SMS ; changer de fournisseur WhatsApp ne touche qu'un fichier |
| 6. Bot livreur Telegram | Inscription, disponibilité, position en direct, propositions, statuts, SMS de secours | Un livreur s'inscrit de bout en bout ; deux livreurs qui acceptent en même temps : un seul obtient la course |
| 7. Attribution | Algorithme de la section 7, rayons, délais, filtre argent, score, niveaux | Sur un jeu de 20 livreurs simulés, le livreur choisi est toujours celui prévu par la formule ; aucun livreur ne dépasse son plafond |
| 8. Commande WhatsApp et IA | Parcours client complet, compréhension des messages libres et vocaux, page de suivi, notes, tickets, escalade | 50 messages réels anonymisés : au moins 45 bien compris ; l'IA n'a aucun outil d'argent (vérifié par test) |
| 9. Paiement Yabetoo | Liens de paiement, vérification serveur, listes de versements et de remboursements à payer à la main, saisie des références | Une notification forgée est rejetée ; une liste ne contient jamais d'autre numéro que celui enregistré ou le payeur ; aucun appel d'envoi d'argent dans le code (test) ; encaissement réel de 100 FCFA vérifié |
| 10. Administration et lancement | Tableau d'administration, rapport du jour, alertes, modes dégradés, sauvegardes | Une semaine de courses réelles avec les 5 livreurs actuels, réconciliation du soir sans écart |

**Après le lancement (V2)** : commande par SMS, site complet et APK (Bubblewrap), espace commerçant, tournées, courses programmées, bot Telegram clients.

## 17. Points ouverts

Ces points n'empêchent pas de commencer : chacun a une valeur par défaut ci-dessus, à confirmer avant le lancement.

| Point | Valeur provisoire | À décider avant |
| --- | --- | --- |
| Barème moto (500 + 250/km, min 1 000) | Section 5 | Étape 2 — comparer avec les prix des coursiers WhatsApp et de Gozem |
| Frais d'annulation après départ : 50 % ou forfait | 50 %, min 500 FCFA | Étape 4 |
| Prix du retour | 50 % de la course | Étape 4 |
| Ce que Yabetoo permet exactement : clé limitée à l'encaissement, nom du titulaire, paiement sans lien (SMS) | À vérifier dans la documentation et avec leur support | Étape 9 |
| Frais Yabetoo par encaissement et versement | À vérifier ; à intégrer à la commission ou au prix | Étape 9 |
| Tarif Zernio et numéro WhatsApp dédié | Un numéro neuf en API Cloud | Étape 5 |
| Téléphone passerelle SMS et forfait SMS | Un Android d'entrée de gamme + puce MTN | Étape 5 |
| Seuil d'enregistrement de l'activité (société ou accord écrit avec la société d'un ami) | Par exemple 500 courses par mois ou 6 mois d'activité | Avant la communication payante |
| Textes : conditions clients, conditions commerçants, charte livreur, politique de données | À rédiger | Étape 8 |
| Zones de Brazzaville et zones « éloignées » | À tracer (arrondissements comme base) | Étape 2 |
| Légalité de la livraison d'alcool | Interdite tant que non vérifiée | Avant d'accepter un commerçant d'alcool |
