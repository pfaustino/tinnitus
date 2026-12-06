import { AudioEngine } from './audio/engine';
import {
  bandEdges,
  clamp,
  FREQ_MAX_HZ,
  FREQ_MIN_HZ,
  formatHz,
  formatOctaves,
  formatRange,
  hzFromPosition,
  matchWarning,
  noteLabel,
  positionFromHz,
  shortHz,
  stepNote,
  TONE_LEVEL_MAX,
  WIDTH_MAX_OCT,
  WIDTH_MIN_OCT,
} from './audio/units';
import { formatCountdown, NOTCH_LIMIT_MS, resolveNotchWindow } from './notch-timer';
import type { AppSettings, Character, Ear } from './profile';
import { loadSettings, saveSettings } from './storage';

const DEVICE_API = 'http://127.0.0.1:8765';
const MARKS = [50, 200, 1000, 4000, 16_000];

interface DeviceOutput {
  key: string;
  name: string;
}

interface DeviceState {
  online: boolean;
  cableInstalled: boolean;
  installerFound: boolean;
  running: boolean;
  cableName: string | null;
  outputName: string;
  outputs: DeviceOutput[];
  error: string | null;
  level: number;
  spectrum: number[];
  previousName: string | null;
}

const EMPTY_DEVICE: DeviceState = {
  online: false,
  cableInstalled: false,
  installerFound: false,
  running: false,
  cableName: null,
  outputName: '',
  outputs: [],
  error: null,
  level: 0,
  spectrum: [],
  previousName: null,
};

const engine = new AudioEngine();
let settings = loadSettings();
let tab: 'match' | 'listen' = 'match';
let device = EMPTY_DEVICE;
let deviceKnown = false;
let drag: 'center' | 'width' | null = null;
let outputKeys = '';

const els = {
  tabMatch: must<HTMLButtonElement>('tab-match'),
  tabListen: must<HTMLButtonElement>('tab-listen'),
  panelMatch: must<HTMLElement>('panel-match'),
  panelListen: must<HTMLElement>('panel-listen'),
  readoutHz: must<HTMLElement>('readout-hz'),
  readoutNote: must<HTMLElement>('readout-note'),
  readoutRange: must<HTMLElement>('readout-range'),
  matchWarning: must<HTMLElement>('match-warning'),
  routeWarning: must<HTMLElement>('route-warning'),
  rulerTrack: must<HTMLElement>('ruler-track'),
  rulerWindow: must<HTMLElement>('ruler-window'),
  rulerLabels: must<HTMLElement>('ruler-labels'),
  probeToggle: must<HTMLButtonElement>('probe-toggle'),
  toneLevel: must<HTMLInputElement>('tone-level'),
  freq: must<HTMLInputElement>('freq'),
  width: must<HTMLInputElement>('width'),
  widthLabel: must<HTMLElement>('width-label'),
  characterTone: must<HTMLButtonElement>('character-tone'),
  characterNoise: must<HTMLButtonElement>('character-noise'),
  earLeft: must<HTMLButtonElement>('ear-left'),
  earBoth: must<HTMLButtonElement>('ear-both'),
  earRight: must<HTMLButtonElement>('ear-right'),
  gotoListen: must<HTMLButtonElement>('goto-listen'),
  notchSummary: must<HTMLElement>('notch-summary'),
  editMatch: must<HTMLButtonElement>('edit-match'),
  notchToggle: must<HTMLButtonElement>('notch-toggle'),
  notchToggleLabel: must<HTMLElement>('notch-toggle-label'),
  notchTimer: must<HTMLElement>('notch-timer'),
  deviceDot: must<HTMLElement>('device-dot'),
  deviceText: must<HTMLElement>('device-text'),
  output: must<HTMLSelectElement>('output-device'),
  deviceToggle: must<HTMLButtonElement>('device-toggle'),
  installCable: must<HTMLButtonElement>('install-cable'),
  outputLevel: must<HTMLInputElement>('output-level'),
  spectrum: must<HTMLCanvasElement>('spectrum'),
  spectrumLabels: must<HTMLElement>('spectrum-labels'),
  status: must<HTMLElement>('status'),
};

const spectrum = els.spectrum.getContext('2d');

