import type { Comprehension, ContexteIA, Intention, PaiementSouhaite } from "./types";

/**
 * Jeu d'évaluation de la compréhension (étape 8 : « 50 messages réels anonymisés, au moins 45 bien compris »).
 *
 * ⚠ Ces 50 messages sont ÉCRITS PAR NOUS dans le style des clients de Brazzaville et de Pointe-Noire : ce ne sont PAS
 * de vrais messages. Ils servent à mesurer l'interprétation de secours et à vérifier le banc d'essai. Le critère
 * d'acceptation réel se mesure avec le vrai fournisseur d'IA sur de vrais messages anonymisés : remplacer ce tableau
 * (même forme) puis relancer `evaluerComprehension` avec ce fournisseur.
 */

export interface CasEvaluation {
  texte: string;
  etape?: string;
  attendu: {
    intention: Intention;
    depart?: string;
    arrivee?: string;
    destinataireTel?: string;
    note?: number;
    paiementSouhaite?: PaiementSouhaite;
    lourd?: boolean;
    gravite?: 1 | 2 | 3;
  };
}

const c = (texte: string, attendu: CasEvaluation["attendu"], etape?: string): CasEvaluation => ({ texte, attendu, ...(etape ? { etape } : {}) });

export const CORPUS_EVALUATION: readonly CasEvaluation[] = [
  // --- Commander (17) ---
  c("Bonjour, je voudrais envoyer un colis de Poto-Poto à Moungali", { intention: "commander", depart: "Poto-Poto", arrivee: "Moungali" }),
  c("Je veux envoyer un colis à Talangaï", { intention: "commander", arrivee: "Talangaï" }),
  c("Salut, j'ai un colis à livrer à Bacongo. Le numéro du destinataire : 06 612 34 56", { intention: "commander", arrivee: "Bacongo", destinataireTel: "+242066123456" }),
  c("Bonsoir, je peux envoyer un colis de Ouenzé à Makélékélé ?", { intention: "commander", depart: "Ouenzé", arrivee: "Makélékélé" }),
  c("Je cherche un coursier pour porter des documents à Mfilou", { intention: "commander", arrivee: "Mfilou" }),
  c("Besoin d'une moto pour livrer un repas de Moungali à Poto-Poto, il paiera en espèces à la livraison", { intention: "commander", depart: "Moungali", arrivee: "Poto-Poto", paiementSouhaite: "especes" }),
  c("Je suis à Poto-Poto et je veux envoyer un carton à Bacongo", { intention: "commander", depart: "Poto-Poto", arrivee: "Bacongo" }),
  c("Il faut livrer un sac de riz lourd de Talangaï à Moungali", { intention: "commander", depart: "Talangaï", arrivee: "Moungali", lourd: true }),
  c("Je veux expédier un colis à Madibou, le destinataire paie", { intention: "commander", arrivee: "Madibou", paiementSouhaite: "destinataire" }),
  c("Salut, un colis de Pointe-Noire centre à Tié-Tié svp", { intention: "commander", depart: "Pointe-Noire centre", arrivee: "Tié-Tié" }),
  c("Bonjour, envoyer une enveloppe à Loandjili, merci", { intention: "commander", arrivee: "Loandjili" }),
  c("J'ai un paquet à apporter à Mongo-Mpoukou", { intention: "commander", arrivee: "Mongo-Mpoukou" }),
  c("Je souhaite faire livrer un colis à Djiri, numéro 05 544 22 11", { intention: "commander", arrivee: "Djiri", destinataireTel: "+242055442211" }),
  c("Mbote, nalingi kotinda colis na Moungali", { intention: "commander", arrivee: "Moungali" }),
  c("envoyer colis de moungali a talangai", { intention: "commander", depart: "moungali", arrivee: "talangai" }),
  c("Bonjour je veux livrer un colis, je paie par mobile money", { intention: "commander", paiementSouhaite: "en_ligne" }),
  c("Un colis à déposer chez ma mère à Ngamakosso, 06 701 02 03", { intention: "commander", arrivee: "Ngamakosso", destinataireTel: "+242067010203" }),
  // --- Question de prix (5) ---
  c("C'est combien pour Talangaï ?", { intention: "question_prix", arrivee: "Talangaï" }),
  c("Quel est le prix de Poto-Poto à Bacongo ?", { intention: "question_prix", depart: "Poto-Poto", arrivee: "Bacongo" }),
  c("Combien ça coûte pour aller à Moungali", { intention: "question_prix", arrivee: "Moungali" }),
  c("Tarif pour un colis vers Ouenzé ?", { intention: "question_prix", arrivee: "Ouenzé" }),
  c("vos prix svp", { intention: "question_prix" }),
  // --- Suivre (4) ---
  c("Où est mon colis ?", { intention: "suivre" }),
  c("Ma course en est où ? Le livreur n'est pas encore là", { intention: "suivre" }),
  c("Je voudrais suivre ma livraison", { intention: "suivre" }),
  c("Quand est-ce que le livreur arrive", { intention: "suivre" }),
  // --- Conseiller (2) ---
  c("Je veux parler à un conseiller", { intention: "conseiller" }),
  c("Passez-moi quelqu'un svp, je n'arrive pas à me faire comprendre", { intention: "conseiller" }),
  // --- Annuler (3) ---
  c("Annulez ma commande s'il vous plaît", { intention: "annuler" }),
  c("Laisse tomber, je n'en ai plus besoin", { intention: "annuler" }),
  c("Je ne veux plus de la course", { intention: "annuler" }),
  // --- Réclamations (7) ---
  c("Mon colis est perdu, le livreur ne répond plus", { intention: "reclamation", gravite: 3 }),
  c("Le livreur a eu un accident avec mon colis", { intention: "reclamation", gravite: 3 }),
  c("Le colis est arrivé abîmé, les œufs sont cassés", { intention: "reclamation", gravite: 2 }),
  c("Vous m'avez débité deux fois, je veux être remboursé", { intention: "reclamation", gravite: 2 }),
  c("Le livreur était très impoli avec moi", { intention: "reclamation", gravite: 1 }),
  c("Ça fait une heure que j'attends, toujours pas de livreur", { intention: "reclamation", gravite: 1 }),
  c("Mon destinataire dit qu'il n'a jamais reçu le colis", { intention: "reclamation", gravite: 2 }),
  // --- Notes (4) ---
  c("5", { intention: "noter", note: 5 }, "note"),
  c("4 étoiles merci", { intention: "noter", note: 4 }, "note"),
  c("3/5", { intention: "noter", note: 3 }),
  c("Je mets 2 étoiles", { intention: "noter", note: 2 }),
  // --- Choix quand aucun livreur n'accepte (3) ---
  c("Je préfère attendre encore un peu", { intention: "attendre" }, "choix_sans_livreur"),
  c("Remboursez-moi", { intention: "rembourser" }, "choix_sans_livreur"),
  c("Mettez-moi en crédit Yamba", { intention: "credit" }, "choix_sans_livreur"),
  // --- Confirmer / refuser / saluer / divers (5) ---
  c("Oui", { intention: "confirmer" }),
  c("Non merci", { intention: "refuser" }),
  c("Bonjour", { intention: "salutation" }),
  c("Mbote", { intention: "salutation" }),
  c("Je paie en espèces à la livraison", { intention: "especes" }),
];

