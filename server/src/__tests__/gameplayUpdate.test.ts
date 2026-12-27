import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHAT_HISTORY_LIMIT,
  CHAT_MAX_LENGTH,
  COMMANDER_CATALOG,
  COMMANDER_FLEETS,
  DEFAULT_CLASSIC_CONFIG,
  SHARED_ARENA_BOARD_ID,
  STANDARD_FLEET,
  canPlaceSingleShip,
  commanderModeToFlags,
  computeShipCells,
  coordKey,
  generateRandomFleetPlacement,
  getFleetForPlayer,
  isInsideDeploymentZone,
  rotateOrientationClockwise,
  validateFleetPlacement,
  type BattleRealtimeEvent,
  type CommanderId,
  type ShipPlacementInput
} from '@schiffe/shared';
import { BattleEngine } from '../engine/BattleEngine.js';
import { sanitizeStateForPlayer } from '../engine/sanitizer.js';
import { RoomManager } from '../rooms/RoomManager.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('1. Commander Modes (4 combinations) & 2D Ship Shapes', () => {
  it('defines balanced 17-cell fleets for all 5 commanders and supports 4-way 90° rotation', () => {
    const standardTotal = STANDARD_FLEET.reduce((sum, s) => sum + s.length, 0);
    expect(standardTotal).toBe(17);

    for (const cmd of COMMANDER_CATALOG) {
      const fleet = COMMANDER_FLEETS[cmd.id];
      expect(fleet).toHaveLength(5);
      expect(fleet.filter((s) => s.isFlagship)).toHaveLength(1);
      const totalCells = fleet.reduce((sum, s) => sum + (s.cells?.length ?? s.length), 0);
      expect(totalCells).toBe(17);

      // Verify 4-way clockwise rotation returns to 0° and keeps all relative cells >= 0
      let rot = rotateOrientationClockwise(0);
      expect(rot).toBe(90);
      rot = rotateOrientationClockwise(rot);
      expect(rot).toBe(180);
      rot = rotateOrientationClockwise(rot);
      expect(rot).toBe(270);
      rot = rotateOrientationClockwise(rot);
      expect(rot).toBe(0);

      for (const tmpl of fleet) {
        for (const deg of [0, 90, 180, 270] as const) {
          const cells = computeShipCells({ x: 0, y: 0 }, tmpl, deg);
          expect(cells).toHaveLength(tmpl.length);
          expect(cells.every((c) => c.x >= 0 && c.y >= 0)).toBe(true);
          // All cells inside a ship must be unique
          expect(new Set(cells.map(coordKey)).size).toBe(tmpl.length);
        }
      }
    }
  });

  it('supports all 4 commander modifier combinations (none, shapes_only, abilities_only, full)', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const p1 = manager.sessions.resolveOrCreate('tok-mode-1', 'Host');
    const p2 = manager.sessions.resolveOrCreate('tok-mode-2', 'Guest');
    const created = manager.createRoom({
      participantId: p1.participantId,
      playerToken: p1.playerToken,
      socketId: 's1',
      options: {
        playerName: 'Host',
        visibility: 'private',
        ...commanderModeToFlags('shapes_only')
      }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;

    manager.joinRoom({
      participantId: p2.participantId,
      playerToken: p2.playerToken,
      socketId: 's2',
      options: {
        roomCode: room.roomCode,
        playerName: 'Guest',
        password: room.state.password ?? undefined
      }
    });

    // Mode: shapes_only -> custom 2D fleets enabled, abilities disabled
    expect(room.state.modeConfig.commanderShapesEnabled).toBe(true);
    expect(room.state.modeConfig.commanderAbilitiesEnabled).toBe(false);
    expect(room.state.modeConfig.allowCommanders).toBe(true);

    room.selectCommander(p1.participantId, 'kraken');
    room.selectCommander(p2.participantId, 'ironclad');
    room.setPlayerReady(p2.participantId, true);
    expect(room.startMatchFromLobby(p1.participantId).ok).toBe(true);

    const f1 = generateRandomFleetPlacement(
      getFleetForPlayer(room.state.modeConfig, 'kraken'),
      room.state.boards.get(p1.participantId)!.terrain,
      room.state.modeConfig
    );
    const f2 = generateRandomFleetPlacement(
      getFleetForPlayer(room.state.modeConfig, 'ironclad'),
      room.state.boards.get(p2.participantId)!.terrain,
      room.state.modeConfig
    );
    expect(room.lockPlacement(p1.participantId, f1).ok).toBe(true);
    expect(room.lockPlacement(p2.participantId, f2).ok).toBe(true);
    expect(room.state.phase).toBe('BATTLE');

    // Abilities MUST be rejected in shapes_only mode
    const activeId = room.state.activeTurnPlayerId!;
    const abilityAttempt = room.useAbility(activeId, { coord: { x: 1, y: 1 } });
    expect(abilityAttempt.ok).toBe(false);
    if (!abilityAttempt.ok) {
      expect(abilityAttempt.code).toBe('COMMANDERS_DISABLED');
    }

    // Verify 'none' and 'abilities_only' return standard linear fleet
    const noneFleet = getFleetForPlayer(
      { ...DEFAULT_CLASSIC_CONFIG, ...commanderModeToFlags('none') },
      'kraken'
    );
    expect(noneFleet.map((s) => s.id)).toEqual(STANDARD_FLEET.map((s) => s.id));

    const abilitiesOnlyFleet = getFleetForPlayer(
      { ...DEFAULT_CLASSIC_CONFIG, ...commanderModeToFlags('abilities_only') },
      'kraken'
    );
    expect(abilitiesOnlyFleet.map((s) => s.id)).toEqual(STANDARD_FLEET.map((s) => s.id));

    manager.dispose();
  });

  it('never allows overlapping 2D ships even when allowAdjacentShips is true', () => {
    const ironcladFleet = COMMANDER_FLEETS.ironclad;
    const fortress = ironcladFleet.find((s) => s.id === 'ironclad_fortress')!;
    const lCruiser = ironcladFleet.find((s) => s.id === 'ironclad_l_cruiser')!;

    const existing = [
      {
        templateId: lCruiser.id,
        cells: computeShipCells({ x: 0, y: 0 }, lCruiser, 0)
      }
    ];
    // Placing 2x2 fortress at (1,0) overlaps (1,0) & (2,0) of L-Cruiser
    const check = canPlaceSingleShip(
      { templateId: fortress.id, origin: { x: 1, y: 0 }, orientation: 0 },
      fortress,
      existing,
      { islands: [] },
      { ...DEFAULT_CLASSIC_CONFIG, allowAdjacentShips: true }
    );
    expect(check.valid).toBe(false);
  });
});

