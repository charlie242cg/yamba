import type { Rpc } from "../bot-livreur/base";
import type { Ecriture } from "../argent/types";

export type ResultatPaiement = { ok: boolean; code?: string; [cle: string]: any };

export interface PaiementLu {
  inconnu?: boolean;
  id: string;
  course: string;
  statut: "en_attente" | "confirme" | "echoue" | "expire";
  montant: number;
  payeur_tel: string;
  operateur: "mtn" | "airtel" | null;
  reference: string | null;
  charge: string | null;
  course_statut: string;
}

export interface InfoNotification {
  inconnu?: boolean;
  course: string;
  numero: string;
  client: string;
  jeton: string;
  prix: number;
  payeur_tel: string;
  statut_course: string;
}

export interface LigneVersement {
  id: string;
  type: "versement" | "remboursement";
  beneficiaire: string;
  nom?: string | null;
  numero: string;
  montant: number;
  creneau?: string | null;
  motif?: string;
}

export interface ListeVersements {
  a_payer: LigneVersement[];
  /** Lignes qu'on ne peut pas payer d'ici : numéro différent de celui enregistré, ou versements gelés. */
  a_verifier: LigneVersement[];
  total: number;
}

/** Tout ce que le paiement demande à la base : une méthode par fonction SQL, aucune écriture directe. */
export interface BasePaiement {
  creer(course: string, payeurTel: string, operateur: "mtn" | "airtel"): Promise<ResultatPaiement>;
  lierReference(paiement: string, reference: string): Promise<ResultatPaiement>;
  lire(q: { id: string } | { reference: string }): Promise<PaiementLu | null>;
  confirmer(paiement: string, charge?: string, montantYabetoo?: number): Promise<ResultatPaiement>;
  echouer(paiement: string): Promise<ResultatPaiement>;
  expirer(paiement: string): Promise<ResultatPaiement>;
  enAttente(maintenant?: Date): Promise<Array<{ id: string; course: string; reference: string | null; a_verifier: boolean; expire: boolean }>>;
  notificationInfo(paiement: string): Promise<InfoNotification | null>;
  versementsAPayer(jusqua?: Date): Promise<ListeVersements>;
  marquerVersementPaye(d: { versement: string; reference: string; admin: string; ecritures: Ecriture[] }): Promise<ResultatPaiement>;
  versementLire(versement: string): Promise<{ id: string; type: "versement" | "remboursement"; beneficiaire: string; montant: number; statut: string; compte: string } | null>;
  admins(): Promise<string[]>;
}

export function basePaiementDepuisRpc(rpc: Rpc): BasePaiement {
  const r = async (f: string, args: Record<string, unknown>) => (await rpc(f, args)) as any;
  return {
    creer: (course, tel, op) => r("paiement_creer", { p_course: course, p_payeur_tel: tel, p_operateur: op }),
    lierReference: (p, ref) => r("paiement_lier_reference", { p_paiement: p, p_reference: ref }),
    async lire(q) {
      const x = await r("paiement_lire", "id" in q ? { p_id: q.id } : { p_reference: q.reference });
      return x?.inconnu ? null : (x as PaiementLu);
    },
    confirmer: (p, charge, montant) =>
      r("paiement_confirmer", { p_paiement: p, p_charge: charge ?? null, p_montant_yabetoo: montant ?? null }),
    echouer: (p) => r("paiement_echouer", { p_paiement: p }),
    expirer: (p) => r("paiement_expirer", { p_paiement: p }),
    enAttente: async (maintenant) => (await r("paiements_en_attente", { p_maintenant: maintenant?.toISOString() ?? null })) ?? [],
    async notificationInfo(p) {
      const x = await r("paiement_notification_info", { p_paiement: p });
      return x?.inconnu ? null : (x as InfoNotification);
    },
    versementsAPayer: (jusqua) => r("versements_a_payer", { p_jusqua: jusqua?.toISOString() ?? null }),
    marquerVersementPaye: (d) =>
      r("versement_marquer_paye", {
        p_versement: d.versement,
        p_reference: d.reference,
        p_admin: d.admin,
        p_ecritures: d.ecritures.map((e) => ({
          compte: e.compte,
          montant: e.montant,
          type: e.type,
          cle_unique: e.cleUnique,
          ...(e.courseId ? { course_id: e.courseId } : {}),
          ...(e.paiementId ? { paiement_id: e.paiementId } : {}),
        })),
      }),
    async versementLire(v) {
      const x = await r("versement_lire", { p_versement: v });
      return x?.inconnu ? null : x;
    },
    async admins() {
      return ((await r("bot_admins", {})) as string[] | null) ?? [];
    },
  };
}
