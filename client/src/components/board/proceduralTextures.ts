// Global lighting & wind constants for unified cinematic naval look
export const LIGHT_DIR = { x: -0.7071, y: -0.7071 } as const; // Top-left sun
export const SHADOW_DIR = { x: 0.7071, y: 0.7071 } as const; // Bottom-right shadows
export const WIND_DIR = { x: 0.86, y: -0.51 } as const; // Global wind WSW -> ENE

export interface ProceduralTextures {
  steelCanvas: HTMLCanvasElement;
  causticCanvas: HTMLCanvasElement;
  cloudCanvas: HTMLCanvasElement;
  rockNoiseCanvas: HTMLCanvasElement;
}

let cachedTextures: ProceduralTextures | null = null;

function hash2d(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function tileableValueNoise(
  u: number,
  v: number,
  periodX: number,
  periodY: number,
  seed: number
): number {
  const x = u * periodX;
  const y = v * periodY;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smoothstep(x - x0);
  const fy = smoothstep(y - y0);

  const ix0 = ((x0 % periodX) + periodX) % periodX;
  const iy0 = ((y0 % periodY) + periodY) % periodY;
  const ix1 = (ix0 + 1) % periodX;
  const iy1 = (iy0 + 1) % periodY;

  const v00 = hash2d(ix0, iy0, seed);
  const v10 = hash2d(ix1, iy0, seed);
  const v01 = hash2d(ix0, iy1, seed);
  const v11 = hash2d(ix1, iy1, seed);

  const a = v00 + (v10 - v00) * fx;
  const b = v01 + (v11 - v01) * fx;
  return a + (b - a) * fy;
}

function tileableFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = basePeriod;
  for (let o = 0; o < octaves; o += 1) {
    sum += tileableValueNoise(u, v, freq, freq, seed + o * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function createBrushedSteelTexture(): HTMLCanvasElement {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Base subtle neutral grey for overlay compositing
  ctx.fillStyle = '#808892';
  ctx.fillRect(0, 0, size, size);

  // Horizontal brushed steel micro-grain
  const img = ctx.getImageData(0, 0, size, size);
  const data = img.data;
  for (let y = 0; y < size; y += 1) {
    const rowBias = (hash2d(0, y, 7) - 0.5) * 18;
    for (let x = 0; x < size; x += 1) {
      const fine = (hash2d(x, y, 13) - 0.5) * 14;
      const streak = (tileableValueNoise(x / size, y / size, 6, 32, 19) - 0.5) * 20;
      const v = Math.max(0, Math.min(255, Math.round(128 + rowBias + fine + streak)));
      const idx = (y * size + x) * 4;
      data[idx] = v;
      data[idx + 1] = Math.min(255, v + 3);
      data[idx + 2] = Math.min(255, v + 7);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Subtle naval deck plate seams (top-left highlight + bottom-right recessed line)
  ctx.lineWidth = 1;
  for (let y = 0; y < size; y += 24) {
    ctx.strokeStyle = 'rgba(18, 28, 40, 0.28)';
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(size, y + 0.5);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(235, 245, 255, 0.16)';
    ctx.beginPath();
    ctx.moveTo(0, y + 1.5);
    ctx.lineTo(size, y + 1.5);
    ctx.stroke();
  }
  for (let x = 0; x < size; x += 32) {
    ctx.strokeStyle = 'rgba(18, 28, 40, 0.22)';
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, size);
    ctx.stroke();
  }

  return canvas;
}

function createCausticTexture(): HTMLCanvasElement {
  const size = 160;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      // Ridged FBM produces realistic water light-caustic filaments
      const n1 = tileableFbm(u, v, 5, 3, 41);
      const n2 = tileableFbm(u + 0.37, v + 0.61, 7, 2, 73);
      const ridge1 = 1 - Math.abs(n1 * 2 - 1);
      const ridge2 = 1 - Math.abs(n2 * 2 - 1);
      const filament = Math.pow(Math.max(0, ridge1 * 0.62 + ridge2 * 0.38), 3.6);
      const alpha = Math.min(255, Math.round(filament * 235));
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = alpha;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function createCloudShadowTexture(): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const n = tileableFbm(u, v, 3, 3, 107);
      // Soft cloud patches with wide clear areas
      const mask = Math.max(0, (n - 0.52) / 0.36);
      const smooth = smoothstep(Math.min(1, mask));
      const idx = (y * size + x) * 4;
      data[idx] = 8;
      data[idx + 1] = 16;
      data[idx + 2] = 28;
      data[idx + 3] = Math.round(smooth * 190);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function createRockHillshadeTexture(): HTMLCanvasElement {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      heights[y * size + x] = tileableFbm(x / size, y / size, 6, 3, 211);
    }
  }

  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      const dx = (heights[y * size + xp]! - heights[y * size + xm]!) * 5.2;
      const dy = (heights[yp * size + x]! - heights[ym * size + x]!) * 5.2;
      // Dot product against top-left light vector
      const shade = Math.max(-1, Math.min(1, -(dx * LIGHT_DIR.x + dy * LIGHT_DIR.y)));
      const lum = Math.max(0, Math.min(255, Math.round(128 + shade * 95)));
      const idx = (y * size + x) * 4;
      data[idx] = lum;
      data[idx + 1] = lum;
      data[idx + 2] = lum;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function getProceduralTextures(): ProceduralTextures {
  if (!cachedTextures) {
    cachedTextures = {
      steelCanvas: createBrushedSteelTexture(),
      causticCanvas: createCausticTexture(),
      cloudCanvas: createCloudShadowTexture(),
      rockNoiseCanvas: createRockHillshadeTexture()
    };
  }
  return cachedTextures;
}
