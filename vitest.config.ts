import { defineConfig } from "vitest/config";

// Deux projets de test : le cœur (logique pure, sans réseau) et la base (Supabase local requis).
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "coeur",
          include: ["packages/coeur/**/*.test.ts"],
          environment: "node",
        },
      },
      {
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
