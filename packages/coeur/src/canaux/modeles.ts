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
    texte: "Course de {depart} vers {arrivee}, {prix} FCFA. Vous la prenez ?",
    boutons: [
      { id: "accepter", libelle: "Accepter" },
      { id: "refuser", libelle: "Refuser" },
    ],
  },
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
