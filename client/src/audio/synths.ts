export interface SynthContext {
  ctx: AudioContext;
  destination: AudioNode;
  reverbSend: AudioNode;
  noiseBuffer: AudioBuffer;
  pinkNoiseBuffer: AudioBuffer;
  saturatorCurve: Float32Array<ArrayBuffer>;
}

/**
 * Generates white noise buffer for sharp transients, splashes, and cracks.
 */
export function createNoiseBuffer(ctx: AudioContext, durationSeconds = 3.0): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSeconds));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

/**
 * Generates warm pink-ish noise buffer (Paul Kellet approximation) for explosions & ocean surf.
 */
export function createPinkNoiseBuffer(ctx: AudioContext, durationSeconds = 4.0): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSeconds));
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
  }
  return buffer;
}

/**
 * Generates a procedural stereo impulse response for the master ConvolverNode reverb tail.
 */
export function createReverbImpulse(
  ctx: AudioContext,
  durationSeconds = 1.45,
  decay = 2.6
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSeconds));
  const impulse = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch += 1) {
    const channelData = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i += 1) {
      const t = i / length;
      const env = Math.pow(1 - t, decay);
      const raw = (Math.random() * 2 - 1) * env;
      // Gentle darkening low-pass over time so the tail sounds warm and open-sea, not metallic
      const coeff = 0.25 + 0.55 * (1 - t);
      lp = lp + coeff * (raw - lp);
      channelData[i] = lp * 0.7;
    }
  }

  return impulse;
}

/**
 * Generates a soft-clipping tanh WaveShaper curve for punchy analog warmth.
 */
export function createSaturationCurve(drive = 3.2, samples = 1024): Float32Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buffer);
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i += 1) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

function createWhiteNoiseSource(
  synth: SynthContext,
  startTime: number,
  duration: number
): AudioBufferSourceNode {
  const src = synth.ctx.createBufferSource();
  src.buffer = synth.noiseBuffer;
  const maxOffset = Math.max(
    0,
    synth.noiseBuffer.duration - Math.min(duration, synth.noiseBuffer.duration)
  );
  const offset = maxOffset > 0 ? Math.random() * maxOffset : 0;
  src.start(startTime, offset, duration);
  return src;
}

function createPinkNoiseSource(
  synth: SynthContext,
  startTime: number,
  duration: number
): AudioBufferSourceNode {
  const src = synth.ctx.createBufferSource();
  src.buffer = synth.pinkNoiseBuffer;
  const maxOffset = Math.max(
    0,
    synth.pinkNoiseBuffer.duration - Math.min(duration, synth.pinkNoiseBuffer.duration)
  );
  const offset = maxOffset > 0 ? Math.random() * maxOffset : 0;
  src.start(startTime, offset, duration);
  return src;
}

function connectWithReverb(
  synth: SynthContext,
  node: AudioNode,
  reverbAmount: number
): void {
  node.connect(synth.destination);
  if (reverbAmount > 0) {
    const send = synth.ctx.createGain();
    send.gain.value = reverbAmount;
    node.connect(send);
    send.connect(synth.reverbSend);
  }
}

/**
 * Heavy naval cannon fire:
 * - Deep punch transient (140 Hz -> 35 Hz drop)
 * - Short punchy bandpass noise blast
 * - WaveShaper saturation for visceral cannon thump
 */
