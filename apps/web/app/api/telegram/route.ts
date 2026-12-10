import "server-only";
import { assembler } from "@/lib/assemblage";
import { exiger } from "@/lib/env";
import { traiterWebhookTelegram } from "@/lib/webhook-telegram";

export const dynamic = "force-dynamic";

export async function POST(requete: Request): Promise<Response> {
  const secret = exiger("TELEGRAM_WEBHOOK_SECRET");
  let corps: unknown = null;
  try {
    corps = await requete.json();
  } catch {
    /* corps illisible : traité comme une notification vide */
  }

  const { bot, telegram } = await assembler();
  const r = await traiterWebhookTelegram({
    secretAttendu: secret,
    secretRecu: requete.headers.get("x-telegram-bot-api-secret-token"),
    corps,
    bot,
    acquitter: (id) => telegram.acquitterBouton(id),
  });
  return new Response(r.corps, { status: r.status });
}
