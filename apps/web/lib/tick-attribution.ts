import "server-only";
import type { Attribution } from "@yamba/coeur";
import { memeSecret } from "./secret";

export interface ReponseTick {
  status: number;
  corps: string;
}

/**
 * Passage de l'attribution sur toutes les courses en recherche. Appelé toutes les quelques secondes par un
 * planificateur (pg_cron, ou n'importe quel service qui sait faire un appel HTTP). Sans le bon secret : 401.
 * Le résultat ne contient que des compteurs : jamais de nom ni de numéro.
 */
export async function executerTick(opts: {
  secretAttendu: string;
  secretRecu: string | null;
  attribution: Attribution;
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
  return { status: 200, corps: JSON.stringify({ courses: sortie.length, ...compte }) };
}
