"""Local playback device for Notch.

Apps play into a virtual cable. This process captures the other end, removes
the matched frequency range, and plays the result on a real output. While it
is running, that cable is the Windows default playback device.
"""

from __future__ import annotations

import ctypes
import json
import math
import os
import threading
import time
import traceback
import warnings
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

import numpy as np
import sounddevice as sd

from notch_filter import NotchFilter

warnings.filterwarnings("ignore", category=UserWarning)

HOST = "127.0.0.1"
PORT = 8765
INSTALLER = os.environ.get("NOTCH_CABLE_SETUP", r"C:\Program Files\VB\CABLE\VBCABLE_Setup_x64.exe")
BLOCK = 480
RATE = 48_000


def wasapi_devices() -> list[tuple[int, dict]]:
    found: list[tuple[int, dict]] = []
    for api in sd.query_hostapis():
        if "WASAPI" not in api["name"]:
            continue
        for index in api["devices"]:
            info = sd.query_devices(index)
            found.append((index, info))
    return found


def list_outputs() -> list[dict[str, str | int]]:
    seen: dict[str, int] = {}
    outputs: list[dict[str, str | int]] = []
    for index, info in wasapi_devices():
        if info["max_output_channels"] < 1:
            continue
        name = str(info["name"])
        if "CABLE" in name.upper() or "VB-AUDIO" in name.upper():
            continue
        seen[name] = seen.get(name, 0) + 1
        nth = seen[name]
        key = name if nth == 1 else f"{name} · {nth}"
        outputs.append({"key": key, "name": name, "index": index})
    return outputs


def find_output(key: str) -> int | None:
    outputs = list_outputs()
    for item in outputs:
        if item["key"] == key:
            return int(item["index"])
    base = key.split(" · ")[0]
    for item in outputs:
        if item["name"] == base:
            return int(item["index"])
    return None


def find_cable_capture() -> tuple[int, str] | None:
    for index, info in wasapi_devices():
        name = str(info["name"])
        if "CABLE Output" in name and info["max_input_channels"] >= 1:
            return index, name
    return None


def cable_playback_present() -> bool:
    for _index, info in wasapi_devices():
        name = str(info["name"])
        if "CABLE Input" in name and info["max_output_channels"] >= 1:
            return True
    return False


class StereoRing:
    def __init__(self, capacity: int) -> None:
        self.buffer = np.zeros((capacity, 2), dtype=np.float32)
        self.capacity = capacity
        self.read_at = 0
        self.count = 0
        self.lock = threading.Lock()

    def write(self, data: np.ndarray) -> None:
        frames = data.shape[0]
        with self.lock:
            if frames >= self.capacity:
                data = data[-self.capacity :]
                frames = data.shape[0]
                self.read_at = 0
                self.count = 0
            overflow = self.count + frames - self.capacity
            if overflow > 0:
                self.read_at = (self.read_at + overflow) % self.capacity
                self.count -= overflow
            write_at = (self.read_at + self.count) % self.capacity
            first = min(frames, self.capacity - write_at)
            self.buffer[write_at : write_at + first] = data[:first]
            rest = frames - first
            if rest:
                self.buffer[:rest] = data[first:]
            self.count += frames

    def read(self, frames: int) -> np.ndarray:
        out = np.zeros((frames, 2), dtype=np.float32)
        with self.lock:
            take = min(frames, self.count)
            first = min(take, self.capacity - self.read_at)
            if first:
                out[:first] = self.buffer[self.read_at : self.read_at + first]
            rest = take - first
            if rest:
                out[first:take] = self.buffer[:rest]
            self.read_at = (self.read_at + take) % self.capacity
            self.count -= take
        return out


def _endpoint_name(device) -> str:
    try:
        return str(device.FriendlyName or "")
    except Exception:
        return ""


def _active_render_devices() -> list[tuple[str, str]]:
    import comtypes
    from pycaw.pycaw import AudioUtilities
    from pycaw.constants import AudioDeviceState

    comtypes.CoInitialize()
    found: list[tuple[str, str]] = []
    for device in AudioUtilities.GetAllDevices():
        try:
            if device.state != AudioDeviceState.Active:
                continue
            device_id = str(device.id)
        except Exception:
            continue
        if not device_id.startswith("{0.0.0."):
            continue
        found.append((device_id, _endpoint_name(device)))
    return found


