import "server-only";
import type { ServiceAdministration } from "@yamba/coeur";
import { memeSecret } from "./secret";

export const TACHES = ["suivi", "veille", "soir", "purge"] as const;
export type Tache = (typeof TACHES)[number];

export interface ReponseTache {
  status: number;
  corps: string;
}

/**
 * Tâches de l'administration lancées par un planificateur (heure de Brazzaville) :
 *  - suivi : chaque minute, inscrit les livraisons dans le grand livre et contrôle la santé ;
 *  - veille : 20 h, liste à payer pour l'administrateur et message « Versement prévu » aux livreurs ;
 *  - soir : 23 h, règlement, réconciliation et rapport du jour ;
 *  - purge : la nuit, efface les positions et messages trop anciens.
 * Sans le bon secret : 401, avant tout travail. La réponse ne contient que des compteurs : jamais de nom ni de numéro.
 */
export async function executerTachePlanifiee(opts: {
  secretAttendu: string;
  secretRecu: string | null;
  tache: string | null;
  administration: Pick<ServiceAdministration, Tache>;
  jour?: string;
  journaliser?: (message: string) => void;
}): Promise<ReponseTache> {
  if (!memeSecret(opts.secretRecu, opts.secretAttendu)) return { status: 401, corps: "interdit" };
  const t = TACHES.find((x) => x === opts.tache);
  if (!t) return { status: 400, corps: JSON.stringify({ erreur: "tache inconnue", taches: TACHES }) };
  const journal = opts.journaliser ?? ((m: string) => console.error(m));
  try {
    const a = opts.administration;
    let corps: Record<string, unknown>;
    if (t === "suivi") {
      const r = await a.suivi();
      corps = { comptabilisees: r.comptabilisees.filter((c) => c.ok).length, en_erreur: r.comptabilisees.filter((c) => !c.ok).length, sante_ok: r.sante.ok, nouvelles_alertes: r.nouvellesAlertes };
    } else if (t === "veille") {
      corps = { ...(await a.veille()) };
    } else if (t === "soir") {
      const r = await a.soir(opts.jour);
      corps = {
        versements: r.reglement.versementsCrees.length,
        total_a_verser: r.reglement.totalAVerser,
        a_regulariser: r.reglement.aRegulariser.length,
        ecarts: r.reconciliation.ecarts.length,
      };
    } else {
      corps = { ...(await a.purge()) };
    }
    return { status: 200, corps: JSON.stringify({ tache: t, ...corps }) };
  } catch (e) {
    journal(`Tâche ${t} : ${e instanceof Error ? e.message : String(e)}`);
    return { status: 500, corps: JSON.stringify({ tache: t, erreur: "echec" }) };
  }
}