export function synthCannonFire(synth: SynthContext): void {
  const { ctx } = synth;
  const now = ctx.currentTime;

  const bus = ctx.createGain();
  bus.gain.setValueAtTime(1.0, now);

  const shaper = ctx.createWaveShaper();
  shaper.curve = synth.saturatorCurve;
  shaper.oversample = '2x';
  bus.connect(shaper);
  connectWithReverb(synth, shaper, 0.34);

  // Layer 1: Deep punch transient (140 Hz -> 35 Hz)
  const punch = ctx.createOscillator();
  punch.type = 'triangle';
  punch.frequency.setValueAtTime(140, now);
  punch.frequency.exponentialRampToValueAtTime(35, now + 0.21);

  const punchGain = ctx.createGain();
  punchGain.gain.setValueAtTime(0.0001, now);
  punchGain.gain.linearRampToValueAtTime(0.88, now + 0.005);
  punchGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

  punch.connect(punchGain);
  punchGain.connect(bus);
  punch.start(now);
  punch.stop(now + 0.34);

  // Sub-reinforcement sine
  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(92, now);
  sub.frequency.exponentialRampToValueAtTime(30, now + 0.26);

  const subGain = ctx.createGain();
  subGain.gain.setValueAtTime(0.0001, now);
  subGain.gain.linearRampToValueAtTime(0.55, now + 0.006);
  subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);

  sub.connect(subGain);
  subGain.connect(bus);
  sub.start(now);
  sub.stop(now + 0.32);

  // Layer 2: Short, punchy bandpass noise blast
  const blast = createWhiteNoiseSource(synth, now, 0.36);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.setValueAtTime(1.15, now);
  bp.frequency.setValueAtTime(980, now);
  bp.frequency.exponentialRampToValueAtTime(210, now + 0.28);

  const blastGain = ctx.createGain();
  blastGain.gain.setValueAtTime(0.0001, now);
  blastGain.gain.linearRampToValueAtTime(0.75, now + 0.003);
  blastGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

  blast.connect(bp);
  bp.connect(blastGain);
  blastGain.connect(bus);

  // Layer 3: Crisp muzzle crack & propellant air
  const crack = createWhiteNoiseSource(synth, now, 0.09);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.setValueAtTime(2100, now);

  const crackGain = ctx.createGain();
  crackGain.gain.setValueAtTime(0.0001, now);
  crackGain.gain.linearRampToValueAtTime(0.28, now + 0.002);
  crackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

  crack.connect(hp);
  hp.connect(crackGain);
  crackGain.connect(bus);
}

/**
 * Multi-stage cinematic hit explosion:
 * - Sharp armor impact crack
 * - Deep sub-bass boom (90 Hz -> 24 Hz) with saturation
 * - Long decaying lowpass-filtered rumble & debris roar
 */
export function synthHitExplosion(synth: SynthContext): void {
  const { ctx } = synth;
  const now = ctx.currentTime;

  const bus = ctx.createGain();
  bus.gain.setValueAtTime(1.0, now);
  connectWithReverb(synth, bus, 0.48);

  // Layer 1: Sharp impact crack
  const crack = createWhiteNoiseSource(synth, now, 0.14);
  const crackBp = ctx.createBiquadFilter();
  crackBp.type = 'bandpass';
  crackBp.frequency.setValueAtTime(1750, now);
  crackBp.Q.setValueAtTime(0.85, now);

  const crackGain = ctx.createGain();
  crackGain.gain.setValueAtTime(0.0001, now);
  crackGain.gain.linearRampToValueAtTime(0.72, now + 0.002);
  crackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

  crack.connect(crackBp);
  crackBp.connect(crackGain);
  crackGain.connect(bus);

  // Layer 2: Deep sub-bass boom (90 Hz -> 24 Hz) through waveshaper
  const subShaper = ctx.createWaveShaper();
  subShaper.curve = synth.saturatorCurve;
  subShaper.connect(bus);

  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(90, now);
  sub.frequency.exponentialRampToValueAtTime(24, now + 0.62);

  const subGain = ctx.createGain();
  subGain.gain.setValueAtTime(0.0001, now);
  subGain.gain.linearRampToValueAtTime(0.95, now + 0.008);
  subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);

  sub.connect(subGain);
  subGain.connect(subShaper);
  sub.start(now);
  sub.stop(now + 0.75);

  // Layer 3: Long decaying lowpass-filtered rumble / debris
  const rumble = createPinkNoiseSource(synth, now, 1.35);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.setValueAtTime(1.2, now);
  lp.frequency.setValueAtTime(1250, now);
  lp.frequency.exponentialRampToValueAtTime(95, now + 1.25);

  const rumbleGain = ctx.createGain();
  rumbleGain.gain.setValueAtTime(0.0001, now);
  rumbleGain.gain.linearRampToValueAtTime(0.88, now + 0.015);
  rumbleGain.gain.exponentialRampToValueAtTime(0.22, now + 0.45);
  rumbleGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.32);

  rumble.connect(lp);
  lp.connect(rumbleGain);
  rumbleGain.connect(bus);
}