describe('2. Battle Royale Sectors & Zero Overlaps (4–6 players + bots + islands + mines + 2D shapes)', () => {
  it.each([
    { totalPlayers: 4, boardSize: 18, allowAdjacentShips: false, shapes: false },
    { totalPlayers: 6, boardSize: 18, allowAdjacentShips: false, shapes: true },
    { totalPlayers: 6, boardSize: 22, allowAdjacentShips: false, shapes: true },
    { totalPlayers: 4, boardSize: 18, allowAdjacentShips: true, shapes: true }
  ])(
    'places $totalPlayers players on $boardSize×$boardSize BR arena (adjacent=$allowAdjacentShips, shapes=$shapes) with 0 overlaps & 0 mine collisions',
    ({ totalPlayers, boardSize, allowAdjacentShips, shapes }) => {
      const manager = new RoomManager({
        reconnectGraceMs: 60_000,
        roomIdleTtlMs: 60_000,
        botTurnDelayMs: 0,
        cleanupIntervalMs: 0
      });

      const host = manager.sessions.resolveOrCreate(
        `tok-br-${totalPlayers}-${boardSize}-${allowAdjacentShips}-${shapes}`,
        'BRHost'
      );
      const created = manager.createRoom({
        participantId: host.participantId,
        playerToken: host.playerToken,
        socketId: 'sock-host',
        options: {
          playerName: 'BRHost',
          visibility: 'public',
          modeId: 'battle_royale',
          boardWidth: boardSize,
          boardHeight: boardSize,
          maxPlayers: totalPlayers,
          allowAdjacentShips,
          commanderAbilitiesEnabled: true,
          commanderShapesEnabled: shapes,
          islandRatio: 0.06,
          minesEnabled: true,
          supplyCratesEnabled: true
        }
      });
      if (!created.ok) throw new Error('BR create failed');
      const room = manager.getRoom(created.data.roomCode)!;

      // Add (totalPlayers - 1) AI bots
      for (let i = 1; i < totalPlayers; i += 1) {
        expect(room.addBot(host.participantId).ok).toBe(true);
      }

      expect(room.startMatchFromLobby(host.participantId).ok).toBe(true);
      expect(room.state.phase).toBe('PLACEMENT');

      const arena = room.state.boards.get(SHARED_ARENA_BOARD_ID)!;
      expect(arena.deploymentZones.size).toBe(totalPlayers);

      // Verify host receives ONLY their own deployment zone and cannot see bot ships
      const hostView = sanitizeStateForPlayer(room.state, host.participantId);
      const hostArenaView = hostView.boards[SHARED_ARENA_BOARD_ID]!;
      expect(hostArenaView.ownDeploymentZone).toBeDefined();
      expect(hostArenaView.ownShips).toEqual([]);

      // Host generates random placement strictly inside their own sector and locks it
      const hostFleetTemplates = getFleetForPlayer(
        room.state.modeConfig,
        room.state.players.get(host.participantId)!.commander.commanderId
      );
      const blockedCoords = [
        ...hostArenaView.ownMines.filter((m) => !m.triggered).map((m) => m.coord),
        ...(hostArenaView.terrain.supplyCrates ?? []).filter((c) => !c.collected).map((c) => c.coord)
      ];
      const hostPlacement = generateRandomFleetPlacement(
        hostFleetTemplates,
        hostArenaView.terrain,
        room.state.modeConfig,
        Math.random,
        {
          deploymentZone: hostArenaView.ownDeploymentZone,
          blockedCoords
        }
      );

      // Every host ship cell must lie inside host's deployment zone
      for (const p of hostPlacement) {
        const tmpl = hostFleetTemplates.find((t) => t.id === p.templateId)!;
        for (const c of computeShipCells(p.origin, tmpl, p.orientation)) {
          expect(isInsideDeploymentZone(c, hostArenaView.ownDeploymentZone!)).toBe(true);
        }
      }

      // Locking host's fleet MUST succeed and immediately enter BATTLE (all bots are already locked!)
      const lockRes = room.lockPlacement(host.participantId, hostPlacement);
      expect(lockRes.ok).toBe(true);
      expect(room.state.phase).toBe('BATTLE');

      // INVARIANT 1: Every player has all 5 ships placed (totalPlayers * 5 ships)
      expect(arena.ships).toHaveLength(totalPlayers * 5);

      // INVARIANT 2: ZERO overlapping ship cells across ALL players & bots
      const occupiedShipCells = new Map<string, string>();
      const islandKeys = new Set(arena.terrain.islands.map(coordKey));
      for (const ship of arena.ships) {
        const shipKey = `${ship.ownerId}:${ship.templateId}`;
        for (const c of ship.cells) {
          const ck = coordKey(c);
          expect(islandKeys.has(ck)).toBe(false);
          expect(occupiedShipCells.has(ck)).toBe(false);
          occupiedShipCells.set(ck, shipKey);
        }
      }

      // INVARIANT 3: When allowAdjacentShips === false, NO two different ships touch (even diagonally)
      if (!allowAdjacentShips) {
        for (const ship of arena.ships) {
          const selfKey = `${ship.ownerId}:${ship.templateId}`;
          for (const c of ship.cells) {
            for (let dy = -1; dy <= 1; dy += 1) {
              for (let dx = -1; dx <= 1; dx += 1) {
                const nk = `${c.x + dx},${c.y + dy}`;
                const neighborOwner = occupiedShipCells.get(nk);
                if (neighborOwner) {
                  expect(neighborOwner).toBe(selfKey);
                }
              }
            }
          }
        }
      }

      // INVARIANT 4: ZERO intersections between generated map mines and ANY placed ship
      expect(arena.mines.length).toBeGreaterThanOrEqual(2);
      for (const mine of arena.mines) {
        const mk = coordKey(mine.coord);
        expect(occupiedShipCells.has(mk)).toBe(false);
        expect(islandKeys.has(mk)).toBe(false);
      }

      manager.dispose();
    }
  );
});

