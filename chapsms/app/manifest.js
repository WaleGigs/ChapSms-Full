// Web app manifest, served by Next at /manifest.webmanifest. Lets customers add
// ChapsSmS to their home screen so it opens full-screen from an icon.
export default function manifest() {
  return {
    id: "/",
    name: "ChapsSmS",
    short_name: "ChapsSmS",
    description: "Virtual numbers for SMS OTP verification",
    start_url: "/dashboard?source=pwa",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    categories: ["utilities", "productivity"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Buy a number", url: "/buy-number", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
      { name: "Wallet", url: "/wallet", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
