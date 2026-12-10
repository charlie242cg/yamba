import { ErreurParametre, nombre, type Valeurs } from "../parametres-base";

export interface ParametresBot {
  delaiPropositionS: number;
  plafondNouveau: number;
  commissionTaux: number;
  commissionNouveauJours: number;
  rayonArriveM: number;
  codeErreursMax: number;
  codeBlocageMin: number;
  attenteGratuiteColisMin: number;
  attenteGratuiteRepasMin: number;
  quizBonnesReponses: number;
  quizEssais: number;
  ageMinimum: number;
  /** Types de pièces demandées, dans l'ordre. */
  documentsRequis: string[];
}

export function lireParametresBot(v: Valeurs): ParametresBot {
  const cle = "livreur.documents_requis";
  const docs = v[cle];
  if (!Array.isArray(docs) || docs.length === 0 || !docs.every((d) => typeof d === "string")) {
    throw new ErreurParametre(cle, "doit être une liste de types de pièces");
  }
  return {
    delaiPropositionS: nombre(v, "attribution.delai_proposition_s"),
    plafondNouveau: nombre(v, "argent.plafond_confiance.nouveau"),
    commissionTaux: nombre(v, "argent.commission_taux"),
    commissionNouveauJours: nombre(v, "argent.commission_nouveau_jours"),
    rayonArriveM: nombre(v, "livraison.rayon_arrive_m"),
    codeErreursMax: nombre(v, "livraison.code_erreurs_max"),
    codeBlocageMin: nombre(v, "livraison.code_blocage_min"),
    attenteGratuiteColisMin: nombre(v, "prix.attente_gratuite_colis_min"),
    attenteGratuiteRepasMin: nombre(v, "prix.attente_gratuite_repas_min"),
    quizBonnesReponses: nombre(v, "livreur.quiz_bonnes_reponses"),
    quizEssais: nombre(v, "livreur.quiz_essais"),
    ageMinimum: nombre(v, "livreur.age_minimum"),
    documentsRequis: docs as string[],
  };
}
