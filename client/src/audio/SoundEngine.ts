import {
  DEFAULT_AMBIENCE_VOLUME,
  DEFAULT_SFX_VOLUME,
  clampVolume,
  loadAudioSettings,
  saveAmbienceMuted,
  saveAmbienceVolume,
  saveSfxMuted,
  saveSfxVolume
} from './storage';
import {
  type SynthContext,
  createNoiseBuffer,
  createPinkNoiseBuffer,
  createReverbImpulse,
  createSaturationCurve,
  synthAbilityTrigger,
  synthCannonFire,
  synthDefeatStinger,
  synthHitExplosion,
  synthMapPing,
  synthShipRepair,
  synthShipSunk,
  synthSonarPing,
  synthUiClick,
  synthVictoryFanfare,
  synthWaterSplash
} from './synths';

export type SoundId =
  | 'sonarPing'
  | 'cannonFire'
  | 'shellWhistle'
  | 'waterSplash'
  | 'hitExplosion'
  | 'shipSunk'
  | 'shipRepair'
  | 'abilityTrigger'
  | 'mapPing'
  | 'uiClick'
  | 'victoryFanfare'
  | 'defeatStinger';

export interface SoundEngineApi {
  unlock(): void;
  play(id: SoundId): void;
  sonarPing(): void;
  cannonFire(): void;
  shellWhistle(): void;
  waterSplash(): void;
  hitExplosion(): void;
  shipSunk(): void;
  shipRepair(): void;
  abilityTrigger(): void;
  mapPing(): void;
  uiClick(): void;
  victoryFanfare(): void;
  defeatStinger(): void;
  startAmbience(): void;
  stopAmbience(): void;
  // Bus 1: Combat / SFX
  getSfxVolume(): number;
  setSfxVolume(volume: number): void;
  isSfxMuted(): boolean;
  setSfxMuted(muted: boolean): void;
  toggleSfxMute(): boolean;
  // Bus 2: Ocean / Ambience
  getAmbienceVolume(): number;
  setAmbienceVolume(volume: number): void;
  isAmbienceMuted(): boolean;
  setAmbienceMuted(muted: boolean): void;
  toggleAmbienceMute(): boolean;
  // Legacy aliases (mapped to SFX bus)
  getVolume(): number;
  setVolume(volume: number): void;
  isMuted(): boolean;
  setMuted(muted: boolean): void;
  toggleMute(): boolean;
}

type AudioContextConstructor = new () => AudioContext;

function resolveAudioContextConstructor(): AudioContextConstructor | null {
  try {
    if (typeof window === 'undefined') {
      return null;
    }
    const win = window as Window & {
      AudioContext?: AudioContextConstructor;
      webkitAudioContext?: AudioContextConstructor;
    };
    if (typeof win.AudioContext === 'function') {
      return win.AudioContext;
    }
    if (typeof win.webkitAudioContext === 'function') {
      return win.webkitAudioContext;
    }
    return null;
  } catch {
    return null;
  }
}

const SYNTH_HANDLERS: Record<SoundId, (synth: SynthContext) => void> = {
  sonarPing: synthSonarPing,
  cannonFire: synthCannonFire,
  shellWhistle: () => {
    // Handled primarily by sfx/whistle.mp3; silent no-op fallback if unavailable
  },
  waterSplash: synthWaterSplash,
  hitExplosion: synthHitExplosion,
  shipSunk: synthShipSunk,
  shipRepair: synthShipRepair,
  abilityTrigger: synthAbilityTrigger,
  mapPing: synthMapPing,
  uiClick: synthUiClick,
  victoryFanfare: synthVictoryFanfare,
  defeatStinger: synthDefeatStinger
};

const AUDIO_ASSET_VERSION = 'hd2';

/**
 * Next-level 44.1 kHz naval warfare audio suite under `client/public/assets/audio/` (.ogg)
 * with legacy fallback under `client/public/sfx/`.
 * Supports multiple variants per SoundId (random selection + ±4% pitch variation).
 */