/**
 * Water splash impact:
 * - Highpass-filtered white noise with fast attack
 * - Bubbling bandpass splash bursts
 * - Subtle submerged thud
 */
export function synthWaterSplash(synth: SynthContext): void {
  const { ctx } = synth;
  const now = ctx.currentTime;

  const bus = ctx.createGain();
  bus.gain.setValueAtTime(1.0, now);
  connectWithReverb(synth, bus, 0.28);

  // Layer 1: Highpass-filtered white noise with fast attack (surface spray)
  const spray = createWhiteNoiseSource(synth, now, 0.65);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.setValueAtTime(1650, now);
  hp.frequency.exponentialRampToValueAtTime(750, now + 0.55);

  const sprayGain = ctx.createGain();
  sprayGain.gain.setValueAtTime(0.0001, now);
  sprayGain.gain.linearRampToValueAtTime(0.36, now + 0.009);
  sprayGain.gain.exponentialRampToValueAtTime(0.08, now + 0.22);
  sprayGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);

  spray.connect(hp);
  hp.connect(sprayGain);
  sprayGain.connect(bus);

  // Layer 2: Bubbling bandpass splashes (staggered liquid bursts)
  const bubbleOffsets = [0.03, 0.11, 0.22];
  bubbleOffsets.forEach((offset, idx) => {
    const t = now + offset;
    const dur = 0.42 - idx * 0.06;
    const bubble = createWhiteNoiseSource(synth, t, dur);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(2.8, t);
    bp.frequency.setValueAtTime(780 + idx * 240, t);
    bp.frequency.exponentialRampToValueAtTime(2450 - idx * 220, t + dur * 0.8);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.24 - idx * 0.04, t + 0.035);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    bubble.connect(bp);
    bp.connect(g);
    g.connect(bus);
  });

  // Layer 3: Submerged water column thud
  const thud = ctx.createOscillator();
  thud.type = 'sine';
  thud.frequency.setValueAtTime(125, now);
  thud.frequency.exponentialRampToValueAtTime(42, now + 0.16);

  const thudGain = ctx.createGain();
  thudGain.gain.setValueAtTime(0.0001, now);
  thudGain.gain.linearRampToValueAtTime(0.28, now + 0.008);
  thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

  thud.connect(thudGain);
  thudGain.connect(bus);
  thud.start(now);
  thud.stop(now + 0.2);
}

/**
 * Ship sunk:
 * - Deep metallic hull groan / tearing metal
 * - Delayed secondary magazine explosion
 * - Short muffled underwater sonar / alarm pulse
 */
