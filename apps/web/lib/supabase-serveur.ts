import "server-only";
import { createClient } from "@supabase/supabase-js";
import { exiger } from "./env";

/**
 * Client Supabase avec la clé de service : contourne le RLS, donc SERVEUR UNIQUEMENT.
 * `server-only` fait échouer le build si ce fichier est importé depuis le navigateur.
 * Les tables d'argent ne sont lisibles que par ce client (cahier des charges, section 13).
 */
export function supabaseServeur() {
  return createClient(exiger("SUPABASE_URL"), exiger("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
