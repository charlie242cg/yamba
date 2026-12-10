import "server-only";
import { intentionDeNotification, verifierSignatureNotification, type ServicePaiement } from "@yamba/coeur";

export interface ReponseWebhook {
  status: number;
  corps: string;
}

/**
 * Notification de paiement de Yabetoo. Trois protections, dans l'ordre :
 *   1. la signature (HMAC-SHA256 du corps brut, horodatage de moins de 5 minutes) : sinon 401, rien n'est lu ;
 *   2. l'identifiant d'intention est cherché dans le corps, mais le corps n'est JAMAIS cru : le service relit l'intention
 *      chez Yabetoo (statut, montant) avant de valider quoi que ce soit ;
 *   3. le traitement est rejouable : une même notification reçue deux fois ne change rien.
 * Une erreur interne renvoie 500 pour que Yabetoo réessaie plus tard (le traitement est sans danger si on le rejoue).
 */
export async function traiterWebhookPaiement(o: {
  secret: string | undefined;
  /** Le corps BRUT, tel que reçu (pas le JSON re-sérialisé). */
  corps: string;
  signature: string | null;
  horodatage: string | null;
  service: Pick<ServicePaiement, "traiterNotification"> | null;
  maintenant?: Date;
  journaliser?: (message: string) => void;
}): Promise<ReponseWebhook> {
  const journal = o.journaliser ?? ((m: string) => console.error(m));
  // Sans secret configuré, on n'accepte rien : le paiement en ligne n'est pas ouvert.
  if (!o.secret || !o.service) return { status: 503, corps: "non configuré" };
  if (
    !verifierSignatureNotification({
      corps: o.corps,
      signature: o.signature,
      horodatage: o.horodatage,
      secret: o.secret,
      ...(o.maintenant ? { maintenant: o.maintenant } : {}),
    })
  ) {
    return { status: 401, corps: "interdit" };
  }
  let json: unknown;
  try {
    json = JSON.parse(o.corps);
  } catch {
    return { status: 400, corps: "corps illisible" };
  }
  const intention = intentionDeNotification(json);
  // Autre type d'événement (pas une intention de paiement) : accusé de réception, sans effet.
  if (!intention) return { status: 200, corps: JSON.stringify({ ignoree: true }) };
  try {
    const r = await o.service.traiterNotification(intention);
    if (!r.trouve) return { status: 404, corps: JSON.stringify({ trouve: false }) };
    return { status: 200, corps: JSON.stringify({ etat: r.resultat?.etat ?? null }) };
  } catch (e) {
    journal(`Notification de paiement : ${e instanceof Error ? e.message : String(e)}`);
    return { status: 500, corps: "erreur" };
  }
}
