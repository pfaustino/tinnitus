/** Hearing-range limits for the matcher. The notch can extend slightly past these. */
export const FREQ_MIN_HZ = 50;
export const FREQ_MAX_HZ = 16_000;
export const WIDTH_MIN_OCT = 0.2;
export const WIDTH_MAX_OCT = 2;
export const DEFAULT_CENTER_HZ = 4_000;
export const DEFAULT_WIDTH_OCT = 1;
export const TONE_LEVEL_MAX = 0.25;

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/** Slider position 0–1 maps to a logarithmic frequency. */
export function hzFromPosition(position: number, minHz = FREQ_MIN_HZ, maxHz = FREQ_MAX_HZ): number {
  const t = clamp(position, 0, 1);
  return minHz * (maxHz / minHz) ** t;
}

export function positionFromHz(hz: number, minHz = FREQ_MIN_HZ, maxHz = FREQ_MAX_HZ): number {
  if (!Number.isFinite(hz) || hz <= 0) return 0;
  const clamped = clamp(hz, minHz, maxHz);
  return Math.log(clamped / minHz) / Math.log(maxHz / minHz);
}

/** Edges of a band centered on `centerHz`, `widthOctaves` wide on a log scale. */
export function bandEdges(centerHz: number, widthOctaves: number): { lowHz: number; highHz: number } {
  const half = widthOctaves / 2;
  return {
    lowHz: centerHz / 2 ** half,
    highHz: centerHz * 2 ** half,
  };
}

/**
 * Q of a biquad bandpass whose -3 dB width matches `widthOctaves`.
 * Bandwidth ratio = 2^(w/2) - 2^(-w/2).
 */
export function bandpassQ(widthOctaves: number): number {
  const bw = 2 ** (widthOctaves / 2) - 2 ** (-widthOctaves / 2);
  if (!Number.isFinite(bw) || bw <= 0) return 1;
  return clamp(1 / bw, 0.15, 40);
}

/** One semitone up or down from `hz`, kept inside the matcher range. */
export function stepNote(hz: number, direction: 1 | -1): number {
  return clamp(hz * 2 ** (direction / 12), FREQ_MIN_HZ, FREQ_MAX_HZ);
}

export function noteLabel(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return '';
  const midi = Math.round(12 * Math.log2(hz / 440) + 69);
  if (midi < 0 || midi > 127) return '';
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}

export function formatHz(hz: number): string {
  if (!Number.isFinite(hz)) return '—';
  const rounded = hz >= 100 ? Math.round(hz) : Math.round(hz * 10) / 10;
  const [whole, frac] = String(rounded).split('.');
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${frac ? `${withCommas}.${frac}` : withCommas} Hz`;
}

export function formatRange(lowHz: number, highHz: number): string {
  const low = formatHz(lowHz).replace(/ Hz$/, '');
  return `${low}–${formatHz(highHz)}`;
}

export function formatOctaves(width: number): string {
  if (!Number.isFinite(width)) return '—';
  const rounded = Math.round(width * 100) / 100;
  const label = rounded.toFixed(2).replace(/\.?0+$/, '');
  return `${label} ${rounded === 1 ? 'octave' : 'octaves'}`;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const rem = total % 60;
  if (total >= 3600) {
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    return `${hours}:${minutes.toString().padStart(2, '0')}:${rem.toString().padStart(2, '0')}`;
  }
  const minutes = Math.floor(total / 60);
  return `${minutes}:${rem.toString().padStart(2, '0')}`;
}

export function shortHz(hz: number): string {
  if (hz >= 1000) {
    const compact = Math.round(hz / 100) / 10;
    return `${String(compact).replace(/\.0$/, '')}k`;
  }
  return String(Math.round(hz));
}

export function matchWarning(centerHz: number): string | null {
  if (centerHz > 12_000) {
    return 'Many headphones fade out this high. If the tone is faint, you may be at the edge of your hearing rather than on the ring.';
  }
  if (centerHz < 150) {
    return 'Ringing this low is uncommon. Try an octave higher if the tone feels deeper than your tinnitus.';
  }
  return null;
}
