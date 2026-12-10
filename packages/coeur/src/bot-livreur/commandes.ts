/** Retire accents, majuscules, apostrophes et espaces en trop : « J'arrête » = « jarrete ». */
function normaliser(texte: string): string {
  return texte
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export type CommandeMenu = "travaille" | "arrete" | "gains" | "solde" | "score" | "aide" | "contester";

export const BOUTONS_MENU: readonly { commande: CommandeMenu; libelle: string }[] = [
  { commande: "travaille", libelle: "Je travaille" },
  { commande: "arrete", libelle: "J'arrête" },
  { commande: "gains", libelle: "Mes gains du jour" },
  { commande: "solde", libelle: "Mon solde et ma caution" },
  { commande: "score", libelle: "Mon score" },
  { commande: "aide", libelle: "Aide" },
];

/** Reconnaît un bouton du menu (ou « /start », « Contester »). Jamais de devinette : texte exact, accents ignorés. */
export function commandeMenu(texte: string | undefined): CommandeMenu | null {
  if (!texte) return null;
  const t = normaliser(texte);
  const bouton = BOUTONS_MENU.find((b) => normaliser(b.libelle) === t);
  if (bouton) return bouton.commande;
  if (t === "contester") return "contester";
  return null;
}

export type CommandeSms =
  | { type: "accepter" }
  | { type: "recupere" }
  | { type: "livre"; code: string }
  | { type: "probleme" };

/** SMS de secours (section 11.3) : `1` accepter, `2` récupéré, `3 4821` livré avec le code, `0` problème. */
export function interpreterSms(texte: string | undefined): CommandeSms | null {
  if (!texte) return null;
  const t = texte.trim();
  if (t === "1") return { type: "accepter" };
  if (t === "2") return { type: "recupere" };
  if (t === "0") return { type: "probleme" };
  const livre = /^3\s+(\d{4})$/.exec(t);
  if (livre) return { type: "livre", code: livre[1]! };
  return null;
}

/** Date de naissance « JJ/MM/AAAA » (ou avec - ou .), renvoyée en AAAA-MM-JJ. Refuse les dates qui n'existent pas. */
export function lireDateNaissance(texte: string | undefined, maintenant: Date): string | null {
  const m = /^\s*(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})\s*$/.exec(texte ?? "");
  if (!m) return null;
  const [j, mo, a] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(a, mo - 1, j));
  if (d.getUTCFullYear() !== a || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== j) return null;
  if (a < 1900 || d.getTime() > maintenant.getTime()) return null;
  return `${String(a).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(j).padStart(2, "0")}`;
}

/** Âge en années révolues. */
export function ageRevolu(naissanceIso: string, maintenant: Date): number {
  const [a, m, j] = naissanceIso.split("-").map(Number) as [number, number, number];
  let age = maintenant.getUTCFullYear() - a;
  if (maintenant.getUTCMonth() + 1 < m || (maintenant.getUTCMonth() + 1 === m && maintenant.getUTCDate() < j)) age -= 1;
  return age;
}

export function liensItineraire(lat: number, lon: number): { google: string; waze: string } {
  return {
    google: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=two-wheeler`,
    waze: `https://waze.com/ul?ll=${lat},${lon}&navigate=yes`,
  };
}
