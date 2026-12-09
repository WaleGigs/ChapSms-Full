"use client";

import { useEffect } from "react";
import { captureInstallPrompt } from "@/lib/pwa";

// Catches Chrome's one-shot install prompt as early as possible and registers
// the service worker (production only: a dev worker would outlive `next dev`).
captureInstallPrompt();

export default function PwaSetup() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => { /* installability only */ });
  }, []);
  return null;
}
