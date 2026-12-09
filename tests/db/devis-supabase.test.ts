import { createClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it } from "vitest";
import { creerDevis } from "../../packages/coeur/src";
import { heureBrazza } from "../../packages/coeur/src/fixtures";

// Vérifie l'accès aux données tel que le site l'utilisera : API Supabase + clé de service.
// Activé seulement si les clés locales sont fournies (voir README) ; aucune clé n'est dans le dépôt.
const URL_API = process.env.SUPABASE_URL;
const CLE_SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const actif = Boolean(URL_API && CLE_SERVICE);

const POTO_POTO = { lat: -4.2729, lon: 15.2776 };
const BACONGO = { lat: -4.2943, lon: 15.2613 };
const KINSHASA = { lat: -4.325, lon: 15.322 };

describe.skipIf(!actif)("accès Supabase (API HTTP, clé de service)", () => {
  const crees: string[] = [];
  const sb = actif ? createClient(URL_API!, CLE_SERVICE!, { auth: { persistSession: false } }) : null!;

  afterAll(async () => {
    if (crees.length) await sb.from("devis").delete().in("id", crees); // nettoie les devis d'essai
  });

  async function acces() {
    // Import tardif : le module lit les variables d'environnement au premier appel.
    const { accesDevisSupabase } = await import("../../apps/web/lib/acces-devis-supabase");
    return accesDevisSupabase();
  }

  it("lit les paramètres, trouve la zone, enregistre le devis", async () => {
    const r = await creerDevis(await acces(), { depart: POTO_POTO, arrivee: BACONGO, horodatage: heureBrazza(15) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    crees.push(r.devis.id);

    const { data, error } = await sb.from("devis").select("*").eq("id", r.devis.id).single();
    expect(error).toBeNull();
    expect(data?.ville).toBe("brazzaville");
    expect(Number(data?.prix)).toBe(r.devis.prix);
    expect(data?.detail.zones).toEqual({ depart: "Poto-Poto", arrivee: "Bacongo" });
    expect(data?.parametres_version).toBeTruthy();
  });

  it("refuse hors des zones couvertes", async () => {
    const r = await creerDevis(await acces(), { depart: POTO_POTO, arrivee: KINSHASA });
    expect(r).toMatchObject({ ok: false, raison: "hors_zone" });
  });

  it("relit les paramètres d'une ancienne version", async () => {
    const a = await acces();
    const actuels = await a.lireParametres();
    const anciens = await a.lireParametres("1");
    expect(Number(actuels.version)).toBeGreaterThanOrEqual(1);
    expect(anciens.version).toBe("1");
    expect(Object.keys(anciens.valeurs).length).toBeGreaterThan(0);
  });
});
