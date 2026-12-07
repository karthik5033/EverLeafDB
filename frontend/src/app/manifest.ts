import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "EverLeafDB",
    short_name: "EverLeaf",
    description: "Spatial and vector urban forestry DBMS.",
    start_url: "/",
    display: "standalone",
    background_color: "#e6f0f3",
    theme_color: "#1e3a42",
    icons: [
      {
        src: "/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
      {
        src: "/icon.png",
        sizes: "32x32",
        type: "image/png",
      },
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
