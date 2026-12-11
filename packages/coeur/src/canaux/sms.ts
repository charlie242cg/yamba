import type { Bouton } from "./types";

/**
 * Un message à boutons devient, par SMS, une liste numérotée : « Répondez 1, 2 ou 3 » (section 3).
 */
export function versTexteSms(texte: string, tousLesBoutons: readonly Bouton[] | undefined): string {
  return versTexteListe(texte, tousLesBoutons, false);
}

/**
 * Même liste numérotée, pour un canal sans boutons. `avecLiens` : un bouton « lien » devient une ligne « libellé : adresse »
 * (utile dans un message WhatsApp, sans sens dans un SMS).
 */
export function versTexteListe(texte: string, tousLesBoutons: readonly Bouton[] | undefined, avecLiens: boolean): string {
  const liens = avecLiens ? (tousLesBoutons ?? []).filter((b) => b.url).map((b) => `${b.libelle} : ${b.url}`) : [];
  const avecLiensTexte = liens.length > 0 ? `${texte}\n${liens.join("\n")}` : texte;
  const boutons = tousLesBoutons?.filter((b) => !b.url);
  if (!boutons || boutons.length === 0) return avecLiensTexte;
  texte = avecLiensTexte;
  const lignes = boutons.map((b, i) => `${i + 1}. ${b.libelle}`);
  const numeros = boutons.map((_, i) => String(i + 1));
  const invite =
    numeros.length === 1 ? "Répondez 1" : `Répondez ${numeros.slice(0, -1).join(", ")} ou ${numeros[numeros.length - 1]}`;
  return `${texte}\n${lignes.join("\n")}\n${invite}`;
}

/**
 * Une réponse par SMS est un choix si elle est un seul numéro de la liste (« 2 », « 2. », « 2 merci » refusé :
 * on ne devine pas). Renvoie le bouton choisi, ou `null`.
 */
export function interpreterReponseNumerique(texte: string | undefined, boutons: readonly Bouton[]): Bouton | null {
  if (!texte) return null;
  const m = /^\s*([1-9])\s*[.)!]?\s*$/.exec(texte);
  if (!m) return null;
  return boutons[Number(m[1]) - 1] ?? null;
}
