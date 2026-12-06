"""Octave-width band-stop used by the Notch playback device.

Same shape as the matcher: five Butterworth low-pass stages below the range,
summed with five high-pass stages above it. A single notch is too narrow.
"""

from __future__ import annotations

import math
import threading

import numpy as np
from scipy.signal import sosfilt

STAGES = 5


def _section(kind: str, freq: float, sample_rate: int) -> list[float]:
    limited = min(max(freq, 30.0), sample_rate / 2 - 20)
    omega = 2 * math.pi * limited / sample_rate
    cosine = math.cos(omega)
    # Q = 1/sqrt(2), so alpha = sin(omega) / sqrt(2).
    alpha = math.sin(omega) / math.sqrt(2)
    if kind == "low":
        b0 = (1 - cosine) / 2
        b1 = 1 - cosine
        b2 = (1 - cosine) / 2
    else:
        b0 = (1 + cosine) / 2
        b1 = -(1 + cosine)
        b2 = (1 + cosine) / 2
    a0 = 1 + alpha
    a1 = -2 * cosine
    a2 = 1 - alpha
    return [b0 / a0, b1 / a0, b2 / a0, 1.0, a1 / a0, a2 / a0]


def band_edges(center_hz: float, width_octaves: float) -> tuple[float, float]:
    half = width_octaves / 2
    return center_hz / 2**half, center_hz * 2**half


class NotchFilter:
    def __init__(self, sample_rate: int, channels: int = 2) -> None:
        self.sample_rate = sample_rate
        self.channels = channels
        self.enabled = True
        self.gain = 1.0
        self._dry = 0.0
        self._lock = threading.Lock()
        self._sos_low: np.ndarray | None = None
        self._sos_high: np.ndarray | None = None
        self._mute_low = False
        self._mute_high = False
        self._zi_low: list[np.ndarray] = []
        self._zi_high: list[np.ndarray] = []
        self.set_band(4000, 1, True)

    def set_band(self, center_hz: float, width_octaves: float, enabled: bool) -> None:
        with self._lock:
            self._set_band(center_hz, width_octaves, enabled)

    def _set_band(self, center_hz: float, width_octaves: float, enabled: bool) -> None:
        low, high = band_edges(center_hz, width_octaves)
        nyquist = self.sample_rate / 2
        self.enabled = enabled
        self._mute_low = low <= 20
        self._mute_high = high >= nyquist - 100
        low_cut = min(max(low, 30.0), nyquist - 40)
        high_cut = min(max(high, low_cut + 20), nyquist - 20)
        self._sos_low = np.array([_section("low", low_cut, self.sample_rate) for _ in range(STAGES)], dtype=np.float64)
        self._sos_high = np.array([_section("high", high_cut, self.sample_rate) for _ in range(STAGES)], dtype=np.float64)
        if len(self._zi_low) != self.channels:
            self._reset()

    def reset(self) -> None:
        with self._lock:
            self._reset()

    def _reset(self) -> None:
        self._zi_low = [np.zeros((STAGES, 2), dtype=np.float64) for _ in range(self.channels)]
        self._zi_high = [np.zeros((STAGES, 2), dtype=np.float64) for _ in range(self.channels)]
        self._dry = 0.0 if self.enabled else 1.0

    def process(self, block: np.ndarray) -> np.ndarray:
        with self._lock:
            return self._process(block)

    def _process(self, block: np.ndarray) -> np.ndarray:
        audio = np.asarray(block, dtype=np.float32)
        if audio.ndim == 1:
            audio = audio[:, None]
        frames, channels = audio.shape
        filtered = np.zeros((frames, channels), dtype=np.float32)
        for channel in range(min(channels, self.channels)):
            column = audio[:, channel].astype(np.float64)
            low = np.zeros(frames, dtype=np.float64)
            high = np.zeros(frames, dtype=np.float64)
            if not self._mute_low and self._sos_low is not None:
                low, self._zi_low[channel] = sosfilt(self._sos_low, column, zi=self._zi_low[channel])
            if not self._mute_high and self._sos_high is not None:
                high, self._zi_high[channel] = sosfilt(self._sos_high, column, zi=self._zi_high[channel])
            filtered[:, channel] = (low + high).astype(np.float32)

        target = 0.0 if self.enabled else 1.0
        if abs(self._dry - target) < 1e-4:
            mixed = filtered * (1 - self._dry) + audio * self._dry
        else:
            ramp = np.linspace(self._dry, target, frames, dtype=np.float32)
            mixed = filtered * (1 - ramp[:, None]) + audio * ramp[:, None]
            self._dry = target
        return np.clip(mixed * self.gain, -1, 1).astype(np.float32)
