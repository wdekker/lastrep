/**
 * Lightweight, privacy-first GoatCounter analytics matching Willem's other apps
 * (dekker-dev.goatcounter.com). Never sends user names, weights, photos, or keys.
 */

declare global {
  interface Window {
    goatcounter?: {
      count?: (vars: {
        path?: string;
        title?: string;
        event?: boolean;
      }) => void;
    };
  }
}

const APP_PREFIX = '/lastrep';

function isLocalhost(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname;
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host.endsWith('.local')
  );
}

export function trackTabView(tab: 'train' | 'history' | 'settings'): void {
  if (isLocalhost()) return;
  window.goatcounter?.count?.({
    path: `${APP_PREFIX}/${tab}`,
    title: `LastRep — ${tab}`,
  });
}

export function trackEvent(name: string): void {
  if (isLocalhost()) return;
  window.goatcounter?.count?.({
    path: `${APP_PREFIX}/event/${name}`,
    title: name,
    event: true,
  });
}