const SAMPLE_FILE_MAP: Partial<Record<SoundId, readonly string[]>> = {
  cannonFire: [
    `assets/audio/cannon_01.ogg?v=${AUDIO_ASSET_VERSION}`,
    `assets/audio/cannon_02.ogg?v=${AUDIO_ASSET_VERSION}`,
    `assets/audio/cannon_03.ogg?v=${AUDIO_ASSET_VERSION}`
  ],
  shellWhistle: ['sfx/whistle.mp3'],
  hitExplosion: [
    `assets/audio/hit_01.ogg?v=${AUDIO_ASSET_VERSION}`,
    `assets/audio/hit_02.ogg?v=${AUDIO_ASSET_VERSION}`,
    `assets/audio/hit_03.ogg?v=${AUDIO_ASSET_VERSION}`
  ],
  waterSplash: [
    `assets/audio/splash_01.ogg?v=${AUDIO_ASSET_VERSION}`,
    `assets/audio/splash_02.ogg?v=${AUDIO_ASSET_VERSION}`,
    `assets/audio/splash_03.ogg?v=${AUDIO_ASSET_VERSION}`
  ],
  shipSunk: [`assets/audio/ship_sinking.ogg?v=${AUDIO_ASSET_VERSION}`],
  shipRepair: ['sfx/repair.mp3'],
  sonarPing: [`assets/audio/sonar_ping.ogg?v=${AUDIO_ASSET_VERSION}`]
};

const OCEAN_SAMPLE_PATHS = [
  `assets/audio/ocean_ambient.ogg?v=${AUDIO_ASSET_VERSION}`,
  'sfx/ocean.mp3'
] as const;

/** Subtle, rare maritime ambient one-shots scheduled every ~18-40s with light stereo pan. */
const AMBIENT_ONESHOT_PATHS = [
  `assets/audio/amb_seagulls.ogg?v=${AUDIO_ASSET_VERSION}`,
  `assets/audio/amb_hull_creak.ogg?v=${AUDIO_ASSET_VERSION}`,
  `assets/audio/amb_distant_sonar.ogg?v=${AUDIO_ASSET_VERSION}`,
  `assets/audio/amb_water_lap.ogg?v=${AUDIO_ASSET_VERSION}`
] as const;

/** Per-effect gain trim & reverb send balance for punchy, clear combat mix. */
const SAMPLE_MIX_TRIM: Partial<Record<SoundId, { gain: number; reverb: number }>> = {
  cannonFire: { gain: 0.98, reverb: 0.16 },
  shellWhistle: { gain: 0.42, reverb: 0.12 },
  hitExplosion: { gain: 0.98, reverb: 0.20 },
  waterSplash: { gain: 0.88, reverb: 0.14 },
  shipSunk: { gain: 0.98, reverb: 0.24 },
  shipRepair: { gain: 0.94, reverb: 0.22 },
  sonarPing: { gain: 0.76, reverb: 0.24 }
};

interface OceanAmbienceNodes {
  source: AudioBufferSourceNode;
  lfo?: OscillatorNode;
  lfoGain?: GainNode;
  filter?: BiquadFilterNode;
  gain: GainNode;
  isRealSample: boolean;
}