def _set_default(device_id: str) -> None:
    import comtypes
    from comtypes import CLSCTX_ALL, COMMETHOD, GUID, HRESULT, IUnknown
    from ctypes.wintypes import DWORD, LPCWSTR

    class IPolicyConfig(IUnknown):
        _iid_ = GUID("{f8679f50-850a-41cf-9c72-430f290290c8}")
        _methods_ = [
            COMMETHOD([], HRESULT, "GetMixFormat"),
            COMMETHOD([], HRESULT, "GetDeviceFormat"),
            COMMETHOD([], HRESULT, "ResetDeviceFormat"),
            COMMETHOD([], HRESULT, "SetDeviceFormat"),
            COMMETHOD([], HRESULT, "GetProcessingPeriod"),
            COMMETHOD([], HRESULT, "SetProcessingPeriod"),
            COMMETHOD([], HRESULT, "GetShareMode"),
            COMMETHOD([], HRESULT, "SetShareMode"),
            COMMETHOD([], HRESULT, "GetPropertyValue"),
            COMMETHOD([], HRESULT, "SetPropertyValue"),
            COMMETHOD(
                [],
                HRESULT,
                "SetDefaultEndpoint",
                (["in"], LPCWSTR, "wszDeviceId"),
                (["in"], DWORD, "eRole"),
            ),
        ]

    comtypes.CoInitialize()
    policy = comtypes.CoCreateInstance(
        GUID("{870af99c-171d-4f9e-af0d-e63df40c2bc9}"),
        IPolicyConfig,
        CLSCTX_ALL,
    )
    for role in (0, 1, 2):
        policy.SetDefaultEndpoint(device_id, role)


def _cable_render_id() -> tuple[str, str] | None:
    matches = [(device_id, name) for device_id, name in _active_render_devices() if "CABLE Input" in name]
    return matches[0] if matches else None


def _match_render_id(output_name: str) -> tuple[str, str] | None:
    if not output_name:
        return None
    base = output_name.split(" · ")[0].lower()
    best: tuple[str, str] | None = None
    for device_id, name in _active_render_devices():
        if "CABLE" in name.upper():
            continue
        folded = name.lower()
        if folded in base or base in folded:
            if best is None or len(name) > len(best[1]):
                best = (device_id, name)
    return best


