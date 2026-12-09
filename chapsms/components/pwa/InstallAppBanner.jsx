"use client";

import { useEffect, useState } from "react";
import { Download, Share, X, SquarePlus } from "lucide-react";
import {
  canPromptInstall, isIosSafari, isStandalone, onInstallChange, promptInstall,
} from "@/lib/pwa";

const DISMISS_KEY = "chapssms_install_dismissed_at";
const DISMISS_FOR_MS = 7 * 24 * 60 * 60 * 1000; // ask again after a week

function recentlyDismissed() {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY));
    return Boolean(at) && Date.now() - at < DISMISS_FOR_MS;
  } catch { return false; }
}

/**
 * Phone-only nudge to add ChapsSmS to the home screen. Android/Chrome gets a
 * one-tap Install (beforeinstallprompt); iOS Safari, which has no install API,
 * gets the Share → Add to Home Screen steps. Hidden once installed or dismissed.
 */
export default function InstallAppBanner() {
  // Decided after mount: none of this exists during server rendering.
  const [ready, setReady] = useState(false);
  const [canPrompt, setCanPrompt] = useState(false);
  const [hidden, setHidden] = useState(true);
  const [ios, setIos] = useState(false);
  const [showIosSteps, setShowIosSteps] = useState(false);

  useEffect(() => {
    setCanPrompt(canPromptInstall());
    setIos(isIosSafari());
    setHidden(isStandalone() || recentlyDismissed());
    setReady(true);
    return onInstallChange(() => setCanPrompt(canPromptInstall()));
  }, []);

  const iosMode = !canPrompt && ios;
  if (!ready || hidden || (!canPrompt && !iosMode)) return null;

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* private mode */ }
    setHidden(true);
  };

  const install = async () => {
    if (iosMode) { setShowIosSteps((v) => !v); return; }
    const outcome = await promptInstall();
    if (outcome === "accepted") setHidden(true);
  };

  return (
    <div className="mb-4 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3.5 shadow-sm lg:hidden">
      <div className="flex items-center gap-3">
        <img src="/icon-192.png" alt="" className="h-11 w-11 shrink-0 rounded-xl ring-1 ring-[var(--border)]" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-tight text-[var(--foreground)]">Get the ChapsSmS app</p>
          <p className="mt-0.5 text-[12px] leading-snug text-[var(--muted-foreground)]">
            Open it from your home screen, full-screen, in one tap.
          </p>
        </div>
        <button
          type="button"
          onClick={install}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-[13px] font-semibold text-white active:scale-95"
        >
          <Download size={14} /> Install
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss"
          className="-mr-1 shrink-0 rounded-lg p-1.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
        >
          <X size={16} />
        </button>
      </div>

      {iosMode && showIosSteps && (
        <ol className="mt-3 space-y-2 border-t border-[var(--border)] pt-3 text-[13px] text-[var(--muted-foreground)]">
          <li className="flex items-center gap-2">
            <span className="tabular-nums">1.</span>
            Tap <Share size={15} className="inline text-blue-600" /> <span className="font-medium text-[var(--foreground)]">Share</span> in Safari&apos;s toolbar
          </li>
          <li className="flex items-center gap-2">
            <span className="tabular-nums">2.</span>
            Choose <SquarePlus size={15} className="inline text-[var(--foreground)]" /> <span className="font-medium text-[var(--foreground)]">Add to Home Screen</span>
          </li>
          <li className="flex items-center gap-2">
            <span className="tabular-nums">3.</span>
            Tap <span className="font-medium text-[var(--foreground)]">Add</span>
          </li>
        </ol>
      )}
    </div>
  );
}