placeMarks(els.rulerLabels);
placeMarks(els.spectrumLabels);
{
  const windowState = resolveNotchWindow(Date.now(), settings.notchEnabled, settings.notchOnUntil);
  settings.notchEnabled = windowState.enabled;
  settings.notchOnUntil = windowState.until;
  if (windowState.expired) setStatus('The notch turned off after 15 minutes.');
}
applyControls();
commit();
bind();
void refreshDevice();
window.setInterval(() => void refreshDevice(), 400);
window.setInterval(tickNotch, 1000);
requestAnimationFrame(tick);

function bind(): void {
  els.tabMatch.addEventListener('click', () => showTab('match'));
  els.tabListen.addEventListener('click', () => showTab('listen'));
  els.gotoListen.addEventListener('click', () => showTab('listen'));
  els.editMatch.addEventListener('click', () => showTab('match'));

  els.probeToggle.addEventListener('click', () => {
    void guard(async () => {
      if (engine.probePlaying) engine.stopProbe();
      else await engine.startProbe();
      renderProbe();
    });
  });

  els.toneLevel.addEventListener('input', () => {
    settings.toneLevel = (Number(els.toneLevel.value) / 100) * TONE_LEVEL_MAX;
    els.toneLevel.setAttribute('aria-valuetext', `${els.toneLevel.value} percent`);
    commit();
  });
  els.freq.addEventListener('input', () => {
    settings.centerHz = hzFromPosition(Number(els.freq.value) / 1000);
    commit();
  });
  els.width.addEventListener('input', () => {
    settings.widthOctaves = Number(els.width.value);
    commit();
  });
  els.outputLevel.addEventListener('input', () => {
    settings.musicLevel = Number(els.outputLevel.value) / 100;
    els.outputLevel.setAttribute('aria-valuetext', `${els.outputLevel.value} percent`);
    commit();
  });
  els.output.addEventListener('change', () => {
    settings.outputName = els.output.value;
    commit();
  });

  els.characterTone.addEventListener('click', () => setCharacter('tone'));
  els.characterNoise.addEventListener('click', () => setCharacter('noise'));
  els.earLeft.addEventListener('click', () => setEar('left'));
  els.earBoth.addEventListener('click', () => setEar('both'));
  els.earRight.addEventListener('click', () => setEar('right'));

  bindNudge('oct-down', (hz) => hz / 2);
  bindNudge('oct-up', (hz) => hz * 2);
  bindNudge('semi-down', (hz) => stepNote(hz, -1));
  bindNudge('semi-up', (hz) => stepNote(hz, 1));
  bindNudge('nudge-down', (hz) => hz * 0.99);
  bindNudge('nudge-up', (hz) => hz * 1.01);

  els.rulerTrack.addEventListener('pointerdown', (event) => {
    els.rulerTrack.setPointerCapture(event.pointerId);
    const rect = els.rulerTrack.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const { lowHz, highHz } = bandEdges(settings.centerHz, settings.widthOctaves);
    const nearEdge =
      Math.abs(x - positionFromHz(lowHz) * rect.width) < 14 ||
      Math.abs(x - positionFromHz(highHz) * rect.width) < 14;
    drag = nearEdge ? 'width' : 'center';
    els.rulerTrack.classList.add('is-dragging');
    applyDrag(hzFromClientX(event.clientX));
  });
  els.rulerTrack.addEventListener('pointermove', (event) => {
    if (drag === null) return;
    applyDrag(hzFromClientX(event.clientX));
  });
  const endDrag = () => {
    drag = null;
    els.rulerTrack.classList.remove('is-dragging');
  };
  els.rulerTrack.addEventListener('pointerup', endDrag);
  els.rulerTrack.addEventListener('pointercancel', endDrag);

  els.notchToggle.addEventListener('click', () => {
    settings.notchEnabled = !settings.notchEnabled;
    settings.notchOnUntil = settings.notchEnabled ? Date.now() + NOTCH_LIMIT_MS : null;
    commit();
  });
  els.deviceToggle.addEventListener('click', () => {
    void guard(async () => {
      if (device.running) {
        applyDeviceState(await post('/api/stop'));
        setStatus('Stopped. Windows is back on the previous playback device.');
        return;
      }
      engine.stopProbe();
      renderProbe();
      applyDeviceState(await post('/api/start', payload()));
      if (device.error) setStatus(device.error, true);
      else setStatus('The Notch device is the Windows playback default. Stop it to hand audio back.');
    });
  });
  els.installCable.addEventListener('click', () => {
    void guard(async () => {
      await post('/api/install');
      setStatus('Allow the Windows permission prompt, then click Install Driver. Come back here and start the device.');
    });
  });

  document.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName;
    if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
      if (tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (target instanceof HTMLInputElement && target.type !== 'range') return;
      if (target instanceof HTMLInputElement && target.id !== 'freq') return;
      event.preventDefault();
      settings.centerHz = stepNote(settings.centerHz, event.code === 'ArrowRight' ? 1 : -1);
      commit();
      return;
    }
    if (event.code !== 'Space') return;
    if (tag === 'INPUT' || tag === 'BUTTON' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    event.preventDefault();
    if (tab === 'match') els.probeToggle.click();
    else if (!els.deviceToggle.disabled) els.deviceToggle.click();
  });
}

