/**
 * Les cinq seuls outils que l'IA peut déclencher (section 10.2). Aucun ne touche à l'argent :
 * pas de remboursement, pas de crédit, pas de versement, pas d'écriture dans le grand livre.
 * Le code qui sert l'IA reçoit CET objet et rien d'autre : il n'a même pas accès aux fonctions d'argent.
 */

export const OUTILS_IA = ["lire_devis", "lire_statut_course", "lire_fiche_client", "creer_brouillon_commande", "ouvrir_ticket"] as const;
export type NomOutil = (typeof OUTILS_IA)[number];

export interface InfosDevis {
  prix: number;
  distanceKm: number;
  depart: string;
  arrivee: string;
}

export interface InfosStatut {
  numero: string;
  statut: string;
  livreurPrenom: string | null;
  heureEstimee: string | null;
}

/** Résumé d'une fiche de confiance : jamais de numéro ni de dette détaillée. */
export interface InfosFiche {
  statut: "nouveau" | "fiable" | "tout_prepaye" | "bloque";
  coursesReussies: number;
}

export interface OutilsIA {
  lire_devis(devisId: string): Promise<InfosDevis | null>;
  lire_statut_course(personneId: string, numero?: string): Promise<InfosStatut | null>;
  lire_fiche_client(personneId: string): Promise<InfosFiche | null>;
  creer_brouillon_commande(personneId: string, canal: "whatsapp" | "sms", destinataireTel?: string): Promise<{ courseId: string; numero: string } | null>;
  ouvrir_ticket(d: { personneId: string; courseId?: string; niveau: 1 | 2 | 3; categorie: string; resume: string }): Promise<{ ticketId: string }>;
}

export class ErreurOutilInterdit extends Error {
  constructor(nom: string) {
    super(`Outil interdit à l'IA : « ${nom} »`);
    this.name = "ErreurOutilInterdit";
  }
}

/** Ne laisse passer que les cinq outils de la liste : tout autre nom, même présent dans l'objet, est écarté. */
export function limiterOutils(source: OutilsIA): OutilsIA {
  const sortie: Record<string, unknown> = {};
  for (const nom of OUTILS_IA) sortie[nom] = (source as unknown as Record<string, unknown>)[nom];
  return sortie as unknown as OutilsIA;
}

/** Appel par nom (ce que ferait une IA qui choisit un outil) : un nom hors liste est refusé. */
export async function appelerOutil(outils: OutilsIA, nom: string, ...args: unknown[]): Promise<unknown> {
  if (!(OUTILS_IA as readonly string[]).includes(nom)) throw new ErreurOutilInterdit(nom);
  const f = (outils as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[nom];
  if (typeof f !== "function") throw new ErreurOutilInterdit(nom);
  return f(...args);
}
