import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Deux projets de test : le cœur (logique pure, sans réseau) et la base (Supabase local requis).
export default defineConfig({
  test: {
    // Les fichiers passent un par un : certains tests comptent des lignes de la base (devis, numéros de course) et
    // d'autres écrivent pour de vrai par l'API. Cette option n'est lue qu'ici, pas dans un projet.
    fileParallelism: false,
    projects: [
      {
        test: {
          name: "coeur",
          include: ["packages/coeur/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        resolve: {
          alias: { "server-only": fileURLToPath(new URL("./tests/db/stub-server-only.ts", import.meta.url)) },
        },
        test: {
          name: "db",
          include: ["tests/db/**/*.test.ts"],
          environment: "node",
          testTimeout: 20000,
          fileParallelism: false,
        },
      },
    ],
  },
});