export interface RapportEvaluation {
  total: number;
  compris: number;
  echecs: Array<{ texte: string; attendu: CasEvaluation["attendu"]; obtenu: Comprehension }>;
}

const sansAccents = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");

function memeLieu(attendu: string, obtenu: string | undefined): boolean {
  if (!obtenu) return false;
  const a = sansAccents(attendu);
  const o = sansAccents(obtenu);
  return o === a || o.includes(a) || a.includes(o);
}

/** Un message est « bien compris » quand l'intention est la bonne ET que chaque champ attendu est correct. */
export function estBienCompris(cas: CasEvaluation, obtenu: Comprehension): boolean {
  const a = cas.attendu;
  if (obtenu.intention !== a.intention) return false;
  if (a.depart !== undefined && !memeLieu(a.depart, obtenu.depart)) return false;
  if (a.arrivee !== undefined && !memeLieu(a.arrivee, obtenu.arrivee)) return false;
  if (a.destinataireTel !== undefined && obtenu.destinataireTel !== a.destinataireTel) return false;
  if (a.note !== undefined && obtenu.note !== a.note) return false;
  if (a.paiementSouhaite !== undefined && obtenu.paiementSouhaite !== a.paiementSouhaite) return false;
  if (a.lourd !== undefined && obtenu.lourd !== a.lourd) return false;
  if (a.gravite !== undefined && obtenu.reclamation?.gravite !== a.gravite) return false;
  return true;
}

/** Joue le jeu de messages contre n'importe quelle interprétation (locale, fournisseur d'IA, version simulée). */
export async function evaluerComprehension(
  comprendre: (texte: string, contexte: ContexteIA) => Promise<Comprehension> | Comprehension,
  corpus: readonly CasEvaluation[] = CORPUS_EVALUATION,
): Promise<RapportEvaluation> {
  const echecs: RapportEvaluation["echecs"] = [];
  let compris = 0;
  for (const cas of corpus) {
    const obtenu = await comprendre(cas.texte, { etape: cas.etape ?? "accueil", canal: "whatsapp" });
    if (estBienCompris(cas, obtenu)) compris += 1;
    else echecs.push({ texte: cas.texte, attendu: cas.attendu, obtenu });
  }
  return { total: corpus.length, compris, echecs };
}