export function synthShipSunk(synth: SynthContext): void {
  const { ctx } = synth;
  const now = ctx.currentTime;

  const bus = ctx.createGain();
  bus.gain.setValueAtTime(1.0, now);
  connectWithReverb(synth, bus, 0.56);

  const scheduleExplosion = (offset: number, peak: number, startHz: number, dur: number): void => {
    const t = now + offset;
    const shaper = ctx.createWaveShaper();
    shaper.curve = synth.saturatorCurve;
    shaper.connect(bus);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startHz, t);
    osc.frequency.exponentialRampToValueAtTime(20, t + dur);

    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.linearRampToValueAtTime(peak, t + 0.01);
    og.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(og);
    og.connect(shaper);
    osc.start(t);
    osc.stop(t + dur + 0.05);

    const noise = createPinkNoiseSource(synth, t, dur);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(950, t);
    lp.frequency.exponentialRampToValueAtTime(80, t + dur);

    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.linearRampToValueAtTime(peak * 0.9, t + 0.015);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    noise.connect(lp);
    lp.connect(ng);
    ng.connect(bus);
  };

  // Primary hull breach + delayed secondary magazine explosion
  scheduleExplosion(0.0, 0.82, 92, 0.95);
  scheduleExplosion(0.38, 0.72, 78, 1.35);

  // Deep metallic groan / hull collapse (detuned sawtooth pair + resonant bandpass)
  const groanFilter = ctx.createBiquadFilter();
  groanFilter.type = 'bandpass';
  groanFilter.Q.setValueAtTime(4.2, now + 0.14);
  groanFilter.frequency.setValueAtTime(380, now + 0.14);
  groanFilter.frequency.exponentialRampToValueAtTime(95, now + 1.85);

  const groanGain = ctx.createGain();
  groanGain.gain.setValueAtTime(0.0001, now + 0.14);
  groanGain.gain.linearRampToValueAtTime(0.28, now + 0.36);
  groanGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.95);

  const groanShaper = ctx.createWaveShaper();
  groanShaper.curve = synth.saturatorCurve;
  groanFilter.connect(groanShaper);
  groanShaper.connect(groanGain);
  groanGain.connect(bus);

  [148, 153.5].forEach((freq) => {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, now + 0.14);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.3, now + 1.85);
    osc.connect(groanFilter);
    osc.start(now + 0.14);
    osc.stop(now + 2.0);
  });

  // Short muffled underwater sonar / klaxon alarm pulse
  const alarmStart = now + 0.75;
  const alarmLp = ctx.createBiquadFilter();
  alarmLp.type = 'lowpass';
  alarmLp.frequency.setValueAtTime(680, alarmStart);

  const alarmGain = ctx.createGain();
  alarmGain.gain.setValueAtTime(0.0001, alarmStart);
  alarmGain.gain.linearRampToValueAtTime(0.22, alarmStart + 0.03);
  alarmGain.gain.exponentialRampToValueAtTime(0.0001, alarmStart + 0.65);

  const alarmOsc = ctx.createOscillator();
  alarmOsc.type = 'triangle';
  alarmOsc.frequency.setValueAtTime(520, alarmStart);
  alarmOsc.frequency.exponentialRampToValueAtTime(390, alarmStart + 0.6);

  alarmOsc.connect(alarmLp);
  alarmLp.connect(alarmGain);
  alarmGain.connect(bus);
  alarmOsc.start(alarmStart);
  alarmOsc.stop(alarmStart + 0.68);
}

/**
 * Resonant active sonar ping:
 * - Pure fundamental sine + metallic overtones
 * - Long damped underwater feedback delay echo + reverb tail
 */
export function synthSonarPing(synth: SynthContext): void {
  const { ctx } = synth;
  const now = ctx.currentTime;

  const dryGain = ctx.createGain();
  dryGain.gain.setValueAtTime(0.0001, now);
  dryGain.gain.linearRampToValueAtTime(0.36, now + 0.006);
  dryGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.55);

  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(1320, now);
  osc.frequency.exponentialRampToValueAtTime(1292, now + 1.5);

  // Metallic overtone pair
  const overtone1 = ctx.createOscillator();
  overtone1.type = 'sine';
  overtone1.frequency.setValueAtTime(2640, now);
  const ot1Gain = ctx.createGain();
  ot1Gain.gain.setValueAtTime(0.09, now);
  ot1Gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);

  const overtone2 = ctx.createOscillator();
  overtone2.type = 'sine';
  overtone2.frequency.setValueAtTime(3990, now);
  const ot2Gain = ctx.createGain();
  ot2Gain.gain.setValueAtTime(0.04, now);
  ot2Gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

  // Long underwater feedback delay echo
  const delay = ctx.createDelay(1.2);
  delay.delayTime.setValueAtTime(0.27, now);
  const feedback = ctx.createGain();
  feedback.gain.setValueAtTime(0.46, now);
  const damp = ctx.createBiquadFilter();
  damp.type = 'lowpass';
  damp.frequency.setValueAtTime(1600, now);
  const wetGain = ctx.createGain();
  wetGain.gain.setValueAtTime(0.42, now);

  osc.connect(dryGain);
  overtone1.connect(ot1Gain);
  ot1Gain.connect(dryGain);
  overtone2.connect(ot2Gain);
  ot2Gain.connect(dryGain);

  connectWithReverb(synth, dryGain, 0.55);

  dryGain.connect(delay);
  delay.connect(damp);
  damp.connect(feedback);
  feedback.connect(delay);
  damp.connect(wetGain);
  connectWithReverb(synth, wetGain, 0.45);

  osc.start(now);
  overtone1.start(now);
  overtone2.start(now);
  osc.stop(now + 1.65);
  overtone1.stop(now + 0.5);
  overtone2.stop(now + 0.22);
}

/**
 * Crisp tactical CIC ability activation sound.
 */
