import {
  clamp,
  DEFAULT_CENTER_HZ,
  DEFAULT_WIDTH_OCT,
  FREQ_MAX_HZ,
  FREQ_MIN_HZ,
  TONE_LEVEL_MAX,
  WIDTH_MAX_OCT,
  WIDTH_MIN_OCT,
} from './audio/units';

export type Character = 'tone' | 'noise';
export type Ear = 'left' | 'right' | 'both';

export interface AppSettings {
  centerHz: number;
  widthOctaves: number;
  character: Character;
  ear: Ear;
  notchEnabled: boolean;
  /** Epoch ms when an active notch turns off. Null while the notch is off. */
  notchOnUntil: number | null;
  toneLevel: number;
  /** Output level of the playback device, from 0 to 1. */
  musicLevel: number;
  /** Windows output that should actually be heard. Empty uses the current default. */
  outputName: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  centerHz: DEFAULT_CENTER_HZ,
  widthOctaves: DEFAULT_WIDTH_OCT,
  character: 'tone',
  ear: 'both',
  notchEnabled: true,
  notchOnUntil: null,
  toneLevel: 0.08,
  musicLevel: 1,
  outputName: '',
};

function notchDeadline(enabled: boolean, value: unknown): number | null {
  if (!enabled || typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value;
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return clamp(value, min, max);
}

export function sanitizeSettings(raw: unknown): AppSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_SETTINGS };
  }
  const value = raw as Record<string, unknown>;
  const character: Character = value.character === 'noise' ? 'noise' : 'tone';
  const ear: Ear = value.ear === 'left' || value.ear === 'right' ? value.ear : 'both';
  return {
    centerHz: num(value.centerHz, DEFAULT_SETTINGS.centerHz, FREQ_MIN_HZ, FREQ_MAX_HZ),
    widthOctaves: num(value.widthOctaves, DEFAULT_SETTINGS.widthOctaves, WIDTH_MIN_OCT, WIDTH_MAX_OCT),
    character,
    ear,
    notchEnabled: typeof value.notchEnabled === 'boolean' ? value.notchEnabled : DEFAULT_SETTINGS.notchEnabled,
    notchOnUntil: notchDeadline(
      typeof value.notchEnabled === 'boolean' ? value.notchEnabled : DEFAULT_SETTINGS.notchEnabled,
      value.notchOnUntil,
    ),
    toneLevel: num(value.toneLevel, DEFAULT_SETTINGS.toneLevel, 0, TONE_LEVEL_MAX),
    musicLevel: num(value.musicLevel, DEFAULT_SETTINGS.musicLevel, 0, 1),
    outputName: typeof value.outputName === 'string' ? value.outputName.slice(0, 200) : '',
  };
}
