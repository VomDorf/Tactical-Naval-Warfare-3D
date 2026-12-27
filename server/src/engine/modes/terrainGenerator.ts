import {
  AEGIS_MINE_ENERGY_DRAIN,
  coordKey,
  isInsideDeploymentZone,
  type Coord,
  type DeploymentZoneDto,
  type SeaMineDto,
  type StormState,
  type SupplyCrateDto,
  type SupplyCrateReward
} from '@schiffe/shared';

/**
 * Generates organic-looking islands up to `Math.floor(width * height * ratio)`.
 * Keeps island ratio safely capped so fleets always fit.
 * When `deploymentZones` are provided (e.g. Battle Royale), distributes islands
 * evenly (round-robin, max ±1 difference) across sectors and avoids large clumps
 * inside sectors so every player gets equal buildable water area for all ship shapes.
 */
export function generateIslands(
  width: number,
  height: number,
  islandRatio: number,
  rng: () => number = Math.random,
  deploymentZones?: ReadonlyArray<DeploymentZoneDto>
): Coord[] {
  const safeRatio = Math.max(0, Math.min(0.18, islandRatio));
  const targetCount = Math.floor(width * height * safeRatio);
  if (targetCount <= 0) {
    return [];
  }

  const chosen = new Map<string, Coord>();
  const dirs: Coord[] = [
    { x: 1, y: 0 },
    { x: -1, y: 0 },
    { x: 0, y: 1 },
    { x: 0, y: -1 }
  ];

  if (deploymentZones && deploymentZones.length > 0) {
    const zoneCaps = deploymentZones.map((z) => {
      const area = (z.maxX - z.minX + 1) * (z.maxY - z.minY + 1);
      if (area <= 44) return 0; // Very tight 5x8 sector: keep completely clear for 2D shapes
      if (area <= 56) return 1;
      if (area <= 72) return 2;
      return 3;
    });

    // Determine a balanced per-zone quota (same for every sector, capped by zoneCaps)
    const minCap = Math.min(...zoneCaps);
    const maxTotalInZones = Math.min(
      Math.floor(targetCount * 0.55),
      minCap * deploymentZones.length
    );
    const perZoneTarget =
      deploymentZones.length > 0 ? Math.floor(maxTotalInZones / deploymentZones.length) : 0;

    // Place balanced, non-clumped single-cell islets inside each deployment zone
    for (let zi = 0; zi < deploymentZones.length; zi += 1) {
      const zone = deploymentZones[zi]!;
      const zoneLimit = Math.min(zoneCaps[zi]!, perZoneTarget);
      let placedInZone = 0;

      // Prefer interior cells away from direct edges so ships aren't boxed in
      const zoneCandidates: Coord[] = [];
      for (let y = zone.minY; y <= zone.maxY; y += 1) {
        for (let x = zone.minX; x <= zone.maxX; x += 1) {
          zoneCandidates.push({ x, y });
        }
      }

      let attempts = 0;
      while (placedInZone < zoneLimit && attempts < zoneCandidates.length * 4) {
        attempts += 1;
        const pick = zoneCandidates[Math.floor(rng() * zoneCandidates.length)]!;
        const pk = coordKey(pick);
        if (chosen.has(pk)) continue;

        // Avoid placing two islands directly adjacent inside a deployment sector (no clumps)
        let adjacentToExisting = false;
        for (let dy = -1; dy <= 1 && !adjacentToExisting; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            if (chosen.has(`${pick.x + dx},${pick.y + dy}`)) {
              adjacentToExisting = true;
              break;
            }
          }
        }
        if (adjacentToExisting && attempts < zoneCandidates.length * 2) {
          continue;
        }

        chosen.set(pk, pick);
        placedInZone += 1;
      }
    }

    // Place remaining islands strictly in the neutral corridors outside all deployment zones,
    // keeping spacing between separate islets so large oceans stay navigable and never cramped.
    const isInsideAnyZone = (c: Coord): boolean =>
      deploymentZones.some((z) => isInsideDeploymentZone(c, z));

    const hasNearbyIsland = (c: Coord, radius: number): boolean => {
      for (let dy = -radius; dy <= radius; dy += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          if (chosen.has(`${c.x + dx},${c.y + dy}`)) return true;
        }
      }
      return false;
    };

    const corridorCap = Math.min(targetCount, Math.floor(width * height * 0.045));
    let guard = 0;
    while (chosen.size < corridorCap && guard < corridorCap * 50) {
      guard += 1;
      const seed: Coord = {
        x: Math.floor(rng() * width),
        y: Math.floor(rng() * height)
      };
      const seedKey = coordKey(seed);
      if (chosen.has(seedKey) || isInsideAnyZone(seed)) {
        continue;
      }
      if (hasNearbyIsland(seed, 2) && guard < corridorCap * 30) {
        continue;
      }
      chosen.set(seedKey, seed);

      const clusterSize = 1 + Math.floor(rng() * 2);
      let current = seed;
      for (let i = 1; i < clusterSize && chosen.size < corridorCap; i += 1) {
        const dir = dirs[Math.floor(rng() * dirs.length)]!;
        const next: Coord = { x: current.x + dir.x, y: current.y + dir.y };
        if (next.x >= 0 && next.y >= 0 && next.x < width && next.y < height) {
          const nk = coordKey(next);
          if (!chosen.has(nk) && !isInsideAnyZone(next)) {
            chosen.set(nk, next);
            current = next;
          }
        }
      }
    }

    return Array.from(chosen.values());
  }

  let guard = 0;
  while (chosen.size < targetCount && guard < targetCount * 35) {
    guard += 1;
    // Start a small 1-3 cell cluster
    const seedX = Math.floor(rng() * width);
    const seedY = Math.floor(rng() * height);
    const seed: Coord = { x: seedX, y: seedY };
    const seedKey = coordKey(seed);
    if (chosen.has(seedKey)) {
      continue;
    }
    chosen.set(seedKey, seed);

    const clusterSize = 1 + Math.floor(rng() * 3);
    let current = seed;
    for (let i = 1; i < clusterSize && chosen.size < targetCount; i += 1) {
      const dir = dirs[Math.floor(rng() * dirs.length)]!;
      const next: Coord = { x: current.x + dir.x, y: current.y + dir.y };
      if (next.x >= 0 && next.y >= 0 && next.x < width && next.y < height) {
        const nk = coordKey(next);
        if (!chosen.has(nk)) {
          chosen.set(nk, next);
          current = next;
        }
      }
    }
  }

  return Array.from(chosen.values());
}

