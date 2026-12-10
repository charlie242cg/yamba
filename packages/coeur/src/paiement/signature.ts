import { createHmac, timingSafeEqual } from "node:crypto";

export interface EntreeSignature {
  /** Le corps BRUT reçu, tel quel (jamais le JSON re-sérialisé : l'ordre des clés changerait la signature). */
  corps: string;
  /** En-tête de signature : « v1=<hex> » ou « t=…,v1=<hex> ». */
  signature: string | null | undefined;
  /** En-tête d'horodatage (secondes depuis 1970). */
  horodatage: string | null | undefined;
  secret: string;
  maintenant?: Date;
  /** Tolérance anti-rejeu, 5 minutes par défaut. */
  toleranceS?: number;
}

/**
 * Vérifie la signature d'une notification : HMAC-SHA256 de « horodatage.corps » avec le secret, comparé en temps
 * constant, dans une fenêtre de 5 minutes. Toute anomalie (en-tête absent, forme inattendue, longueur différente,
 * horodatage trop ancien) donne « faux » : une notification forgée est rejetée.
 */
export function verifierSignatureNotification(e: EntreeSignature): boolean {
  if (!e.secret || !e.signature || !e.horodatage || !/^\d{9,13}$/.test(e.horodatage)) return false;
  const maintenantS = Math.floor((e.maintenant ?? new Date()).getTime() / 1000);
  // Certains fournisseurs envoient des millisecondes : on ramène en secondes.
  const emisS = e.horodatage.length > 11 ? Math.floor(Number(e.horodatage) / 1000) : Number(e.horodatage);
  if (Math.abs(maintenantS - emisS) > (e.toleranceS ?? 300)) return false;

  const recues = e.signature
    .split(",")
    .map((p) => p.trim())
    .map((p) => (p.startsWith("v1=") ? p.slice(3) : /^[0-9a-f]{64}$/i.test(p) ? p : ""))
    .filter((p) => /^[0-9a-f]{64}$/i.test(p));
  if (recues.length === 0) return false;

  const attendue = createHmac("sha256", e.secret).update(`${e.horodatage}.${e.corps}`).digest();
  return recues.some((hex) => {
    const recue = Buffer.from(hex, "hex");
    return recue.length === attendue.length && timingSafeEqual(recue, attendue);
  });
}

/** Extrait l'identifiant d'intention d'une notification (la forme exacte n'est pas garantie : plusieurs emplacements). */
export function intentionDeNotification(corps: unknown): string | null {
  const o = (v: unknown): Record<string, any> => (v && typeof v === "object" ? (v as Record<string, any>) : {});
  const b = o(corps);
  const candidats = [o(o(b.data).object).id, o(b.data).id, b.intentId, b.intent_id, b.id];
  const id = candidats.find((c) => typeof c === "string" && c.startsWith("pi_"));
  return typeof id === "string" ? id : null;
}
