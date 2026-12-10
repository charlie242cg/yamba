import type { EtatCourse } from "../etats";
import { fraisAnnulation, fraisRetour } from "./frais";
import { ecrituresSupplements, encaisser, remunerer, type Article } from "./livraison";
import type { ParametresArgent } from "./parametres";
import {
  COMPTE_PROMO,
  COMPTE_RESERVE,
  ErreurGrandLivre,
  Lot,
  compteClient,
  compteCommercant,
  fcfaPositif,
  type Ecriture,
} from "./types";

/** Les cinq lignes du tableau de la section 8.2. */
export type EtapeAnnulation = "sans_frais" | "livreur_en_route" | "article_prepare" | "colis_recupere" | "faute";

export interface SituationAnnulation {
  statut: EtatCourse;
  /** Minutes écoulées depuis l'acceptation par le livreur (si acceptée). */
  minutesDepuisAcceptation?: number;
  /** Le commerçant a appuyé sur « Prêt ». */
  articlePret?: boolean;
  /** Faute de Yamba ou du livreur. */
  faute?: boolean;
}

const AVANT_ACCEPTATION: readonly EtatCourse[] = ["brouillon", "devis", "attente_paiement", "recherche", "sans_livreur"];
const LIVREUR_EN_ROUTE: readonly EtatCourse[] = ["acceptee", "au_depart"];
const APRES_RETRAIT: readonly EtatCourse[] = ["recuperee", "a_destination"];

/** Dans quelle ligne du tableau d'annulation se trouve la course. */
export function etapeAnnulation(s: SituationAnnulation, p: ParametresArgent): EtapeAnnulation {
  if (s.faute) return "faute";
  if (AVANT_ACCEPTATION.includes(s.statut)) return "sans_frais";
  if (APRES_RETRAIT.includes(s.statut)) return "colis_recupere";
  if (LIVREUR_EN_ROUTE.includes(s.statut)) {
    if (s.articlePret) return "article_prepare";
    return (s.minutesDepuisAcceptation ?? Infinity) < p.annulationGratuiteMin ? "sans_frais" : "livreur_en_route";
  }
  throw new ErreurGrandLivre(`Une course à l'état « ${s.statut} » ne s'annule pas`);
}

export interface EntreeAnnulation {
  courseId: string;
  etape: EtapeAnnulation;
  /** Mode de paiement de la course : en ligne (déjà encaissée) ou en espèces (rien d'encaissé). */
  modeCourse: "en_ligne" | "especes";
  prixAffiche: number;
  promo?: number;
  clientId: string;
  /** Livreur concerné (requis dès que le livreur est en route). */
  livreurId?: string;
  taux?: number;
  article?: Article;
  /** Le commerçant a préparé l'article (utile pour la faute de Yamba ou du livreur). */
  articlePrepare?: boolean;
  /** Pour `article_prepare` : si l'annulation tombe dans les 2 premières minutes, le livreur n'est pas payé. */
  minutesDepuisAcceptation?: number;
  evenement?: string;
}

export interface ResultatAnnulation {
  ecritures: Ecriture[];
  /** Somme à rembourser au client (ou à garder en crédit Yamba) : écrite sur son compte. */
  remboursementDu: number;
  /** Somme que le client doit encore (frais non prélevables en paiement à la livraison). */
  detteClient: number;
}

