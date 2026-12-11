"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import { LIBELLES_SUIVI, STATUTS_FINAUX, type PageSuivi } from "@/lib/suivi-types";

const heure = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Brazzaville", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

const ACTUALISATION_MS = 10_000;
/** Centre de Brazzaville, tant que le livreur n'a partagé aucune position. */
const CENTRE_PAR_DEFAUT: [number, number] = [-4.2634, 15.2429];

/** Carte : un point violet pour le livreur, qui se déplace sans recharger la page. */
function Carte({ position }: { position: NonNullable<PageSuivi["position"]> | null }) {
  const conteneur = useRef<HTMLDivElement | null>(null);
  const carte = useRef<import("leaflet").Map | null>(null);
  const point = useRef<import("leaflet").Marker | null>(null);
  const derniere = useRef(position);
  derniere.current = position;

  useEffect(() => {
    let annule = false;
    void import("leaflet").then((L) => {
      if (annule || !conteneur.current || carte.current) return;
      const p = derniere.current;
      const m = L.map(conteneur.current, { zoomControl: true, attributionControl: true }).setView(p ? [p.lat, p.lon] : CENTRE_PAR_DEFAUT, p ? 16 : 12);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
      }).addTo(m);
      carte.current = m;
      if (p) point.current = L.marker([p.lat, p.lon], { icon: iconeLivreur(L), keyboard: false }).addTo(m);
    });
    return () => {
      annule = true;
      carte.current?.remove();
      carte.current = null;
      point.current = null;
    };
  }, []);

  useEffect(() => {
    if (!carte.current || !position) return;
    void import("leaflet").then((L) => {
      const m = carte.current;
      if (!m) return;
      const lieu: [number, number] = [position.lat, position.lon];
      if (point.current) point.current.setLatLng(lieu);
      else point.current = L.marker(lieu, { icon: iconeLivreur(L), keyboard: false }).addTo(m);
      m.panTo(lieu, { animate: true });
    });
  }, [position]);

  return <div ref={conteneur} role="img" aria-label="Carte de la position du livreur" style={{ height: 280, borderRadius: 12, overflow: "hidden", margin: "16px 0", background: "#EEE8FB" }} />;
}

function iconeLivreur(L: typeof import("leaflet")) {
  return L.divIcon({
    className: "",
    html: '<div style="width:22px;height:22px;border-radius:50%;background:#6A2CF5;border:4px solid #fff;box-shadow:0 0 0 2px #6A2CF5,0 2px 8px rgba(0,0,0,.35)"></div>',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

export function SuiviEnDirect({ jeton, initial }: { jeton: string; initial: PageSuivi }) {
  const [s, setS] = useState<PageSuivi>(initial);
  const [hors, setHors] = useState(false);
  const final = STATUTS_FINAUX.includes(s.statut ?? "");

  useEffect(() => {
    if (final) return;
    let arret = false;
    const actualiser = async () => {
      // Onglet caché : on ne consomme ni le forfait du client ni notre serveur.
      if (document.visibilityState === "hidden") return;
      try {
        const r = await fetch(`/api/suivi/${jeton}`, { cache: "no-store" });
        if (!r.ok) throw new Error(String(r.status));
        const suivant = (await r.json()) as PageSuivi;
        if (!arret && suivant.ok) {
          setS(suivant);
          setHors(false);
        }
      } catch {
        if (!arret) setHors(true);
      }
    };
    const minuteur = setInterval(() => void actualiser(), ACTUALISATION_MS);
    const reveil = () => document.visibilityState === "visible" && void actualiser();
    document.addEventListener("visibilitychange", reveil);
    return () => {
      arret = true;
      clearInterval(minuteur);
      document.removeEventListener("visibilitychange", reveil);
    };
  }, [jeton, final]);

  const enRoute = ["acceptee", "au_depart", "recuperee", "a_destination"].includes(s.statut ?? "");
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
      {s.heure_estimee && !final ? <p>Arrivée estimée vers {heure(s.heure_estimee)}</p> : null}
      {s.livreur ? (
        <p>
          Livreur : {s.livreur.prenom}
          {s.livreur.note !== null ? ` (${s.livreur.note} ★)` : ""}
        </p>
      ) : null}

      {enRoute ? (
        <>
          <Carte position={s.position ?? null} />
          <p style={{ fontSize: 14, color: "#555", marginTop: 0 }}>
            {s.position
              ? s.position.ancienne
                ? `Dernière position connue il y a ${Math.round(s.position.age_min)} min.`
                : "Position en direct, mise à jour toutes les 10 secondes."
              : "La position du livreur apparaîtra dès qu'il la partagera."}
            {hors ? " Connexion perdue : nouvel essai en cours." : ""}
          </p>
        </>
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
