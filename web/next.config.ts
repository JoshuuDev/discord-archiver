import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  basePath: "/archive",
  // Monorepo with multiple lockfiles: pin Turbopack's workspace root to this
  // package so it doesn't infer the repo root (host: web/, container: /app).
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
