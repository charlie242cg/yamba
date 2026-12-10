import "server-only";
import { timingSafeEqual } from "node:crypto";

/** Compare deux secrets en temps constant (une comparaison ordinaire révèle, par son temps, combien de caractères sont justes). */
export function memeSecret(recu: string | null | undefined, attendu: string): boolean {
  if (!recu || !attendu) return false;
  const a = Buffer.from(recu);
  const b = Buffer.from(attendu);
  return a.length === b.length && timingSafeEqual(a, b);
}
