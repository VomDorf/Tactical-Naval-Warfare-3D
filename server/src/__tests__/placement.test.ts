import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CLASSIC_CONFIG,
  STANDARD_FLEET,
  generateRandomFleetPlacement,
  validateFleetPlacement,
  type ShipPlacementInput
} from '@schiffe/shared';

function makeValidSpacedFleet(): ShipPlacementInput[] {
  return [
    { templateId: 'carrier', origin: { x: 0, y: 0 }, orientation: 'H' }, // (0..4, 0)
    { templateId: 'battleship', origin: { x: 0, y: 2 }, orientation: 'H' }, // (0..3, 2)
    { templateId: 'cruiser', origin: { x: 0, y: 4 }, orientation: 'H' }, // (0..2, 4)
    { templateId: 'submarine', origin: { x: 0, y: 6 }, orientation: 'H' }, // (0..2, 6)
    { templateId: 'destroyer', origin: { x: 0, y: 8 }, orientation: 'H' } // (0..1, 8)
  ];
}

describe('Fleet Placement Validation & allowAdjacentShips', () => {
  it('accepts a valid 10x10 fleet with 1-cell spacing', () => {
    const res = validateFleetPlacement(
      makeValidSpacedFleet(),
      STANDARD_FLEET,
      { islands: [] },
      DEFAULT_CLASSIC_CONFIG
    );
    expect(res.valid).toBe(true);
  });

  it('rejects ships protruding outside board boundaries', () => {
    const fleet = makeValidSpacedFleet();
    fleet[0] = { templateId: 'carrier', origin: { x: 7, y: 0 }, orientation: 'H' }; // 7..11
    const res = validateFleetPlacement(
      fleet,
      STANDARD_FLEET,
      { islands: [] },
      DEFAULT_CLASSIC_CONFIG
    );
    expect(res.valid).toBe(false);
  });

  it('rejects overlapping ships regardless of allowAdjacentShips', () => {
    const fleet = makeValidSpacedFleet();
    fleet[1] = { templateId: 'battleship', origin: { x: 2, y: 0 }, orientation: 'V' }; // overlaps (2,0)
    const res = validateFleetPlacement(fleet, STANDARD_FLEET, { islands: [] }, {
      ...DEFAULT_CLASSIC_CONFIG,
      allowAdjacentShips: true
    });
    expect(res.valid).toBe(false);
  });

  it('rejects orthogonal AND diagonal adjacency when allowAdjacentShips is false (default)', () => {
    // Orthogonal touch: carrier at y=0 (x=0..4), battleship at y=1 (x=0..3)
    const orthoFleet = makeValidSpacedFleet();
    orthoFleet[1] = { templateId: 'battleship', origin: { x: 0, y: 1 }, orientation: 'H' };
    expect(
      validateFleetPlacement(orthoFleet, STANDARD_FLEET, { islands: [] }, {
        ...DEFAULT_CLASSIC_CONFIG,
        allowAdjacentShips: false
      }).valid
    ).toBe(false);

    // Diagonal touch only: carrier ends at (4,0), battleship starts at (5,1)
    const diagFleet = makeValidSpacedFleet();
    diagFleet[1] = { templateId: 'battleship', origin: { x: 5, y: 1 }, orientation: 'H' };
    expect(
      validateFleetPlacement(diagFleet, STANDARD_FLEET, { islands: [] }, {
        ...DEFAULT_CLASSIC_CONFIG,
        allowAdjacentShips: false
      }).valid
    ).toBe(false);
  });

  it('allows orthogonal and diagonal adjacency when allowAdjacentShips is true', () => {
    const diagFleet = makeValidSpacedFleet();
    diagFleet[1] = { templateId: 'battleship', origin: { x: 5, y: 1 }, orientation: 'H' };
    const res = validateFleetPlacement(diagFleet, STANDARD_FLEET, { islands: [] }, {
      ...DEFAULT_CLASSIC_CONFIG,
      allowAdjacentShips: true
    });
    expect(res.valid).toBe(true);
  });

  it('rejects ship colliding with an island cell', () => {
    const res = validateFleetPlacement(
      makeValidSpacedFleet(),
      STANDARD_FLEET,
      { islands: [{ x: 2, y: 4 }] },
      DEFAULT_CLASSIC_CONFIG
    );
    expect(res.valid).toBe(false);
  });

  it('generates valid random placements respecting allowAdjacentShips=false across multiple seeds', () => {
    for (let i = 0; i < 25; i += 1) {
      const generated = generateRandomFleetPlacement(
        STANDARD_FLEET,
        { islands: [{ x: 5, y: 5 }] },
        { ...DEFAULT_CLASSIC_CONFIG, allowAdjacentShips: false }
      );
      const check = validateFleetPlacement(
        generated,
        STANDARD_FLEET,
        { islands: [{ x: 5, y: 5 }] },
        { ...DEFAULT_CLASSIC_CONFIG, allowAdjacentShips: false }
      );
      expect(check.valid).toBe(true);
    }
  });
});
