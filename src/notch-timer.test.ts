import { describe, expect, it } from 'vitest';
import { formatCountdown, NOTCH_LIMIT_MS, resolveNotchWindow } from './notch-timer';

describe('resolveNotchWindow', () => {
  const now = 1_000_000;

  it('clears the deadline while the notch is off', () => {
    expect(resolveNotchWindow(now, false, now + 1000)).toEqual({
      enabled: false,
      until: null,
      expired: false,
    });
  });

  it('starts a 15 minute window when the notch is on without one', () => {
    expect(resolveNotchWindow(now, true, null)).toEqual({
      enabled: true,
      until: now + NOTCH_LIMIT_MS,
      expired: false,
    });
  });

  it('keeps a deadline that is still ahead', () => {
    expect(resolveNotchWindow(now, true, now + 5000)).toEqual({
      enabled: true,
      until: now + 5000,
      expired: false,
    });
  });

  it('turns the notch off once the deadline has passed', () => {
    expect(resolveNotchWindow(now, true, now)).toEqual({
      enabled: false,
      until: null,
      expired: true,
    });
  });
});

describe('formatCountdown', () => {
  it('shows minutes and seconds, rounding up a partial second', () => {
    expect(formatCountdown(NOTCH_LIMIT_MS)).toBe('15:00');
    expect(formatCountdown(65_000)).toBe('1:05');
    expect(formatCountdown(1)).toBe('0:01');
    expect(formatCountdown(0)).toBe('0:00');
  });
});
