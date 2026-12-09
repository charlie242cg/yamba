import { describe, expect, it } from "vitest";
import { calculerPrix, creerDevis, lireParametresPrix } from "../../packages/coeur/src";
import { heureBrazza } from "../../packages/coeur/src/fixtures";
import { accesPg } from "./acces-pg";
import { commeRole, commeRoleEnErreur, dansTransaction } from "./aide";

// Points à l'intérieur des arrondissements (calculés par PostGIS : point sur la surface de chaque zone).
const POTO_POTO = { lat: -4.2729, lon: 15.2776 };
const BACONGO = { lat: -4.2943, lon: 15.2613 };
const OUENZE = { lat: -4.2439, lon: 15.2863 };
const TIE_TIE = { lat: -4.791, lon: 11.925 }; // Pointe-Noire
const LUMUMBA = { lat: -4.8086, lon: 11.8666 }; // Pointe-Noire
const KINSHASA = { lat: -4.325, lon: 15.322 }; // autre rive du fleuve : hors zones

const NOMS_BRAZZAVILLE = ["Bacongo", "Djiri", "Madibou", "Makélékélé", "Mfilou", "Moungali", "Ouenze", "Poto-Poto", "Talangaï"];
const NOMS_POINTE_NOIRE = ["Loandjili", "Lumumba", "Mongo-Mpoukou", "Mvou-Mvou", "Ngoyo", "Tié-Tié"];

describe("zones des deux villes", () => {
  it("contiennent les 9 arrondissements de Brazzaville et les 6 de Pointe-Noire", async () => {
    await dansTransaction(async (c) => {
      const r = await c.query("select ville::text, nom from public.zones order by ville, nom");
      const parVille = (v: string) => r.rows.filter((x) => x.ville === v).map((x) => x.nom as string);
      expect(parVille("brazzaville")).toEqual([...NOMS_BRAZZAVILLE].sort((a, b) => a.localeCompare(b)));
      expect(parVille("pointe_noire")).toEqual([...NOMS_POINTE_NOIRE].sort((a, b) => a.localeCompare(b)));
    });
  });

  it("ont des contours valides, dans la bonne ville", async () => {
    await dansTransaction(async (c) => {
      const r = await c.query(
        `select nom, ville::text,
                st_isvalid(polygone::geometry) as valide,
                st_x(st_centroid(polygone::geometry)) as lon, st_y(st_centroid(polygone::geometry)) as lat
         from public.zones`,
      );
      for (const z of r.rows) {
        expect(z.valide, z.nom).toBe(true);
        if (z.ville === "brazzaville") {
          expect(z.lat, z.nom).toBeGreaterThan(-4.5);
          expect(z.lat, z.nom).toBeLessThan(-4.1);
          expect(z.lon, z.nom).toBeGreaterThan(15.1);
        } else {
          expect(z.lat, z.nom).toBeGreaterThan(-4.95);
          expect(z.lat, z.nom).toBeLessThan(-4.65);
          expect(z.lon, z.nom).toBeLessThan(12.1);
        }
      }
    });
  });

  it("le point intérieur de chaque zone retombe dans sa propre ville", async () => {
    await dansTransaction(async (c) => {
      const r = await c.query(
        `select z.nom, z.ville::text as attendue, t.ville::text as trouvee
         from public.zones z
         cross join lateral public.zone_du_point(
           st_x(st_pointonsurface(z.polygone::geometry)), st_y(st_pointonsurface(z.polygone::geometry))) t`,
      );
      expect(r.rows).toHaveLength(15);
      for (const l of r.rows) expect(l.trouvee, l.nom).toBe(l.attendue);
    });
  });

  it("trouve la zone d'un point, et rien hors des zones (autre rive, mer)", async () => {
    await dansTransaction(async (c) => {
      const acces = accesPg(c);
      expect((await acces.zoneDuPoint(POTO_POTO))?.nom).toBe("Poto-Poto");
      expect((await acces.zoneDuPoint(TIE_TIE))?.nom).toBe("Tié-Tié");
      expect(await acces.zoneDuPoint(KINSHASA)).toBeNull();
      expect(await acces.zoneDuPoint({ lat: -4.9, lon: 11.5 })).toBeNull(); // océan
    });
  });

  it("sur une frontière commune, la même zone est toujours renvoyée", async () => {
    await dansTransaction(async (c) => {
      const f = await c.query(
        `select st_x(p) as lon, st_y(p) as lat from (
           select st_pointonsurface(st_intersection(a.polygone::geometry, b.polygone::geometry)) as p
           from public.zones a join public.zones b on a.id < b.id
           where not st_isempty(st_intersection(a.polygone::geometry, b.polygone::geometry))
             and st_dimension(st_intersection(a.polygone::geometry, b.polygone::geometry)) = 2
           order by a.nom, b.nom limit 1) s`,
      );
      const { lon, lat } = f.rows[0];
      const noms = new Set<string>();
      for (let i = 0; i < 5; i++) noms.add((await accesPg(c).zoneDuPoint({ lat, lon }))!.nom);
      expect(noms.size).toBe(1);
    });
  });

  it("un point juste hors d'un contour (interstice) reçoit la zone voisine, mais pas un point lointain", async () => {
    await dansTransaction(async (c) => {
      const acces = accesPg(c);
      // 40 m à l'ouest du point le plus à l'ouest de Madibou : hors de toute zone, mais à portée de tolérance.
      const bord = await c.query(
        `select st_x(p) as lon, st_y(p) as lat from (
           select (st_dump(st_points(polygone::geometry))).geom as p from public.zones where nom = 'Madibou'
           order by st_x((st_dump(st_points(polygone::geometry))).geom) limit 1) s`,
      );
      const dehors = { lat: bord.rows[0].lat as number, lon: (bord.rows[0].lon as number) - 0.00036 }; // ~40 m
      expect((await acces.zoneDuPoint(dehors))?.nom).toBe("Madibou");
      expect(await acces.zoneDuPoint(KINSHASA)).toBeNull(); // plusieurs km : toujours hors zone
    });
  });

  it("la tolérance est un paramètre : à 0 m, un point hors contour est refusé", async () => {
    await dansTransaction(async (c) => {
      const acces = accesPg(c);
      await c.query("select public.definir_parametre('zones.tolerance_frontiere_m', '0'::jsonb, null, 'essai')");
      expect(await acces.zoneDuPoint(KINSHASA)).toBeNull();
      await c.query("select public.definir_parametre('zones.tolerance_frontiere_m', '50000'::jsonb, null, 'essai')");
      expect(await acces.zoneDuPoint(KINSHASA)).not.toBeNull(); // très large : la zone la plus proche est prise
    });
  });

  it("aucune zone n'est « éloignée » tant que l'administrateur n'en a pas choisi", async () => {
    await dansTransaction(async (c) => {
      const r = await c.query("select count(*)::int as n from public.zones where eloignee");
      expect(r.rows[0].n).toBe(0);
    });
  });
});

