import path from "node:path";
import { fileURLToPath } from "node:url";

const dossier = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Le cœur est du TypeScript non compilé : Next le transpile.
  transpilePackages: ["@yamba/coeur"],
  // L'alias « @/ » est déclaré ici aussi : l'hébergement ne lit pas toujours tsconfig.json avant le build.
  webpack(config) {
    config.resolve.alias = { ...config.resolve.alias, "@": dossier };
    return config;
  },
};

export default nextConfig;