function showTab(next: 'match' | 'listen'): void {
  tab = next;
  els.panelMatch.hidden = next !== 'match';
  els.panelListen.hidden = next !== 'listen';
  if (next === 'match') {
    els.tabMatch.setAttribute('aria-current', 'page');
    els.tabListen.removeAttribute('aria-current');
  } else {
    els.tabListen.setAttribute('aria-current', 'page');
    els.tabMatch.removeAttribute('aria-current');
    engine.stopProbe();
  }
  renderProbe();
  renderDevice();
}

function setCharacter(character: Character): void {
  settings.character = character;
  commit();
}

function setEar(ear: Ear): void {
  settings.ear = ear;
  commit();
}

function bindNudge(id: string, map: (hz: number) => number): void {
  must<HTMLButtonElement>(id).addEventListener('click', () => {
    settings.centerHz = clamp(map(settings.centerHz), FREQ_MIN_HZ, FREQ_MAX_HZ);
    commit();
  });
}

function applyDrag(hz: number): void {
  if (drag === 'width') {
    const span = Math.abs(Math.log2(hz / settings.centerHz)) * 2;
    settings.widthOctaves = clamp(span, WIDTH_MIN_OCT, WIDTH_MAX_OCT);
  } else {
    settings.centerHz = clamp(hz, FREQ_MIN_HZ, FREQ_MAX_HZ);
  }
  commit();
}

function commit(): void {
  settings = {
    ...settings,
    centerHz: clamp(settings.centerHz, FREQ_MIN_HZ, FREQ_MAX_HZ),
    widthOctaves: clamp(settings.widthOctaves, WIDTH_MIN_OCT, WIDTH_MAX_OCT),
  };
  saveSettings(settings);
  engine.setProbe({
    centerHz: settings.centerHz,
    widthOctaves: settings.widthOctaves,
    kind: settings.character,
    ear: settings.ear,
    level: settings.toneLevel,
  });
  renderMatch();
  renderDevice();
  if (device.online) void pushSettings();
}

function payload(): Record<string, unknown> {
  return {
    outputKey: settings.outputName,
    centerHz: settings.centerHz,
    widthOctaves: settings.widthOctaves,
    notchEnabled: settings.notchEnabled,
    gain: settings.musicLevel,
  };
}

function applyControls(): void {
  els.freq.value = String(Math.round(positionFromHz(settings.centerHz) * 1000));
  els.width.value = String(settings.widthOctaves);
  els.toneLevel.value = String(Math.round((settings.toneLevel / TONE_LEVEL_MAX) * 100));
  els.outputLevel.value = String(Math.round(settings.musicLevel * 100));
}

