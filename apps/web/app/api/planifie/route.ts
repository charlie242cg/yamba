import "server-only";
import { assembler } from "@/lib/assemblage";
import { exiger } from "@/lib/env";
import { memeSecret } from "@/lib/secret";
import { executerTachePlanifiee } from "@/lib/tache-planifiee";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Tâches d'administration (suivi, veille, soir, purge) : `POST /api/planifie?tache=soir` avec l'en-tête `x-cron-secret`. */
export async function POST(requete: Request): Promise<Response> {
  const secret = exiger("CRON_SECRET");
  const recu = requete.headers.get("x-cron-secret");
  // Le secret est vérifié avant d'assembler quoi que ce soit : un appel sans lui n'ouvre aucune connexion.
  if (!memeSecret(recu, secret)) return new Response("interdit", { status: 401 });
  const { administration } = await assembler();
  const r = await executerTachePlanifiee({
    secretAttendu: secret,
    secretRecu: recu,
    tache: new URL(requete.url).searchParams.get("tache"),
    administration,
  });
  return new Response(r.corps, { status: r.status, headers: { "content-type": "application/json" } });
}
