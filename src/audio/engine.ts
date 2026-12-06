import type { Character, Ear } from '../profile';
import { bandpassQ, clamp, TONE_LEVEL_MAX } from './units';

export interface ProbeParams {
  centerHz: number;
  widthOctaves: number;
  kind: Character;
  ear: Ear;
  level: number;
}

/** Test tone for matching. System audio is filtered by the local playback device, not here. */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private toneGain: GainNode | null = null;
  private panner: StereoPannerNode | null = null;
  private bandpass: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private osc: OscillatorNode | null = null;
  private noise: AudioBufferSourceNode | null = null;
  private probeOn = false;
  private probeGen = 0;
  private probe: ProbeParams = {
    centerHz: 4000,
    widthOctaves: 1,
    kind: 'tone',
    ear: 'both',
    level: 0.08,
  };

  get probePlaying(): boolean {
    return this.probeOn;
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 48_000;
  }

  async unlock(): Promise<void> {
    if (typeof AudioContext === 'undefined') {
      throw new Error('This browser has no Web Audio support.');
    }
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.build(this.ctx);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  setProbe(next: ProbeParams): void {
    const kindChanged = next.kind !== this.probe.kind;
    this.probe = { ...next, level: clamp(next.level, 0, TONE_LEVEL_MAX) };
    if (!this.ctx) return;
    this.applyProbeParams();
    if (this.probeOn && kindChanged) {
      void this.startProbe();
    } else if (this.probeOn && this.toneGain) {
      this.ramp(this.toneGain.gain, this.probe.level);
    }
  }

  async startProbe(): Promise<void> {
    await this.unlock();
    if (this.probeOn && this.activeKind() === this.probe.kind) {
      this.applyProbeParams();
      if (this.toneGain) this.ramp(this.toneGain.gain, this.probe.level);
      return;
    }
    this.probeGen += 1;
    this.stopProbeSources();
    if (this.toneGain && this.ctx) {
      this.toneGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.toneGain.gain.setValueAtTime(0, this.ctx.currentTime);
    }
    this.startProbeSources();
    this.probeOn = true;
    if (this.toneGain) this.ramp(this.toneGain.gain, this.probe.level);
  }

  stopProbe(): void {
    this.probeOn = false;
    if (!this.ctx || !this.toneGain) return;
    const gen = (this.probeGen += 1);
    this.ramp(this.toneGain.gain, 0);
    window.setTimeout(() => {
      if (this.probeGen !== gen) return;
      this.stopProbeSources();
    }, 70);
  }

  private build(ctx: AudioContext): void {
    const master = ctx.createGain();
    this.toneGain = ctx.createGain();
    this.panner = ctx.createStereoPanner();
    this.bandpass = ctx.createBiquadFilter();
    this.bandpass.type = 'bandpass';
    this.bandpass.connect(this.panner);
    this.panner.connect(this.toneGain);
    this.toneGain.connect(master);
    master.connect(ctx.destination);
    this.toneGain.gain.value = 0;

    const noiseLength = ctx.sampleRate * 2;
    this.noiseBuffer = ctx.createBuffer(1, noiseLength, ctx.sampleRate);
    const noise = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < noiseLength; i++) noise[i] = (Math.random() * 2 - 1) * 0.18;
    this.applyProbeParams();
  }

  private applyProbeParams(): void {
    if (this.bandpass) {
      this.bandpass.frequency.value = clamp(this.probe.centerHz, 30, this.sampleRate / 2 - 50);
      this.bandpass.Q.value = bandpassQ(this.probe.widthOctaves);
    }
    if (this.osc) this.osc.frequency.value = this.probe.centerHz;
    if (this.panner) {
      this.panner.pan.value = this.probe.ear === 'left' ? -1 : this.probe.ear === 'right' ? 1 : 0;
    }
  }

  private activeKind(): Character | null {
    if (this.osc) return 'tone';
    if (this.noise) return 'noise';
    return null;
  }

  private startProbeSources(): void {
    if (!this.ctx || !this.panner || !this.bandpass) return;
    if (this.probe.kind === 'tone') {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = this.probe.centerHz;
      osc.connect(this.panner);
      osc.start();
      this.osc = osc;
      return;
    }
    if (!this.noiseBuffer) return;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    source.connect(this.bandpass);
    source.start();
    this.noise = source;
  }

  private stopProbeSources(): void {
    if (this.osc) {
      try {
        this.osc.stop();
      } catch {
        // Already stopped.
      }
      this.osc.disconnect();
      this.osc = null;
    }
    if (this.noise) {
      try {
        this.noise.stop();
      } catch {
        // Already stopped.
      }
      this.noise.disconnect();
      this.noise = null;
    }
  }

  private ramp(param: AudioParam, value: number): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.setTargetAtTime(value, now, 0.015);
    if (value === 0) param.setValueAtTime(0, now + 0.06);
  }
}
