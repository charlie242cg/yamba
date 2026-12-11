/** Types et libellés de la page de suivi : partagés entre le serveur et le navigateur (aucun accès à la base ici). */
export interface PageSuivi {
  ok: boolean;
  code?: string;
  numero?: string;
  statut?: string;
  zone_depart?: string | null;
  zone_arrivee?: string | null;
  heure_estimee?: string | null;
  livreur?: { prenom: string; note: number | null } | null;
  position?: { lon: number; lat: number; age_min: number; ancienne: boolean } | null;
  etapes?: Array<{ statut: string; le: string }>;
}

export const LIBELLES_SUIVI: Record<string, string> = {
  brouillon: "Course en préparation",
  devis: "En attente de votre choix de paiement",
  attente_paiement: "En attente du paiement",
  recherche: "Recherche d'un livreur",
  acceptee: "Un livreur a accepté : il arrive au point de départ",
  au_depart: "Le livreur est au point de départ",
  recuperee: "Colis récupéré : en route",
  a_destination: "Le livreur est arrivé à destination",
  livree: "Colis remis",
  annulee: "Course annulée",
  sans_livreur: "Aucun livreur disponible pour l'instant",
  retour: "Le colis revient vers l'expéditeur",
  retournee: "Colis rendu à l'expéditeur",
  incident: "Un conseiller s'occupe de cette course",
};

/** Après ces états, la course ne bouge plus : inutile d'interroger le serveur toutes les 10 secondes. */
export const STATUTS_FINAUX = ["livree", "annulee", "retournee"];
