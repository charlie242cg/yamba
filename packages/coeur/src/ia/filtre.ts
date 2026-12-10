/**
 * Filtre de sortie (section 10.2) : l'IA ne promet rien hors des règles et ne donne jamais un numéro de téléphone.
 * Une phrase qui promet un remboursement, un dédommagement ou la gratuité est remplacée par l'ouverture d'un ticket.
 * Ne s'applique qu'au texte LIBRE produit par l'IA, jamais aux modèles de messages du système.
 */

export const TEXTE_TICKET = "Je transmets votre demande à un conseiller, qui vous répond.";

const sansAccents = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const PROMESSES: RegExp[] = [
  /\brembours/,
  /\bdedommag/,
  /\bgratuit/,
  /\bgratuitement\b/,
  /\boffert/,
  /\bje vous (offre|garantis|promets|assure)\b/,
  /\bnous vous (offrons|garantissons|promettons)\b/,
  /\bvous ne (paierez|payez) (rien|pas)\b/,
  /\bsans (aucun )?frais\b/,
  /\bon vous (rend|redonne|reverse|credite)\b/,
  /\bremise (de|d')\s*\d/,
  /\bcredit de\s*\d/,
  /\bcompensation\b/,
];

/** Numéro écrit de façon reconnaissable : +242..., 06..., ou 8 chiffres et plus avec séparateurs. */
const NUMERO = /(\+?\d[\d\s.()-]{6,}\d)/g;

export interface ResultatFiltre {
  texte: string;
  /** La réponse de l'IA a été remplacée : il faut ouvrir un ticket. */
  remplace: boolean;
  raisons: Array<"promesse" | "numero">;
}

export function filtrerSortie(texte: string): ResultatFiltre {
  const brut = sansAccents(texte);
  if (PROMESSES.some((r) => r.test(brut))) {
    return { texte: TEXTE_TICKET, remplace: true, raisons: ["promesse"] };
  }
  // Un numéro compte au moins 8 chiffres : « 1 700 FCFA » ou « 3,1 km » n'en sont pas.
  const contientNumero = (texte.match(NUMERO) ?? []).some((m) => m.replace(/\D/g, "").length >= 8);
  if (contientNumero) return { texte: TEXTE_TICKET, remplace: true, raisons: ["numero"] };
  return { texte, remplace: false, raisons: [] };
}