export function synthAbilityTrigger(synth: SynthContext): void {
  const { ctx } = synth;
  const now = ctx.currentTime;

  const bus = ctx.createGain();
  bus.gain.setValueAtTime(1.0, now);
  connectWithReverb(synth, bus, 0.25);

  const tone1 = ctx.createOscillator();
  tone1.type = 'triangle';
  tone1.frequency.setValueAtTime(420, now);
  tone1.frequency.exponentialRampToValueAtTime(640, now + 0.09);

  const tone1Gain = ctx.createGain();
  tone1Gain.gain.setValueAtTime(0.0001, now);
  tone1Gain.gain.linearRampToValueAtTime(0.22, now + 0.01);
  tone1Gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

  tone1.connect(tone1Gain);
  tone1Gain.connect(bus);
  tone1.start(now);
  tone1.stop(now + 0.26);

  const tone2 = ctx.createOscillator();
  tone2.type = 'sine';
  tone2.frequency.setValueAtTime(860, now + 0.075);
  tone2.frequency.exponentialRampToValueAtTime(1180, now + 0.17);

  const tone2Gain = ctx.createGain();
  tone2Gain.gain.setValueAtTime(0.0001, now + 0.075);
  tone2Gain.gain.linearRampToValueAtTime(0.24, now + 0.09);
  tone2Gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);

  tone2.connect(tone2Gain);
  tone2Gain.connect(bus);
  tone2.start(now + 0.075);
  tone2.stop(now + 0.46);
}

/**
 * Unmistakable Ironclad arc-welding & steel armor repair synthesis fallback.
 * Combines crackling high-frequency welding sparks, metallic plate clanks,
 * and a warm ascending confirmation tone.
 */
export function synthShipRepair(synth: SynthContext): void {
  const { ctx, noiseBuffer } = synth;
  const now = ctx.currentTime;

  const bus = ctx.createGain();
  bus.gain.setValueAtTime(1.0, now);
  connectWithReverb(synth, bus, 0.26);

  // 1. Arc-welding crackle (bandpassed noise modulated by rapid pulses)
  const sparkSrc = ctx.createBufferSource();
  sparkSrc.buffer = noiseBuffer;
  const sparkBp = ctx.createBiquadFilter();
  sparkBp.type = 'bandpass';
  sparkBp.frequency.setValueAtTime(4200, now);
  sparkBp.Q.setValueAtTime(1.4, now);

  const sparkGain = ctx.createGain();
  sparkGain.gain.setValueAtTime(0.001, now);
  for (let i = 0; i < 16; i += 1) {
    const t = now + i * 0.11;
    sparkGain.gain.linearRampToValueAtTime(0.28 + (i % 3) * 0.06, t + 0.02);
    sparkGain.gain.exponentialRampToValueAtTime(0.04, t + 0.09);
  }
  sparkGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.0);

  sparkSrc.connect(sparkBp);
  sparkBp.connect(sparkGain);
  sparkGain.connect(bus);
  sparkSrc.start(now);
  sparkSrc.stop(now + 2.05);

  // 2. Metallic steel-plate clanks (3 rhythmic impacts)
  const clankTimes = [0.05, 0.42, 0.85];
  for (const ct of clankTimes) {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(540, now + ct);
    osc.frequency.exponentialRampToValueAtTime(190, now + ct + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now + ct);
    g.gain.linearRampToValueAtTime(0.32, now + ct + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + ct + 0.22);
    osc.connect(g);
    g.connect(bus);
    osc.start(now + ct);
    osc.stop(now + ct + 0.24);
  }

  // 3. Ascending armor-restored harmonic shimmer
  const chord = [330, 495, 660];
  for (let i = 0; i < chord.length; i += 1) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const startT = now + 0.35 + i * 0.14;
    osc.frequency.setValueAtTime(chord[i]!, startT);
    osc.frequency.exponentialRampToValueAtTime(chord[i]! * 1.12, startT + 0.9);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startT);
    g.gain.linearRampToValueAtTime(0.14, startT + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, startT + 1.05);
    osc.connect(g);
    g.connect(bus);
    osc.start(startT);
    osc.stop(startT + 1.1);
  }
}

/**
 * Short, clear radar marker ping.
 */
