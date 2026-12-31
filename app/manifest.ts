import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Dilara Ceylan İçerik Fabrikası",
    short_name: "İçerik Fabrikası",
    description: "Sohbet, dağıtım ve viral içerik üretim sistemi.",
    start_url: "/",
    display: "standalone",
    background_color: "#F2F4F7",
    theme_color: "#F2F4F7",
    lang: "tr",
    icons: [
      { src: "/icon.svg?v=2", sizes: "any", type: "image/svg+xml" },
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
