import { normaliserTelephone } from "../canaux/telephone";
import type { Comprehension, ContexteIA, Intention, PaiementSouhaite } from "./types";

/**
 * Interprète un message SANS intelligence artificielle : des mots-clés et des motifs simples.
 * Deux usages : (1) le mode dégradé quand l'IA est en panne (section 8.6) ; (2) la version simulée des tests.
 * Il comprend moins bien qu'une vraie IA (fautes, lingala, phrases longues) et ne devine jamais : en cas de doute,
 * l'intention est `inconnu` et le bot propose des boutons.
 */

/** Minuscules sans accents, MÊME longueur que l'original (pour retrouver les mots avec leur écriture). */
function simple(t: string): string {
  return t.normalize("NFC").replace(/[À-ſ]/g, (c) => c.normalize("NFD").replace(/[̀-ͯ]/g, "")).toLowerCase().replace(/[’`]/g, "'");
}

const SEQUENCE_TEL = /(\+?\d[\d\s.()-]{7,}\d)/g;

/** Sépare un numéro de téléphone du reste du texte (un lieu écrit avec son numéro : « Bacongo 06 123 45 67 »). */
export function extraireTelephone(t: string): { tel?: string; reste: string } {
  let tel: string | undefined;
  const reste = t.replace(SEQUENCE_TEL, (m) => {
    const n = normaliserTelephone(m);
    if (n && !tel) {
      tel = n;
      return " ";
    }
    return m;
  });
  return { ...(tel ? { tel } : {}), reste };
}

const ARTICLES = /^(?:le |la |les |l'|un |une |au |aux |du |des |chez |a la |a l'|a |en |sur )+/;
const FINS = /\s+(?:svp|stp|s'il vous plait|merci|et (?:le|la|il|elle)\b.*|son numero.*|numero.*|tel\b.*|telephone.*|avec .*|pour .*|qui .*|ou .*)$/;

function nettoyerLieu(brut: string, original: string, debut: number): string | undefined {
  let s = brut.split(/[,;.!?]/)[0]!.trim();
  for (let i = 0; i < 3; i++) s = s.replace(ARTICLES, "").trim();
  s = s.replace(FINS, "").replace(/[?.!,;:]+$/g, "").trim();
  if (s.length < 2 || /^(?:moi|lui|elle|chez moi)$/.test(s)) return s === "chez moi" || s === "moi" ? "chez moi" : undefined;
  // Réécrit avec la casse d'origine.
  const i = brut.indexOf(s);
  return i >= 0 ? original.slice(debut + i, debut + i + s.length).trim() : s;
}

interface Lieux {
  depart?: string;
  arrivee?: string;
}

function extraireLieux(original: string, s: string): Lieux {
  const DE_A = /\b(?:de|depuis|du)\s+(.+?)\s+(?:a|au|vers|pour|jusqu'?a|jusque)\s+(.+)$/;
  const m = DE_A.exec(s);
  if (m && m.index !== undefined) {
    const d0 = m.index + m[0].indexOf(m[1]!);
    const a0 = m.index + m[0].lastIndexOf(m[2]!);
    const depart = nettoyerLieu(m[1]!, original, d0);
    const arrivee = nettoyerLieu(m[2]!, original, a0);
    return { ...(depart ? { depart } : {}), ...(arrivee ? { arrivee } : {}) };
  }
  const sortie: Lieux = {};
  const DEPUIS = /\b(?:depuis|recuperer (?:a|chez|au)|prendre (?:a|chez|au)|je suis (?:a|au|chez)|je pars de)\s+(.+?)(?=\s+et\s+|[,;.!?]|$)/;
  const d = DEPUIS.exec(s);
  if (d && d.index !== undefined) {
    const depart = nettoyerLieu(d[1]!, original, d.index + d[0].lastIndexOf(d[1]!));
    if (depart) sortie.depart = depart;
  }
  // Destination : mots explicites d'abord, sinon la DERNIÈRE préposition « à » de la phrase
  // (« j'ai un colis à livrer à Bacongo » → Bacongo).
  const VERS = /\b(?:vers|pour aller (?:a|au|vers)|aller (?:a|au|vers)|jusqu'?a|a destination de|pour|na)\s+(.+?)(?=[,;.!?]|$)/;
  const v = VERS.exec(s);
  let arrivee: string | undefined;
  if (v && v.index !== undefined) arrivee = nettoyerLieu(v[1]!, original, v.index + v[0].lastIndexOf(v[1]!));
  if (!arrivee) {
    const A = /\b(?:a|au|aux|chez)\s+([^,;.!?]+)/g;
    let dernier: RegExpExecArray | null = null;
    for (let m = A.exec(s); m; m = A.exec(s)) if (!/^(?:livrer|envoyer|porter|apporter|deposer|recuperer|expedier)\b/.test(m[1]!)) dernier = m;
    if (dernier) arrivee = nettoyerLieu(dernier[1]!, original, dernier.index + dernier[0].lastIndexOf(dernier[1]!));
  }
  if (arrivee && arrivee !== sortie.depart) sortie.arrivee = arrivee;
  return sortie;
}

const test = (s: string, r: RegExp) => r.test(s);

function gravite(s: string): 1 | 2 | 3 {
  if (test(s, /(accident|agress|menace|blesse|perdu|egare|\bvol(e|er|eur)?\b|disparu|panne generale)/)) return 3;
  const somme = /(\d[\d\s]{3,})\s*(?:fcfa|f\b|francs)/.exec(s);
  if (somme && Number(somme[1]!.replace(/\s/g, "")) > 20_000) return 3;
  if (test(s, /(rembours|abime|casse|brise|arnaque|argent|facture|double|litige|pas recu|jamais recu|jamais livre|pas livre|paye)/)) return 2;
  return 1;
}

function categorie(s: string): string {
  if (test(s, /(accident|agress|menace|blesse)/)) return "securite";
  if (test(s, /(perdu|egare|disparu)/)) return "colis_perdu";
  if (test(s, /\bvol(e|er|eur)?\b/)) return "vol";
  if (test(s, /(abime|casse|brise)/)) return "colis_abime";
  if (test(s, /(rembours|argent|facture|double|arnaque|prix|paye)/)) return "argent";
  if (test(s, /(retard|attends? depuis|toujours pas)/)) return "retard";
  if (test(s, /(impoli|desagreable|insolent|grossier)/)) return "comportement";
  if (test(s, /(pas recu|jamais recu|jamais livre|pas livre)/)) return "non_recu";
  return "autre";
}

const RECLAMATION = /(il manque|manquant|arnaque|\bvol(e|er|eur)?\b|perdu|egare|disparu|abime|casse|brise|agress|accident|menace|plainte|reclam|pas recu|jamais recu|jamais livre|pas livre|impoli|desagreable|insolent|grossier|toujours pas|attends? depuis|probleme avec|escroc|double (?:paiement|debit))/;

export function comprendreLocalement(texte: string, contexte: ContexteIA): Comprehension {
  const original = texte;
  const sansTel = extraireTelephone(original);
  const s = simple(sansTel.reste).replace(/\s+/g, " ").trim();
  const so = simple(original);
  const sortie: Comprehension = { intention: "inconnu", manquant: [] };
  if (sansTel.tel) sortie.destinataireTel = sansTel.tel;
  if (test(so, /\b(mbote|nalingi|kotinda|nazali|malamu|mpo na|oyo|tokoki|mingi)\b/)) sortie.langue = "ln";

  const fixer = (i: Intention) => {
    sortie.intention = i;
    return sortie;
  };

  // --- Réponses à une question précise (le contexte compte plus que les mots-clés) ---
  if (contexte.etape === "note") {
    const n = /^\D*([1-5])\D*$/.exec(s) ?? /\b([1-5])\s*(?:\/\s*5|etoiles?)/.exec(s);
    if (n) {
      sortie.note = Number(n[1]);
      return fixer("noter");
    }
  }
  if (contexte.etape === "choix_sans_livreur") {
    if (test(s, /(rembours)/)) return fixer("rembourser");
    if (test(s, /(credit|avoir|bon d'achat)/)) return fixer("credit");
    if (test(s, /(attend|patient|encore|continu|relanc|oui)/)) return fixer("attendre");
  }
  if (contexte.etape === "aucun_livreur") {
    if (test(s, /(previen|tenir au courant|alert|notifi|me dire|oui)/)) return fixer("prevenir");
    if (test(s, /(programm|plus tard|demain|reserv|planifi)/)) return fixer("programmer");
  }
  if (contexte.etape === "devis" || contexte.etape === "paiement") {
    if (test(s, /(destinataire|il paie|elle paie|il paiera|lui qui paie|c'est lui qui)/)) return fixer("destinataire_paie");
    if (test(s, /(espece|cash|a la livraison|liquide)/)) return fixer("especes");
    if (test(s, /(mobile money|momo|airtel|mtn|en ligne|je paie|je paye|payer)/)) return fixer("payer");
  }
  const noteLibre = /\b([1-5])\s*(?:\/\s*5|etoiles?)/.exec(s);
  if (noteLibre && !RECLAMATION.test(s)) {
    sortie.note = Number(noteLibre[1]);
    return fixer("noter");
  }

  // --- Réclamation : toujours avant la commande (« mon colis est perdu » ne commande rien) ---
  if (RECLAMATION.test(s) || (test(s, /rembours/) && contexte.etape !== "choix_sans_livreur")) {
    sortie.reclamation = { categorie: categorie(s), gravite: gravite(s), resume: sansTel.reste.replace(/\s+/g, " ").trim().slice(0, 200) };
    return fixer("reclamation");
  }
  if (test(s, /(annul|laisse tomber|plus besoin|je ne veux plus|je n'en veux plus|arrete)/)) return fixer("annuler");
  if (test(s, /(conseiller|un humain|une personne|quelqu'un|responsable|service client|appelez[- ]moi|me rappeler)/)) return fixer("conseiller");
  if (test(s, /(ou (est|en est)|suivre|suivi|statut|mon colis|ma course|il arrive|quand (est-ce|arrive)|livreur est ou|ou il est|position du livreur)/) && !test(s, /(combien|prix)/)) {
    return fixer("suivre");
  }

  const lieux = extraireLieux(sansTel.reste.replace(/\s+/g, " ").trim(), s);
  if (lieux.depart) sortie.depart = lieux.depart;
  if (lieux.arrivee) sortie.arrivee = lieux.arrivee;

  if (test(s, /(combien|\bprix\b|tarif|ca coute|\bcout\b)/)) return fixer("question_prix");

  const paiement: PaiementSouhaite | undefined = test(s, /(destinataire|il paie|elle paie|il paiera|lui qui paie|c'est lui qui)/)
    ? "destinataire"
    : test(s, /(espece|cash|a la livraison|liquide)/)
      ? "especes"
      : test(s, /(mobile money|momo|airtel|mtn|en ligne|je paie|je paye|payer maintenant)/)
        ? "en_ligne"
        : undefined;
  if (paiement) sortie.paiementSouhaite = paiement;

  if (test(s, /\b(lourd|lourde|gros|volumineux|encombrant)\b/) || /\b(\d{2,3})\s*kg\b/.test(s) && Number(/\b(\d{2,3})\s*kg\b/.exec(s)![1]) >= 20) {
    sortie.lourd = true;
  }
  const colis = /\b(colis|carton|sac|enveloppe|documents?|dossier|repas|plat|cles?|telephone|valise|paquet|commande|courses?|gaz)\b/.exec(s);
  if (colis) sortie.typeColis = colis[1]!;

  const veutCommander =
    test(s, /(colis|envoyer|envoi|livrer|deposer|recuperer|porter|apporter|expedier|coursier|\bmoto\b|nalingi|kotinda|\btinda\b)/) ||
    // « Je veux une livraison » commande ; « je paie en espèces à la livraison » répond à une question de paiement.
    (!paiement && test(s, /\blivraison\b/)) ||
    Boolean(lieux.depart && lieux.arrivee);
  if (veutCommander) {
    const manquant: string[] = [];
    if (!sortie.depart) manquant.push("depart");
    if (!sortie.arrivee) manquant.push("arrivee");
    if (!sortie.destinataireTel) manquant.push("destinataire_tel");
    sortie.manquant = manquant;
    return fixer("commander");
  }

  if (paiement === "destinataire") return fixer("destinataire_paie");
  if (paiement === "especes") return fixer("especes");
  if (paiement === "en_ligne") return fixer("payer");
  if (test(s, /^(oui|ok|okay|d'accord|dac|daccord|confirme|c'est bon|cest bon|yes|ee|eh oui|waya|ya|go|vas-y|vas y)\b/)) return fixer("confirmer");
  if (test(s, /^(non|nope|pas maintenant|ayi|te|non merci)\b/)) return fixer("refuser");
  if (test(s, /^(bonjour|bonsoir|salut|mbote|hello|coucou|bjr|slt|hey|hi)\b/)) return fixer("salutation");
  return fixer("inconnu");
}
