-- Valeurs par défaut du cahier des charges, section 14 (et chiffres des sections 5 à 11 qui y sont repris).
-- Unités dans le nom de la clé : _min, _h, _s, _km, _m, _jours ; les taux sont des fractions (0.15 = 15 %).
-- Le code ne contient aucun de ces chiffres en dur : il lit cette table.

insert into public.parametres (cle, valeur, motif) values
  -- Prix (section 5)
  ('prix.moto.prise_en_charge',             '500',    'Section 14'),
  ('prix.moto.prix_km',                     '250',    'Section 14'),
  ('prix.moto.minimum',                     '1000',   'Section 14'),
  ('prix.moto.plancher',                    '800',    'Section 14'),
  ('prix.voiture.prise_en_charge',          '1000',   'Section 14 (V3)'),
  ('prix.voiture.prix_km',                  '450',    'Section 14 (V3)'),
  ('prix.voiture.minimum',                  '2500',   'Section 14 (V3)'),
  ('prix.voiture.plancher',                 '2000',   'Section 14 (V3)'),
  ('prix.camionnette.prise_en_charge',      '3000',   'Section 14 (V3)'),
  ('prix.camionnette.prix_km',              '800',    'Section 14 (V3)'),
  ('prix.camionnette.minimum',              '7000',   'Section 14 (V3)'),
  ('prix.camionnette.plancher',             '6000',   'Section 14 (V3)'),
  ('prix.coef_distance',                    '1.3',    'Section 14 : haversine x 1,3 en V1'),
  ('prix.arrondi',                          '100',    'Section 14 : vers le haut'),
  ('prix.supplement_nuit',                  '300',    'Section 14'),
  ('prix.supplement_lourd',                 '500',    'Section 14'),
  ('prix.supplement_zone_eloignee',         '300',    'Section 14 : par extrémité'),
  ('prix.nuit_debut_h',                     '22',     'Section 14'),
  ('prix.nuit_fin_h',                       '6',      'Section 14'),
  ('prix.attente_gratuite_colis_min',       '10',     'Section 14'),
  ('prix.attente_gratuite_repas_min',       '5',      'Section 14'),
  ('prix.attente_prix_minute',              '50',     'Section 14'),
  ('prix.coef_pointe',                      '1.2',    'Section 14'),
  ('prix.pointe_actif',                     'false',  'Section 14 : activé à la main par l''administrateur'),
  ('prix.devis_validite_min',               '15',     'Section 14'),
  ('prix.valeur_declaree_seuil',            '25000',  'Section 5'),
  ('prix.valeur_declaree_taux',             '0.02',   'Section 5 : 2 % au-delà du seuil'),
  ('prix.option_envoi_direct',              '50',     'Section 5 (V2)'),
  ('prix.geste_admin_max',                  '200',    'Section 5'),

  -- Argent (section 6)
  ('argent.commission_taux',                '0.15',   'Section 14'),
  ('argent.commission_premium_taux',        '0.13',   'Section 14'),
  ('argent.commission_nouveau_taux',        '0',      'Section 14'),
  ('argent.commission_nouveau_jours',       '30',     'Section 14'),
  ('argent.part_reserve',                   '0.05',   'Section 14 : part de la commission'),
  ('argent.lien_paiement_expiration_min',   '15',     'Section 14'),
  ('argent.caution_max',                    '20000',  'Section 14'),
  ('argent.plafond_confiance.nouveau',      '3000',   'Section 14'),
  ('argent.plafond_confiance.apres_20_courses', '5000', 'Section 14'),
  ('argent.plafond_confiance.confirme',     '10000',  'Section 14'),
  ('argent.plafond_confiance.premium',      '20000',  'Section 14'),
  ('argent.plafond_reduction_nuit',         '0.5',    'Section 14 : -50 % de 22 h à 6 h'),
  ('argent.garantie_parrain_max',           '10000',  'Section 14'),
  ('argent.bonus_parrain_par_course',       '100',    'Section 14'),
  ('argent.bonus_parrain_nb_courses',       '50',     'Section 14'),
  ('argent.creneaux_paiement',
     '{"jours": ["lundi", "jeudi"], "heure": "10:00", "liste_veille_heure": "20:00"}', 'Section 14'),
  ('argent.sortie_automatique',             'false',  'Section 14 : jamais, paiement manuel avec référence'),
  ('argent.bonus_credit',                   '200',    'Section 14'),
  ('argent.reglement_quotidien_heure',      '"23:00"', 'Section 14'),

  -- Annulation (section 8.2)
  ('annulation.gratuite_apres_acceptation_min', '2',  'Section 14'),
  ('annulation.frais_livreur_taux',         '0.5',    'Section 14'),
  ('annulation.frais_livreur_minimum',      '500',    'Section 14'),
  ('annulation.prix_retour_taux',           '0.5',    'Section 14'),

  -- Attribution (section 7.1)
  ('attribution.rayons_km',                 '[3, 5, 8]', 'Section 14'),
  ('attribution.delai_proposition_s',       '60',     'Section 14'),
  ('attribution.relais_sms_s',              '20',     'Section 14'),
  ('attribution.propositions_avant_alerte', '3',      'Section 14'),
  ('attribution.delai_avant_choix_client_min', '15',  'Section 14'),
  ('attribution.metres_par_point_score',    '40',     'Section 14 : 1 point = 40 m'),
  ('attribution.position_max_age_min',      '5',      'Section 7.1'),

  -- Livreur (section 7)
  ('livreur.hors_ligne_sans_position_min',  '15',     'Section 14'),
  ('livreur.score_depart',                  '70',     'Section 14'),
  ('livreur.nb_courses_nouveau',            '20',     'Section 14'),
  ('livreur.seuil_premium',                 '85',     'Section 14'),
  ('livreur.seuil_surveillance',            '50',     'Section 14'),
  ('livreur.abandons_avant_pause',          '3',      'Section 14'),
  ('livreur.abandons_fenetre_jours',        '7',      'Section 14'),
  ('livreur.pause_apres_abandons_h',        '24',     'Section 14'),

  -- Livraison (section 8.1 et 9.2)
  ('livraison.rayon_arrive_m',              '150',    'Section 14'),
  ('livraison.rayon_a_verifier_m',          '300',    'Section 14'),
  ('livraison.appels_avant_choix',          '3',      'Section 14'),
  ('livraison.reponse_expediteur_min',      '5',      'Section 14'),
  ('livraison.code_chiffres',               '4',      'Section 14'),
  ('livraison.code_erreurs_max',            '3',      'Section 14'),
  ('livraison.code_blocage_min',            '10',     'Section 14'),

  -- Confiance (section 9)
  ('confiance.courses_pour_fiable',         '5',      'Section 14'),
  ('confiance.especes_premiere_commande',   '10000',  'Section 14'),
  ('confiance.especes_client_fiable',       '30000',  'Section 14'),
  ('confiance.annulations_avant_blocage',   '3',      'Section 14'),
  ('confiance.annulations_fenetre_h',       '24',     'Section 14'),

  -- Litiges (section 8.7)
  ('litiges.dedommagement_max',             '25000',  'Section 14'),
  ('litiges.delai_reclamation_h',           '2',      'Section 14'),
  ('litiges.part_recuperee_livreur_max',    '0.5',    'Section 14'),

  -- Commerçants (section 11.4)
  ('commercants.palier_1_courses_min',      '31',     'Section 14'),
  ('commercants.palier_1_remise',           '0.10',   'Section 14'),
  ('commercants.palier_2_courses_min',      '101',    'Section 14'),
  ('commercants.palier_2_remise',           '0.20',   'Section 14'),
  ('commercants.tournee_arrets_max_colis',  '5',      'Section 14'),
  ('commercants.tournee_arrets_max_repas',  '2',      'Section 14'),
  ('commercants.tournee_prix_arret_suivant', '0.6',   'Section 14'),

  -- Courses programmées (section 8.8, V2)
  ('programmees.annulation_gratuite_h',     '1',      'Section 14'),
  ('programmees.debut_recherche_min',       '30',     'Section 14'),
  ('programmees.reservation_max_jours',     '7',      'Section 14'),

  -- Données (section 15.2)
  ('donnees.conservation_positions_jours',  '90',     'Section 14'),
  ('donnees.conservation_messages_mois',    '12',     'Section 14'),

  -- IA et sécurité technique
  ('ia.alerte_cout_par_course',             '20',     'Section 14'),
  ('securite.limite_messages_par_minute',   '30',     'Section 15.4');
