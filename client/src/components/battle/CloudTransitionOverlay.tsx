import { useEffect, useRef } from 'react';
import { useArenaTheme, type ArenaThemeId } from '../../themes/arenaThemes.js';

export interface CloudTransitionOverlayProps {
  transitionId: number;
  title: string;
  subtitle: string;
  toView: 'target' | 'own';
  ascentMs: number;
  holdMs: number;
  descentMs: number;
}

interface CloudThemePalette {
  highlight: [number, number, number];
  body: [number, number, number];
  shadow: [number, number, number];
  rim: [number, number, number];
  veilCenter: [number, number, number];
  veilEdge: [number, number, number];
  scrimColor: string;
}

const CLOUD_PALETTES: Record<ArenaThemeId, CloudThemePalette> = {
  // Klassischer Ozean: sonnige hellweiße / kühl-blaugraue Kumuluswolken
  ocean: {
    highlight: [252, 254, 255],
    body: [224, 237, 248],
    shadow: [136, 166, 196],
    rim: [238, 248, 255],
    veilCenter: [220, 236, 249],
    veilEdge: [152, 184, 214],
    scrimColor: 'rgba(240, 248, 255, 0.55)'
  },
  // Karibik-Atoll: warme, luftige Tropenwolken mit leichtem Gold-/Türkis-Schimmer am Rand
  caribbean: {
    highlight: [255, 253, 242],
    body: [235, 247, 243],
    shadow: [122, 186, 190],
    rim: [255, 236, 190],
    veilCenter: [241, 249, 245],
    veilEdge: [158, 212, 214],
    scrimColor: 'rgba(252, 250, 240, 0.56)'
  },
  // Arktische See: kühle, eisblaue Nebel-/Schneewolken
  arctic: {
    highlight: [244, 250, 255],
    body: [204, 226, 244],
    shadow: [112, 146, 178],
    rim: [224, 242, 255],
    veilCenter: [216, 234, 248],
    veilEdge: [138, 170, 200],
    scrimColor: 'rgba(232, 244, 254, 0.54)'
  },
  // Abendrot-Flotte: dramatisch warm beleuchtete Wolken in Tiefviolett, Kupfer und Abendgold
  sunset: {
    highlight: [255, 204, 134],
    body: [188, 100, 76],
    shadow: [50, 30, 68],
    rim: [255, 176, 98],
    veilCenter: [94, 52, 78],
    veilEdge: [38, 24, 54],
    scrimColor: 'rgba(28, 14, 40, 0.42)'
  }
};

