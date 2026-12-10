import { pourcentage } from "../argent/commission";
import { tauxCommission } from "../argent/commission";
import type { ParametresArgent } from "../argent/parametres";
import type { InfosProposition } from "../bot-livreur/bot";
import type { IssueEnvoi, IssueSecours } from "../canaux";
import { heureLocale } from "../prix/calculer";
import type { BaseAttribution } from "./base";
import { classerCandidats, type Classe } from "./classement";
import type { ParametresAttribution } from "./parametres";
import { calculerScore, niveauApres } from "./score";
import { heureEstimee, tempsEstimeMin } from "./temps";

/** Ce que l'attribution demande au bot et au routeur : seulement les deux gestes dont elle a besoin. */
export interface ProposeurCourse {
  proposerCourse(
    course: string,
    livreur: string,
    infos: InfosProposition,
    opts?: { exclusif?: boolean },
  ): Promise<{ ok: true; propositionId: string; delaiS: number; envoi: IssueEnvoi } | { ok: false; code: string }>;
}

export interface OptionsAttribution {
  base: BaseAttribution;
  bot: ProposeurCourse;
  routeur: { executerSecours(messageId: string): Promise<IssueSecours> };
  parametres: ParametresAttribution;
  argent: ParametresArgent;
  /** Prévient les administrateurs (alerte de niveau 2). */
  alerter: (texte: string) => Promise<void>;
  /**
   * Horloge. En production, laisser vide : c'est la base de données qui compte le temps, pour qu'une horloge
   * du serveur web qui avance ou retarde ne fausse ni les 60 s ni les 15 min. Les tests la fournissent.
   */
  maintenant?: () => Date;
}

export type IssueAvancement =
  /** La course n'est plus en recherche (acceptée, annulée…). */
  | { statut: "terminee" }
  | { statut: "attente"; raison: "proposition_ouverte" | "aucun_candidat" | "reponse_en_cours" | "course_deja_prise" }
  | { statut: "proposee"; livreur: string; rayonKm: number; rang: number; propositionId: string; secoursPrevu: boolean }
  | { statut: "sans_livreur"; raison: "propositions" | "delai" };