function renderMatch(): void {
  const edges = bandEdges(settings.centerHz, settings.widthOctaves);
  els.readoutHz.textContent = formatHz(settings.centerHz);
  els.readoutNote.textContent = noteLabel(settings.centerHz);
  els.readoutRange.textContent = `Removes ${formatRange(edges.lowHz, edges.highHz)} · ${formatOctaves(settings.widthOctaves)}`;
  if (document.activeElement !== els.freq) {
    els.freq.value = String(Math.round(positionFromHz(settings.centerHz) * 1000));
  }
  els.freq.setAttribute('aria-valuetext', formatHz(settings.centerHz));
  if (document.activeElement !== els.width) els.width.value = String(settings.widthOctaves);
  els.width.setAttribute('aria-valuetext', formatOctaves(settings.widthOctaves));
  els.widthLabel.textContent = formatOctaves(settings.widthOctaves);
  const warning = matchWarning(settings.centerHz);
  els.matchWarning.hidden = warning === null;
  els.matchWarning.textContent = warning ?? '';
  els.routeWarning.hidden = !device.running;
  paintWindow(edges.lowHz, edges.highHz);
  press(els.characterTone, settings.character === 'tone');
  press(els.characterNoise, settings.character === 'noise');
  press(els.earLeft, settings.ear === 'left');
  press(els.earBoth, settings.ear === 'both');
  press(els.earRight, settings.ear === 'right');
  renderProbe();
}

function renderTimer(): void {
  if (!settings.notchEnabled || settings.notchOnUntil == null) {
    els.notchTimer.hidden = true;
    return;
  }
  els.notchTimer.hidden = false;
  els.notchTimer.textContent = formatCountdown(settings.notchOnUntil - Date.now());
}

function tickNotch(): void {
  const windowState = resolveNotchWindow(Date.now(), settings.notchEnabled, settings.notchOnUntil);
  if (!windowState.expired) {
    renderTimer();
    return;
  }
  settings.notchEnabled = false;
  settings.notchOnUntil = null;
  commit();
  setStatus('The notch turned off after 15 minutes.');
}

function renderProbe(): void {
  const playing = engine.probePlaying;
  els.probeToggle.textContent = playing ? 'Stop test tone' : 'Play test tone';
  els.probeToggle.setAttribute('aria-pressed', playing ? 'true' : 'false');
  els.probeToggle.classList.toggle('is-on', playing);
}

function renderDevice(): void {
  const edges = bandEdges(settings.centerHz, settings.widthOctaves);
  const range = `${formatRange(edges.lowHz, edges.highHz)} around ${formatHz(settings.centerHz)}`;
  els.notchSummary.textContent = settings.notchEnabled ? range : `${range} (notch off)`;
  els.notchToggle.setAttribute('aria-pressed', settings.notchEnabled ? 'true' : 'false');
  els.notchToggleLabel.textContent = settings.notchEnabled ? 'Notch on' : 'Notch off';
  renderTimer();
  els.routeWarning.hidden = !device.running;

  const keys = device.outputs.map((item) => item.key).join('|');
  if (keys !== outputKeys) {
    outputKeys = keys;
    const options = [new Option('Whatever Windows is using now', '')];
    for (const item of device.outputs) options.push(new Option(item.name, item.key));
    els.output.replaceChildren(...options);
  }
  if (document.activeElement !== els.output) {
    const known = Array.from(els.output.options).some((option) => option.value === settings.outputName);
    els.output.value = known ? settings.outputName : '';
  }

  els.installCable.hidden = !deviceKnown || device.cableInstalled || !device.installerFound;
  els.deviceToggle.disabled = !deviceKnown || !device.online || !device.cableInstalled;
  els.deviceToggle.textContent = device.running ? 'Stop device' : 'Start device';
  els.deviceDot.className = device.running ? 'dot is-on' : device.online ? 'dot is-wait' : 'dot';

  if (!deviceKnown) {
    els.deviceText.textContent = 'Checking the playback device…';
  } else if (!device.online) {
    els.deviceText.textContent = 'The device service is not running. Start the app with npm run dev.';
  } else if (!device.cableInstalled) {
    els.deviceText.textContent = device.installerFound
      ? 'Install the virtual cable once. Notch then shows up as a Windows playback device.'
      : 'No virtual cable was found, so Windows has nowhere to send audio.';
  } else if (device.running) {
    const heard = device.outputName || 'the previous speakers';
    els.deviceText.textContent = `Device is on. Apps play into ${device.cableName ?? 'the cable'}, and you hear them through ${heard}.`;
  } else {
    els.deviceText.textContent = 'Start the device to send Windows audio through the notch.';
  }
  if (device.error) els.deviceText.textContent = device.error;
}

async function refreshDevice(): Promise<void> {
  const wasOnline = device.online;
  try {
    const response = await fetch(`${DEVICE_API}/api/state`);
    if (!response.ok) throw new Error('status');
    deviceKnown = true;
    applyDeviceState({ ...(await response.json()), online: true });
    if (!wasOnline) void pushSettings();
  } catch {
    deviceKnown = true;
    if (device.online || !wasOnline) applyDeviceState(EMPTY_DEVICE);
  }
}