describe("devis enregistrés (critères d'acceptation de l'étape 2)", () => {
  it("enregistre le devis avec son prix, sa ville et la version des paramètres", async () => {
    await dansTransaction(async (c) => {
      const acces = accesPg(c);
      const instant = heureBrazza(15);
      const r = await creerDevis(acces, { depart: POTO_POTO, arrivee: BACONGO, horodatage: instant });
      expect(r.ok).toBe(true);
      if (!r.ok) return;

      const { valeurs } = await acces.lireParametres();
      const attendu = calculerPrix(POTO_POTO, BACONGO, "moto", {}, instant, lireParametresPrix(valeurs));
      expect(r.devis.prix).toBe(attendu.prixFinal);
      expect(r.devis.prix).toBeGreaterThanOrEqual(1000);

      const ligne = (await c.query("select * from public.devis where id = $1", [r.devis.id])).rows[0];
      expect(ligne.prix).toBe(String(r.devis.prix));
      expect(ligne.ville).toBe("brazzaville");
      expect(ligne.vehicule).toBe("moto");
      expect(Number(ligne.distance_km)).toBe(r.devis.distanceKm);
      expect(ligne.parametres_version).toBe((await acces.lireParametres()).version);
      expect(ligne.detail.zones).toEqual({ depart: "Poto-Poto", arrivee: "Bacongo" });
      expect(new Date(ligne.expire_le).getTime() - instant.getTime()).toBe(15 * 60_000);
    });
  });

  it("changer un paramètre change le prix du devis suivant, sans déploiement", async () => {
    await dansTransaction(async (c) => {
      const acces = accesPg(c);
      const instant = heureBrazza(15);
      const avant = await creerDevis(acces, { depart: POTO_POTO, arrivee: BACONGO, horodatage: instant });

      await c.query("select public.definir_parametre('prix.moto.prix_km', '400'::jsonb, null, 'essai')");
      const apres = await creerDevis(acces, { depart: POTO_POTO, arrivee: BACONGO, horodatage: instant });

      expect(avant.ok && apres.ok).toBe(true);
      if (!avant.ok || !apres.ok) return;
      expect(apres.devis.prix).toBeGreaterThan(avant.devis.prix);

      const versions = await c.query("select id, parametres_version from public.devis where id in ($1, $2)", [avant.devis.id, apres.devis.id]);
      const v = (id: string) => BigInt(versions.rows.find((x) => x.id === id).parametres_version);
      expect(v(apres.devis.id)).toBeGreaterThan(v(avant.devis.id));
    });
  });

  it("un ancien devis se recalcule au franc près avec les paramètres de sa version", async () => {
    await dansTransaction(async (c) => {
      const acces = accesPg(c);
      const instant = heureBrazza(15);
      const ancien = await creerDevis(acces, { depart: POTO_POTO, arrivee: BACONGO, horodatage: instant });
      await c.query("select public.definir_parametre('prix.moto.prix_km', '999'::jsonb, null, 'essai')");
      await c.query("select public.definir_parametre('prix.moto.prise_en_charge', '2000'::jsonb, null, 'essai')");
      if (!ancien.ok) throw new Error("devis refusé");

      const stocke = (await c.query("select parametres_version, prix from public.devis where id = $1", [ancien.devis.id])).rows[0];
      const { valeurs } = await acces.lireParametres(stocke.parametres_version);
      const recalcule = calculerPrix(POTO_POTO, BACONGO, "moto", {}, instant, lireParametresPrix(valeurs));
      expect(String(recalcule.prixFinal)).toBe(stocke.prix);
    });
  });

  it("applique le supplément de zone éloignée quand l'administrateur marque une zone", async () => {
    await dansTransaction(async (c) => {
      const acces = accesPg(c);
      const instant = heureBrazza(15);
      const normal = await creerDevis(acces, { depart: POTO_POTO, arrivee: OUENZE, horodatage: instant });
      await c.query("update public.zones set eloignee = true where nom = 'Ouenze'");
      const eloigne = await creerDevis(acces, { depart: POTO_POTO, arrivee: OUENZE, horodatage: instant });
      if (!normal.ok || !eloigne.ok) throw new Error("devis refusé");
      expect(eloigne.devis.detail.find((l) => l.cle === "zone_eloignee")?.montant).toBe(300);
      expect(eloigne.devis.prix).toBeGreaterThan(normal.devis.prix);
    });
  });

  it("fonctionne à Pointe-Noire", async () => {
    await dansTransaction(async (c) => {
      const r = await creerDevis(accesPg(c), { depart: TIE_TIE, arrivee: LUMUMBA, horodatage: heureBrazza(10) });
      expect(r.ok && r.devis.ville).toBe("pointe_noire");
      expect(r.ok && r.devis.prix).toBeGreaterThanOrEqual(1000);
    });
  });

  it("refuse une course entre Brazzaville et Pointe-Noire, sans rien enregistrer", async () => {
    await dansTransaction(async (c) => {
      const r = await creerDevis(accesPg(c), { depart: POTO_POTO, arrivee: LUMUMBA });
      expect(r).toMatchObject({ ok: false, raison: "villes_differentes" });
      expect((await c.query("select count(*)::int as n from public.devis")).rows[0].n).toBe(0);
    });
  });

  it("refuse une adresse hors des zones couvertes (passage à l'humain)", async () => {
    await dansTransaction(async (c) => {
      const r = await creerDevis(accesPg(c), { depart: POTO_POTO, arrivee: KINSHASA });
      expect(r).toMatchObject({ ok: false, raison: "hors_zone" });
      expect((await c.query("select count(*)::int as n from public.devis")).rows[0].n).toBe(0);
    });
  });

  it("refuse la voiture tant que « prix.vehicules_actifs » ne la contient pas, puis l'accepte une fois activée", async () => {
    await dansTransaction(async (c) => {
      const acces = accesPg(c);
      const refus = await creerDevis(acces, { depart: POTO_POTO, arrivee: BACONGO, vehicule: "voiture" });
      expect(refus).toMatchObject({ ok: false, raison: "vehicule_indisponible" });
      await c.query(`select public.definir_parametre('prix.vehicules_actifs', '["moto","voiture"]'::jsonb, null, 'essai')`);
      const ok = await creerDevis(acces, { depart: POTO_POTO, arrivee: BACONGO, vehicule: "voiture", horodatage: heureBrazza(15) });
      expect(ok.ok).toBe(true);
    });
  });
});

describe("accès : le navigateur n'approche ni les zones ni les devis", () => {
  for (const role of ["anon", "authenticated"]) {
    it(`${role} ne peut appeler ni zone_du_point ni parametres_a_version`, async () => {
      await dansTransaction(async (c) => {
        for (const sql of ["select * from public.zone_du_point(15.27, -4.27)", "select * from public.parametres_a_version(1)"]) {
          expect((await commeRoleEnErreur(c, role, sql)).code, sql).toBe("42501");
        }
      });
    });
  }

  it("le serveur (service_role) peut les appeler", async () => {
    await dansTransaction(async (c) => {
      const z = await commeRole(c, "service_role", "select nom from public.zone_du_point(15.2776, -4.2729)");
      expect(z.rows[0].nom).toBe("Poto-Poto");
      const p = await commeRole(c, "service_role", "select count(*)::int as n from public.parametres_a_version(1000000)");
      expect(p.rows[0].n).toBeGreaterThan(80);
    });
  });
});
