import "server-only";
import type { Rpc } from "@yamba/coeur";
import { supabaseServeur } from "./supabase-serveur";

/**
 * Appel des fonctions SQL par l'API Supabase (clé de service, serveur uniquement).
 * Le bot appelle exactement les mêmes fonctions que dans les tests, qui passent par Postgres directement.
 */
export function rpcSupabase(): Rpc {
  const sb = supabaseServeur();
  return async (fonction, args) => {
    const { data, error } = await sb.rpc(fonction, args as Record<string, never>);
    if (error) throw new Error(`${fonction} impossible : ${error.message}`);
    return data;
  };
}
