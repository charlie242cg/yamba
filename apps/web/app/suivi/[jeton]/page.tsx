import "server-only";
import type { Metadata } from "next";
import { LIBELLES_SUIVI, lireSuivi } from "@/lib/suivi";

export const dynamic = "force-dynamic";
// La page de suivi ne doit jamais être indexée : le lien est privé.
export const metadata: Metadata = { title: "Suivi de livraison · Yamba", robots: { index: false, follow: false } };

const heure = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Brazzaville", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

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

  const carte = s.position ? `https://www.openstreetmap.org/?mlat=${s.position.lat}&mlon=${s.position.lon}#map=16/${s.position.lat}/${s.position.lon}` : null;
  return (
    <main style={{ maxWidth: 480, margin: "0 auto", padding: 24 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/yamba-logo-violet.svg" alt="Yamba" width={120} />
      <h1 style={{ fontSize: 22, marginBottom: 4 }}>Course {s.numero}</h1>
      <p style={{ fontSize: 18, color: "#6A2CF5", fontWeight: 600, marginTop: 0 }}>{LIBELLES_SUIVI[s.statut ?? ""] ?? s.statut}</p>
      {s.zone_depart && s.zone_arrivee ? (
        <p>
          {s.zone_depart} → {s.zone_arrivee}
        </p>
      ) : null}
      {s.heure_estimee ? <p>Arrivée estimée vers {heure(s.heure_estimee)}</p> : null}
      {s.livreur ? (
        <p>
          Livreur : {s.livreur.prenom}
          {s.livreur.note !== null ? ` (${s.livreur.note} ★)` : ""}
        </p>
      ) : null}
      {s.position ? (
        <p>
          {s.position.ancienne ? `Dernière position il y a ${Math.round(s.position.age_min)} min. ` : "Position en direct. "}
          {carte ? (
            <a href={carte} rel="noopener noreferrer" target="_blank">
              Voir sur la carte
            </a>
          ) : null}
        </p>
      ) : null}
      {s.etapes && s.etapes.length > 0 ? (
        <ol style={{ paddingLeft: 20 }}>
          {s.etapes.map((e) => (
            <li key={`${e.statut}-${e.le}`}>
              {heure(e.le)} · {LIBELLES_SUIVI[e.statut] ?? e.statut}
            </li>
          ))}
        </ol>
      ) : null}
    </main>
  );
}
