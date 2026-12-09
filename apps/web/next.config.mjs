/** @type {import('next').NextConfig} */
const nextConfig = {
  // Le cœur est du TypeScript non compilé : Next le transpile.
  transpilePackages: ["@yamba/coeur"],
};

export default nextConfig;