describe('3. Bidirektionaler Minen-Schiff-Schutz', () => {
  it('blocks placing ships onto pre-existing mines in validation & random placement', () => {
    const mineCoord = { x: 2, y: 0 };
    const fleet: ShipPlacementInput[] = [
      { templateId: 'carrier', origin: { x: 0, y: 0 }, orientation: 'H' }, // hits (2,0)
      { templateId: 'battleship', origin: { x: 0, y: 2 }, orientation: 'H' },
      { templateId: 'cruiser', origin: { x: 0, y: 4 }, orientation: 'H' },
      { templateId: 'submarine', origin: { x: 0, y: 6 }, orientation: 'H' },
      { templateId: 'destroyer', origin: { x: 0, y: 8 }, orientation: 'H' }
    ];

    const rejected = validateFleetPlacement(
      fleet,
      STANDARD_FLEET,
      { islands: [] },
      DEFAULT_CLASSIC_CONFIG,
      { blockedCoords: [mineCoord] }
    );
    expect(rejected.valid).toBe(false);

    // Random placement must strictly avoid all blocked mine cells
    const mines = [
      { x: 0, y: 0 },
      { x: 2, y: 2 },
      { x: 5, y: 5 },
      { x: 8, y: 8 }
    ];
    const mineKeySet = new Set(mines.map(coordKey));
    for (let i = 0; i < 15; i += 1) {
      const generated = generateRandomFleetPlacement(
        STANDARD_FLEET,
        { islands: [] },
        DEFAULT_CLASSIC_CONFIG,
        Math.random,
        { blockedCoords: mines }
      );
      for (const p of generated) {
        const tmpl = STANDARD_FLEET.find((t) => t.id === p.templateId)!;
        for (const c of computeShipCells(p.origin, tmpl, p.orientation)) {
          expect(mineKeySet.has(coordKey(c))).toBe(false);
        }
      }
    }
  });
});

