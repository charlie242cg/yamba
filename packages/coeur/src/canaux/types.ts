/**
 * Routeur de canaux (cahier des charges, sections 2 et 3).
 * Les canaux ne contiennent aucune règle : ils reçoivent et envoient. Ici, tout est ramené à un format unique.
 */

/** Canaux que le routeur sait utiliser pour parler à quelqu'un. */
export type CanalMessage = "whatsapp" | "sms" | "telegram";

/** Message reçu, quel que soit le fournisseur (section 3 : « message unifié »). */
export interface MessageUnifie {
  /** Numéro au format E.164. Absent pour un utilisateur Telegram qui n'a pas encore partagé son numéro. */
  telephone: string | null;
  /** Identifiant Telegram, quand le canal est Telegram. */
  telegramId?: number;
  canal: CanalMessage;
  texte?: string;
  media?: { type: string; url?: string; idFournisseur?: string };
  position?: { lat: number; lon: number };
  /** Identifiant du bouton touché (ou du choix déduit d'une réponse « 1 », « 2 » par SMS). */
  bouton?: string;
  /** Identifiant donné par le fournisseur : un message déjà vu est ignoré. */
  idExterne: string;
  recuLe: Date;
  /** La conversation WhatsApp vient d'une publicité avec bouton : la fenêtre dure 7 jours. */
  depuisPublicite?: boolean;
  /** Identifiant de la conversation chez le fournisseur WhatsApp : il faut le retenir pour pouvoir répondre. */
  conversationExterne?: string;
}

export interface Bouton {
  id: string;
  libelle: string;
  /** Bouton qui ouvre un lien (itinéraire) au lieu d'envoyer une réponse. Absent d'un SMS. */
  url?: string;
}

/** Ce que le routeur sait d'une personne pour choisir le canal. */
export interface PersonneRoutage {
  id: string;
  telephone: string;
  roles: string[];
  waDerniereEntreeLe: Date | null;
  waDepuisPublicite: boolean;
  smsOk: boolean;
  telegramId: number | null;
}

/**
 * - `normale` : information.
 * - `proposition` : une course proposée à un livreur ; sans réponse après 20 s, secours par SMS.
 */
export type Priorite = "normale" | "proposition";

export interface DemandeEnvoi {
  personneId: string;
  /** Clé d'un modèle de message (voir `modeles.ts`) : le cœur ne choisit jamais le canal. */
  modele: string;
  variables?: Record<string, string | number>;
  priorite?: Priorite;
  /** Boutons choisis à l'envoi (identifiants propres à un dossier) ; sinon ceux du modèle. */
  boutons?: Bouton[];
  /** Répondre sur le canal d'où vient le message, si cette personne peut le recevoir (sinon choix habituel). */
  repondreSur?: CanalMessage;
  /** Clavier Telegram à afficher (ignoré par les autres canaux). */
  clavier?: ClavierTelegram;
}

/** Clavier Telegram : demander le numéro, afficher le menu du livreur, ou retirer le clavier. */
export type ClavierTelegram = "contact" | "menu" | "retirer";

/** Ce qu'un fournisseur reçoit : déjà adapté à son canal (boutons transformés en liste numérotée pour un SMS). */
export interface EnvoiFournisseur {
  telephone: string | null;
  telegramId: number | null;
  texte: string;
  boutons?: Bouton[];
  clavier?: ClavierTelegram;
  /** Clé stable de ce message (son identifiant chez nous) : permet au fournisseur d'éviter un doublon en cas de nouvel essai. */
  cle?: string;
}

export interface ResultatFournisseur {
  ok: boolean;
  idExterne?: string;
  /** Coût du message, s'il est connu. */
  cout?: number;
  erreur?: string;
}

/** Un fournisseur n'a qu'une chose à savoir faire : envoyer. Le remplacer ne touche que son adaptateur. */
export interface Fournisseur {
  envoyer(envoi: EnvoiFournisseur): Promise<ResultatFournisseur>;
}

export type Fournisseurs = Record<CanalMessage, Fournisseur>;
