import { tauxCommission } from "../argent/commission";
import { ecrituresLivraison, type Article } from "../argent/livraison";
import { bonusParrain } from "../argent/operations";
import type { ParametresArgent } from "../argent/parametres";
import type { BaseAdministration } from "./base";

export type IssueCompta =
  | { ok: true; course: string; ecritures: number; dejaFait: boolean }
  | { ok: false; course: string; code: string };

/**
 * Inscrit dans le grand livre une course livrée : gain du livreur, commission, réserve, espèces tenues,
 * article du commerçant, bonus de parrainage. Rejouable sans risque : les clés uniques empêchent tout doublon.
 */
export async function comptabiliserLivraison(
  base: BaseAdministration,
  course: string,
  p: ParametresArgent,
): Promise<IssueCompta> {
  const i = await base.courseInfo(course);
  if (!i) return { ok: false, course, code: "course_non_livree_ou_incomplete" };

  let article: Article | undefined;
  if (i.mode_article !== "aucun") {
    if (!i.commercant_id || !(i.montant_article > 0)) return { ok: false, course, code: "article_incomplet" };
    // Yamba ne doit au commerçant que ce qu'il a réellement encaissé : sans le paiement de l'article, on n'inscrit rien.
    if (i.mode_article === "prepaye" && i.paye_en_ligne < i.prix + i.montant_article) {
      return { ok: false, course, code: "article_non_encaisse" };
    }
    article = { mode: i.mode_article, montant: i.montant_article, commercantId: i.commercant_id };
  }

  const taux = tauxCommission(
    { statut: i.statut_livreur, nbCourses: i.nb_courses, joursDepuisActivation: i.jours_activation },
    p,
  );
  const bonus = i.parrain_id ? bonusParrain(i.nb_courses + 1, p) : 0;

  const ecritures = ecrituresLivraison(
    {
      courseId: i.course_id,
      livreurId: i.livreur_id,
      prixAffiche: i.prix_affiche,
      promo: i.promo,
      collecteCourse: i.mode_course,
      taux,
      ...(article ? { article } : {}),
      ...(i.parrain_id && bonus > 0 ? { parrain: { parrainId: i.parrain_id, bonus } } : {}),
    },
    p,
  );
  const creees = await base.poster(ecritures);
  return { ok: true, course, ecritures: creees, dejaFait: creees === 0 };
}

/** Rattrape toutes les courses livrées qui n'ont pas encore leurs écritures. À lancer au fil de l'eau et le soir. */
export async function comptabiliserEnAttente(base: BaseAdministration, p: ParametresArgent, limite = 100): Promise<IssueCompta[]> {
  const issues: IssueCompta[] = [];
  for (const c of await base.coursesAComptabiliser(limite)) {
    try {
      issues.push(await comptabiliserLivraison(base, c, p));
    } catch (e) {
      issues.push({ ok: false, course: c, code: e instanceof Error ? e.message : "erreur" });
    }
  }
  return issues;
}
