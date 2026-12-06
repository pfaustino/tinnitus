/** How long the notch stays on before it turns itself off. */
export const NOTCH_LIMIT_MS = 15 * 60 * 1000;

export interface NotchWindow {
  enabled: boolean;
  /** Epoch ms when the notch should turn off. Null while it is off. */
  until: number | null;
  expired: boolean;
}

/** Keep a running window, start one if the notch is on without a deadline, or turn it off when time is up. */
export function resolveNotchWindow(now: number, enabled: boolean, until: number | null): NotchWindow {
  if (!enabled) return { enabled: false, until: null, expired: false };
  if (until == null || !Number.isFinite(until)) {
    return { enabled: true, until: now + NOTCH_LIMIT_MS, expired: false };
  }
  if (until <= now) return { enabled: false, until: null, expired: true };
  return { enabled: true, until, expired: false };
}

export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
