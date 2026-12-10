import "server-only";
import { assembler } from "@/lib/assemblage";
import { traiterWebhookPaiement } from "@/lib/webhook-paiement";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Notification de paiement de Yabetoo (adresse à enregistrer dans son tableau de bord : https://<domaine>/api/yabetoo).
 * Signature obligatoire (`X-Yabetoo-Webhook-Signature` et `X-Yabetoo-Webhook-Timestamp`), vérifiée sur le corps BRUT.
 */
export async function POST(requete: Request): Promise<Response> {
  const corps = await requete.text();
  const { paiements } = await assembler();
  const r = await traiterWebhookPaiement({
    secret: process.env.YABETOO_WEBHOOK_SECRET,
    corps,
    signature: requete.headers.get("x-yabetoo-webhook-signature"),
    horodatage: requete.headers.get("x-yabetoo-webhook-timestamp"),
    service: paiements,
  });
  return new Response(r.corps, { status: r.status });
}