export function synthMapPing(synth: SynthContext): void {
  const { ctx } = synth;
  const now = ctx.currentTime;

  const bus = ctx.createGain();
  bus.gain.setValueAtTime(1.0, now);
  connectWithReverb(synth, bus, 0.22);

  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(980, now);
  osc.frequency.exponentialRampToValueAtTime(1060, now + 0.05);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.22, now + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

  osc.connect(gain);
  gain.connect(bus);
  osc.start(now);
  osc.stop(now + 0.24);

  const echo = ctx.createOscillator();
  echo.type = 'sine';
  echo.frequency.setValueAtTime(1060, now + 0.14);

  const echoGain = ctx.createGain();
  echoGain.gain.setValueAtTime(0.0001, now + 0.14);
  echoGain.gain.linearRampToValueAtTime(0.07, now + 0.148);
  echoGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

  echo.connect(echoGain);
  echoGain.connect(bus);
  echo.start(now + 0.14);
  echo.stop(now + 0.36);
}

/**
 * Subtle mechanical / tactile CIC switch click (dry).
 */
export function synthUiClick(synth: SynthContext): void {
  const { ctx, destination } = synth;
  const now = ctx.currentTime;

  const pop = ctx.createOscillator();
  pop.type = 'sine';
  pop.frequency.setValueAtTime(1680, now);
  pop.frequency.exponentialRampToValueAtTime(680, now + 0.024);

  const popGain = ctx.createGain();
  popGain.gain.setValueAtTime(0.0001, now);
  popGain.gain.linearRampToValueAtTime(0.11, now + 0.002);
  popGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);

  pop.connect(popGain);
  popGain.connect(destination);
  pop.start(now);
  pop.stop(now + 0.032);

  const tick = createWhiteNoiseSource(synth, now, 0.018);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.setValueAtTime(3200, now);

  const tickGain = ctx.createGain();
  tickGain.gain.setValueAtTime(0.0001, now);
  tickGain.gain.linearRampToValueAtTime(0.08, now + 0.001);
  tickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);

  tick.connect(hp);
  hp.connect(tickGain);
  tickGain.connect(destination);
}

/**
 * Heroic naval brass & timpani fanfare for VICTORY.
 * Respects the SFX bus volume/mute automatically via SynthContext.
 */
export function synthVictoryFanfare(synth: SynthContext): void {
  const { ctx } = synth;
  const now = ctx.currentTime;

  const bus = ctx.createGain();
  bus.gain.setValueAtTime(0.82, now);
  connectWithReverb(synth, bus, 0.55);

  // Opening timpani roll & strike (D2 -> G2)
  const timpaniNotes: Array<{ t: number; freq: number; gain: number; dur: number }> = [
    { t: 0.0, freq: 98, gain: 0.42, dur: 0.45 },
    { t: 0.16, freq: 98, gain: 0.36, dur: 0.35 },
    { t: 0.32, freq: 130.8, gain: 0.58, dur: 0.95 },
    { t: 0.92, freq: 146.8, gain: 0.65, dur: 1.4 }
  ];
  for (const n of timpaniNotes) {
    const t = now + n.t;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(n.freq * 1.15, t);
    osc.frequency.exponentialRampToValueAtTime(n.freq, t + 0.08);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(n.gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + n.dur);
    osc.connect(g);
    g.connect(bus);
    osc.start(t);
    osc.stop(t + n.dur + 0.05);
  }

  // Brass fanfare motif (D4 - A4 - B4 - D5 -> triumphant D major chord)
  const playBrassNote = (
    offset: number,
    freq: number,
    dur: number,
    peak: number
  ): void => {
    const t = now + offset;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.setValueAtTime(1.4, t);
    lp.frequency.setValueAtTime(freq * 2.1, t);
    lp.frequency.linearRampToValueAtTime(freq * 4.4, t + 0.09);
    lp.frequency.exponentialRampToValueAtTime(freq * 2.4, t + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.045);
    g.gain.setValueAtTime(peak * 0.88, t + Math.max(0.06, dur * 0.65));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    lp.connect(g);
    g.connect(bus);

    // Warm detuned dual sawtooth + triangle reinforcement
    const detunes = [-4.5, 4.5];
    for (const d of detunes) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      osc.detune.setValueAtTime(d, t);
      osc.connect(lp);
      osc.start(t);
      osc.stop(t + dur + 0.06);
    }
    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(freq * 0.5, t);
    const bodyG = ctx.createGain();
    bodyG.gain.value = 0.35;
    body.connect(bodyG);
    bodyG.connect(lp);
    body.start(t);
    body.stop(t + dur + 0.06);
  };

  // Heroic rising bugle call
  playBrassNote(0.02, 293.66, 0.24, 0.22); // D4
  playBrassNote(0.22, 440.0, 0.24, 0.25); // A4
  playBrassNote(0.44, 493.88, 0.22, 0.24); // B4
  playBrassNote(0.64, 587.33, 0.3, 0.28); // D5

  // Full sustained triumph chord (D4 + F#4 + A4 + D5)
  playBrassNote(0.92, 293.66, 1.85, 0.2); // D4
  playBrassNote(0.92, 369.99, 1.85, 0.2); // F#4
  playBrassNote(0.92, 440.0, 1.85, 0.22); // A4
  playBrassNote(0.92, 587.33, 1.95, 0.26); // D5

  // Crisp brass shimmer chime on final chord peak
  const chime = ctx.createOscillator();
  chime.type = 'sine';
  chime.frequency.setValueAtTime(1174.66, now + 0.94); // D6
  const chimeGain = ctx.createGain();
  chimeGain.gain.setValueAtTime(0.0001, now + 0.94);
  chimeGain.gain.linearRampToValueAtTime(0.11, now + 0.99);
  chimeGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.45);
  chime.connect(chimeGain);
  chimeGain.connect(bus);
  chime.start(now + 0.94);
  chime.stop(now + 2.5);
}

