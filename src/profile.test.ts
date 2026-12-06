import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, sanitizeSettings } from './profile';

describe('sanitizeSettings', () => {
  it('returns defaults for garbage', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('nope')).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings([])).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps a valid match and clamps the rest', () => {
    const settings = sanitizeSettings({
      centerHz: 99_999,
      widthOctaves: 0,
      character: 'noise',
      ear: 'left',
      notchEnabled: false,
      toneLevel: 4,
      musicLevel: -2,
      outputName: 'Desk speakers',
    });
    expect(settings.centerHz).toBe(16_000);
    expect(settings.widthOctaves).toBe(0.2);
    expect(settings.character).toBe('noise');
    expect(settings.ear).toBe('left');
    expect(settings.notchEnabled).toBe(false);
    expect(settings.notchOnUntil).toBeNull();
    expect(settings.toneLevel).toBe(0.25);
    expect(settings.musicLevel).toBe(0);
    expect(settings.outputName).toBe('Desk speakers');
  });

  it('rejects non-numeric pitches', () => {
    const settings = sanitizeSettings({ centerHz: 'high', character: 'squeak', ear: 'up' });
    expect(settings.centerHz).toBe(DEFAULT_SETTINGS.centerHz);
    expect(settings.character).toBe('tone');
    expect(settings.ear).toBe('both');
  });
});
