import "server-only";
import type { Attribution, BotClient, ServicePaiement } from "@yamba/coeur";
import { memeSecret } from "./secret";

export interface ReponseTick {
  status: number;
  corps: string;
}

/**
 * Passage de l'attribution sur toutes les courses en recherche, puis des tâches du parcours client (choix quand aucun
 * livreur n'accepte, « Me prévenir »). Appelé toutes les quelques secondes par un planificateur (pg_cron, ou n'importe
 * quel service qui sait faire un appel HTTP). Sans le bon secret : 401.
 * Le résultat ne contient que des compteurs : jamais de nom ni de numéro.
 */
export async function executerTick(opts: {
  secretAttendu: string;
  secretRecu: string | null;
  attribution: Attribution;
  client?: Pick<BotClient, "tick" | "verifierBudgetIA">;
  /** Revérification des paiements en attente (filet de sécurité de la notification) et expiration à 15 minutes. */
  paiement?: Pick<ServicePaiement, "tick"> | null;
  /** Vérifier aussi le coût de l'IA (à demander une fois par heure, pas à chaque passage). */
  budget?: boolean;
  journaliser?: (message: string) => void;
}): Promise<ReponseTick> {
  if (!memeSecret(opts.secretRecu, opts.secretAttendu)) return { status: 401, corps: "interdit" };
  const journal = opts.journaliser ?? ((m: string) => console.error(m));
  const sortie = await opts.attribution.tick();
  const compte: Record<string, number> = {};
  for (const s of sortie) {
    compte[s.issue.statut] = (compte[s.issue.statut] ?? 0) + 1;
    if (s.issue.statut === "erreur") journal(`Attribution : course ${s.course} : ${s.issue.message}`);
  }
  const corps: Record<string, unknown> = { courses: sortie.length, ...compte };
  if (opts.client) {
    try {
      corps.client = await opts.client.tick();
      if (opts.budget) corps.budget_ia = (await opts.client.verifierBudgetIA()).alerte ? "alerte" : "ok";
    } catch (e) {
      journal(`Tâches client : ${e instanceof Error ? e.message : String(e)}`);
      corps.client = "erreur";
    }
  }
  if (opts.paiement) {
    try {
      corps.paiement = await opts.paiement.tick();
    } catch (e) {
      journal(`Paiements : ${e instanceof Error ? e.message : String(e)}`);
      corps.paiement = "erreur";
    }
  }
  return { status: 200, corps: JSON.stringify(corps) };
}
