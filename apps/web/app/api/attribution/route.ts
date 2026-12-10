import "server-only";
import { assembler } from "@/lib/assemblage";
import { exiger } from "@/lib/env";
import { memeSecret } from "@/lib/secret";
import { executerTick } from "@/lib/tick-attribution";

export const dynamic = "force-dynamic";

/** Appelé toutes les ~5 secondes par le planificateur, avec l'en-tête `x-cron-secret`. */
export async function POST(requete: Request): Promise<Response> {
  const secret = exiger("CRON_SECRET");
  const recu = requete.headers.get("x-cron-secret");
  // Le secret est vérifié avant tout travail : un appel sans le bon secret n'ouvre aucune connexion.
  if (!memeSecret(recu, secret)) return new Response("interdit", { status: 401 });
  const { attribution, botClient, paiements } = await assembler();
  const budget = new URL(requete.url).searchParams.get("budget") === "1";
  const r = await executerTick({ secretAttendu: secret, secretRecu: recu, attribution, client: botClient, paiement: paiements, budget });
  return new Response(r.corps, { status: r.status, headers: { "content-type": "application/json" } });
}
