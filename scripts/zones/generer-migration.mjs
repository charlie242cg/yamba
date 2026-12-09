// Transforme donnees/zones/zones.geojson en migration SQL.
//   node scripts/zones/generer-migration.mjs
import { readFile, writeFile } from "node:fs/promises";

const SORTIE = "supabase/migrations/20261209000910_zones_donnees.sql";
const collection = JSON.parse(await readFile("donnees/zones/zones.geojson", "utf8"));

const echapper = (texte) => texte.replace(/'/g, "''");

const lignes = collection.features.map((f) => {
  const { nom, ville, osm_id: osmId } = f.properties;
  const geojson = JSON.stringify(f.geometry);
  if (geojson.includes("$yamba$")) throw new Error("Délimiteur présent dans les données");
  return (
    `  ('${echapper(nom)}', '${ville}', ${osmId}, false,\n` +
    `   st_multi(st_geomfromgeojson($yamba$${geojson}$yamba$))::geography)`
  );
});

const sql =
  `-- Généré par scripts/zones/generer-migration.mjs à partir de donnees/zones/zones.geojson. Ne pas modifier à la main.\n` +
  `-- Contours des arrondissements : © contributeurs OpenStreetMap, licence ODbL.\n` +
  `-- eloignee = false partout : les zones « éloignées » (supplément de 300 FCFA) restent à choisir\n` +
  `-- (section 17, point ouvert) ; elles se règlent ensuite par un simple UPDATE de la table zones.\n\n` +
  `insert into public.zones (nom, ville, osm_id, eloignee, polygone) values\n` +
  lignes.join(",\n") +
  ";\n";

await writeFile(SORTIE, sql);
console.log(`${lignes.length} zones -> ${SORTIE} (${(sql.length / 1024).toFixed(0)} Ko)`);