async function pushSettings(): Promise<void> {
  try {
    applyDeviceState(await post('/api/settings', payload()));
  } catch {
    applyDeviceState(EMPTY_DEVICE);
  }
}

function applyDeviceState(next: DeviceState): void {
  device = {
    ...EMPTY_DEVICE,
    ...next,
    outputs: Array.isArray(next.outputs) ? next.outputs : [],
    spectrum: Array.isArray(next.spectrum) ? next.spectrum : [],
    online: next.online !== false,
  };
  renderDevice();
}

async function post(path: string, body?: unknown): Promise<DeviceState> {
  const response = await fetch(`${DEVICE_API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const data = (await response.json()) as DeviceState & { error?: string };
  if (!response.ok) throw new Error(data.error || 'The device could not do that.');
  return { ...data, online: true };
}

function tick(): void {
  if (!document.hidden) drawSpectrum();
  requestAnimationFrame(tick);
}

function drawSpectrum(): void {
  if (!spectrum || tab !== 'listen') return;
  const rect = els.spectrum.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const width = Math.max(1, Math.floor(rect.width * dpr));
  const height = Math.max(1, Math.floor(rect.height * dpr));
  if (els.spectrum.width !== width || els.spectrum.height !== height) {
    els.spectrum.width = width;
    els.spectrum.height = height;
  }
  spectrum.clearRect(0, 0, width, height);
  const edges = bandEdges(settings.centerHz, settings.widthOctaves);
  const x1 = positionFromHz(edges.lowHz) * width;
  const x2 = positionFromHz(edges.highHz) * width;
  spectrum.fillStyle = settings.notchEnabled ? 'rgba(224, 122, 95, 0.28)' : 'rgba(224, 122, 95, 0.08)';
  spectrum.fillRect(x1, 0, Math.max(1, x2 - x1), height);
  const bands = device.spectrum;
  if (!bands.length) return;
  spectrum.beginPath();
  spectrum.strokeStyle = '#e7a35a';
  spectrum.lineWidth = Math.max(1.5, dpr);
  for (let x = 0; x < width; x++) {
    const index = Math.min(bands.length - 1, Math.floor((x / width) * bands.length));
    const mag = (bands[index] ?? 0) / 255;
    const y = height - mag * (height - 8 * dpr) - 4 * dpr;
    if (x === 0) spectrum.moveTo(x, y);
    else spectrum.lineTo(x, y);
  }
  spectrum.stroke();
}

function paintWindow(lowHz: number, highHz: number): void {
  const start = positionFromHz(lowHz);
  const end = positionFromHz(highHz);
  els.rulerWindow.style.left = `${start * 100}%`;
  els.rulerWindow.style.width = `${Math.max(1.2, (end - start) * 100)}%`;
}

function placeMarks(container: HTMLElement): void {
  container.replaceChildren(
    ...MARKS.map((hz) => {
      const mark = document.createElement('span');
      const t = positionFromHz(hz);
      mark.textContent = shortHz(hz);
      mark.style.left = `${t * 100}%`;
      if (t < 0.04) mark.style.transform = 'translateX(0)';
      if (t > 0.96) mark.style.transform = 'translateX(-100%)';
      return mark;
    }),
  );
}

function hzFromClientX(clientX: number): number {
  const rect = els.rulerTrack.getBoundingClientRect();
  const t = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
  return hzFromPosition(t);
}

function press(button: HTMLButtonElement, on: boolean): void {
  button.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function setStatus(message: string, isError = false): void {
  els.status.textContent = message;
  els.status.classList.toggle('is-error', isError);
}

async function guard(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Something went wrong with the device.';
    setStatus(message, true);
  }
}

function must<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id}`);
  return node as T;
}

if (import.meta.env.DEV) {
  window.__notch = {
    getSettings: () => settings,
    probePlaying: () => engine.probePlaying,
    device: () => device,
  };
}

declare global {
  interface Window {
    __notch?: {
      getSettings: () => AppSettings;
      probePlaying: () => boolean;
      device: () => DeviceState;
    };
  }
}
