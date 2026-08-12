import type { MetadataRoute } from "next";
import { withBasePath } from "@/lib/basePath";

/**
 * PWA web manifest. File convention: served at /archive/manifest.webmanifest
 * and auto-linked from the root layout. Icon srcs must be basePath-prefixed —
 * the site lives under /archive, so root-absolute paths would 404.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Discord Archiver",
    short_name: "Discord Archiver",
    description: "Read the archived Discord Archiver campaign.",
    start_url: withBasePath("/"),
    display: "standalone",
    background_color: "#313338",
    theme_color: "#313338",
    icons: [
      { src: withBasePath("/android-chrome-192x192.png"), sizes: "192x192", type: "image/png" },
      { src: withBasePath("/android-chrome-512x512.png"), sizes: "512x512", type: "image/png" },
    ],
  };
}