export function creerAttribution(o: OptionsAttribution) {
  const { base, bot, routeur, parametres: p, argent } = o;
  const maintenant = () => o.maintenant?.();

  /** Part du livreur : prix de la course moins la commission de son niveau (information affichée dans la proposition). */
  function gain(prix: number, c: Classe): number {
    const taux = tauxCommission({ statut: c.statut, nbCourses: c.nbCourses, joursDepuisActivation: c.joursDepuisActivation }, argent);
    return prix - pourcentage(prix, taux);
  }

  /**
   * Fait avancer la recherche d'une course d'un cran. À appeler souvent (toutes les quelques secondes) : chaque appel
   * décide seul de ce qu'il y a à faire, et le rejouer ne fait jamais de mal.
   *
   *  - proposition ouverte depuis 20 s : même message par SMS (une seule fois) ;
   *  - proposition ouverte depuis 60 s : fermée, on passe au livreur suivant ;
   *  - 3 propositions parties sans succès, ou 15 min de recherche : « sans livreur » et alerte à l'administrateur ;
   *  - sinon : proposition au premier du classement, jamais à un livreur qui a déjà reçu cette course.
   */
  async function avancer(course: string): Promise<IssueAvancement> {
    const maintenant0 = maintenant();
    const etat = await base.etat(course, maintenant0);
    if (!etat.ok || etat.statut !== "recherche") return { statut: "terminee" };

    if (etat.ouverte) {
      const o1 = etat.ouverte;
      if (o1.ageS >= p.relaisSmsS && o1.messageId) await routeur.executerSecours(o1.messageId);
      if (o1.ageS < p.delaiPropositionS) return { statut: "attente", raison: "proposition_ouverte" };
      const r = await base.expirer(o1.id, maintenant0);
      if (!r.ok) return { statut: "attente", raison: "reponse_en_cours" };
    }

    const refait = etat.ouverte ? await base.etat(course, maintenant0) : etat;
    if (refait.statut !== "recherche") return { statut: "terminee" };

    if (refait.propositions >= p.propositionsAvantAlerte) return abandonner(course, refait.numero, "propositions");
    if (refait.depuisMin !== null && refait.depuisMin >= p.delaiAvantChoixClientMin) return abandonner(course, refait.numero, "delai");

    const donnees = await base.candidats(course, maintenant0);
    if (!donnees.ok || !donnees.course) return { statut: "terminee" };
    const c = donnees.course;
    const classement = classerCandidats(donnees.candidats, c, p, argent, heureLocale(maintenant0 ?? new Date()));
    if (classement.classes.length === 0) return { statut: "attente", raison: "aucun_candidat" };

    for (const cand of classement.classes) {
      const infos: InfosProposition = {
        depart: c.zoneDepart,
        arrivee: c.zoneArrivee,
        approche: cand.distanceKm.toFixed(1),
        distance: c.distanceKm.toFixed(1),
        gain: gain(c.prix, cand),
        especes: c.especes,
      };
      const r = await bot.proposerCourse(course, cand.id, infos, { exclusif: true });
      if (!r.ok) {
        if (r.code === "deja_proposee") continue;
        return { statut: "attente", raison: r.code === "course_non_ouverte" ? "course_deja_prise" : "proposition_ouverte" };
      }
      if (r.envoi.statut === "envoye") {
        await base.lierMessage(r.propositionId, r.envoi.messageId);
        return { statut: "proposee", livreur: cand.id, rayonKm: classement.rayonKm!, rang: cand.rang, propositionId: r.propositionId, secoursPrevu: r.envoi.secoursPrevu };
      }
      // Aucun canal n'a pu joindre ce livreur : on ferme tout de suite et on essaie le suivant.
      await base.expirer(r.propositionId, maintenant0, true);
    }
    return { statut: "attente", raison: "aucun_candidat" };
  }

  async function abandonner(course: string, numero: string, raison: "propositions" | "delai"): Promise<IssueAvancement> {
    const r = await base.sansLivreur(course, raison);
    if (!r.ok) return { statut: "terminee" };
    await o.alerter(
      raison === "propositions"
        ? `La course ${numero} n'a trouvé aucun livreur après ${p.propositionsAvantAlerte} propositions. Le client doit choisir.`
        : `La course ${numero} cherche un livreur depuis ${p.delaiAvantChoixClientMin} minutes. Le client doit choisir.`,
    );
    return { statut: "sans_livreur", raison };
  }

  /** Passe sur toutes les courses en recherche. Une erreur sur une course n'empêche pas les autres. */
  async function tick(): Promise<{ course: string; issue: IssueAvancement | { statut: "erreur"; message: string } }[]> {
    const sortie = [];
    for (const course of await base.coursesEnRecherche()) {
      try {
        sortie.push({ course, issue: await avancer(course) });
      } catch (e) {
        sortie.push({ course, issue: { statut: "erreur" as const, message: e instanceof Error ? e.message : String(e) } });
      }
    }
    return sortie;
  }

  /** À l'acceptation : fixe l'heure estimée de livraison (section 7.4), qui servira à mesurer la ponctualité. */
  async function fixerHeureEstimee(course: string, livreur: string): Promise<Date | null> {
    const mesures = await base.tempsDonnees(course, livreur);
    if (!mesures) return null;
    const heure = heureEstimee(maintenant() ?? new Date(), tempsEstimeMin(mesures, p));
    await base.fixerHeureEstimee(course, heure);
    return heure;
  }

  /** Après une livraison : recalcule le score et le niveau du livreur (sections 7.2 et 7.3). */
  async function recalculerLivreur(livreur: string) {
    const s = await base.statistiques(livreur);
    if (!s) return null;
    const score = calculerScore(s, p);
    const statut = niveauApres(s.statut, s.nbLivreesTotal, score, p);
    const r = await base.appliquerNiveau(livreur, score, statut);
    return r.ok ? { score, statut, avant: s.statut } : null;
  }

  return { avancer, tick, fixerHeureEstimee, recalculerLivreur };
}

export type Attribution = ReturnType<typeof creerAttribution>;
