import type { EtatCourse } from "./etats";

export type Acteur = "systeme" | "livreur" | "client" | "admin";

export interface Transition {
  de: EtatCourse;
  vers: EtatCourse;
  /** Qui a le droit de déclencher ce passage. */
  acteurs: readonly Acteur[];
  /** D'où vient la règle dans le cahier des charges. */
  motif: string;
}

/**
 * Passages autorisés entre deux états d'une course (sections 4, 7, 8 et 13 du cahier des charges).
 * Le schéma de la section 4 est un dessin : cette liste en est déduite du texte. Toute transition
 * absente de cette liste est refusée. Doit rester identique à la table Postgres `transitions_course` :
 * un test (tests/db) le vérifie.
 */
export const TRANSITIONS: readonly Transition[] = [
  // Le chemin normal
  { de: "brouillon", vers: "devis", acteurs: ["systeme"], motif: "Départ et arrivée reçus, devis calculé" },
  { de: "devis", vers: "attente_paiement", acteurs: ["client", "systeme"], motif: "Le client choisit « Payer » (lien Yabetoo)" },
  { de: "devis", vers: "recherche", acteurs: ["systeme"], motif: "Course en espèces : pas d'attente de paiement (section 4)" },
  { de: "attente_paiement", vers: "recherche", acteurs: ["systeme"], motif: "Paiement confirmé par Yabetoo, revérifié par le serveur" },
  { de: "recherche", vers: "acceptee", acteurs: ["livreur", "systeme"], motif: "Un livreur accepte la proposition" },
  { de: "acceptee", vers: "au_depart", acteurs: ["livreur"], motif: "« Arrivé au départ » (contrôle GPS)" },
  { de: "au_depart", vers: "recuperee", acteurs: ["livreur"], motif: "« Colis récupéré »" },
  { de: "recuperee", vers: "a_destination", acteurs: ["livreur"], motif: "« Arrivé à destination » (contrôle GPS)" },
  { de: "a_destination", vers: "livree", acteurs: ["livreur", "systeme"], motif: "Code de remise vérifié" },

  // Annulations (section 8.2)
  { de: "brouillon", vers: "annulee", acteurs: ["client", "systeme", "admin"], motif: "Abandon avant devis" },
  { de: "devis", vers: "annulee", acteurs: ["client", "systeme", "admin"], motif: "Devis refusé ou expiré" },
  { de: "attente_paiement", vers: "annulee", acteurs: ["client", "systeme", "admin"], motif: "Lien de paiement expiré (15 min) ou annulé" },
  { de: "recherche", vers: "annulee", acteurs: ["client", "systeme", "admin"], motif: "Annulation avant qu'un livreur accepte : remboursement intégral" },
  { de: "acceptee", vers: "annulee", acteurs: ["client", "systeme", "admin"], motif: "Annulation après acceptation (frais selon la section 8.2)" },
  { de: "au_depart", vers: "annulee", acteurs: ["client", "systeme", "admin"], motif: "Annulation, ou colis refusé par le livreur (section 9.4)" },

  // Aucun livreur (section 8.3)
  { de: "recherche", vers: "sans_livreur", acteurs: ["systeme"], motif: "3 propositions sans succès ou 15 min sans livreur" },
  { de: "sans_livreur", vers: "recherche", acteurs: ["client", "systeme", "admin"], motif: "Le client choisit de continuer d'attendre (nouvelle relance de 15 min)" },
  { de: "sans_livreur", vers: "annulee", acteurs: ["client", "systeme", "admin"], motif: "Remboursement ou crédit Yamba (+ 200 FCFA)" },

  // Le livreur abandonne avant le retrait (section 8.4)
  { de: "acceptee", vers: "recherche", acteurs: ["livreur", "systeme", "admin"], motif: "Abandon : la course repart en recherche avec priorité" },
  { de: "au_depart", vers: "recherche", acteurs: ["livreur", "systeme", "admin"], motif: "Abandon avant retrait : la course repart en recherche avec priorité" },

  // Retour à l'expéditeur (sections 8.1 et 8.2)
  { de: "recuperee", vers: "retour", acteurs: ["client", "systeme", "admin"], motif: "Annulation après retrait : le colis revient" },
  { de: "a_destination", vers: "retour", acteurs: ["client", "systeme", "admin"], motif: "Destinataire absent : retour choisi, ou automatique après 5 min" },
  { de: "retour", vers: "retournee", acteurs: ["livreur", "systeme", "admin"], motif: "Colis rendu à l'expéditeur" },

  // Incidents (sections 8.5 et 8.7)
  { de: "recuperee", vers: "incident", acteurs: ["livreur", "systeme", "admin"], motif: "60 min sans livreur avec un colis récupéré, colis perdu" },
  { de: "a_destination", vers: "incident", acteurs: ["livreur", "systeme", "admin"], motif: "Problème à la remise" },
  { de: "retour", vers: "incident", acteurs: ["systeme", "admin"], motif: "Retour impossible" },
  { de: "incident", vers: "livree", acteurs: ["admin"], motif: "Enquête : le colis a bien été remis (décision humaine)" },
  { de: "incident", vers: "retournee", acteurs: ["admin"], motif: "Enquête : le colis est revenu à l'expéditeur (décision humaine)" },
  { de: "incident", vers: "annulee", acteurs: ["admin"], motif: "Enquête : course annulée (décision humaine)" },
];

/** États dont on ne sort plus. */
export const ETATS_FINAUX: readonly EtatCourse[] = ["livree", "annulee", "retournee"];

export function transitionAutorisee(de: EtatCourse, vers: EtatCourse, par: Acteur): boolean {
  return TRANSITIONS.some((t) => t.de === de && t.vers === vers && t.acteurs.includes(par));
}
