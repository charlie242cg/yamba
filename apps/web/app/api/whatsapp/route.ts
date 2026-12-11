import "server-only";
import { depuisWhatsApp, ENTETE_SIGNATURE_WHATSAPP } from "@yamba/coeur";
import { assembler } from "@/lib/assemblage";
import { exiger } from "@/lib/env";
import { signatureHmacHexValide } from "@/lib/secret";
import { traiterWebhookMessages } from "@/lib/webhook-messages";

export const dynamic = "force-dynamic";
// Le paiement (confirmation chez Yabetoo, 30 à 60 s) se termine après la réponse : la fonction doit pouvoir durer.
export const maxDuration = 60;

/**
 * Notification WhatsApp.
 * - Authentification : signature HMAC-SHA256 hexadécimale du corps BRUT (en-tête défini par l'adaptateur), avec le secret
 *   du webhook donné par le fournisseur (variable WHATSAPP_WEBHOOK_SECRET). Absente ou fausse : 401.
 * - Tout le reste reçoit 200, même un événement qui ne nous concerne pas (message d'un autre numéro, accusé, appel,
 *   réponse d'un humain) : une erreur renvoyée au fournisseur pour un message qui n'est pas pour nous a déjà fait suspendre
 *   TOUTES les livraisons d'un autre projet. Seul un corps illisible reçoit 400.
 * - Le traitement est fait ici même : un message déjà reçu est ignoré par le routeur.
 */
export async function POST(requete: Request): Promise<Response> {
  const secret = exiger("WHATSAPP_WEBHOOK_SECRET");
  const corpsBrut = await requete.text();
  if (!signatureHmacHexValide(corpsBrut, requete.headers.get(ENTETE_SIGNATURE_WHATSAPP), secret)) {
    return new Response("interdit", { status: 401 });
  }
  let corps: unknown;
  try {
    corps = JSON.parse(corpsBrut);
  } catch {
    return new Response("corps illisible", { status: 400 });
  }
  const messages = depuisWhatsApp(corps);
  // Journal minimal pour apprendre les formes réelles (jamais le texte du client) : type d'événement et nombre de messages lus.
  const evenement = (corps as { event?: unknown } | null)?.event;
  if (messages.length === 0) console.warn(`WhatsApp : notification sans message à traiter (event=${typeof evenement === "string" ? evenement : "?"})`);
  const { botClient, botLivreur, estLivreur, memoriserConversation } = await assembler();
  const r = await traiterWebhookMessages({ authentifie: true, messages, botClient, botLivreur, estLivreur, memoriserConversation });
  return new Response(r.corps, { status: r.status });
}
