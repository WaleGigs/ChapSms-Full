"use client";

import { useEffect, useState } from "react";

import { settingsService } from "@/services/settingsService";

/*
 * Live deposit bonus %, 0 while the admin has it switched off.
 *
 * Display only: the backend decides what is actually paid. Re-read when the
 * customer returns to the tab, so switching the bonus on or off shows up
 * without a reload (settingsService caches for 30 seconds).
 */
export function useDepositBonusPct() {
  const [pct, setPct] = useState(0);

  useEffect(() => {
    let active = true;

    function load() {
      if (document.visibilityState === "hidden") return;

      settingsService
        .getPublicSettings()
        .then((settings) => {
          const value = Number(settings?.depositBonusPct);
          if (active) setPct(Number.isFinite(value) && value > 0 ? value : 0);
        })
        .catch(() => {});
    }

    load();
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", load);

    return () => {
      active = false;
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", load);
    };
  }, []);

  return pct;
}

/** Bonus for a deposit, rounded to kobo exactly like the backend. */
export function bonusFor(amount, pct) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0 || !(pct > 0)) return 0;
  return Math.round(value * pct) / 100;
}

/** "15" or "12.5", no trailing zeros. */
export function formatPct(pct) {
  return String(Number(Number(pct || 0).toFixed(2)));
}

/** "₦1,500", with kobo only when there is any. */
export function formatBonusNaira(value) {
  const amount = Number(value || 0);
  return `₦${amount.toLocaleString("en-NG", {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}
