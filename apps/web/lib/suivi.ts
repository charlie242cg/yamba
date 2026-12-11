import "server-only";
import { rpcSupabase } from "./rpc-supabase";

export { LIBELLES_SUIVI, STATUTS_FINAUX, type PageSuivi } from "./suivi-types";
import type { PageSuivi } from "./suivi-types";

/** Lit la page de suivi par son jeton. Ne renvoie ni numéro de téléphone ni adresse précise (voir `suivi_course`). */
export async function lireSuivi(jeton: string): Promise<PageSuivi> {
  // Un jeton valide fait 64 caractères hexadécimaux : tout autre texte est refusé sans interroger la base.
  if (!/^[0-9a-f]{64}$/.test(jeton)) return { ok: false, code: "introuvable" };
  return (await rpcSupabase()("suivi_course", { p_jeton: jeton })) as PageSuivi;
}
