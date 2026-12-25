import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Ana sayfa: public/fabrika.html. Eski v6 ekranı /studyo adresinde.
  async rewrites() {
    return { beforeFiles: [{ source: "/", destination: "/fabrika.html" }], afterFiles: [], fallback: [] };
  }
};

export default nextConfig;
