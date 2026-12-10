import type { Resultat, Rpc } from "../bot-livreur/base";
import type { Candidat, CourseACouvrir } from "./classement";
import type { MesuresTemps } from "./temps";
import type { StatsLivreur } from "./score";
import type { StatutLivreur } from "../argent/commission";

export interface DonneesCandidats {
  ok: boolean;
  code?: string;
  course?: CourseACouvrir & { statut: string; prix: number; distanceKm: number; zoneDepart: string; zoneArrivee: string };
  candidats: Candidat[];
}

export interface EtatRecherche {
  ok: boolean;
  statut: string;
  numero: string;
  /** Propositions réellement parties (celles fermées sans avoir pu partir ne comptent pas). */
  propositions: number;
  /** Minutes écoulées depuis l'entrée en recherche. */
  depuisMin: number | null;
  ouverte: { id: string; livreurId: string; messageId: string | null; ageS: number } | null;
}

/** Tout ce que l'attribution demande à la base, une méthode par fonction SQL. */
export interface BaseAttribution {
  candidats(course: string, maintenant?: Date): Promise<DonneesCandidats>;
  etat(course: string, maintenant?: Date): Promise<EtatRecherche>;
  expirer(proposition: string, maintenant?: Date, forcer?: boolean): Promise<Resultat>;
  lierMessage(proposition: string, message: string): Promise<void>;
  sansLivreur(course: string, raison: string): Promise<Resultat>;
  coursesEnRecherche(): Promise<string[]>;
  tempsDonnees(course: string, livreur: string): Promise<MesuresTemps | null>;
  fixerHeureEstimee(course: string, heure: Date): Promise<void>;
  statistiques(livreur: string): Promise<(StatsLivreur & { statut: StatutLivreur }) | null>;
  appliquerNiveau(livreur: string, score: number, statut: StatutLivreur): Promise<Resultat>;
}

const date = (d?: Date) => (d ? d.toISOString() : null);

export function baseAttributionDepuisRpc(rpc: Rpc): BaseAttribution {
  const r = async (f: string, args: Record<string, unknown>) => (await rpc(f, args)) as any;
  return {
    async candidats(course, maintenant) {
      const j = await r("attribution_candidats", { p_course: course, p_maintenant: date(maintenant) });
      if (!j.ok) return { ok: false, code: j.code, candidats: [] };
      return {
        ok: true,
        course: {
          statut: j.course.statut,
          vehicule: j.course.vehicule,
          prix: Number(j.course.prix),
          distanceKm: Number(j.course.distance_km),
          zoneDepart: j.course.zone_depart ?? "départ",
          zoneArrivee: j.course.zone_arrivee ?? "arrivée",
          especes: Number(j.course.especes),
          valeurDeclaree: j.course.valeur_declaree === null ? null : Number(j.course.valeur_declaree),
        },
        candidats: (j.candidats as any[]).map(
          (c): Candidat => ({
            id: c.id,
            statut: c.statut,
            disponibilite: c.disponibilite,
            vehicule: c.vehicule,
            score: Number(c.score),
            solde: Number(c.solde),
            nbCourses: Number(c.nb_courses),
            joursDepuisActivation: Number(c.jours_activation),
            distanceKm: Number(c.distance_km),
            agePositionMin: Number(c.age_position_min),
          }),
        ),
      };
    },
    async etat(course, maintenant) {
      const j = await r("attribution_etat", { p_course: course, p_maintenant: date(maintenant) });
      if (!j.ok) return { ok: false, statut: "inconnue", numero: "", propositions: 0, depuisMin: null, ouverte: null };
      return {
        ok: true,
        statut: j.statut,
        numero: j.numero,
        propositions: Number(j.propositions),
        depuisMin: j.depuis_min === null ? null : Number(j.depuis_min),
        ouverte: j.ouverte
          ? { id: j.ouverte.id, livreurId: j.ouverte.livreur_id, messageId: j.ouverte.message_id ?? null, ageS: Number(j.ouverte.age_s) }
          : null,
      };
    },
    expirer: (p, maintenant, forcer) => r("proposition_expirer", { p_proposition: p, p_maintenant: date(maintenant), p_forcer: forcer ?? false }),
    async lierMessage(p, m) {
      await r("proposition_lier_message", { p_proposition: p, p_message: m });
    },
    sansLivreur: (course, raison) => r("course_marquer_sans_livreur", { p_course: course, p_raison: raison }),
    async coursesEnRecherche() {
      return ((await r("attribution_courses_en_recherche", {})) as string[]) ?? [];
    },
    async tempsDonnees(course, livreur) {
      const j = await r("temps_donnees", { p_course: course, p_livreur: livreur });
      if (!j.ok) return null;
      return {
        approcheKm: j.approche_km === null ? null : Number(j.approche_km),
        distanceKm: Number(j.distance_km),
        trajetNb: Number(j.trajet_nb),
        trajetMedianeMin: j.trajet_mediane_min === null ? null : Number(j.trajet_mediane_min),
      };
    },
    async fixerHeureEstimee(course, heure) {
      await r("course_fixer_heure_estimee", { p_course: course, p_heure: heure.toISOString() });
    },
    async statistiques(livreur) {
      const j = await r("livreur_statistiques", { p_livreur: livreur });
      if (!j || !j.statut) return null;
      return {
        statut: j.statut,
        nbLivreesTotal: Number(j.nb_livrees_total),
        noteMoyenne: j.note_moyenne === null ? null : Number(j.note_moyenne),
        ponctuelles: Number(j.ponctuelles),
        ponctualiteTotal: Number(j.ponctualite_total),
        propositions: Number(j.propositions),
        acceptees: Number(j.acceptees),
        abandons: Number(j.abandons),
        incidentsGraves: Number(j.incidents_graves),
      };
    },
    appliquerNiveau: (livreur, score, statut) => r("livreur_appliquer_niveau", { p_livreur: livreur, p_score: score, p_statut: statut }),
  };
}