class Bridge:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.filter = NotchFilter(RATE)
        self.ring = StereoRing(BLOCK * 16)
        self.capture: sd.InputStream | None = None
        self.playback: sd.OutputStream | None = None
        self.running = False
        self.error: str | None = None
        self.output_key = ""
        self.active_output = ""
        self.cable_name: str | None = None
        self.previous_id: str | None = None
        self.previous_name: str | None = None
        self.level = 0.0
        self.spectrum = [0] * 64
        self._spec = np.zeros(2048, dtype=np.float32)
        self._spec_at = 0.0
        self.center_hz = 4000.0
        self.width = 1.0
        self.notch_on = True
        self.gain = 1.0

    def snapshot(self) -> dict:
        capture = find_cable_capture()
        outputs = [{"key": item["key"], "name": item["name"]} for item in list_outputs()]
        return {
            "cableInstalled": capture is not None and cable_playback_present(),
            "installerFound": os.path.isfile(INSTALLER),
            "running": self.running,
            "cableName": self.cable_name,
            "outputName": self.active_output or self.output_key,
            "outputs": outputs,
            "error": self.error,
            "level": self.level,
            "spectrum": self.spectrum,
            "previousName": self.previous_name,
        }

    def apply_params(self, payload: dict) -> None:
        center = float(payload.get("centerHz", self.center_hz))
        width = float(payload.get("widthOctaves", self.width))
        self.center_hz = min(max(center, 50), 16000)
        self.width = min(max(width, 0.2), 2)
        self.notch_on = bool(payload.get("notchEnabled", self.notch_on))
        gain = float(payload.get("gain", self.gain))
        self.gain = min(max(gain, 0), 1)
        if isinstance(payload.get("outputKey"), str):
            self.output_key = payload["outputKey"][:200]
        self.filter.gain = self.gain
        self.filter.set_band(self.center_hz, self.width, self.notch_on)

    def _on_capture(self, indata, frames, _time, status) -> None:
        if status:
            self.error = str(status)
        audio = np.array(indata, dtype=np.float32, copy=True)
        if audio.ndim == 1:
            audio = audio[:, None]
        if audio.shape[1] == 1:
            audio = np.repeat(audio, 2, axis=1)
        elif audio.shape[1] > 2:
            audio = audio[:, :2]
        processed = self.filter.process(audio)
        self.ring.write(processed)
        peak = float(np.max(np.abs(processed))) if processed.size else 0.0
        self.level = max(peak, self.level * 0.9)
        mono = processed.mean(axis=1)
        take = min(len(mono), len(self._spec))
        if take < len(self._spec):
            self._spec = np.roll(self._spec, -take)
            self._spec[-take:] = mono[:take]
        else:
            self._spec[:] = mono[-len(self._spec) :]
        now = time.monotonic()
        if now - self._spec_at > 0.08:
            self._spec_at = now
            try:
                self.spectrum = _spectrum(self._spec, RATE)
            except Exception:
                # The meter must never abort the audio stream.
                pass

    def _on_play(self, outdata, frames, _time, status) -> None:
        if status:
            self.error = str(status)
        data = self.ring.read(frames)
        if outdata.shape[1] == 1:
            outdata[:, 0] = data.mean(axis=1)
            return
        outdata[:, : min(2, outdata.shape[1])] = data[:, : min(2, outdata.shape[1])]

    def start(self, payload: dict | None = None) -> dict:
        with self.lock:
            if payload:
                self.apply_params(payload)
            if self.running:
                return self.snapshot()
            capture = find_cable_capture()
            if capture is None or not cable_playback_present():
                self.error = "The virtual cable is not installed yet."
                return self.snapshot()
            capture_index, capture_name = capture
            output_index = find_output(self.output_key) if self.output_key else None
            if output_index is None:
                output_index = _current_wasapi_output()
            if output_index is None:
                self.error = "Pick the speakers or headphones Notch should play through."
                return self.snapshot()
            try:
                cable = _cable_render_id()
                if cable is None:
                    raise RuntimeError("Windows can see the cable recording side, but not CABLE Input.")
                current = _current_render()
                if current and "CABLE" not in current[1].upper():
                    self.previous_id, self.previous_name = current
                elif self.output_key:
                    matched = _match_render_id(self.output_key)
                    if matched:
                        self.previous_id, self.previous_name = matched
                self.filter = NotchFilter(RATE)
                self.filter.gain = self.gain
                self.filter.set_band(self.center_hz, self.width, self.notch_on)
                self.ring = StereoRing(BLOCK * 16)
                wasapi = sd.WasapiSettings(exclusive=False)
                self.capture = sd.InputStream(
                    device=capture_index,
                    channels=2,
                    samplerate=RATE,
                    dtype="float32",
                    blocksize=BLOCK,
                    callback=self._on_capture,
                    latency="low",
                    extra_settings=wasapi,
                )
                self.playback = sd.OutputStream(
                    device=output_index,
                    channels=2,
                    samplerate=RATE,
                    dtype="float32",
                    blocksize=BLOCK,
                    callback=self._on_play,
                    latency="low",
                    extra_settings=sd.WasapiSettings(exclusive=False),
                )
                self.playback.start()
                self.capture.start()
                _set_default(cable[0])
                self.cable_name = cable[1]
                self.active_output = str(sd.query_devices(output_index)["name"])
                self.running = True
                self.error = None
                print(f"Notch device on: {capture_name} -> {self.active_output}", flush=True)
            except Exception as exc:
                self._close_streams()
                self.running = False
                self.error = str(exc)
                traceback.print_exc()
            return self.snapshot()

    def update(self, payload: dict) -> dict:
        with self.lock:
            previous = self.output_key
            self.apply_params(payload)
            if self.running and self.output_key != previous:
                self._reopen_output()
            return self.snapshot()

    def _reopen_output(self) -> None:
        output_index = find_output(self.output_key) if self.output_key else _current_wasapi_output()
        if output_index is None or self.playback is None:
            return
        try:
            self.playback.stop()
            self.playback.close()
            self.playback = sd.OutputStream(
                device=output_index,
                channels=2,
                samplerate=RATE,
                dtype="float32",
                blocksize=BLOCK,
                callback=self._on_play,
                latency="low",
                extra_settings=sd.WasapiSettings(exclusive=False),
            )
            self.playback.start()
            self.active_output = str(sd.query_devices(output_index)["name"])
            self.error = None
        except Exception as exc:
            self.error = str(exc)

    def stop(self) -> dict:
        with self.lock:
            self._close_streams()
            self.running = False
            self.level = 0.0
            self.spectrum = [0] * 64
            self.error = None
            if self.previous_id is None and self.output_key:
                matched = _match_render_id(self.output_key)
                if matched:
                    self.previous_id, self.previous_name = matched
            if self.previous_id:
                try:
                    _set_default(self.previous_id)
                    print(f"Restored playback device: {self.previous_name}", flush=True)
                except Exception as exc:
                    self.error = f"The device stopped, but Windows is still using the cable. {exc}"
                self.previous_id = None
            self.cable_name = None
            self.active_output = ""
            return self.snapshot()

    def _close_streams(self) -> None:
        for stream in (self.capture, self.playback):
            if stream is None:
                continue
            try:
                stream.stop()
                stream.close()
            except Exception:
                pass
        self.capture = None
        self.playback = None

    def install(self) -> dict:
        if not os.path.isfile(INSTALLER):
            self.error = "The VB-Audio cable installer is not on this PC."
            return self.snapshot()
        _launch_installer()
        self.error = None
        return self.snapshot()


