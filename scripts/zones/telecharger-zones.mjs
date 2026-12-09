// Télécharge les contours des arrondissements de Brazzaville et Pointe-Noire (OpenStreetMap, via Nominatim)
// et les écrit dans donnees/zones/zones.geojson. À relancer seulement pour mettre les contours à jour :
//   node scripts/zones/telecharger-zones.mjs
// Données © contributeurs OpenStreetMap, licence ODbL (https://www.openstreetmap.org/copyright).
import { mkdir, writeFile } from "node:fs/promises";

// Relations OSM des arrondissements (niveau administratif 6).
const ARRONDISSEMENTS = [
  [16356192, "brazzaville", "Makélékélé", 1],
  [16357002, "brazzaville", "Bacongo", 2],
  [16357198, "brazzaville", "Poto-Poto", 3],
  [16359029, "brazzaville", "Moungali", 4],
  [16362075, "brazzaville", "Ouenze", 5],
  [16363022, "brazzaville", "Talangaï", 6],
  [16365154, "brazzaville", "Mfilou", 7],
  [16370379, "brazzaville", "Madibou", 8],
  [16370647, "brazzaville", "Djiri", 9],
  [9316591, "pointe_noire", "Lumumba", 1],
  [9316600, "pointe_noire", "Mvou-Mvou", 2],
  [16243251, "pointe_noire", "Tié-Tié", 3],
  [16243463, "pointe_noire", "Loandjili", 4],
  [16243462, "pointe_noire", "Mongo-Mpoukou", 5],
  [9316592, "pointe_noire", "Ngoyo", 6],
];

const ids = ARRONDISSEMENTS.map(([id]) => `R${id}`).join(",");
const url =
  "https://nominatim.openstreetmap.org/lookup?format=geojson&polygon_geojson=1&polygon_threshold=0.0002" +
  `&osm_ids=${ids}`;

const reponse = await fetch(url, { headers: { "User-Agent": "yamba-dev-zones/0.1" } });
if (!reponse.ok) throw new Error(`Nominatim a répondu ${reponse.status}`);
const collection = await reponse.json();

const features = [];
for (const [osmId, ville, nom, numero] of ARRONDISSEMENTS) {
  const f = collection.features.find((x) => x.properties.osm_id === osmId);
  if (!f) throw new Error(`Contour introuvable pour ${nom} (relation ${osmId})`);
  if (!["Polygon", "MultiPolygon"].includes(f.geometry.type)) {
    throw new Error(`${nom} : géométrie inattendue (${f.geometry.type})`);
  }
  features.push({
    type: "Feature",
    properties: { nom, ville, numero, osm_id: osmId },
    geometry: f.geometry,
  });
}

await mkdir("donnees/zones", { recursive: true });
await writeFile(
  "donnees/zones/zones.geojson",
  JSON.stringify({ type: "FeatureCollection", features }) + "\n",
);
console.log(`${features.length} zones écrites dans donnees/zones/zones.geojson`);
