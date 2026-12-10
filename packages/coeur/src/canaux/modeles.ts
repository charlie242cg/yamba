import type { Bouton } from "./types";

/**
 * Modèles de messages. Le cœur demande « envoyer(personne, clé_modèle, variables) » ; il ne choisit ni le canal ni
 * la mise en forme. Les variables s'écrivent {nom} ; une variable manquante est une erreur, jamais un message
 * qui part avec « {code} » écrit dedans.
 */
interface Modele {
  texte: string;
  boutons?: Bouton[];
}

export const MODELES: Record<string, Modele> = {
  code_remise: { texte: "Votre code de remise : {code}. Donnez-le au livreur uniquement à la livraison." },
  course_acceptee: { texte: "{livreur} prend votre course. Suivi en direct : {lien}" },
  course_livree: { texte: "Votre colis a été livré. Merci d'avoir choisi Yamba." },
  demande_note: {
    texte: "Comment s'est passée la livraison ? Donnez une note de 1 à 5.",
    boutons: [1, 2, 3, 4, 5].map((n) => ({ id: `note_${n}`, libelle: `${n}` })),
  },
  proposition_course: {
    texte:
      "📦 Nouvelle course. Départ : {depart} ({approche} km de vous). Arrivée : {arrivee}, {distance} km. Vous gagnez {gain} FCFA. Espèces à encaisser : {especes} FCFA. Répondez dans les {delai} s.",
    boutons: [
      { id: "accepter", libelle: "Accepter" },
      { id: "refuser", libelle: "Refuser" },
    ],
  },
  // Réponse libre du bot (la mise en forme et le canal sont ceux de la conversation).
  bot_reponse: { texte: "{texte}" },
  inscription_a_valider: {
    texte: "🆕 Nouveau livreur à valider : {nom} ({telephone}). Mobile money : {momo}. Pièces reçues : {documents}. Parrain : {parrain}.",
  },
  inscription_validee: {
    texte:
      "✅ Votre compte livreur est activé. Pour recevoir des courses : partagez votre position en direct dans cette conversation, puis appuyez sur « Je travaille ».",
  },
  inscription_refusee: { texte: "Votre inscription n'a pas été retenue. Vous pouvez écrire « Aide » pour en parler à un conseiller." },
  parrain_demande: { texte: "{nom} ({telephone}) indique que vous êtes son parrain chez Yamba. Le confirmez-vous ?" },
  versement_prevu: { texte: "Versement prévu {jour} : {montant} FCFA." },
  remboursement_prevu: { texte: "Remboursement de {montant} FCFA prévu {jour}." },
  alerte_admin: { texte: "ALERTE : {detail}" },
};

export class ErreurModele extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurModele";
  }
}

export interface MessageRendu {
  texte: string;
  boutons?: Bouton[];
}

export function rendreModele(cle: string, variables: Record<string, string | number> = {}): MessageRendu {
  const modele = MODELES[cle];
  if (!modele) throw new ErreurModele(`Modèle de message inconnu : « ${cle} »`);
  const texte = modele.texte.replace(/\{(\w+)\}/g, (_, nom: string) => {
    const v = variables[nom];
    if (v === undefined || v === null || String(v) === "") throw new ErreurModele(`Variable « ${nom} » manquante pour le modèle « ${cle} »`);
    return String(v);
  });
  return modele.boutons ? { texte, boutons: modele.boutons } : { texte };
}