/**
 * Deep, somber naval brass horn & muffled ship-bell toll for DEFEAT.
 * Respects the SFX bus volume/mute automatically via SynthContext.
 */
export function synthDefeatStinger(synth: SynthContext): void {
  const { ctx } = synth;
  const now = ctx.currentTime;

  const bus = ctx.createGain();
  bus.gain.setValueAtTime(0.84, now);
  connectWithReverb(synth, bus, 0.62);

  // Deep hull-sub impact swell
  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(78, now);
  sub.frequency.exponentialRampToValueAtTime(34, now + 1.9);
  const subGain = ctx.createGain();
  subGain.gain.setValueAtTime(0.0001, now);
  subGain.gain.linearRampToValueAtTime(0.56, now + 0.06);
  subGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.2);
  sub.connect(subGain);
  subGain.connect(bus);
  sub.start(now);
  sub.stop(now + 2.3);

  // Somber descending low brass (D minor: F3 -> E3 -> D3 + low A2)
  const playDarkHorn = (offset: number, freq: number, dur: number, peak: number): void => {
    const t = now + offset;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.setValueAtTime(1.2, t);
    lp.frequency.setValueAtTime(freq * 2.4, t);
    lp.frequency.exponentialRampToValueAtTime(freq * 1.35, t + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.14);
    g.gain.setValueAtTime(peak * 0.78, t + dur * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    lp.connect(g);
    g.connect(bus);

    for (const d of [-6, 6]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      osc.detune.setValueAtTime(d, t);
      osc.connect(lp);
      osc.start(t);
      osc.stop(t + dur + 0.08);
    }
  };

  playDarkHorn(0.04, 174.61, 0.72, 0.24); // F3
  playDarkHorn(0.62, 164.81, 0.72, 0.23); // E3
  playDarkHorn(1.18, 146.83, 1.95, 0.28); // D3
  playDarkHorn(1.18, 110.0, 1.95, 0.24); // A2
  playDarkHorn(1.18, 73.42, 2.05, 0.26); // D2

  // Distant muffled bronze ship-bell toll (inharmonic partials)
  const bellStart = now + 0.08;
  const partials: Array<[number, number, number]> = [
    [392, 0.14, 2.1],
    [587.33, 0.08, 1.6],
    [932.33, 0.045, 1.1]
  ];
  for (const [freq, amp, dur] of partials) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, bellStart);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, bellStart);
    g.gain.linearRampToValueAtTime(amp, bellStart + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, bellStart + dur);
    osc.connect(g);
    g.connect(bus);
    osc.start(bellStart);
    osc.stop(bellStart + dur + 0.05);
  }
}
