import "server-only";
import { lireSuivi } from "@/lib/suivi";

export const dynamic = "force-dynamic";

/**
 * État de la course pour la carte en direct (interrogé toutes les ~10 secondes par la page de suivi).
 * Le jeton privé tient lieu d'accès : un jeton mal formé est refusé sans toucher à la base, et la réponse ne contient
 * ni numéro de téléphone ni adresse précise (voir `suivi_course`).
 */
export async function GET(_requete: Request, { params }: { params: Promise<{ jeton: string }> }): Promise<Response> {
  const { jeton } = await params;
  const s = await lireSuivi(jeton);
  return Response.json(s, { status: s.ok ? 200 : 404, headers: { "cache-control": "no-store" } });
}