/** Annulation d'une course (section 8.2). */
export function ecrituresAnnulation(e: EntreeAnnulation, p: ParametresArgent): ResultatAnnulation {
  const promo = fcfaPositif(e.promo ?? 0, "promo");
  fcfaPositif(e.prixAffiche, "prixAffiche");
  if (promo > e.prixAffiche) throw new ErreurGrandLivre("La promotion dépasse le prix");
  const paye = e.prixAffiche - promo; // ce que le client doit pour la course
  const enLigne = e.modeCourse === "en_ligne";
  const client = compteClient(e.clientId);
  const lot = new Lot(e.evenement ?? `annulation:${e.courseId}`, e.courseId);

  const livreurRequis = () => {
    if (!e.livreurId || e.taux === undefined) throw new ErreurGrandLivre("Un livreur et son taux de commission sont requis");
    return { livreurId: e.livreurId, taux: e.taux };
  };

  /** Frais pour le livreur en route : prélevés sur ce que le client a payé, ou inscrits en dette. */
  const fraisLivreur = (fraisMontant: number) => {
    const { livreurId, taux } = livreurRequis();
    remunerer(lot, "frais", livreurId, fraisMontant, taux, p);
    if (enLigne) lot.ajouter(client, paye - fraisMontant, "remboursement_course");
    else encaisser(lot, "frais", "dette", fraisMontant, { clientId: e.clientId });
  };

  switch (e.etape) {
    case "sans_frais":
    case "faute": {
      if (enLigne) lot.ajouter(client, paye, "remboursement_course");
      if (e.article?.mode === "prepaye") lot.ajouter(client, e.article.montant, "remboursement_article");
      if (e.etape === "faute" && e.article && e.articlePrepare && e.article.mode !== "direct_commercant") {
        // Le commerçant est payé pour l'article préparé, pris sur la réserve (section 8.2).
        lot.ajouter(compteCommercant(e.article.commercantId), e.article.montant, "article_paye_par_reserve");
        lot.ajouter(COMPTE_RESERVE, -e.article.montant, "reserve_article");
      }
      break;
    }
    case "livreur_en_route": {
      fraisLivreur(fraisAnnulation(paye, p));
      if (e.article?.mode === "prepaye") lot.ajouter(client, e.article.montant, "remboursement_article");
      break;
    }
    case "article_prepare": {
      const frais = (e.minutesDepuisAcceptation ?? Infinity) < p.annulationGratuiteMin ? 0 : fraisAnnulation(paye, p);
      if (frais > 0) fraisLivreur(frais);
      else if (enLigne) lot.ajouter(client, paye, "remboursement_course");
      payerArticleNonLivre(lot, e.article, e.clientId);
      break;
    }
    case "colis_recupere": {
      // Rien n'est remboursé : le livreur est payé en entier, et le retour est facturé en plus.
      const { livreurId, taux } = livreurRequis();
      remunerer(lot, "course", livreurId, e.prixAffiche, taux, p);
      if (!enLigne) encaisser(lot, "course", "dette", paye, { clientId: e.clientId });
      lot.ajouter(COMPTE_PROMO, -promo, "promo_course");
      payerArticleNonLivre(lot, e.article, e.clientId);
      break;
    }
  }

  let ecritures = lot.ecritures();
  if (e.etape === "colis_recupere") {
    const { livreurId, taux } = livreurRequis();
    // Le retour est une facturation à part, avec son propre lot (clé distincte, rejouable).
    ecritures = [
      ...ecritures,
      ...ecrituresSupplements(
        {
          courseId: e.courseId,
          livreurId,
          montant: fraisRetour(paye, p),
          taux,
          collecte: "dette",
          clientId: e.clientId,
          evenement: `${e.evenement ?? `annulation:${e.courseId}`}:retour`,
        },
        p,
      ),
    ];
  }

  const surClient = ecritures.filter((x) => x.compte === client);
  return {
    ecritures,
    remboursementDu: surClient.filter((x) => x.montant > 0).reduce((s, x) => s + x.montant, 0),
    // « 0 - x » et non « -x » : une liste vide ne doit pas donner -0.
    detteClient: 0 - surClient.filter((x) => x.montant < 0).reduce((s, x) => s + x.montant, 0),
  };
}

/** Article préparé mais non livré : le commerçant est payé (section 8.2). */
function payerArticleNonLivre(lot: Lot, article: Article | undefined, clientId: string): void {
  if (!article) return;
  fcfaPositif(article.montant, "article");
  if (article.mode === "prepaye") {
    lot.ajouter(compteCommercant(article.commercantId), article.montant, "article_prepaye");
  } else if (article.mode === "especes") {
    // Personne n'a encaissé l'article : le commerçant est payé, le client le doit.
    lot.ajouter(compteCommercant(article.commercantId), article.montant, "article_du");
    lot.ajouter(compteClient(clientId), -article.montant, "dette_article");
  }
}
