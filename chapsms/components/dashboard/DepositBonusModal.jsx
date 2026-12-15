"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { X } from "lucide-react";

import { BONUS_POPUP_KEY, useAuth } from "@/context/AuthContext";
import { bonusFor, formatBonusNaira, formatPct, useDepositBonusPct } from "@/hooks/useDepositBonus";

/*
 * Deposit bonus coupon. Shown after every login and signup, otherwise once per
 * browser session. Dismissing it hides it for 24 hours, but the next login
 * shows it again. Never shown on Add Funds, while the bonus is off, or on top
 * of another dialog (the WhatsApp notice after login): it waits its turn.
 */
const SEEN_KEY = "chapsms_bonus_popup_seen"; // sessionStorage
const SNOOZE_KEY = "chapsms_bonus_popup_snooze_until"; // localStorage, epoch ms
const SNOOZE_MS = 24 * 60 * 60 * 1000;
// Longer than WelcomeNoticeModal's delay, so that notice always goes first.
const OPEN_DELAY_MS = 2200;
const EXAMPLE_DEPOSIT = 10000;

/* Cuts a round notch out of both corners along one edge, like a torn coupon. */
function notchMask(edge) {
  const hole = (x) => `radial-gradient(circle 12px at ${x} ${edge}, transparent 97%, #000)`;
  const image = `${hole("0")}, ${hole("100%")}`;
  return {
    maskImage: image,
    maskComposite: "intersect",
    WebkitMaskImage: image,
    WebkitMaskComposite: "source-in",
  };
}

function isSuppressed() {
  try {
    if (window.sessionStorage.getItem(BONUS_POPUP_KEY)) return false;
    if (window.sessionStorage.getItem(SEEN_KEY)) return true;
    return Number(window.localStorage.getItem(SNOOZE_KEY)) > Date.now();
  } catch {
    return false;
  }
}

/* The mobile menu is always in the page as a dialog, aria-hidden while closed. */
function isAnotherDialogOpen() {
  return [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].some(
    (dialog) => !dialog.closest('[aria-hidden="true"]'),
  );
}

function markSeen() {
  try {
    window.sessionStorage.setItem(SEEN_KEY, "1");
    window.sessionStorage.removeItem(BONUS_POPUP_KEY);
  } catch {}
}

export default function DepositBonusModal() {
  const pct = useDepositBonusPct();
  const { user } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const ready = Boolean(user) && pct > 0 && !pathname?.startsWith("/wallet");

  useEffect(() => {
    if (open || !ready) return undefined;

    let timer = window.setTimeout(function tick() {
      if (isSuppressed()) return;
      if (isAnotherDialogOpen()) {
        timer = window.setTimeout(tick, 800);
        return;
      }
      markSeen();
      setOpen(true);
    }, OPEN_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [open, ready]);

  const dismiss = useCallback(() => {
    try {
      window.localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS));
    } catch {}
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return undefined;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event) {
      if (event.key === "Escape") dismiss();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, dismiss]);

  if (!open || !(pct > 0)) return null;

  const name =
    String(user?.firstName || "").trim().split(/\s+/)[0] ||
    String(user?.username || "").trim() ||
    String(user?.email || "").split("@")[0] ||
    "there";
  const exampleBonus = bonusFor(EXAMPLE_DEPOSIT, pct);

  function claim() {
    setOpen(false);
    router.push("/wallet");
  }

  return (
    <div
      className="bonus-backdrop fixed inset-0 z-[300] flex items-center justify-center overflow-y-auto bg-slate-950/45 px-6 py-6"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      {/* The shadow sits on the wrapper: the notch masks would clip it. */}
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="deposit-bonus-title"
        className="bonus-pop relative my-auto w-full max-w-[304px] text-[var(--foreground)]"
      >
        <button
          type="button"
          onClick={dismiss}
          aria-label="Close"
          className="absolute right-1.5 top-1.5 z-10 flex h-10 w-10 items-center justify-center rounded-full text-white/80 transition hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <X size={18} />
        </button>

        {/* Coupon stub */}
        <div
          style={notchMask("100%")}
          className="flex items-center gap-3 rounded-t-3xl bg-blue-600 px-5 pb-5 pt-5 text-white"
        >
          <span className="bonus-gift text-[44px] leading-none" aria-hidden="true">
            🎁
          </span>
          <div>
            <p className="text-[38px] font-black leading-none tracking-tight tabular-nums">
              +{formatPct(pct)}%
            </p>
            <p className="mt-1 text-[13px] font-bold text-blue-100">on every deposit</p>
          </div>
        </div>

        <div
          style={notchMask("0")}
          className="relative rounded-b-3xl bg-[var(--card)] px-5 pb-3 pt-5"
        >
          <span
            className="absolute inset-x-4 top-0 border-t-2 border-dashed border-[var(--border)]"
            aria-hidden="true"
          />
          <h2 id="deposit-bonus-title" className="text-base font-black leading-snug tracking-tight">
            Hello {name}! You&apos;re one step away from more value
          </h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--muted-foreground)]">
            Top up your wallet now and get an extra{" "}
            <strong className="font-bold text-[var(--foreground)]">{formatPct(pct)}% bonus</strong>{" "}
            added to your balance. Deposit {formatBonusNaira(EXAMPLE_DEPOSIT)}, get{" "}
            <strong className="font-bold text-[var(--success)]">
              {formatBonusNaira(EXAMPLE_DEPOSIT + exampleBonus)}
            </strong>
            .
          </p>

          <button
            type="button"
            onClick={claim}
            autoFocus
            className="mt-4 flex min-h-11 w-full items-center justify-center rounded-xl bg-blue-600 px-4 text-sm font-black text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/40 active:scale-[0.99]"
          >
            Top up and claim bonus
          </button>
          <button
            type="button"
            onClick={dismiss}
            className="min-h-11 w-full rounded-xl text-[13px] font-bold text-[var(--muted-foreground)] transition hover:text-[var(--foreground)]"
          >
            Not now
          </button>
        </div>
      </section>
    </div>
  );
}
