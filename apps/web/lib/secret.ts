import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/** Compare deux secrets en temps constant (une comparaison ordinaire révèle, par son temps, combien de caractères sont justes). */
export function memeSecret(recu: string | null | undefined, attendu: string): boolean {
  if (!recu || !attendu) return false;
  const a = Buffer.from(recu);
  const b = Buffer.from(attendu);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Signature d'une notification : HMAC-SHA256 du CORPS BRUT, en hexadécimal. Le corps doit être lu tel que reçu
 * (`requete.text()`), jamais re-sérialisé. Comparaison en temps constant.
 * Le fournisseur ne signe aucun horodatage : un message signé pourrait être rejoué, ce que l'unicité de l'identifiant
 * du message (le routeur ignore un message déjà vu) arrête.
 */
export function signatureHmacHexValide(corpsBrut: string, signature: string | null | undefined, secret: string): boolean {
  if (!signature || !secret) return false;
  const attendue = createHmac("sha256", secret).update(corpsBrut, "utf8").digest("hex");
  return memeSecret(signature.trim().toLowerCase(), attendue);
}
