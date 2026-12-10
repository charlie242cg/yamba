import type { Rpc } from "../bot-livreur/base";
import type { Ecriture } from "../argent/types";
import type { AccesReglement, LigneReglement } from "../argent/reglement";

export type ResultatAdmin = { ok: boolean; code?: string; [cle: string]: any };

export interface InfoCompta {
  ok: boolean;
  code?: string;
  course_id: string;
  livreur_id: string;
  statut_livreur: "en_attente" | "nouveau" | "confirme" | "premium" | "surveillance" | "suspendu" | "exclu";
  jours_activation: number;
  nb_courses: number;
  parrain_id: string | null;
  prix: number;
  promo: number;
  prix_affiche: number;
  mode_course: "en_ligne" | "especes";
  expediteur_id: string;
  mode_article: "aucun" | "prepaye" | "direct_commercant" | "especes";
  montant_article: number;
  /** Total des paiements confirmés de cette course. */
  paye_en_ligne: number;
  commercant_id: string | null;
}

export interface Reconciliation {
  jour: string;
  livrees: number;
  comptabilisees: number;
  ecarts: Array<{ type: string; [cle: string]: unknown }>;
  sans_ecart: boolean;
}

export interface RapportJour {
  jour: string;
  courses_creees: number;
  courses_livrees: number;
  courses_annulees: number;
  courses_sans_livreur: number;
  chiffre_affaires: number;
  encaisse_en_ligne: number;
  commission: number;
  especes_chez_livreurs: number;
  a_verser_livreurs: number;
  remboursements_a_payer: number;
  tickets_ouverts: number;
  alertes_ouvertes: number;
  livreurs_actifs: number;
  livreurs_en_ligne: number;
}

export interface Sante {
  ok: boolean;
  problemes: Array<{ code: string; nombre: number }>;
}

export interface AlerteOuverte {
  id: string;
  gravite: 1 | 2 | 3;
  type: string;
  message: string;
}

/** Tout ce que l'administration demande à la base : une méthode par fonction SQL. */
export interface BaseAdministration {
  courseInfo(course: string): Promise<InfoCompta | null>;
  coursesAComptabiliser(limite?: number): Promise<string[]>;
  poster(ecritures: readonly Ecriture[]): Promise<number>;
  accesReglement(): AccesReglement;
  reconciliation(jour?: string): Promise<Reconciliation>;
  rapportJour(jour?: string): Promise<RapportJour>;
  sante(maintenant?: Date): Promise<Sante>;
  alerteCreer(a: { gravite: 1 | 2 | 3; type: string; message: string; detail?: Record<string, unknown>; cle: string }): Promise<boolean>;
  alertesOuvertes(limite?: number): Promise<AlerteOuverte[]>;
  alerteTraiter(alerte: string, admin: string): Promise<boolean>;
  purger(maintenant?: Date): Promise<{ positions: number; messages: number }>;
  admins(): Promise<string[]>;
}

export function baseAdministrationDepuisRpc(rpc: Rpc): BaseAdministration {
  const r = async (f: string, args: Record<string, unknown> = {}) => (await rpc(f, args)) as any;
  return {
    async courseInfo(course) {
      const x = await r("compta_course_info", { p_course: course });
      return x?.ok ? (x as InfoCompta) : null;
    },
    async coursesAComptabiliser(limite = 100) {
      return ((await r("courses_a_comptabiliser", { p_limite: limite })) as string[] | null) ?? [];
    },
    async poster(ecritures) {
      return (await r("poster_ecritures", {
        p_ecritures: ecritures.map((e) => ({
          compte: e.compte,
          montant: e.montant,
          type: e.type,
          cle_unique: e.cleUnique,
          ...(e.courseId ? { course_id: e.courseId } : {}),
          ...(e.paiementId ? { paiement_id: e.paiementId } : {}),
        })),
      })) as number;
    },
    accesReglement(): AccesReglement {
      return {
        async lignes(): Promise<LigneReglement[]> {
          const x = ((await r("reglement_lignes")) as any[] | null) ?? [];
          return x.map((l) => ({ livreurId: l.livreur_id, solde: Number(l.solde), enAttente: Number(l.en_attente), momo: l.momo }));
        },
        async creerVersement(v) {
          return Boolean(
            await r("reglement_creer_versement", {
              p_livreur: v.livreurId,
              p_numero: v.numero,
              p_montant: v.montant,
              p_creneau: v.creneau.toISOString(),
              p_cle: v.cleUnique,
            }),
          );
        },
      };
    },
    reconciliation: (jour) => r("reconciliation", jour ? { p_jour: jour } : {}),
    rapportJour: (jour) => r("rapport_jour", jour ? { p_jour: jour } : {}),
    sante: (maintenant) => r("sante", maintenant ? { p_maintenant: maintenant.toISOString() } : {}),
    async alerteCreer(a) {
      return Boolean(
        await r("alerte_creer", { p_gravite: a.gravite, p_type: a.type, p_message: a.message, p_detail: a.detail ?? {}, p_cle: a.cle }),
      );
    },
    async alertesOuvertes(limite = 20) {
      return ((await r("alertes_ouvertes", { p_limite: limite })) as AlerteOuverte[] | null) ?? [];
    },
    async alerteTraiter(alerte, admin) {
      return Boolean(await r("alerte_traiter", { p_alerte: alerte, p_admin: admin }));
    },
    async purger(maintenant) {
      return r("purger_donnees", maintenant ? { p_maintenant: maintenant.toISOString() } : {});
    },
    async admins() {
      return ((await r("bot_admins")) as string[] | null) ?? [];
    },
  };
}