def _launch_installer() -> None:
    """Ask Windows to show the permission prompt, then open the cable installer."""
    shell32 = ctypes.windll.shell32
    shell32.ShellExecuteW.argtypes = [
        ctypes.c_void_p,
        ctypes.c_wchar_p,
        ctypes.c_wchar_p,
        ctypes.c_wchar_p,
        ctypes.c_wchar_p,
        ctypes.c_int,
    ]
    shell32.ShellExecuteW.restype = ctypes.c_size_t
    code = int(shell32.ShellExecuteW(None, "runas", INSTALLER, None, None, 1))
    if code > 32:
        return
    if code == 1223:
        raise RuntimeError("Windows asked for permission and it was dismissed. Allow that prompt, then try again.")
    raise OSError(code, f"The installer did not open (Windows code {code}).")


def _current_render() -> tuple[str, str] | None:
    import comtypes
    from pycaw.pycaw import AudioUtilities

    comtypes.CoInitialize()
    try:
        speakers = AudioUtilities.GetSpeakers()
        return str(speakers.id), _endpoint_name(speakers)
    except Exception:
        return None


def _current_wasapi_output() -> int | None:
    for api in sd.query_hostapis():
        if "WASAPI" not in api["name"]:
            continue
        default_index = api["default_output_device"]
        if default_index is None or default_index < 0:
            return None
        info = sd.query_devices(default_index)
        if "CABLE" in str(info["name"]).upper():
            outputs = list_outputs()
            return int(outputs[0]["index"]) if outputs else None
        return int(default_index)
    return None


def _hann(length: int) -> np.ndarray:
    for name in ("hanning", "hann"):
        try:
            window = getattr(np, name)
        except AttributeError:
            continue
        return window(length)
    raise AttributeError("NumPy has no Hann window")


def _spectrum(samples: np.ndarray, sample_rate: int) -> list[int]:
    window = samples * _hann(len(samples))
    magnitudes = np.abs(np.fft.rfft(window))
    if magnitudes.size == 0:
        return [0] * 64
    bins = []
    nyquist = sample_rate / 2
    for index in range(64):
        start_hz = 50 * (16000 / 50) ** (index / 64)
        end_hz = 50 * (16000 / 50) ** ((index + 1) / 64)
        start = min(magnitudes.size - 1, max(0, int(start_hz / nyquist * magnitudes.size)))
        end = min(magnitudes.size, max(start + 1, int(end_hz / nyquist * magnitudes.size)))
        peak = float(np.max(magnitudes[start:end]))
        db = 20 * math.log10(peak + 1e-9)
        scaled = int(max(0, min(255, (db + 90) / 70 * 255)))
        bins.append(scaled)
    return bins


BRIDGE = Bridge()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        return

    def _send(self, code: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        origin = self.headers.get("Origin")
        if origin and urlparse(origin).hostname in {"localhost", "127.0.0.1"}:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            return {}
        return data if isinstance(data, dict) else {}

    def do_OPTIONS(self) -> None:
        self._send(204, {})

    def do_GET(self) -> None:
        if urlparse(self.path).path != "/api/state":
            self._send(404, {"error": "Not found"})
            return
        self._send(200, BRIDGE.snapshot())

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        payload = self._read()
        try:
            if path == "/api/start":
                self._send(200, BRIDGE.start(payload))
            elif path == "/api/settings":
                self._send(200, BRIDGE.update(payload))
            elif path == "/api/stop":
                self._send(200, BRIDGE.stop())
            elif path == "/api/install":
                self._send(200, BRIDGE.install())
            else:
                self._send(404, {"error": "Not found"})
        except Exception as exc:
            traceback.print_exc()
            self._send(500, {"error": str(exc)})


def main() -> None:
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Notch device bridge on http://{HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        BRIDGE.stop()
        server.server_close()


if __name__ == "__main__":
    main()