describe('4. Ironclad Shield & Emergency Repair State & Event Synchronization', () => {
  it('absorbs 1st hit on Ironclad 2D flagship, then cleanly removes hit marker on repair and allows retargeting', () => {
    const receivedEvents: BattleRealtimeEvent[] = [];
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0,
      hooks: {
        sendEventToSocket: (_sid, evt) => receivedEvents.push(evt)
      }
    });

    const p1 = manager.sessions.resolveOrCreate('tok-ic-1', 'Attacker');
    const p2 = manager.sessions.resolveOrCreate('tok-ic-2', 'IroncladPlayer');
    const created = manager.createRoom({
      participantId: p1.participantId,
      playerToken: p1.playerToken,
      socketId: 'sock-1',
      options: {
        playerName: 'Attacker',
        visibility: 'private',
        turnRule: 'alternating',
        ...commanderModeToFlags('full')
      }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;
    manager.joinRoom({
      participantId: p2.participantId,
      playerToken: p2.playerToken,
      socketId: 'sock-2',
      options: {
        roomCode: room.roomCode,
        playerName: 'IroncladPlayer',
        password: room.state.password ?? undefined
      }
    });

    room.selectCommander(p1.participantId, 'valkyrie');
    room.selectCommander(p2.participantId, 'ironclad');
    room.setPlayerReady(p2.participantId, true);
    room.startMatchFromLobby(p1.participantId);

    const f1 = generateRandomFleetPlacement(
      getFleetForPlayer(room.state.modeConfig, 'valkyrie'),
      { islands: [] },
      room.state.modeConfig
    );
    const f2 = generateRandomFleetPlacement(
      getFleetForPlayer(room.state.modeConfig, 'ironclad'),
      { islands: [] },
      room.state.modeConfig
    );
    BattleEngine.applyFleetPlacement(room.state, p1.participantId, f1);
    BattleEngine.applyFleetPlacement(room.state, p2.participantId, f2);
    BattleEngine.beginBattle(room.state, () => 0);

    const ironcladBoard = room.state.boards.get(p2.participantId)!;
    const flagship = ironcladBoard.ships.find((s) => s.isFlagship)!;
    expect(flagship.templateId).toBe('ironclad_l_cruiser');
    const targetCell = flagship.cells[0]!;

    // 1. First shot on 2D flagship -> shield_absorbed, cell stays intact & marked 'shielded'
    const shot1 = room.fireShot(p1.participantId, p2.participantId, targetCell);
    expect(shot1.ok).toBe(true);
    if (!shot1.ok) return;
    expect(shot1.data.result).toBe('shield_absorbed');
    expect(flagship.hitKeys.size).toBe(0);
    expect(
      sanitizeStateForPlayer(room.state, p1.participantId).boards[p2.participantId]!.revealedCells
    ).toContainEqual(expect.objectContaining({ coord: targetCell, state: 'shielded' }));
    expect(receivedEvents.some((e) => e.type === 'shield_absorbed')).toBe(true);

    // P2 takes a turn
    room.fireShot(p2.participantId, p1.participantId, { x: 9, y: 9 });

    // 2. Second shot on same cell -> real 'hit'
    const shot2 = room.fireShot(p1.participantId, p2.participantId, targetCell);
    expect(shot2.ok).toBe(true);
    if (!shot2.ok) return;
    expect(shot2.data.result).toBe('hit');
    expect(flagship.hitKeys.has(coordKey(targetCell))).toBe(true);
    expect(
      sanitizeStateForPlayer(room.state, p1.participantId).boards[p2.participantId]!.revealedCells
    ).toContainEqual(expect.objectContaining({ coord: targetCell, state: 'hit' }));

    // 3. Ironclad uses emergency_repair -> marks cell as 'repaired' (wasRepaired: true, NEVER 'miss') & emits ship_repaired with coord
    receivedEvents.length = 0;
    room.state.players.get(p2.participantId)!.commander.energy = 80;
    const repair = room.useAbility(p2.participantId, { coord: targetCell });
    expect(repair.ok).toBe(true);
    expect(flagship.hitKeys.has(coordKey(targetCell))).toBe(false);
    expect(
      sanitizeStateForPlayer(room.state, p1.participantId).boards[p2.participantId]!.revealedCells
    ).toContainEqual(
      expect.objectContaining({ coord: targetCell, state: 'repaired', wasRepaired: true })
    );
    expect(
      receivedEvents.some(
        (e) =>
          e.type === 'ship_repaired' &&
          e.coord.x === targetCell.x &&
          e.coord.y === targetCell.y &&
          e.shipTemplateId === flagship.templateId
      )
    ).toBe(true);

    // P2 ends turn -> P1 can shoot the repaired cell again and score a hit!
    room.fireShot(p2.participantId, p1.participantId, { x: 8, y: 9 });
    const shot3 = room.fireShot(p1.participantId, p2.participantId, targetCell);
    expect(shot3.ok).toBe(true);
    if (!shot3.ok) return;
    expect(shot3.data.result).toBe('hit');

    manager.dispose();
  });
});

