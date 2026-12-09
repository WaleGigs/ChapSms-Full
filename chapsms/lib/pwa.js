// Add-to-home-screen support.
//
// Chrome/Android fire `beforeinstallprompt` once, early, often before React has
// mounted the banner — so we catch it at boot and hand it out later.
// iOS Safari has no prompt API at all: the user has to use Share → Add to Home
// Screen, so the banner shows instructions there instead.

let deferredPrompt = null;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

export function captureInstallPrompt() {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep Chrome's mini-infobar away; we show our own
    deferredPrompt = e;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });
}

export function onInstallChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const canPromptInstall = () => !!deferredPrompt;

export async function promptInstall() {
  if (!deferredPrompt) return 'unavailable';
  const e = deferredPrompt;
  deferredPrompt = null; // a prompt event can only be used once
  notify();
  e.prompt();
  const { outcome } = await e.userChoice;
  return outcome; // 'accepted' | 'dismissed'
}

export function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

export function isIosSafari() {
  const ua = window.navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
  // Other iOS browsers (CriOS, FxiOS, …) can add to home screen too on iOS 16.4+, but
  // the Share-sheet path is the same, so only exclude in-app webviews that can't.
  const inApp = /FBAN|FBAV|Instagram|TikTok|Line\//i.test(ua);
  return ios && !inApp;
}