function resolveSampleUrl(relativePath: string): string {
  try {
    const base =
      (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
    const normalizedBase = base.endsWith('/') ? base : `${base}/`;
    return `${normalizedBase}${relativePath}`;
  } catch {
    return `/${relativePath}`;
  }
}

export class SoundEngine implements SoundEngineApi {
  private ctx: AudioContext | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private sfxBus: GainNode | null = null;
  private oceanBus: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private saturatorCurve: Float32Array<ArrayBuffer> | null = null;

  private ambienceNodes: OceanAmbienceNodes | null = null;
  private ambienceRequested = false;

  private sampleBuffers = new Map<SoundId, AudioBuffer[]>();
  private lastVariantIndex = new Map<SoundId, number>();
  private oceanBuffer: AudioBuffer | null | undefined = undefined;
  private ambientOneShotBuffers: AudioBuffer[] = [];
  private lastAmbientOneShotIdx = -1;
  private ambientOneShotTimer: number | null = null;
  private samplesLoading = false;

  private unlocked = false;
  private sfxVolume: number;
  private sfxMuted: boolean;
  private ambienceVolume: number;
  private ambienceMuted: boolean;

  constructor() {
    const settings = loadAudioSettings();
    this.sfxVolume = settings.sfxVolume;
    this.sfxMuted = settings.sfxMuted;
    this.ambienceVolume = settings.ambienceVolume;
    this.ambienceMuted = settings.ambienceMuted;
  }

  private ensureContext(): SynthContext | null {
    if (
      this.ctx &&
      this.sfxBus &&
      this.oceanBus &&
      this.reverbSend &&
      this.noiseBuffer &&
      this.pinkNoiseBuffer &&
      this.saturatorCurve
    ) {
      if (this.ctx.state === 'closed') {
        this.resetContextState();
      } else {
        return {
          ctx: this.ctx,
          destination: this.sfxBus,
          reverbSend: this.reverbSend,
          noiseBuffer: this.noiseBuffer,
          pinkNoiseBuffer: this.pinkNoiseBuffer,
          saturatorCurve: this.saturatorCurve
        };
      }
    }

    const AudioCtx = resolveAudioContextConstructor();
    if (!AudioCtx) {
      return null;
    }

    try {
      const ctx = new AudioCtx();

      // Master Brickwall Limiter protecting against clipping during heavy salvos
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -2.5;
      limiter.knee.value = 4;
      limiter.ratio.value = 16;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.08;
      limiter.connect(ctx.destination);

      // Bus 1: Combat / SFX -> Master Limiter
      const sfxBus = ctx.createGain();
      sfxBus.gain.value = this.sfxMuted ? 0 : this.sfxVolume;
      sfxBus.connect(limiter);

      // Bus 2: Ocean / Waves Ambience -> Master Limiter (fully independent of SFX)
      const oceanBus = ctx.createGain();
      oceanBus.gain.value = this.computeOceanBusGain();
      oceanBus.connect(limiter);

      // Procedural stereo reverb send feeding back into SFX bus
      const reverbSend = ctx.createGain();
      reverbSend.gain.value = 1.0;

      const convolver = ctx.createConvolver();
      convolver.buffer = createReverbImpulse(ctx, 1.45, 2.6);

      const reverbReturn = ctx.createGain();
      reverbReturn.gain.value = 0.28;

      reverbSend.connect(convolver);
      convolver.connect(reverbReturn);
      reverbReturn.connect(sfxBus);

      this.ctx = ctx;
      this.masterLimiter = limiter;
      this.sfxBus = sfxBus;
      this.oceanBus = oceanBus;
      this.reverbSend = reverbSend;
      this.noiseBuffer = createNoiseBuffer(ctx, 3.0);
      this.pinkNoiseBuffer = createPinkNoiseBuffer(ctx, 4.0);
      this.saturatorCurve = createSaturationCurve(3.2);

      // Preload all 7 CC0/PD audio samples from public/sfx/
      this.preloadSamples(ctx);

      // Start ocean ambience if it was requested before audio unlock
      if (this.ambienceRequested && !this.ambienceNodes) {
        this.createAmbienceGraph(ctx, oceanBus);
      }

      return {
        ctx: this.ctx,
        destination: this.sfxBus,
        reverbSend: this.reverbSend,
        noiseBuffer: this.noiseBuffer,
        pinkNoiseBuffer: this.pinkNoiseBuffer,
        saturatorCurve: this.saturatorCurve
      };
    } catch {
      return null;
    }
  }

  private resetContextState(): void {
    this.stopAmbienceNodes();
    this.ctx = null;
    this.masterLimiter = null;
    this.sfxBus = null;
    this.oceanBus = null;
    this.reverbSend = null;
    this.noiseBuffer = null;
    this.pinkNoiseBuffer = null;
    this.saturatorCurve = null;
    this.sampleBuffers.clear();
    this.lastVariantIndex.clear();
    this.oceanBuffer = undefined;
    this.ambientOneShotBuffers = [];
    this.lastAmbientOneShotIdx = -1;
    this.clearAmbientOneShotTimer();
    this.samplesLoading = false;
  }

  private async fetchAndDecode(ctx: AudioContext, relPath: string): Promise<AudioBuffer | null> {
    try {
      const url = resolveSampleUrl(relPath);
      const res = await fetch(url);
      if (!res.ok) return null;
      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('application/json')) {
        return null;
      }
      const buf = await res.arrayBuffer();
      if (buf.byteLength < 64) return null;
      return await ctx.decodeAudioData(buf);
    } catch {
      return null;
    }
  }

  private preloadSamples(ctx: AudioContext): void {
    if (this.samplesLoading || typeof fetch !== 'function') {
      return;
    }
    this.samplesLoading = true;

    const entries = Object.entries(SAMPLE_FILE_MAP) as Array<[SoundId, readonly string[]]>;
    for (const [id, paths] of entries) {
      if (this.sampleBuffers.has(id)) continue;
      this.sampleBuffers.set(id, []);
      for (const relPath of paths) {
        this.fetchAndDecode(ctx, relPath).then((decoded) => {
          if (!decoded) return;
          const list = this.sampleBuffers.get(id);
          if (list) list.push(decoded);
        });
      }
    }

    if (this.oceanBuffer === undefined) {
      (async () => {
        let decoded: AudioBuffer | null = null;
        for (const relPath of OCEAN_SAMPLE_PATHS) {
          decoded = await this.fetchAndDecode(ctx, relPath);
          if (decoded) break;
        }
        this.oceanBuffer = decoded;
        // If ambience is already playing on pink-noise fallback, seamlessly swap to real ocean loop
        if (
          decoded &&
          this.ambienceRequested &&
          this.ctx === ctx &&
          this.oceanBus &&
          this.ambienceNodes &&
          !this.ambienceNodes.isRealSample
        ) {
          this.stopAmbienceNodes();
          this.createAmbienceGraph(ctx, this.oceanBus);
        }
      })();
    }

    // Preload subtle rare maritime background one-shots (seagulls, hull creak, distant sonar, water lap)
    for (const relPath of AMBIENT_ONESHOT_PATHS) {
      this.fetchAndDecode(ctx, relPath).then((decoded) => {
        if (!decoded || this.ctx !== ctx) return;
        this.ambientOneShotBuffers.push(decoded);
        if (this.ambienceRequested && this.ambientOneShotTimer === null) {
          this.scheduleNextAmbientOneShot(true);
        }
      });
    }
  }

  private clearAmbientOneShotTimer(): void {
    if (this.ambientOneShotTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.ambientOneShotTimer);
    }
    this.ambientOneShotTimer = null;
  }

  private scheduleNextAmbientOneShot(isInitial = false): void {
    if (typeof window === 'undefined') return;
    this.clearAmbientOneShotTimer();
    if (!this.ambienceRequested) return;

    // Gentle randomized interval: 18-40s between ambient one-shots (initial 12-22s)
    const delayMs = isInitial
      ? 12000 + Math.random() * 10000
      : 18000 + Math.random() * 22000;

    this.ambientOneShotTimer = window.setTimeout(() => {
      this.ambientOneShotTimer = null;
      if (!this.ambienceRequested) return;
      this.triggerAmbientOneShot();
      this.scheduleNextAmbientOneShot(false);
    }, delayMs);
  }

  private triggerAmbientOneShot(): void {
    if (
      !this.ctx ||
      !this.oceanBus ||
      this.ctx.state !== 'running' ||
      this.ambienceMuted ||
      this.ambienceVolume <= 0 ||
      this.ambientOneShotBuffers.length === 0
    ) {
      return;
    }

    try {
      const count = this.ambientOneShotBuffers.length;
      let idx = Math.floor(Math.random() * count);
      if (count > 1 && idx === this.lastAmbientOneShotIdx) {
        idx = (idx + 1 + Math.floor(Math.random() * (count - 1))) % count;
      }
      this.lastAmbientOneShotIdx = idx;
      const buf = this.ambientOneShotBuffers[idx]!;

      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.96 + Math.random() * 0.08;

      // Subtle low level riding gently over the quiet ocean bed
      const gain = this.ctx.createGain();
      gain.gain.value = 0.30 + Math.random() * 0.14;

      src.connect(gain);
      if (typeof this.ctx.createStereoPanner === 'function') {
        const panner = this.ctx.createStereoPanner();
        panner.pan.value = (Math.random() * 2 - 1) * 0.65;
        gain.connect(panner);
        panner.connect(this.oceanBus);
      } else {
        gain.connect(this.oceanBus);
      }
      src.start(this.ctx.currentTime);
    } catch {
      // Non-fatal ambient detail
    }
  }

  private computeOceanBusGain(): number {
    if (this.ambienceMuted || this.ambienceVolume <= 0) {
      return 0;
    }
    // Calm, unobtrusive headroom so peaceful sea swells sit softly beneath combat SFX
    return this.ambienceVolume * 0.24;
  }

  private createAmbienceGraph(ctx: AudioContext, oceanBus: GainNode): void {
    try {
      const realOcean = this.oceanBuffer;
      if (realOcean) {
        const source = ctx.createBufferSource();
        source.buffer = realOcean;
        source.loop = true;

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        gain.gain.linearRampToValueAtTime(1.0, ctx.currentTime + 1.2);

        source.connect(gain);
        gain.connect(oceanBus);
        source.start();

        this.ambienceNodes = { source, gain, isRealSample: true };
        return;
      }

      if (!this.pinkNoiseBuffer) return;

      // Fallback procedural ocean swell while ocean.mp3 loads
      const source = ctx.createBufferSource();
      source.buffer = this.pinkNoiseBuffer;
      source.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.7;
      filter.frequency.value = 420;

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.14;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 180;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.22, ctx.currentTime + 1.2);

      source.connect(filter);
      filter.connect(gain);
      gain.connect(oceanBus);

      source.start();
      lfo.start();

      this.ambienceNodes = { source, lfo, lfoGain, filter, gain, isRealSample: false };
    } catch {
      // Non-fatal
    }
  }

  private stopAmbienceNodes(): void {
    if (!this.ambienceNodes) return;
    const nodes = this.ambienceNodes;
    this.ambienceNodes = null;
    try {
      if (this.ctx) {
        const now = this.ctx.currentTime;
        nodes.gain.gain.cancelScheduledValues(now);
        nodes.gain.gain.setTargetAtTime(0.0001, now, 0.18);
        window.setTimeout(() => {
          try {
            nodes.source.stop();
            nodes.lfo?.stop();
            nodes.source.disconnect();
            nodes.lfo?.disconnect();
            nodes.filter?.disconnect();
            nodes.gain.disconnect();
          } catch {
            // Already stopped
          }
        }, 650);
      } else {
        nodes.source.stop();
        nodes.lfo?.stop();
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  private syncSfxBusGain(): void {
    if (!this.ctx || !this.sfxBus) return;
    try {
      const target = this.sfxMuted ? 0 : this.sfxVolume;
      this.sfxBus.gain.setTargetAtTime(target, this.ctx.currentTime, 0.015);
    } catch {
      // Ignore if context is closing
    }
  }

  private syncOceanBusGain(): void {
    if (!this.ctx || !this.oceanBus) return;
    try {
      const target = this.computeOceanBusGain();
      this.oceanBus.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
    } catch {
      // Ignore
    }
  }

  unlock(): void {
    const synth = this.ensureContext();
    if (!synth) return;

    const { ctx } = synth;
    try {
      if (ctx.state === 'suspended') {
        const result = ctx.resume();
        if (result && typeof result.catch === 'function') {
          result.catch(() => {
            // Ignore autoplay restriction errors
          });
        }
      }

      if (!this.unlocked) {
        const silentBuffer = ctx.createBuffer(1, 1, ctx.sampleRate);
        const src = ctx.createBufferSource();
        src.buffer = silentBuffer;
        src.connect(ctx.destination);
        src.start(0);
        this.unlocked = true;
      }

      if (this.ambienceRequested && !this.ambienceNodes && this.oceanBus) {
        this.createAmbienceGraph(ctx, this.oceanBus);
      }
      if (this.ambienceRequested && this.ambientOneShotTimer === null) {
        this.scheduleNextAmbientOneShot(true);
      }
    } catch {
      // Keep unlock strictly safe
    }
  }

  startAmbience(): void {
    this.ambienceRequested = true;
    const synth = this.ensureContext();
    if (!synth) return;
    if (!this.ambienceNodes && this.oceanBus) {
      this.createAmbienceGraph(synth.ctx, this.oceanBus);
    }
    if (this.ambientOneShotTimer === null) {
      this.scheduleNextAmbientOneShot(true);
    }
  }

  stopAmbience(): void {
    this.ambienceRequested = false;
    this.clearAmbientOneShotTimer();
    this.stopAmbienceNodes();
  }

  play(id: SoundId): void {
    if (this.sfxMuted || this.sfxVolume <= 0) {
      return;
    }

    const synth = this.ensureContext();
    if (!synth) {
      return;
    }

    try {
      if (synth.ctx.state === 'suspended') {
        const result = synth.ctx.resume();
        if (result && typeof result.catch === 'function') {
          result.catch(() => {
            // Ignore autoplay restriction errors
          });
        }
      }

      const variants = this.sampleBuffers.get(id);
      if (variants && variants.length > 0) {
        let pickIdx = Math.floor(Math.random() * variants.length);
        if (variants.length > 1 && this.lastVariantIndex.get(id) === pickIdx) {
          pickIdx = (pickIdx + 1 + Math.floor(Math.random() * (variants.length - 1))) % variants.length;
        }
        this.lastVariantIndex.set(id, pickIdx);
        const sample = variants[pickIdx]!;

        const src = synth.ctx.createBufferSource();
        src.buffer = sample;

        // Minimal ±4% pitch variation so repeated combat shots stay clear & punchy
        src.playbackRate.value = 0.96 + Math.random() * 0.08;

        const trim = SAMPLE_MIX_TRIM[id] ?? { gain: 0.9, reverb: 0.2 };
        const g = synth.ctx.createGain();
        g.gain.value = trim.gain;
        src.connect(g);
        g.connect(synth.destination);

        if (trim.reverb > 0) {
          const revSend = synth.ctx.createGain();
          revSend.gain.value = trim.reverb;
          g.connect(revSend);
          revSend.connect(synth.reverbSend);
        }

        src.start(synth.ctx.currentTime);
        return;
      }

      SYNTH_HANDLERS[id](synth);
    } catch {
      // Never crash gameplay loop due to audio errors
    }
  }

  sonarPing(): void {
    this.play('sonarPing');
  }

  cannonFire(): void {
    this.play('cannonFire');
  }

  shellWhistle(): void {
    this.play('shellWhistle');
  }

  waterSplash(): void {
    this.play('waterSplash');
  }

  hitExplosion(): void {
    this.play('hitExplosion');
  }

  shipSunk(): void {
    this.play('shipSunk');
  }

  shipRepair(): void {
    this.play('shipRepair');
  }

  abilityTrigger(): void {
    this.play('abilityTrigger');
  }

  mapPing(): void {
    this.play('mapPing');
  }

  uiClick(): void {
    this.play('uiClick');
  }

  victoryFanfare(): void {
    this.play('victoryFanfare');
  }

  defeatStinger(): void {
    this.play('defeatStinger');
  }

  // ---- Bus 1: Combat / SFX ----
  getSfxVolume(): number {
    return this.sfxVolume;
  }

  setSfxVolume(volume: number): void {
    this.sfxVolume = clampVolume(volume, DEFAULT_SFX_VOLUME);
    saveSfxVolume(this.sfxVolume);
    this.syncSfxBusGain();
  }

  isSfxMuted(): boolean {
    return this.sfxMuted;
  }

  setSfxMuted(muted: boolean): void {
    this.sfxMuted = Boolean(muted);
    saveSfxMuted(this.sfxMuted);
    this.syncSfxBusGain();
  }

  toggleSfxMute(): boolean {
    this.setSfxMuted(!this.sfxMuted);
    return this.sfxMuted;
  }

  // ---- Bus 2: Ocean / Waves Ambience ----
  getAmbienceVolume(): number {
    return this.ambienceVolume;
  }

  setAmbienceVolume(volume: number): void {
    this.ambienceVolume = clampVolume(volume, DEFAULT_AMBIENCE_VOLUME);
    saveAmbienceVolume(this.ambienceVolume);
    this.syncOceanBusGain();
  }

  isAmbienceMuted(): boolean {
    return this.ambienceMuted;
  }

  setAmbienceMuted(muted: boolean): void {
    this.ambienceMuted = Boolean(muted);
    saveAmbienceMuted(this.ambienceMuted);
    this.syncOceanBusGain();
  }

  toggleAmbienceMute(): boolean {
    this.setAmbienceMuted(!this.ambienceMuted);
    return this.ambienceMuted;
  }

  // ---- Legacy aliases (delegated to SFX bus) ----
  getVolume(): number {
    return this.getSfxVolume();
  }

  setVolume(volume: number): void {
    this.setSfxVolume(volume);
  }

  isMuted(): boolean {
    return this.isSfxMuted();
  }

  setMuted(muted: boolean): void {
    this.setSfxMuted(muted);
  }

  toggleMute(): boolean {
    return this.toggleSfxMute();
  }
}