describe('5. Human-like Bot Thinking Pause & Timer Cleanup', () => {
  it('waits ~4.95–5.5s on 1v1 turn switch, 1.8–2.5s on follow-up/start, and cleans up timers on dispose', () => {
    vi.useFakeTimers();

    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 1800,
      cleanupIntervalMs: 0
    });

    const human = manager.sessions.resolveOrCreate('tok-botdelay-1', 'Human');
    const created = manager.createRoom({
      participantId: human.participantId,
      playerToken: human.playerToken,
      socketId: 'sock-h',
      options: {
        playerName: 'Human',
        visibility: 'private',
        turnRule: 'alternating',
        ...commanderModeToFlags('none')
      }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;
    room.addBot(human.participantId);
    room.startMatchFromLobby(human.participantId);

    const fleet = generateRandomFleetPlacement(
      STANDARD_FLEET,
      { islands: [] },
      room.state.modeConfig
    );
    room.lockPlacement(human.participantId, fleet);
    expect(room.state.phase).toBe('BATTLE');

    const botId = room.state.playerOrder.find((id) => id !== human.participantId)!;

    // If bot starts the match, let its opening shot finish (1.8–2.5s) so we can test a true human->bot turn switch
    if (room.state.activeTurnPlayerId === botId) {
      expect(room.state.botThinking).toBe(true);
      vi.advanceTimersByTime(1500);
      expect(room.state.players.get(botId)!.stats.shotsFired).toBe(0);
      vi.advanceTimersByTime(1200);
      expect(room.state.players.get(botId)!.stats.shotsFired).toBe(1);
      expect(room.state.activeTurnPlayerId).toBe(human.participantId);
    }

    const shotsBeforeSwitch = room.state.players.get(botId)!.stats.shotsFired;

    // Human fires -> turn switches to Bot (must wait >= 5.8s so 4-phase cloud transition lands & settles first!)
    room.fireShot(human.participantId, botId, { x: 9, y: 9 });
    expect(room.state.activeTurnPlayerId).toBe(botId);
    expect(room.state.botThinking).toBe(true);
    expect(room.state.players.get(botId)!.stats.shotsFired).toBe(shotsBeforeSwitch);

    // After 5500ms (< 5800ms), bot MUST still be thinking and have fired 0 new shots
    vi.advanceTimersByTime(5500);
    expect(room.state.botThinking).toBe(true);
    expect(room.state.players.get(botId)!.stats.shotsFired).toBe(shotsBeforeSwitch);

    // After 6600ms total (> 6400ms), bot has fired and handed turn back
    vi.advanceTimersByTime(1100);
    expect(room.state.players.get(botId)!.stats.shotsFired).toBe(shotsBeforeSwitch + 1);
    expect(room.state.botThinking).toBe(false);
    expect(room.state.activeTurnPlayerId).toBe(human.participantId);

    // Trigger next bot turn, then dispose room immediately -> bot must NOT fire afterwards
    room.fireShot(human.participantId, botId, { x: 8, y: 9 });
    expect(room.state.botThinking).toBe(true);
    manager.dispose();
    vi.advanceTimersByTime(7000);
    expect(room.state.players.get(botId)!.stats.shotsFired).toBe(shotsBeforeSwitch + 1);
  });
});

