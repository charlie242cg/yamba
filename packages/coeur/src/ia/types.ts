/**
 * Intelligence artificielle (cahier des charges, section 10).
 * Tout passe par une interface unique : changer de fournisseur (DeepSeek, Grok, Claude) ne touche qu'un adaptateur.
 * L'IA PROPOSE (une intention, des champs lus dans le message) ; le code décide. Elle n'a aucun outil d'argent.
 */

/** Tout ce que l'IA peut « comprendre ». Une réponse hors de cette liste devient `inconnu` : elle ne déclenche rien. */
export const INTENTIONS = [
  "commander",
  "suivre",
  "conseiller",
  "annuler",
  "reclamation",
  "question_prix",
  "noter",
  "confirmer",
  "refuser",
  "salutation",
  "payer",
  "destinataire_paie",
  "especes",
  "attendre",
  "rembourser",
  "credit",
  "prevenir",
  "programmer",
  "inconnu",
] as const;
export type Intention = (typeof INTENTIONS)[number];

export type PaiementSouhaite = "en_ligne" | "especes" | "destinataire";

export interface Reclamation {
  categorie: string;
  /** 1 = ordinaire, 2 = attend l'administrateur, 3 = alarme (section 10.3). */
  gravite: 1 | 2 | 3;
  resume: string;
}

/** Section 10.1 : `{intention, départ, arrivée, destinataire_tél, type_colis, lourd, paiement_souhaité}` + `manquant`. */
export interface Comprehension {
  intention: Intention;
  depart?: string;
  arrivee?: string;
  destinataireTel?: string;
  typeColis?: string;
  lourd?: boolean;
  paiementSouhaite?: PaiementSouhaite;
  /** Note de 1 à 5 donnée par le client. */
  note?: number;
  reclamation?: Reclamation;
  /** Ce qu'il faut encore demander au client, pour une commande. */
  manquant: string[];
  langue?: "fr" | "ln" | "kg";
}

export interface ContexteIA {
  /** Où en est la conversation (« depart », « devis », « note »...). */
  etape: string;
  /** Question posée au client juste avant (utile pour une réponse libre comme « oui »). */
  question?: string;
  canal: "whatsapp" | "sms" | "telegram";
}

export interface ReponseIA<T> {
  valeur: T;
  /** Coût de l'appel en FCFA, s'il est connu. */
  coutFcfa?: number;
}

export interface MediaAudio {
  idFournisseur?: string;
  url?: string;
}

/** Interface unique `ia.comprendre()` / `ia.répondre()` / transcription (section 10.4). */
export interface FournisseurIA {
  /** Nom du modèle, gardé dans le journal. */
  readonly modele: string;
  comprendre(entree: { texte: string; contexte: ContexteIA }): Promise<ReponseIA<unknown>>;
  /** Réponse libre à une question à partir de FAITS fournis par le code (prix, statut) : jamais de calcul. */
  repondre(entree: { texte: string; contexte: ContexteIA; faits: Record<string, unknown> }): Promise<ReponseIA<string>>;
  transcrire(audio: MediaAudio): Promise<ReponseIA<string>>;
}
