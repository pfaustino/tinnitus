"""The notch should knock down the matched pitch and leave an octave below it alone."""

from __future__ import annotations

import math
import unittest

import numpy as np

from notch_filter import NotchFilter, band_edges


def _rms(block: np.ndarray) -> float:
    tail = block[block.shape[0] // 2 :]
    return float(np.sqrt(np.mean(tail**2)))


class NotchFilterTest(unittest.TestCase):
    def test_edges_are_centered_on_a_log_scale(self) -> None:
        low, high = band_edges(4000, 1)
        self.assertAlmostEqual(math.sqrt(low * high), 4000, places=4)
        self.assertAlmostEqual(math.log2(high / low), 1, places=4)

    def test_center_is_much_quieter_than_an_octave_below(self) -> None:
        sample_rate = 48_000
        seconds = np.arange(sample_rate, dtype=np.float32) / sample_rate
        center = 4000
        notch = NotchFilter(sample_rate)
        notch.set_band(center, 1, True)
        matched = np.sin(2 * math.pi * center * seconds)
        below = np.sin(2 * math.pi * (center / 4) * seconds)
        quiet = _rms(notch.process(np.column_stack([matched, matched])))
        notch.reset()
        notch.set_band(center, 1, True)
        full = _rms(notch.process(np.column_stack([below, below])))
        self.assertGreater(full, 0.2)
        self.assertLess(quiet, full * 0.1)

    def test_bypass_keeps_the_center_tone(self) -> None:
        sample_rate = 48_000
        seconds = np.arange(sample_rate, dtype=np.float32) / sample_rate
        tone = np.sin(2 * math.pi * 4000 * seconds)
        notch = NotchFilter(sample_rate)
        notch.set_band(4000, 1, False)
        level = _rms(notch.process(np.column_stack([tone, tone])))
        self.assertGreater(level, 0.4)


if __name__ == "__main__":
    unittest.main()
