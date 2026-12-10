import "server-only";
import { depuisPasserelleSms } from "@yamba/coeur";
import { assembler } from "@/lib/assemblage";
import { exiger } from "@/lib/env";
import { traiterWebhookMessages } from "@/lib/webhook-messages";

export const dynamic = "force-dynamic";
// Le paiement (confirmation chez Yabetoo, 30 à 60 s) se termine après la réponse : la fonction doit pouvoir durer.
export const maxDuration = 60;

/**
 * SMS reçus par la passerelle (téléphone Android). ⚠ La forme de la notification et sa signature dépendent de
 * l'application choisie (voir `adaptateurs/passerelle-sms.ts`) : un secret partagé est exigé en attendant, dans
 * l'en-tête `x-webhook-secret` (ou le paramètre `secret` de l'adresse).
 */
export async function POST(requete: Request): Promise<Response> {
  const secret = exiger("SMS_WEBHOOK_SECRET");
  let corps: unknown = null;
  try {
    corps = await requete.json();
  } catch {
    /* corps illisible : traité comme une notification vide */
  }
  const url = new URL(requete.url);
  const { botClient, botLivreur, estLivreur } = await assembler();
  const r = await traiterWebhookMessages({
    secretAttendu: secret,
    secretRecu: requete.headers.get("x-webhook-secret") ?? url.searchParams.get("secret"),
    messages: depuisPasserelleSms(corps),
    botClient,
    botLivreur,
    estLivreur,
  });
  return new Response(r.corps, { status: r.status });
}
