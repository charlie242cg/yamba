import "server-only";
import { rpcSupabase } from "./rpc-supabase";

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

/** Lit la page de suivi par son jeton. Ne renvoie ni numéro de téléphone ni adresse précise (voir `suivi_course`). */
export async function lireSuivi(jeton: string): Promise<PageSuivi> {
  // Un jeton valide fait 64 caractères hexadécimaux : tout autre texte est refusé sans interroger la base.
  if (!/^[0-9a-f]{64}$/.test(jeton)) return { ok: false, code: "introuvable" };
  return (await rpcSupabase()("suivi_course", { p_jeton: jeton })) as PageSuivi;
}
