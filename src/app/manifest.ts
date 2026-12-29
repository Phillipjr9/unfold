import type { MetadataRoute } from "next";

/** Gives phones the logo when someone adds the site to their home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "DocUnfold",
    short_name: "DocUnfold",
    start_url: "/",
    display: "browser",
    background_color: "#f4efe5",
    theme_color: "#f4efe5",
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