interface CloudPuffSpec {
  layer: 0 | 1 | 2; // 0 = outer framing, 1 = mid ring, 2 = inner core
  angle: number;
  restDist: number; // normalized fraction of half-diagonal
  entryDist: number;
  exitDist: number;
  sizeFactor: number; // relative to diagonal
  spriteIdx: number;
  baseRotation: number;
  rotSpeed: number;
  driftVx: number; // px/sec
  driftVy: number; // px/sec
  breathPhase: number;
  alphaWeight: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function easeInCubic(t: number): number {
  const u = clamp01(t);
  return u * u * u;
}

function easeOutCubic(t: number): number {
  const u = clamp01(t);
  return 1 - Math.pow(1 - u, 3);
}

function easeInOutSine(t: number): number {
  const u = clamp01(t);
  return -(Math.cos(Math.PI * u) - 1) * 0.5;
}

function rgba(rgb: [number, number, number], a: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a.toFixed(3)})`;
}

// Deterministic pseudo-random helper so cloud layouts feel organic & balanced
function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

const spriteCache = new Map<ArenaThemeId, HTMLCanvasElement[]>();

function getCloudSpritesForTheme(themeId: ArenaThemeId): HTMLCanvasElement[] {
  const cached = spriteCache.get(themeId);
  if (cached) return cached;

  const palette = CLOUD_PALETTES[themeId];
  const sprites: HTMLCanvasElement[] = [];
  const size = 256;
  const cx = size * 0.5;
  const cy = size * 0.5;

  for (let variant = 0; variant < 5; variant += 1) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      sprites.push(canvas);
      continue;
    }

    const rand = seededRandom(4112 + variant * 7919);

    // 1. Soft shadowed cumulus base lobes (lower hemisphere)
    for (let i = 0; i < 4; i += 1) {
      const lx = cx + (rand() - 0.5) * size * 0.34;
      const ly = cy + size * (0.04 + rand() * 0.14);
      const r = size * (0.24 + rand() * 0.12);
      const grad = ctx.createRadialGradient(lx, ly, r * 0.08, lx, ly, r);
      grad.addColorStop(0, rgba(palette.shadow, 0.56));
      grad.addColorStop(0.55, rgba(palette.shadow, 0.28));
      grad.addColorStop(1, rgba(palette.shadow, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(lx, ly, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Main volumetric cumulus body lobes
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2 + rand() * 0.5;
      const dist = size * (0.06 + rand() * 0.14);
      const lx = cx + Math.cos(a) * dist;
      const ly = cy + Math.sin(a) * dist * 0.82;
      const r = size * (0.22 + rand() * 0.13);
      const grad = ctx.createRadialGradient(lx - r * 0.12, ly - r * 0.12, r * 0.06, lx, ly, r);
      grad.addColorStop(0, rgba(palette.body, 0.72));
      grad.addColorStop(0.58, rgba(palette.body, 0.36));
      grad.addColorStop(1, rgba(palette.body, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(lx, ly, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Sunlit upper-left billow crowns + theme rim glow
    for (let i = 0; i < 4; i += 1) {
      const lx = cx + (rand() - 0.58) * size * 0.28;
      const ly = cy - size * (0.03 + rand() * 0.15);
      const r = size * (0.17 + rand() * 0.11);
      const grad = ctx.createRadialGradient(lx, ly, r * 0.05, lx, ly, r);
      grad.addColorStop(0, rgba(palette.highlight, 0.78));
      grad.addColorStop(0.48, rgba(palette.rim, 0.34));
      grad.addColorStop(1, rgba(palette.rim, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(lx, ly, r, 0, Math.PI * 2);
      ctx.fill();
    }

    sprites.push(canvas);
  }

  spriteCache.set(themeId, sprites);
  return sprites;
}

function buildCloudField(seed: number): CloudPuffSpec[] {
  const rand = seededRandom(seed);
  const puffs: CloudPuffSpec[] = [];

  // Layer 0: Outer framing ring (12 large clouds around the edges)
  const outerCount = 12;
  for (let i = 0; i < outerCount; i += 1) {
    const angle = (i / outerCount) * Math.PI * 2 + (rand() - 0.5) * 0.24;
    const restDist = 0.56 + rand() * 0.24;
    puffs.push({
      layer: 0,
      angle,
      restDist,
      entryDist: restDist + 0.62 + rand() * 0.2,
      exitDist: restDist + 0.78 + rand() * 0.25,
      sizeFactor: 0.44 + rand() * 0.14,
      spriteIdx: Math.floor(rand() * 5),
      baseRotation: rand() * Math.PI * 2,
      rotSpeed: (rand() - 0.5) * 0.08,
      driftVx: 14 + rand() * 14,
      driftVy: (rand() - 0.5) * 8,
      breathPhase: rand() * Math.PI * 2,
      alphaWeight: 0.92 + rand() * 0.08
    });
  }

  // Layer 1: Mid-ring cumulus banks (12 lush clouds)
  const midCount = 12;
  for (let i = 0; i < midCount; i += 1) {
    const angle = ((i + 0.5) / midCount) * Math.PI * 2 + (rand() - 0.5) * 0.28;
    const restDist = 0.27 + rand() * 0.22;
    puffs.push({
      layer: 1,
      angle,
      restDist,
      entryDist: restDist + 0.68 + rand() * 0.22,
      exitDist: restDist + 0.96 + rand() * 0.28,
      sizeFactor: 0.4 + rand() * 0.13,
      spriteIdx: Math.floor(rand() * 5),
      baseRotation: rand() * Math.PI * 2,
      rotSpeed: (rand() - 0.5) * 0.1,
      driftVx: 18 + rand() * 16,
      driftVy: (rand() - 0.5) * 9,
      breathPhase: rand() * Math.PI * 2,
      alphaWeight: 0.94 + rand() * 0.06
    });
  }

  // Layer 2: Inner core clouds (9 puffs sealing the center in Phase 2, parting first in Phase 3)
  const coreCount = 9;
  for (let i = 0; i < coreCount; i += 1) {
    const angle = (i / coreCount) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const restDist = i === 0 ? 0.02 : 0.07 + rand() * 0.16;
    puffs.push({
      layer: 2,
      angle,
      restDist,
      entryDist: restDist + 0.72 + rand() * 0.24,
      exitDist: restDist + 1.08 + rand() * 0.26,
      sizeFactor: 0.38 + rand() * 0.13,
      spriteIdx: Math.floor(rand() * 5),
      baseRotation: rand() * Math.PI * 2,
      rotSpeed: (rand() - 0.5) * 0.11,
      driftVx: 22 + rand() * 14,
      driftVy: (rand() - 0.5) * 10,
      breathPhase: rand() * Math.PI * 2,
      alphaWeight: 0.96 + rand() * 0.04
    });
  }

  return puffs;
}

export function CloudTransitionOverlay({
  transitionId,
  title,
  subtitle,
  toView,
  ascentMs,
  holdMs,
  descentMs
}: CloudTransitionOverlayProps) {
  const { themeId } = useArenaTheme();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const palette = CLOUD_PALETTES[themeId];
    const sprites = getCloudSpritesForTheme(themeId);
    const puffs = buildCloudField(1337 + transitionId * 97);

    let cssW = window.innerWidth;
    let cssH = window.innerHeight;

    const syncCanvasSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      cssW = Math.max(320, window.innerWidth);
      cssH = Math.max(240, window.innerHeight);
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    syncCanvasSize();
    window.addEventListener('resize', syncCanvasSize);

    const startTs = performance.now();
    const holdEndMs = ascentMs + holdMs;
    const totalVisualMs = holdEndMs + descentMs;
    let rafId = 0;

    const renderFrame = (now: number) => {
      const elapsed = Math.max(0, now - startTs);
      const elapsedSec = elapsed * 0.001;

      ctx.clearRect(0, 0, cssW, cssH);

      const cx = cssW * 0.5;
      const cy = cssH * 0.5;
      const diag = Math.hypot(cssW, cssH);
      const halfDiag = diag * 0.5;

      // 1. Soft atmospheric cloud-deck veil (ensures seamless opaque coverage at Phase 2 swap,
      //    then opens a genuine circular transparent hole from the center in Phase 3)
      if (elapsed < ascentMs) {
        const u = elapsed / ascentMs;
        // Veil builds gently as clouds converge, reaching 1.0 right before board swap
        const veilAlpha = easeInCubic(clamp01((u - 0.18) / 0.82));
        if (veilAlpha > 0.002) {
          const grad = ctx.createRadialGradient(cx, cy, halfDiag * 0.08, cx, cy, halfDiag * 1.06);
          grad.addColorStop(0, rgba(palette.veilCenter, veilAlpha * 0.97));
          grad.addColorStop(0.65, rgba(palette.veilEdge, veilAlpha * 0.99));
          grad.addColorStop(1, rgba(palette.veilEdge, veilAlpha));
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, cssW, cssH);
        }
      } else if (elapsed < holdEndMs) {
        // Living, slightly shifting cloud-deck backdrop during Phase 2
        const driftX = Math.sin(elapsedSec * 1.4) * 26;
        const driftY = Math.cos(elapsedSec * 1.1) * 14;
        const grad = ctx.createRadialGradient(
          cx + driftX,
          cy + driftY,
          halfDiag * 0.06,
          cx,
          cy,
          halfDiag * 1.08
        );
        grad.addColorStop(0, rgba(palette.veilCenter, 0.98));
        grad.addColorStop(0.62, rgba(palette.veilEdge, 0.99));
        grad.addColorStop(1, rgba(palette.veilEdge, 1));
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, cssW, cssH);
      } else if (elapsed < totalVisualMs) {
        // Phase 3: Circular cloud hole opens radially from the center!
        const u = (elapsed - holdEndMs) / descentMs;
        const holeEase = easeOutCubic(u);
        const outerFade = 1 - easeInOutSine(clamp01((u - 0.14) / 0.86));
        if (outerFade > 0.003) {
          const holeInnerR = halfDiag * (0.04 + holeEase * 1.05);
          const holeOuterR = holeInnerR + halfDiag * (0.56 - holeEase * 0.16);
          const grad = ctx.createRadialGradient(cx, cy, holeInnerR * 0.55, cx, cy, holeOuterR);
          grad.addColorStop(0, rgba(palette.veilCenter, 0));
          grad.addColorStop(0.45, rgba(palette.veilCenter, outerFade * 0.42));
          grad.addColorStop(0.82, rgba(palette.veilEdge, outerFade * 0.86));
          grad.addColorStop(1, rgba(palette.veilEdge, outerFade * 0.95));
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, cssW, cssH);
        }
      }

      // 2. Render 3-layer volumetric cloud puffs with parallax depth & radial parting
      if (elapsed < totalVisualMs) {
        for (const p of puffs) {
          let distNorm = p.restDist;
          let alpha = 1;
          let scale = 1;

          if (elapsed < ascentMs) {
            // Phase 1: Outer clouds arrive slightly ahead, inner core closes the center at u=1
            const stagger = p.layer === 0 ? 0 : p.layer === 1 ? 0.08 : 0.16;
            const localU = clamp01((elapsed / ascentMs - stagger) / (1 - stagger));
            const moveEase = easeOutCubic(localU);
            const alphaEase = easeInOutSine(localU);

            distNorm = p.entryDist + (p.restDist - p.entryDist) * moveEase;
            alpha = alphaEase * p.alphaWeight;
            scale = 0.86 + 0.14 * moveEase;
          } else if (elapsed < holdEndMs) {
            // Phase 2: Calm, living cumulus drift & gentle breathing
            distNorm = p.restDist;
            alpha = p.alphaWeight;
            scale = 1 + Math.sin(elapsedSec * 2.1 + p.breathPhase) * 0.025;
          } else {
            // Phase 3: Radial parting from center — core opens first, outer ring frames briefly
            const rawU = (elapsed - holdEndMs) / descentMs;
            const stagger = p.layer === 2 ? 0 : p.layer === 1 ? 0.08 : 0.15;
            const fadeEnd = p.layer === 2 ? 0.72 : p.layer === 1 ? 0.88 : 1.0;

            const moveU = clamp01((rawU - stagger) / Math.max(0.15, 1 - stagger));
            const moveEase = easeOutCubic(moveU);

            const fadeU = clamp01((rawU - stagger * 0.6) / Math.max(0.15, fadeEnd - stagger * 0.6));
            const fadeEase = easeInOutSine(fadeU);

            distNorm = p.restDist + (p.exitDist - p.restDist) * moveEase;
            alpha = (1 - fadeEase) * p.alphaWeight;
            scale = 1 + moveEase * (p.layer === 2 ? 0.24 : 0.16);
          }

          if (alpha <= 0.004) continue;

          const px = cx + Math.cos(p.angle) * distNorm * halfDiag + p.driftVx * elapsedSec;
          const py = cy + Math.sin(p.angle) * distNorm * halfDiag + p.driftVy * elapsedSec;
          const drawSize = diag * p.sizeFactor * scale;
          const sprite = sprites[p.spriteIdx];
          if (!sprite) continue;

          ctx.save();
          ctx.globalAlpha = clamp01(alpha);
          ctx.translate(px, py);
          ctx.rotate(p.baseRotation + p.rotSpeed * elapsedSec);
          ctx.drawImage(sprite, -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize);
          ctx.restore();
        }
      }

      // 3. Synchronized butter-smooth Typography Fade-In (Phase 2) & Fade-Out (Phase 3)
      const textEl = textRef.current;
      const titleEl = titleRef.current;
      if (textEl) {
        let textOpacity = 0;
        let textScale = 0.96;
        let trackingEm = 0.17;

        if (elapsed >= ascentMs && elapsed < holdEndMs) {
          // Slow, refined fade-in over ~450ms while clouds are fully closed
          const inU = clamp01((elapsed - ascentMs - 35) / 450);
          const ease = easeOutCubic(inU);
          textOpacity = ease;
          textScale = 0.955 + 0.045 * ease;
          trackingEm = 0.16 + 0.06 * ease;
        } else if (elapsed >= holdEndMs && elapsed < totalVisualMs) {
          // Gentle, unhurried fade-out over the first ~520ms as the cloud hole opens
          const outU = clamp01((elapsed - holdEndMs) / 520);
          const ease = easeInOutSine(outU);
          textOpacity = 1 - ease;
          textScale = 1 + 0.032 * ease;
          trackingEm = 0.22 + 0.03 * ease;
        }

        textEl.style.opacity = textOpacity.toFixed(4);
        textEl.style.transform = `scale(${textScale.toFixed(4)})`;
        if (titleEl) {
          titleEl.style.letterSpacing = `${trackingEm.toFixed(3)}em`;
        }
      }

      if (elapsed < totalVisualMs) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncCanvasSize);
    };
  }, [ascentMs, descentMs, holdMs, themeId, transitionId]);

  return (
    <div
      className={`cloud-transition-overlay theme-${themeId} to-${toView}`}
      aria-live="polite"
    >
      <canvas ref={canvasRef} className="cloud-transition-canvas" />
      <div ref={textRef} className="cloud-transition-text" style={{ opacity: 0 }}>
        <div ref={titleRef} className="cloud-transition-title">
          {title}
        </div>
        <div className="cloud-transition-divider" />
        <div className="cloud-transition-subtitle">{subtitle}</div>
      </div>
    </div>
  );
}
