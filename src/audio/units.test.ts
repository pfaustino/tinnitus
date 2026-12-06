import { describe, expect, it } from 'vitest';
import {
  bandEdges,
  bandpassQ,
  formatHz,
  formatOctaves,
  formatRange,
  formatTime,
  hzFromPosition,
  noteLabel,
  positionFromHz,
  stepNote,
} from './units';

describe('frequency scale', () => {
  it('maps the slider ends to the hearing limits used by the matcher', () => {
    expect(hzFromPosition(0)).toBe(50);
    expect(hzFromPosition(1)).toBe(16_000);
  });

  it('round-trips frequencies on the log scale', () => {
    for (const hz of [50, 250, 1_000, 4_000, 8_000, 16_000]) {
      expect(hzFromPosition(positionFromHz(hz))).toBeCloseTo(hz, 6);
    }
  });

  it('places band edges symmetrically around the center in octaves', () => {
    const center = 4_000;
    const width = 1;
    const { lowHz, highHz } = bandEdges(center, width);
    expect(Math.sqrt(lowHz * highHz)).toBeCloseTo(center, 6);
    expect(Math.log2(highHz / lowHz)).toBeCloseTo(width, 6);
    expect(lowHz).toBeCloseTo(4_000 / Math.SQRT2, 6);
    expect(highHz).toBeCloseTo(4_000 * Math.SQRT2, 6);
  });

  it('uses a bandpass Q that matches the octave width', () => {
    expect(bandpassQ(1)).toBeCloseTo(Math.SQRT2, 5);
  });
});

describe('labels', () => {
  it('names musical notes from A4', () => {
    expect(noteLabel(440)).toBe('A4');
    expect(noteLabel(880)).toBe('A5');
    const c4 = 440 * 2 ** ((60 - 69) / 12);
    expect(noteLabel(c4)).toBe('C4');
  });

  it('steps to the next named note and stops at the hearing limits', () => {
    const higher = stepNote(440, 1);
    expect(noteLabel(higher)).toBe('A#4');
    expect(stepNote(higher, -1)).toBeCloseTo(440, 5);
    expect(stepNote(50, -1)).toBe(50);
    expect(stepNote(16_000, 1)).toBe(16_000);
  });

  it('formats hertz, ranges, widths, and times', () => {
    expect(formatHz(4000)).toBe('4,000 Hz');
    expect(formatHz(28.44)).toBe('28.4 Hz');
    expect(formatRange(2828.4, 5656.8)).toBe('2,828–5,657 Hz');
    expect(formatOctaves(1)).toBe('1 octave');
    expect(formatOctaves(0.2)).toBe('0.2 octaves');
    expect(formatOctaves(1.5)).toBe('1.5 octaves');
    expect(formatTime(65)).toBe('1:05');
    expect(formatTime(3661)).toBe('1:01:01');
  });
});