describe('6. Synchronized Arena Theme & 7. Real Text Room Chat', () => {
  it('synchronizes arenaTheme from host to all players and spectators', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const host = manager.sessions.resolveOrCreate('tok-th-1', 'Host');
    const guest = manager.sessions.resolveOrCreate('tok-th-2', 'Guest');
    const spec = manager.sessions.resolveOrCreate('tok-th-3', 'Spec');

    const created = manager.createRoom({
      participantId: host.participantId,
      playerToken: host.playerToken,
      socketId: 's1',
      options: { playerName: 'Host', visibility: 'public', arenaTheme: 'caribbean' }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;

    manager.joinRoom({
      participantId: guest.participantId,
      playerToken: guest.playerToken,
      socketId: 's2',
      options: { roomCode: room.roomCode, playerName: 'Guest' }
    });
    manager.joinRoom({
      participantId: spec.participantId,
      playerToken: spec.playerToken,
      socketId: 's3',
      options: { roomCode: room.roomCode, playerName: 'Spec', asSpectator: true }
    });

    expect(sanitizeStateForPlayer(room.state, guest.participantId).modeConfig.arenaTheme).toBe(
      'caribbean'
    );
    expect(sanitizeStateForPlayer(room.state, spec.participantId).modeConfig.arenaTheme).toBe(
      'caribbean'
    );

    // Non-host cannot change theme
    expect(room.updateLobbyConfig(guest.participantId, { arenaTheme: 'arctic' }).ok).toBe(false);

    // Host switches to 'sunset' -> all participants receive 'sunset'
    expect(room.updateLobbyConfig(host.participantId, { arenaTheme: 'sunset' }).ok).toBe(true);
    expect(sanitizeStateForPlayer(room.state, host.participantId).modeConfig.arenaTheme).toBe(
      'sunset'
    );
    expect(sanitizeStateForPlayer(room.state, guest.participantId).modeConfig.arenaTheme).toBe(
      'sunset'
    );
    expect(sanitizeStateForPlayer(room.state, spec.participantId).modeConfig.arenaTheme).toBe(
      'sunset'
    );

    manager.dispose();
  });

  it('validates room chat, isolates 2v2 team chat, and keeps 60-message history for reconnects', () => {
    vi.useFakeTimers();
    const delivered: Array<{ socketId: string; text: string; scope: string }> = [];

    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0,
      hooks: {
        sendChatMessageToSocket: (socketId, msg) =>
          delivered.push({ socketId, text: msg.text, scope: msg.scope })
      }
    });

    const a1 = manager.sessions.resolveOrCreate('tok-ch-1', 'A1');
    const b1 = manager.sessions.resolveOrCreate('tok-ch-2', 'B1');
    const a2 = manager.sessions.resolveOrCreate('tok-ch-3', 'A2');
    const spec = manager.sessions.resolveOrCreate('tok-ch-4', 'Spec');

    const created = manager.createRoom({
      participantId: a1.participantId,
      playerToken: a1.playerToken,
      socketId: 's-a1',
      options: { playerName: 'A1', visibility: 'public', modeId: 'team_2v2' }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;

    manager.joinRoom({
      participantId: b1.participantId,
      playerToken: b1.playerToken,
      socketId: 's-b1',
      options: { roomCode: room.roomCode, playerName: 'B1' }
    });
    manager.joinRoom({
      participantId: a2.participantId,
      playerToken: a2.playerToken,
      socketId: 's-a2',
      options: { roomCode: room.roomCode, playerName: 'A2' }
    });
    manager.joinRoom({
      participantId: spec.participantId,
      playerToken: spec.playerToken,
      socketId: 's-spec',
      options: { roomCode: room.roomCode, playerName: 'Spec', asSpectator: true }
    });

    room.setTeam(a1.participantId, 'alpha', a1.participantId);
    room.setTeam(a1.participantId, 'bravo', b1.participantId);
    room.setTeam(a1.participantId, 'alpha', a2.participantId);

    // Rejects blank / whitespace-only text
    const emptyRes = room.sendChatMessage(a1.participantId, { text: '   \t\n  ' });
    expect(emptyRes.ok).toBe(false);

    // Trims & clamps to 240 chars
    const longText = `  ${'A'.repeat(300)}  `;
    const okMsg = room.sendChatMessage(a1.participantId, { text: longText, scope: 'all' });
    expect(okMsg.ok).toBe(true);
    if (!okMsg.ok) return;
    expect(okMsg.data.text).toHaveLength(CHAT_MAX_LENGTH);

    // Team message only reaches alpha teammates, NOT bravo or spectator!
    vi.advanceTimersByTime(600);
    delivered.length = 0;
    const teamMsg = room.sendChatMessage(a1.participantId, {
      text: 'Geheimplan Alpha',
      scope: 'team'
    });
    expect(teamMsg.ok).toBe(true);
    expect(delivered.map((d) => d.socketId).sort()).toEqual(['s-a1', 's-a2']);

    // History in sanitized state enforces identical team isolation
    expect(
      sanitizeStateForPlayer(room.state, a2.participantId).chatHistory.some(
        (m) => m.text === 'Geheimplan Alpha'
      )
    ).toBe(true);
    expect(
      sanitizeStateForPlayer(room.state, b1.participantId).chatHistory.some(
        (m) => m.text === 'Geheimplan Alpha'
      )
    ).toBe(false);
    expect(
      sanitizeStateForPlayer(room.state, spec.participantId).chatHistory.some(
        (m) => m.text === 'Geheimplan Alpha'
      )
    ).toBe(false);

    // Ring buffer caps history at CHAT_HISTORY_LIMIT (60)
    for (let i = 0; i < 70; i += 1) {
      vi.advanceTimersByTime(600);
      room.sendChatMessage(a1.participantId, { text: `Msg ${i}`, scope: 'all' });
    }
    expect(room.state.chatHistory).toHaveLength(CHAT_HISTORY_LIMIT);

    manager.dispose();
  });
});