/**
 * Spawns neutral supply crates on unoccupied open water cells.
 */
export function generateSupplyCrates(
  width: number,
  height: number,
  occupiedKeys: ReadonlySet<string>,
  count: number,
  storm?: StormState,
  rng: () => number = Math.random
): SupplyCrateDto[] {
  const minX = storm ? storm.minX : 0;
  const minY = storm ? storm.minY : 0;
  const maxX = storm ? storm.maxX : width - 1;
  const maxY = storm ? storm.maxY : height - 1;

  const candidates: Coord[] = [];
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const c = { x, y };
      if (!occupiedKeys.has(coordKey(c))) {
        candidates.push(c);
      }
    }
  }

  const crates: SupplyCrateDto[] = [];
  for (let i = 0; i < count && candidates.length > 0; i += 1) {
    const idx = Math.floor(rng() * candidates.length);
    const coord = candidates.splice(idx, 1)[0]!;
    const reward: SupplyCrateReward = rng() < 0.6 ? 'energy_boost' : 'extra_shot';
    const amount = reward === 'energy_boost' ? 25 : 1;
    crates.push({
      id: `crate-${Date.now()}-${i}-${Math.floor(rng() * 10000)}`,
      coord,
      reward,
      amount,
      collected: false
    });
  }
  return crates;
}

/**
 * Spawns neutral map sea mines strictly on unoccupied open water cells.
 * Never overlaps any ship (own or enemy), island, supply crate, decoy, or existing mine.
 */
export function generateNeutralMines(
  width: number,
  height: number,
  occupiedKeys: ReadonlySet<string>,
  count: number,
  rng: () => number = Math.random
): SeaMineDto[] {
  const candidates: Coord[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const c = { x, y };
      if (!occupiedKeys.has(coordKey(c))) {
        candidates.push(c);
      }
    }
  }

  const mines: SeaMineDto[] = [];
  for (let i = 0; i < count && candidates.length > 0; i += 1) {
    const idx = Math.floor(rng() * candidates.length);
    const coord = candidates.splice(idx, 1)[0]!;
    mines.push({
      id: `mine-neutral-${Date.now()}-${i}-${Math.floor(rng() * 10000)}`,
      ownerId: null,
      placedByPlayerId: null,
      coord,
      triggered: false,
      energyDrain: AEGIS_MINE_ENERGY_DRAIN
    });
  }
  return mines;
}
