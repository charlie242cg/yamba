import "server-only";
import type { Metadata } from "next";
import { lireSuivi } from "@/lib/suivi";
import { SuiviEnDirect } from "./SuiviEnDirect";

export const dynamic = "force-dynamic";
// La page de suivi ne doit jamais être indexée : le lien est privé.
export const metadata: Metadata = { title: "Suivi de livraison · Yamba", robots: { index: false, follow: false } };

export default async function PageSuivi({ params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  const s = await lireSuivi(jeton);

  if (!s.ok) {
    return (
      <main style={{ maxWidth: 480, margin: "0 auto", padding: 24 }}>
        <h1>Course introuvable</h1>
        <p>Ce lien n'est pas valable. Vérifiez le message reçu.</p>
      </main>
    );
  }

  return <SuiviEnDirect jeton={jeton} initial={s} />;
}
