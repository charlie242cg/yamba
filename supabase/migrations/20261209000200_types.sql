-- Types énumérés. Valeurs sans accents (acceptee, recuperee...) ; libellés affichés = modèles de messages.

create type public.statut_confiance as enum ('nouveau', 'fiable', 'tout_prepaye', 'bloque');

create type public.statut_livreur as enum
  ('en_attente', 'nouveau', 'confirme', 'premium', 'surveillance', 'suspendu', 'exclu');

-- Disponibilité (section 7.1 / 7.5), distincte du niveau du livreur.
create type public.disponibilite_livreur as enum ('hors_ligne', 'disponible', 'en_course');

create type public.type_vehicule as enum ('moto', 'voiture', 'camionnette');

-- États d'une course (section 13). Les transitions autorisées arrivent à l'étape 3 (changer_statut).
create type public.statut_course as enum (
  'brouillon', 'devis', 'attente_paiement', 'recherche', 'acceptee', 'au_depart',
  'recuperee', 'a_destination', 'livree',
  'annulee', 'sans_livreur', 'retour', 'retournee', 'incident'
);

create type public.mode_paiement_course as enum ('en_ligne', 'especes');
create type public.mode_paiement_article as enum ('aucun', 'prepaye', 'direct_commercant', 'especes');
create type public.canal as enum ('whatsapp', 'sms', 'telegram', 'web', 'apk', 'admin');
create type public.acteur as enum ('systeme', 'livreur', 'client', 'admin');
create type public.reponse_proposition as enum ('acceptee', 'refusee', 'expiree');
create type public.statut_paiement as enum ('en_attente', 'confirme', 'echoue', 'expire');
create type public.type_versement as enum ('versement', 'remboursement');
create type public.statut_versement as enum ('du', 'en_liste', 'paye', 'retire');
create type public.statut_ticket as enum ('ouvert', 'en_cours', 'clos');
create type public.sens_message as enum ('entrant', 'sortant');
create type public.type_consentement as enum ('cgu', 'charte', 'colis_interdits', 'donnees');
