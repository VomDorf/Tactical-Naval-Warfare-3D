import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  COMMANDER_BY_ID,
  MIRAGE_MAX_RELOCATE_DISTANCE,
  MIRAGE_PHANTOM_RELOCATE_DISTANCE,
  SHARED_ARENA_BOARD_ID,
  VALKYRIE_ORBITAL_RADIUS,
  VALKYRIE_SONAR_RADIUS,
  canPlaceDecoyBuoy,
  canPlaceSeaMine,
  canRelocateShip,
  checkCellTargetable,
  computeShipCells,
  coordKey,
  formatCoord,
  get2x2Cells,
  getAreaCells,
  getCrossCells,
  getFleetForPlayer,
  getLine2Cells,
  rotateOrientationClockwise,
  type AbilityCastPayload,
  type AbilityId,
  type AbilityOutcomeDto,
  type AbilityTier,
  type AckResponse,
  type BattleRealtimeEvent,
  type ChatMessageDto,
  type ChatScope,
  type CommanderAbilityMetadata,
  type Coord,
  type MapPingDto,
  type MapPingKind,
  type Orientation,
  type SanitizedBoardDto,
  type SanitizedRoomState,
  type ShotOutcomeDto
} from '@schiffe/shared';
import { soundEngine } from '../../audio/index.js';
import { useI18n } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/index.js';
import type { TimestampedBattleEvent } from '../../state/useGameStore.js';
import {
  OWN_BOARD_PALETTE,
  buildEnemyColorMap,
  type BoardColorPalette
} from '../../themes/boardColors.js';
import {
  BoardViewport,
  type CameraSweepCommand,
  type GhostCellOverlay
} from '../board/BoardViewport.js';
import { BotBadge } from '../common/BotBadge.js';
import { MarineTooltip } from '../common/MarineTooltip.js';
import { CommanderPortrait } from '../portraits/CommanderPortrait.js';
import { CloudTransitionOverlay } from './CloudTransitionOverlay.js';
import { CombatLog } from './CombatLog.js';
import { FleetShapeHud } from './FleetShapeBadge.js';
import { VictoryModal } from './VictoryModal.js';

export interface BattleViewProps {
  room: SanitizedRoomState;
  serverClockOffsetMs: number;
  lastEvent: BattleRealtimeEvent | null;
  battleEvents: ReadonlyArray<TimestampedBattleEvent>;
  mapPings: ReadonlyArray<MapPingDto>;
  chatMessages: ReadonlyArray<ChatMessageDto>;
  onFireShot: (targetPlayerId: string, coord: Coord) => Promise<AckResponse<ShotOutcomeDto>>;
  onUseAbility: (input: AbilityCastPayload) => Promise<AckResponse<AbilityOutcomeDto>>;
  onSendMapPing: (boardOwnerId: string, coord: Coord, kind: MapPingKind) => void;
  onSendChatMessage: (text: string, scope?: ChatScope) => Promise<boolean>;
  onVoteRematch: () => void;
  onReturnToLobby: () => void;
  onLeaveRoom: () => void;
  onEnemyGateChange: (ready: boolean) => void;
}

// Strict 1v1 / 2v2 "Through the Clouds" camera timing sequence:
// 1. Own shot: projectile flight (~450ms) + ~1.6s post-impact pause (2.0s on sunk)
// 2. 4-phase cinematic cloud transition (2.60s total):
//    - Phase 1 (Ascent):   650ms easeInCubic lift into clouds
//    - Phase 2 (Hold):     550ms full living cloud deck, invisible board swap, slow text fade-in
//    - Phase 3 (Descent): 1050ms easeOutCubic radial cloud hole opens + camera descent, text fade-out
//    - Phase 4 (Settle):   350ms calm arrival buffer (clouds gone, board calmly in focus)
// 3. Only after Phase 4 completes does the event-queue gate open for incoming enemy/bot shots!
// 4. Enemy shot: projectile flight (~450ms) + ~2.2s post-impact pause (2.8s on sunk)
// 5. 4-phase cloud transition (2.60s) back to enemy target board
const SHOT_FLIGHT_MS = 450;
const OWN_SHOT_HOLD_MS = SHOT_FLIGHT_MS + 1600; // 2.05s total after own shot
const OWN_SUNK_HOLD_MS = SHOT_FLIGHT_MS + 2000; // 2.45s total when own shot sinks a ship
const ENEMY_IMPACT_HOLD_MS = SHOT_FLIGHT_MS + 2200; // 2.65s total after enemy shot
const ENEMY_SUNK_HOLD_MS = SHOT_FLIGHT_MS + 2800; // 3.25s total when enemy sinks our ship
const POST_REPAIR_HOLD_MS = 2850; // Calm hold for Ironclad repair sequence
const CLOUD_PHASE1_ASCENT_MS = 650;
const CLOUD_PHASE2_HOLD_MS = 550;
const CLOUD_PHASE3_DESCENT_MS = 1050;
const CLOUD_PHASE4_SETTLE_MS = 350;
const INITIAL_OWN_ARRIVAL_BUFFER_MS = 350; // Calm buffer when battle opens directly on own board
const FINAL_SINK_REVEAL_DELAY_MS = 1650; // Let final sinking explosion/capsize play out cleanly
const FINAL_REVEAL_FALLBACK_MS = 2100; // Hard safety net so the Victory/Defeat overlay ALWAYS opens

const PING_KIND_OPTIONS: Array<{ kind: MapPingKind; key: TranslationKey }> = [
  { kind: 'attack', key: 'ping.attack' },
  { kind: 'defend', key: 'ping.defend' },
  { kind: 'danger', key: 'ping.danger' },
  { kind: 'intel', key: 'ping.intel' },
  { kind: 'assist', key: 'ping.assist' }
];

interface TacticalBannerState {
  id: string;
  headline: string;
  subline?: string;
  tone: 'hit' | 'sunk' | 'ability' | 'shield' | 'mine' | 'repair';
}

interface CloudTransitionState {
  id: number;
  phase: 'ascent' | 'hold' | 'descent' | 'settle';
  toView: 'target' | 'own';
  title: string;
  subtitle: string;
}

const ABILITY_ICONS: Record<AbilityId, string> = {
  armor_plate: '🛡',
  emergency_repair: '🔧',
  fortress_overdrive: '🏰',
  recon_ping: '📡',
  sonar_sweep: '◎',
  orbital_recon: '🛰',
  double_shot: '⚔',
  cross_salvo: '✚',
  broadside_barrage: '💥',
  deploy_decoy: '◈',
  evasive_maneuver: '↻',
  phantom_shift: '✦',
  ecm_scramble: '⚡',
  sea_mine: '✸',
  minefield_cluster: '❖'
};

const TIER_ROMAN: Record<AbilityTier, string> = {
  1: 'I',
  2: 'II',
  3: 'III'
};

export function BattleView({
  room,
  serverClockOffsetMs,
  lastEvent,
  battleEvents,
  mapPings,
  chatMessages,
  onFireShot,
  onUseAbility,
  onSendMapPing,
  onSendChatMessage,
  onVoteRematch,
  onReturnToLobby,
  onLeaveRoom,
  onEnemyGateChange
}: BattleViewProps) {
  const { t, tShip } = useI18n();
  const [selectedAbilityTier, setSelectedAbilityTier] = useState<AbilityTier | null>(null);
  const [relocateShipId, setRelocateShipId] = useState<string | null>(null);
  const [relocateOrientation, setRelocateOrientation] = useState<Orientation>(0);
  const [hoverCoord, setHoverCoord] = useState<Coord | null>(null);
  const [firing, setFiring] = useState(false);
  const firingRef = useRef(false);
  const pendingShotKeyRef = useRef<string | null>(null);
  const [pingMode, setPingMode] = useState(false);
  const [pingKind, setPingKind] = useState<MapPingKind>('attack');
  const [selectedEnemyId, setSelectedEnemyId] = useState<string | null>(null);
  const [selectedFriendlyId, setSelectedFriendlyId] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [tacticalBanner, setTacticalBanner] = useState<TacticalBannerState | null>(null);

  // Strict non-interruptible 1v1/2v2 camera queue & 4-phase "Through the Clouds" state:
  // - manualPeek: optional user Tab/button override ('target' | 'own' | null); resets on turn change
  // - displayedView: currently rendered board; swaps invisibly inside Phase 2 full cloud cover
  // - holdUntilRef: strict deadline while shot/explosion/repair plays & settles (never shortened!)
  const [manualPeek, setManualPeek] = useState<'target' | 'own' | null>(null);
  const [displayedView, setDisplayedView] = useState<'target' | 'own'>(() =>
    room.modeConfig.sharedBoard ||
    room.viewerRole === 'spectator' ||
    room.activeTurnPlayerId === room.viewerId
      ? 'target'
      : 'own'
  );
  const [holdActive, setHoldActive] = useState(false);
  const [holdReason, setHoldReason] = useState<'own_shot' | 'enemy_impact' | 'enemy_sunk' | 'repair' | null>(null);
  const [ownArrivalReady, setOwnArrivalReady] = useState(false);
  const [cloudTransition, setCloudTransition] = useState<CloudTransitionState | null>(null);
  const [sweepCommand, setSweepCommand] = useState<CameraSweepCommand | null>(null);
  const [repairedCoordsMap, setRepairedCoordsMap] = useState<Record<string, Coord[]>>({});
  // Delayed turn indicator synced with the end of the cloud transition so the top HUD
  // never jumps prematurely while clouds are still crossing the board.
  const [displayedActivePlayerId, setDisplayedActivePlayerId] = useState<string | null>(
    () => room.activeTurnPlayerId
  );
  const [turnBannerAnimKey, setTurnBannerAnimKey] = useState<number>(0);
  // Delayed cinema Victory/Defeat reveal: lets the final sinking animation play (~1.65s)
  // with a hard fallback timer so the endscreen is guaranteed to appear and never stalls.
  const mountedFinishedRef = useRef<boolean>(room.phase === 'FINISHED');
  const [showVictoryOverlay, setShowVictoryOverlay] = useState<boolean>(
    () => room.phase === 'FINISHED'
  );
  const victoryRevealTimerRef = useRef<number | null>(null);
  const victoryFallbackTimerRef = useRef<number | null>(null);

  const holdUntilRef = useRef<number>(0);
  const holdTimerRef = useRef<number | null>(null);
  const arrivalBufferTimerRef = useRef<number | null>(null);
  const cloudTimersRef = useRef<number[]>([]);
  const sweepSeqRef = useRef<number>(0);
  const cloudSeqRef = useRef<number>(0);
  const sweepingRef = useRef<boolean>(false);
  const settledViaCloudRef = useRef<boolean>(false);
  const lastHandledEventIdRef = useRef<string | null>(null);

  const clearCloudTimers = useCallback(() => {
    for (const id of cloudTimersRef.current) {
      window.clearTimeout(id);
    }
    cloudTimersRef.current = [];
  }, []);

  const isSpectator = room.viewerRole === 'spectator';
  const isFinished = room.phase === 'FINISHED';
  const isSharedBoard = room.modeConfig.sharedBoard;

  const me = !isSpectator ? room.players.find((p) => p.id === room.viewerId) ?? null : null;

  const friendlyPlayers = useMemo(() => {
    if (!me) return room.players.slice(0, 1);
    if (room.modeConfig.teamsEnabled && me.teamId) {
      return room.players.filter((p) => p.teamId === me.teamId);
    }
    return [me];
  }, [me, room.modeConfig.teamsEnabled, room.players]);

  const enemyPlayers = useMemo(() => {
    if (!me) return room.players.slice(1);
    if (room.modeConfig.teamsEnabled && me.teamId) {
      return room.players.filter((p) => p.teamId !== me.teamId);
    }
    return room.players.filter((p) => p.id !== me.id);
  }, [me, room.modeConfig.teamsEnabled, room.players]);

  const allowedEnemyIds = useMemo(() => {
    if (!room.team2v2 || !me || me.eliminated) return null;
    const list = room.team2v2.validTargetsByPlayer[me.id];
    return list && list.length > 0 ? list : null;
  }, [me, room.team2v2]);

  const selectableEnemyPlayers = useMemo(() => {
    if (!allowedEnemyIds) return enemyPlayers;
    return enemyPlayers.filter((p) => allowedEnemyIds.includes(p.id));
  }, [allowedEnemyIds, enemyPlayers]);

  const activeEnemyPlayer = useMemo(() => {
    const pool = selectableEnemyPlayers.length > 0 ? selectableEnemyPlayers : enemyPlayers;
    const found = pool.find((p) => p.id === selectedEnemyId && !p.eliminated);
    if (found) return found;
    return pool.find((p) => !p.eliminated) ?? pool[0] ?? null;
  }, [enemyPlayers, selectableEnemyPlayers, selectedEnemyId]);

  const activeFriendlyPlayer = useMemo(() => {
    const found = friendlyPlayers.find((p) => p.id === selectedFriendlyId);
    if (found) return found;
    return me ?? friendlyPlayers[0] ?? null;
  }, [friendlyPlayers, me, selectedFriendlyId]);

  const sharedBoard: SanitizedBoardDto | undefined = isSharedBoard
    ? room.boards[SHARED_ARENA_BOARD_ID]
    : undefined;
  const ownBoard: SanitizedBoardDto | undefined = isSharedBoard
    ? sharedBoard
    : activeFriendlyPlayer
      ? room.boards[activeFriendlyPlayer.id]
      : undefined;
  const targetBoard: SanitizedBoardDto | undefined = isSharedBoard
    ? sharedBoard
    : activeEnemyPlayer
      ? room.boards[activeEnemyPlayer.id]
      : undefined;

  const isMyTurn = Boolean(
    !isSpectator && !isFinished && me && !me.eliminated && room.activeTurnPlayerId === me.id
  );
  const activeTurnPlayer =
    room.players.find((p) => p.id === room.activeTurnPlayerId) ?? null;

  const commanderMeta = me ? COMMANDER_BY_ID[me.commander.commanderId] ?? null : null;
  const commanderAbilities = commanderMeta?.abilities ?? null;
  const selectedAbility: CommanderAbilityMetadata | null =
    selectedAbilityTier && commanderAbilities
      ? commanderAbilities[selectedAbilityTier - 1] ?? null
      : null;
  const abilityMode = selectedAbility !== null;

  const isTierReady = useCallback(
    (ab: CommanderAbilityMetadata): boolean =>
      Boolean(
        room.modeConfig.commanderAbilitiesEnabled &&
          isMyTurn &&
          me &&
          !me.commander.usedThisTurn &&
          me.commander.cooldownRemaining === 0 &&
          me.commander.energy >= ab.energyCost
      ),
    [isMyTurn, me, room.modeConfig.commanderAbilitiesEnabled]
  );

  const canActivateSelectedAbility = Boolean(selectedAbility && isTierReady(selectedAbility));
  const isSelfBoardAbility = Boolean(
    selectedAbility && !selectedAbility.requiresTargetBoard && selectedAbility.targetPattern !== 'self'
  );

  // Desired logical view (independent of hold queue & 2-phase sweep)
  const desiredAutoView: 'target' | 'own' = useMemo(() => {
    if (isSpectator) {
      if (activeFriendlyPlayer && room.activeTurnPlayerId === activeFriendlyPlayer.id) {
        return 'target';
      }
      return 'own';
    }
    if (abilityMode && isSelfBoardAbility) return 'own';
    if (isMyTurn) return 'target';
    return 'own';
  }, [
    isSpectator,
    activeFriendlyPlayer,
    room.activeTurnPlayerId,
    abilityMode,
    isSelfBoardAbility,
    isMyTurn
  ]);

  const activeView: 'target' | 'own' = isSharedBoard ? 'target' : manualPeek ?? displayedView;

  // Clear any pending shot lock once room state updates
  useEffect(() => {
    pendingShotKeyRef.current = null;
  }, [room.turnNumber, room.shotsRemainingThisTurn, room.boards]);

  // Clear persistent repaired markers when a fresh match begins
  useEffect(() => {
    if (room.turnNumber <= 1 && battleEvents.length === 0) {
      setRepairedCoordsMap({});
    }
  }, [room.turnNumber, battleEvents.length]);

  // Reset manual peek smartly on every turn change
  useEffect(() => {
    setManualPeek(null);
  }, [room.activeTurnPlayerId, room.turnNumber]);

  // Synchronize displayedActivePlayerId with the cloud transition:
  // - Immediate when no board-swap cloud animation is pending/running (hit streaks, Battle Royale, spectator, finished).
  // - Held steady during post-shot hold & cloud transition, then pops cleanly once clouds clear!
  useEffect(() => {
    const waitingForBoardSwap =
      !isSharedBoard &&
      !isSpectator &&
      !isFinished &&
      (cloudTransition !== null || (holdActive && desiredAutoView !== displayedView));

    if (waitingForBoardSwap) return;

    setDisplayedActivePlayerId((prev) => {
      if (prev === room.activeTurnPlayerId) return prev;
      setTurnBannerAnimKey((k) => k + 1);
      return room.activeTurnPlayerId;
    });
  }, [
    cloudTransition,
    desiredAutoView,
    displayedView,
    holdActive,
    isFinished,
    isSharedBoard,
    isSpectator,
    room.activeTurnPlayerId
  ]);

  // Clean up all timers and close enemy presentation gate on unmount
  useEffect(() => {
    return () => {
      onEnemyGateChange(false);
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
      if (arrivalBufferTimerRef.current !== null) window.clearTimeout(arrivalBufferTimerRef.current);
      if (victoryRevealTimerRef.current !== null) window.clearTimeout(victoryRevealTimerRef.current);
      if (victoryFallbackTimerRef.current !== null) window.clearTimeout(victoryFallbackTimerRef.current);
      clearCloudTimers();
    };
  }, [clearCloudTimers, onEnemyGateChange]);

  // Orchestrate guaranteed match-end reveal:
  // - Cancel any cloud transitions immediately (never leave clouds covering the final hit).
  // - Keep the current board in view so the fatal sinking animation plays (~1.65s).
  // - Arm BOTH the primary reveal timer and a hard fallback timer so the overlay NEVER stalls.
  useEffect(() => {
    if (victoryRevealTimerRef.current !== null) {
      window.clearTimeout(victoryRevealTimerRef.current);
      victoryRevealTimerRef.current = null;
    }
    if (victoryFallbackTimerRef.current !== null) {
      window.clearTimeout(victoryFallbackTimerRef.current);
      victoryFallbackTimerRef.current = null;
    }

    if (!isFinished) {
      mountedFinishedRef.current = false;
      setShowVictoryOverlay(false);
      return;
    }

    clearCloudTimers();
    sweepingRef.current = false;
    setCloudTransition(null);
    setSweepCommand(null);
    setSelectedAbilityTier(null);
    setRelocateShipId(null);

    // Immediate reveal on forfeit or page reload directly into a finished room
    if (mountedFinishedRef.current || room.victoryReason === 'opponent_forfeit') {
      setShowVictoryOverlay(true);
      return;
    }

    victoryRevealTimerRef.current = window.setTimeout(() => {
      victoryRevealTimerRef.current = null;
      setShowVictoryOverlay(true);
    }, FINAL_SINK_REVEAL_DELAY_MS);

    victoryFallbackTimerRef.current = window.setTimeout(() => {
      victoryFallbackTimerRef.current = null;
      setShowVictoryOverlay(true);
    }, FINAL_REVEAL_FALLBACK_MS);

    return () => {
      if (victoryRevealTimerRef.current !== null) {
        window.clearTimeout(victoryRevealTimerRef.current);
        victoryRevealTimerRef.current = null;
      }
      if (victoryFallbackTimerRef.current !== null) {
        window.clearTimeout(victoryFallbackTimerRef.current);
        victoryFallbackTimerRef.current = null;
      }
    };
  }, [clearCloudTimers, isFinished, room.victoryReason]);

  // Enforce calm arrival readiness on own board:
  // - After a 4-phase cloud transition, Phase 4 (350ms settle) has already completed cleanly.
  // - On direct initial arrival (no preceding cloud transition), wait INITIAL_OWN_ARRIVAL_BUFFER_MS.
  useEffect(() => {
    if (arrivalBufferTimerRef.current !== null) {
      window.clearTimeout(arrivalBufferTimerRef.current);
      arrivalBufferTimerRef.current = null;
    }

    const canReadyOwnBoard =
      !isSharedBoard &&
      !isSpectator &&
      !isFinished &&
      displayedView === 'own' &&
      cloudTransition === null;

    if (!canReadyOwnBoard) {
      setOwnArrivalReady(false);
      return;
    }

    if (settledViaCloudRef.current) {
      settledViaCloudRef.current = false;
      setOwnArrivalReady(true);
      return;
    }

    setOwnArrivalReady(false);
    arrivalBufferTimerRef.current = window.setTimeout(() => {
      arrivalBufferTimerRef.current = null;
      setOwnArrivalReady(true);
    }, INITIAL_OWN_ARRIVAL_BUFFER_MS);
  }, [cloudTransition, displayedView, isFinished, isSharedBoard, isSpectator]);

  // Report strict presentation gate to useGameStore:
  // Enemy/bot shots & states stay buffered until (a) own shot + post-impact hold finishes AND
  // (b) all 4 cloud phases (Ascent -> Hold -> Descent -> Phase 4 Settle) have fully completed!
  const isOwnShotHoldActive = holdActive && holdReason === 'own_shot';
  const enemyGateReady =
    !isSharedBoard &&
    !isSpectator &&
    !isFinished &&
    displayedView === 'own' &&
    cloudTransition === null &&
    !isOwnShotHoldActive &&
    ownArrivalReady;

  useEffect(() => {
    onEnemyGateChange(enemyGateReady);
  }, [enemyGateReady, onEnemyGateChange]);

  /**
   * Extend the non-interruptible post-impact camera hold.
   * Never shortens an already-running hold so multi-shot streaks & repairs play out calmly.
   */
  const extendCameraHold = useCallback(
    (durationMs: number, reason: 'own_shot' | 'enemy_impact' | 'enemy_sunk' | 'repair') => {
      if (isSharedBoard) return;
      const now = Date.now();
      const targetUntil = now + durationMs;
      if (targetUntil > holdUntilRef.current) {
        holdUntilRef.current = targetUntil;
      }
      setHoldActive(true);
      setHoldReason((prev) => {
        if (reason === 'enemy_sunk' || reason === 'repair') return reason;
        return prev ?? reason;
      });

      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
      }
      const remaining = Math.max(50, holdUntilRef.current - now);
      holdTimerRef.current = window.setTimeout(() => {
        holdUntilRef.current = 0;
        holdTimerRef.current = null;
        setHoldActive(false);
        setHoldReason(null);
      }, remaining);
    },
    [isSharedBoard]
  );

  const triggerPostShotHold = useCallback(
    (isSunk = false) => {
      extendCameraHold(isSunk ? OWN_SUNK_HOLD_MS : OWN_SHOT_HOLD_MS, 'own_shot');
    },
    [extendCameraHold]
  );

  // Process incoming battle events for:
  // 1) Strict calm camera holds on shots, sunk ships, and Ironclad repairs
  // 2) Persistent golden/emerald repaired-cell markers (cleared when re-hit)
  useEffect(() => {
    const latest = battleEvents[battleEvents.length - 1];
    if (!latest || latest.id === lastHandledEventIdRef.current) return;
    lastHandledEventIdRef.current = latest.id;

    const ev = latest.event;

    // Track repaired coordinates per board until re-hit
    if (ev.type === 'ship_repaired' && ev.coord) {
      const ownerId = ev.boardOwnerId;
      const rc = ev.coord;
      setRepairedCoordsMap((prev) => {
        const list = prev[ownerId] ?? [];
        const k = coordKey(rc);
        if (list.some((c) => coordKey(c) === k)) return prev;
        return { ...prev, [ownerId]: [...list, rc] };
      });
    } else if (
      ev.type === 'shot_fired' &&
      (ev.result === 'hit' || ev.result === 'sunk' || ev.result === 'mine_triggered')
    ) {
      const ownerId = ev.targetPlayerId;
      const k = coordKey(ev.coord);
      setRepairedCoordsMap((prev) => {
        const list = prev[ownerId];
        if (!list || !list.some((c) => coordKey(c) === k)) return prev;
        return { ...prev, [ownerId]: list.filter((c) => coordKey(c) !== k) };
      });
    } else if (ev.type === 'cross_salvo') {
      const ownerId = ev.targetPlayerId;
      const hitKeys = new Set(
        ev.impacts
          .filter((i) => i.result === 'hit' || i.result === 'sunk' || i.result === 'mine_triggered')
          .map((i) => coordKey(i.coord))
      );
      if (hitKeys.size > 0) {
        setRepairedCoordsMap((prev) => {
          const list = prev[ownerId];
          if (!list || !list.some((c) => hitKeys.has(coordKey(c)))) return prev;
          return { ...prev, [ownerId]: list.filter((c) => !hitKeys.has(coordKey(c))) };
        });
      }
    }

    if (isSharedBoard || isSpectator || !me || isFinished) return;
    const friendlyIds = new Set(friendlyPlayers.map((p) => p.id));

    if (ev.type === 'ship_repaired') {
      extendCameraHold(POST_REPAIR_HOLD_MS, 'repair');
      return;
    }

    if (ev.type === 'shot_fired') {
      if (ev.attackerId === me.id) {
        // Upgrade own-shot hold slightly if ship was sunk
        if (ev.result === 'sunk') {
          extendCameraHold(OWN_SUNK_HOLD_MS, 'own_shot');
        }
      } else if (friendlyIds.has(ev.targetPlayerId)) {
        const isSunk = ev.result === 'sunk';
        // If player was manually peeking at target while waiting, return to own board to show impact
        setManualPeek(null);
        extendCameraHold(
          isSunk ? ENEMY_SUNK_HOLD_MS : ENEMY_IMPACT_HOLD_MS,
          isSunk ? 'enemy_sunk' : 'enemy_impact'
        );
      }
      return;
    }

    if (ev.type === 'cross_salvo') {
      const isSunk = ev.impacts.some((i) => i.result === 'sunk');
      if (ev.casterId === me.id) {
        if (isSunk) extendCameraHold(OWN_SUNK_HOLD_MS, 'own_shot');
      } else if (friendlyIds.has(ev.targetPlayerId)) {
        setManualPeek(null);
        extendCameraHold(
          isSunk ? ENEMY_SUNK_HOLD_MS : ENEMY_IMPACT_HOLD_MS,
          isSunk ? 'enemy_sunk' : 'enemy_impact'
        );
      }
    }
  }, [battleEvents, extendCameraHold, friendlyPlayers, isFinished, isSharedBoard, isSpectator, me]);

  // Orchestrate the 4-phase "Through the Clouds" camera & board transition (~2.60s total)
  useEffect(() => {
    if (isSharedBoard) {
      setDisplayedView('target');
      return;
    }
    // Keep the board where the decisive shot just landed in view while the sinking outro plays!
    if (isFinished) {
      return;
    }
    if (holdActive || Date.now() < holdUntilRef.current) return;
    if (sweepingRef.current) return;

    // If user manually peeked to the exact board we want to switch to, absorb cleanly without fighting the queue
    if (manualPeek !== null) {
      if (manualPeek === desiredAutoView && displayedView !== desiredAutoView) {
        setDisplayedView(desiredAutoView);
        setManualPeek(null);
      }
      return;
    }

    if (desiredAutoView === displayedView) return;

    // Immediate switch only when entering self-ability targeting on own turn
    if (abilityMode && isSelfBoardAbility && isMyTurn) {
      setDisplayedView(desiredAutoView);
      return;
    }

    const nextView = desiredAutoView;
    sweepingRef.current = true;
    clearCloudTimers();

    const isAllyTurn = Boolean(
      room.modeConfig.teamsEnabled &&
        me?.teamId &&
        activeTurnPlayer &&
        activeTurnPlayer.teamId === me.teamId &&
        activeTurnPlayer.id !== me.id
    );

    const title =
      nextView === 'target'
        ? t('battle.cloudYourTurn')
        : isAllyTurn
          ? t('battle.cloudAllyTurn')
          : t('battle.cloudEnemyTurn');
    const subtitle =
      nextView === 'target'
        ? activeEnemyPlayer?.name
          ? t('battle.cloudTargetSubNamed', { name: activeEnemyPlayer.name })
          : t('battle.cloudTargetSub')
        : isAllyTurn && activeTurnPlayer
          ? t('battle.cloudAllySub', { name: activeTurnPlayer.name })
          : t('battle.cloudOwnSub');

    cloudSeqRef.current += 1;
    const transitionId = cloudSeqRef.current;

    // Phase 1 – Aufstieg in die Wolken (650ms, easeInCubic)
    setCloudTransition({ id: transitionId, phase: 'ascent', toView: nextView, title, subtitle });
    sweepSeqRef.current += 1;
    setSweepCommand({
      id: sweepSeqRef.current,
      phase: 'ascent',
      direction: nextView,
      durationMs: CLOUD_PHASE1_ASCENT_MS
    });

    const tHold = window.setTimeout(() => {
      // Phase 2 – Wolken-Ruhe & unsichtbarer Kartenwechsel (550ms) + langsames Text-Fade-In
      setDisplayedView(nextView);
      setCloudTransition({ id: transitionId, phase: 'hold', toView: nextView, title, subtitle });
      sweepSeqRef.current += 1;
      setSweepCommand({
        id: sweepSeqRef.current,
        phase: 'hold',
        direction: nextView,
        durationMs: CLOUD_PHASE2_HOLD_MS
      });
    }, CLOUD_PHASE1_ASCENT_MS);

    const tDescent = window.setTimeout(() => {
      // Phase 3 – Wolkenloch öffnet sich & Sinkflug (1050ms, easeOutCubic) + langsames Text-Fade-Out
      setCloudTransition({ id: transitionId, phase: 'descent', toView: nextView, title, subtitle });
      sweepSeqRef.current += 1;
      setSweepCommand({
        id: sweepSeqRef.current,
        phase: 'descent',
        direction: nextView,
        durationMs: CLOUD_PHASE3_DESCENT_MS
      });
    }, CLOUD_PHASE1_ASCENT_MS + CLOUD_PHASE2_HOLD_MS);

    const tSettle = window.setTimeout(() => {
      // Phase 4 – Kurzes Ankommen (350ms Puffer): Wolken komplett weg, Board ruhig im Fokus
      setCloudTransition({ id: transitionId, phase: 'settle', toView: nextView, title, subtitle });
      setSweepCommand(null);
    }, CLOUD_PHASE1_ASCENT_MS + CLOUD_PHASE2_HOLD_MS + CLOUD_PHASE3_DESCENT_MS);

    const tDone = window.setTimeout(() => {
      cloudTimersRef.current = [];
      sweepingRef.current = false;
      if (nextView === 'own') {
        settledViaCloudRef.current = true;
      }
      setCloudTransition(null);
      setSweepCommand(null);
    }, CLOUD_PHASE1_ASCENT_MS + CLOUD_PHASE2_HOLD_MS + CLOUD_PHASE3_DESCENT_MS + CLOUD_PHASE4_SETTLE_MS);

    cloudTimersRef.current = [tHold, tDescent, tSettle, tDone];
  }, [
    abilityMode,
    activeEnemyPlayer?.name,
    activeTurnPlayer,
    clearCloudTimers,
    desiredAutoView,
    displayedView,
    holdActive,
    isFinished,
    isMyTurn,
    isSelfBoardAbility,
    isSharedBoard,
    manualPeek,
    me?.id,
    me?.teamId,
    room.modeConfig.teamsEnabled
  ]);

  // Tab shortcut toggles manual peek between Target & Own Fleet (ignored during 0.9s camera sweep)
  useEffect(() => {
    if (isSharedBoard || isFinished) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      if (sweepingRef.current) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      soundEngine.uiClick();
      setManualPeek((prev) => {
        const current = prev ?? displayedView;
        return current === 'target' ? 'own' : 'target';
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSharedBoard, isFinished, displayedView]);

  // Ocean ambience lifecycle
  useEffect(() => {
    if (!isFinished) {
      soundEngine.startAmbience();
    } else {
      soundEngine.stopAmbience();
    }
    return () => {
      soundEngine.stopAmbience();
    };
  }, [isFinished]);

  // Reset ability mode if turn ends
  useEffect(() => {
    if (!isMyTurn) {
      setSelectedAbilityTier(null);
      setRelocateShipId(null);
    }
  }, [isMyTurn]);

  const handleSelectAbilityTier = useCallback(
    async (ab: CommanderAbilityMetadata) => {
      if (!isTierReady(ab) || firing || firingRef.current) return;
      soundEngine.uiClick();

      // Toggle off if already selected
      if (selectedAbilityTier === ab.tier) {
        setSelectedAbilityTier(null);
        setRelocateShipId(null);
        return;
      }

      // Self-instant abilities execute immediately on activation (no board click required)
      if (ab.targetPattern === 'self') {
        firingRef.current = true;
        setFiring(true);
        setSelectedAbilityTier(null);
        setRelocateShipId(null);
        try {
          await onUseAbility({ tier: ab.tier, abilityId: ab.id });
        } finally {
          setFiring(false);
          firingRef.current = false;
        }
        return;
      }

      setRelocateShipId(null);
      setSelectedAbilityTier(ab.tier);
      if (!ab.requiresTargetBoard && !isSharedBoard && me) {
        setSelectedFriendlyId(me.id);
        setManualPeek(null);
      } else if (ab.requiresTargetBoard && !isSharedBoard) {
        setManualPeek(null);
      }
    },
    [firing, isSharedBoard, isTierReady, me, onUseAbility, selectedAbilityTier]
  );

  // Keyboard shortcuts: 1 / 2 / 3 select ability tier, Esc cancels targeting
  useEffect(() => {
    if (isFinished || isSpectator || !room.modeConfig.commanderAbilitiesEnabled || !commanderAbilities) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape' && selectedAbilityTier !== null) {
        e.preventDefault();
        soundEngine.uiClick();
        setSelectedAbilityTier(null);
        setRelocateShipId(null);
        return;
      }

      if (!isMyTurn || firing || firingRef.current) return;
      if (e.key === '1' || e.key === '2' || e.key === '3') {
        const idx = Number(e.key) - 1;
        const ab = commanderAbilities[idx];
        if (ab && isTierReady(ab)) {
          e.preventDefault();
          void handleSelectAbilityTier(ab);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    commanderAbilities,
    firing,
    handleSelectAbilityTier,
    isFinished,
    isMyTurn,
    isSpectator,
    isTierReady,
    room.modeConfig.commanderAbilitiesEnabled,
    selectedAbilityTier
  ]);

  // Turn timer live countdown
  useEffect(() => {
    if (!room.turnDeadlineMs || isFinished) {
      setRemainingSeconds(null);
      return;
    }
    const update = () => {
      const serverNow = Date.now() + serverClockOffsetMs;
      const diffSec = Math.max(0, Math.ceil((room.turnDeadlineMs! - serverNow) / 1000));
      setRemainingSeconds(diffSec);
    };
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [room.turnDeadlineMs, serverClockOffsetMs, isFinished]);

  // Non-blocking event callout banner
  useEffect(() => {
    const latest = battleEvents[battleEvents.length - 1];
    if (!latest) return;
    const ev = latest.event;
    let next: TacticalBannerState | null = null;

    if (ev.type === 'shot_fired') {
      if (ev.result === 'sunk') {
        next = {
          id: latest.id,
          headline: t('battle.calloutSunk'),
          subline: ev.sunkShip
            ? `${tShip(ev.sunkShip.templateId, ev.sunkShip.name)} (${ev.sunkShip.shipClass})`
            : undefined,
          tone: 'sunk'
        };
      } else if (ev.result === 'hit') {
        next = {
          id: latest.id,
          headline: t('battle.calloutHit'),
          subline: t('battle.calloutCoord', { coord: formatCoord(ev.coord) }),
          tone: 'hit'
        };
      } else if (ev.result === 'shield_absorbed') {
        next = {
          id: latest.id,
          headline: t('battle.calloutShield'),
          subline: t('battle.calloutShieldSub'),
          tone: 'shield'
        };
      } else if (ev.result === 'mine_triggered') {
        next = {
          id: latest.id,
          headline: t('battle.calloutMine'),
          subline: t('battle.calloutMineSub', { coord: formatCoord(ev.coord) }),
          tone: 'mine'
        };
      }
    } else if (ev.type === 'cross_salvo') {
      const anySunk = ev.impacts.some((i) => i.result === 'sunk');
      const hits = ev.impacts.filter((i) => i.result === 'hit' || i.result === 'sunk').length;
      next = {
        id: latest.id,
        headline: anySunk ? t('battle.calloutSalvoSunk') : t('battle.calloutSalvo'),
        subline: t('battle.calloutSalvoSub', { hits }),
        tone: anySunk ? 'sunk' : 'ability'
      };
    } else if (ev.type === 'shield_absorbed') {
      next = {
        id: latest.id,
        headline: t('battle.calloutShield'),
        subline: t('battle.calloutShieldCoord', { coord: formatCoord(ev.coord) }),
        tone: 'shield'
      };
    } else if (ev.type === 'ship_repaired') {
      const coordLabel = formatCoord(ev.coord);
      const localizedShipName = ev.shipName
        ? tShip(ev.shipTemplateId, ev.shipName)
        : undefined;
      next = {
        id: latest.id,
        headline: t('battle.calloutRepair', { coord: coordLabel }),
        subline: localizedShipName
          ? t('battle.calloutRepairShip', { ship: localizedShipName })
          : t('battle.calloutRepairGeneric'),
        tone: 'repair'
      };
    } else if (ev.type === 'flank_attack_unlocked') {
      const flankerName =
        room.players.find((p) => p.id === ev.flankingPlayerId)?.name ?? t('battle.allyFallback');
      const targetName =
        room.players.find((p) => p.id === ev.targetPlayerId)?.name ?? t('battle.enemyFallback');
      next = {
        id: latest.id,
        headline: t('battle.calloutFlank'),
        subline: t('battle.calloutFlankSub', { flanker: flankerName, target: targetName }),
        tone: 'ability'
      };
    } else if (ev.type === 'ability_triggered') {
      const abilityTitle = t(`ab.${ev.abilityId}.name` as TranslationKey);
      next = {
        id: latest.id,
        headline: abilityTitle,
        subline: t('battle.calloutAbilitySub'),
        tone: 'ability'
      };
    }

    if (!next) return;
    setTacticalBanner(next);
    const hideDelay =
      ev.type === 'flank_attack_unlocked'
        ? 3600
        : ev.type === 'ship_repaired'
          ? 3200
          : 2100;
    const hideTimer = window.setTimeout(() => {
      setTacticalBanner((cur) => (cur?.id === next!.id ? null : cur));
    }, hideDelay);
    return () => window.clearTimeout(hideTimer);
  }, [battleEvents, room.players]);

  // Keyboard 'R' rotates Mirage ship relocation or Kraken Twin Broadside orientation
  useEffect(() => {
    const canRotateAbility =
      abilityMode &&
      ((selectedAbility?.id === 'double_shot') ||
        ((selectedAbility?.id === 'evasive_maneuver' || selectedAbility?.id === 'phantom_shift') &&
          Boolean(relocateShipId)));
    if (!canRotateAbility) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        soundEngine.uiClick();
        setRelocateOrientation((prev) => rotateOrientationClockwise(prev));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [abilityMode, relocateShipId, selectedAbility?.id]);

  const myOwnShips = useMemo(() => {
    const board = isSharedBoard ? sharedBoard : me ? room.boards[me.id] : undefined;
    if (!board || !me) return [];
    return board.ownShips.filter((s) => !s.ownerId || s.ownerId === me.id);
  }, [isSharedBoard, me, room.boards, sharedBoard]);

  const damagedOwnCells = useMemo(() => {
    const set = new Set<string>();
    for (const s of myOwnShips) {
      if (s.isSunk) continue;
      for (const h of s.hits) {
        set.add(coordKey(h));
      }
    }
    return set;
  }, [myOwnShips]);

  const intactOwnCells = useMemo(() => {
    const set = new Set<string>();
    for (const s of myOwnShips) {
      if (s.isSunk) continue;
      const hitSet = new Set(s.hits.map(coordKey));
      for (const c of s.cells) {
        if (!hitSet.has(coordKey(c))) {
          set.add(coordKey(c));
        }
      }
    }
    return set;
  }, [myOwnShips]);

  const buildSelfAbilityGhosts = useCallback(
    (board: SanitizedBoardDto | undefined, hover: Coord | null): GhostCellOverlay[] => {
      if (!abilityMode || !canActivateSelectedAbility || !selectedAbility || !board || !me) return [];

      if (selectedAbility.id === 'armor_plate') {
        const shieldedKeys = new Set((board.ownArmorShields ?? []).map(coordKey));
        const list: GhostCellOverlay[] = [];
        for (const s of myOwnShips) {
          if (s.isSunk) continue;
          const hitSet = new Set(s.hits.map(coordKey));
          for (const c of s.cells) {
            const k = coordKey(c);
            if (!hitSet.has(k) && !shieldedKeys.has(k)) {
              const isHovered = hover && hover.x === c.x && hover.y === c.y;
              list.push({ coord: c, tone: isHovered ? 'valid' : 'ability' });
            }
          }
        }
        return list;
      }

      if (selectedAbility.id === 'emergency_repair') {
        const list: GhostCellOverlay[] = [];
        for (const s of myOwnShips) {
          if (s.isSunk) continue;
          for (const h of s.hits) {
            list.push({ coord: h, tone: 'repair' });
          }
        }
        return list;
      }

      if (selectedAbility.id === 'deploy_decoy' && hover) {
        const alreadyTargeted = board.revealedCells.some((r) => coordKey(r.coord) === coordKey(hover));
        const blockedCoords = [
          ...board.ownMines.filter((m) => !m.triggered).map((m) => m.coord),
          ...(board.terrain.supplyCrates ?? []).filter((c) => !c.collected).map((c) => c.coord),
          ...board.ownDecoys.filter((d) => !d.triggered).map((d) => d.coord)
        ];
        const valid =
          !alreadyTargeted &&
          canPlaceDecoyBuoy(hover, board.ownShips, board.terrain, room.modeConfig, {
            blockedCoords
          }).valid;
        return [{ coord: hover, tone: valid ? 'ability' : 'invalid' }];
      }

      if (selectedAbility.id === 'sea_mine' && hover) {
        const valid = canPlaceSeaMine(
          hover,
          board.ownShips,
          board.ownMines.filter((m) => !m.triggered).map((m) => m.coord),
          board.revealedCells.map((r) => r.coord),
          board.terrain,
          room.modeConfig
        ).valid;
        return [{ coord: hover, tone: valid ? 'ability' : 'invalid' }];
      }

      if (selectedAbility.id === 'minefield_cluster' && hover) {
        const cross = getCrossCells(hover, board.width, board.height);
        const existingMines = board.ownMines.filter((m) => !m.triggered).map((m) => m.coord);
        const revealed = board.revealedCells.map((r) => r.coord);
        const ghosts: GhostCellOverlay[] = [];
        let validCount = 0;
        for (const c of cross) {
          const valid =
            validCount < 3 &&
            canPlaceSeaMine(c, board.ownShips, existingMines, revealed, board.terrain, room.modeConfig)
              .valid;
          if (valid) validCount += 1;
          ghosts.push({ coord: c, tone: valid ? 'ability' : 'invalid' });
        }
        return ghosts;
      }

      if (selectedAbility.id === 'evasive_maneuver' || selectedAbility.id === 'phantom_shift') {
        if (!relocateShipId) {
          const list: GhostCellOverlay[] = [];
          for (const s of myOwnShips) {
            if (!s.isSunk && s.hits.length === 0) {
              for (const c of s.cells) {
                list.push({ coord: c, tone: 'ability' });
              }
            }
          }
          return list;
        }

        if (hover) {
          const ship = myOwnShips.find((s) => s.templateId === relocateShipId);
          if (!ship) return [];
          const myFleet = getFleetForPlayer(room.modeConfig, me.commander.commanderId);
          const tmpl = myFleet.find((t) => t.id === ship.templateId);
          const blockedCoords = [
            ...board.ownMines.filter((m) => !m.triggered).map((m) => m.coord),
            ...(board.terrain.supplyCrates ?? []).filter((c) => !c.collected).map((c) => c.coord)
          ];
          const maxDist =
            selectedAbility.id === 'phantom_shift'
              ? MIRAGE_PHANTOM_RELOCATE_DISTANCE
              : MIRAGE_MAX_RELOCATE_DISTANCE;
          const valid = canRelocateShip(
            { ...ship, ...(tmpl ? { shapeTemplate: tmpl } : {}) },
            hover,
            relocateOrientation,
            board.ownShips,
            board.terrain,
            room.modeConfig,
            maxDist,
            { blockedCoords }
          ).valid;
          return computeShipCells(hover, tmpl ?? ship.length, relocateOrientation)
            .filter(
              (c) => c.x >= 0 && c.y >= 0 && c.x < board.width && c.y < board.height
            )
            .map((coord) => ({ coord, tone: valid ? 'valid' : 'invalid' }));
        }
      }

      return [];
    },
    [
      abilityMode,
      canActivateSelectedAbility,
      me,
      myOwnShips,
      relocateOrientation,
      relocateShipId,
      room.modeConfig,
      selectedAbility
    ]
  );

  // Active single board & player context
  const displayedBoard: SanitizedBoardDto | undefined = isSharedBoard
    ? sharedBoard
    : activeView === 'target'
      ? targetBoard
      : ownBoard;

  const displayedBoardOwnerId: string | undefined = isSharedBoard
    ? SHARED_ARENA_BOARD_ID
    : activeView === 'target'
      ? activeEnemyPlayer?.id
      : activeFriendlyPlayer?.id;

  const displayedPlayer =
    activeView === 'target' ? activeEnemyPlayer : activeFriendlyPlayer;

  const canShoot = Boolean(
    isMyTurn &&
      !isFinished &&
      !holdActive &&
      !cloudTransition &&
      !firing &&
      (isSharedBoard ||
        (activeView === 'target' && !activeEnemyPlayer?.eliminated) ||
        (activeView === 'own' &&
          abilityMode &&
          isSelfBoardAbility &&
          activeFriendlyPlayer?.id === me?.id))
  );

  // Immediately clear any lingering hover coordinate when shooting/interacting is disallowed
  useEffect(() => {
    if (!canShoot) {
      setHoverCoord(null);
    }
  }, [canShoot]);

  const displayedGhostCells: GhostCellOverlay[] = useMemo(() => {
    if (!canShoot || !displayedBoard) return [];

    if (activeView === 'own' && !isSharedBoard) {
      if (!isSelfBoardAbility || !me || activeFriendlyPlayer?.id !== me.id) return [];
      return buildSelfAbilityGhosts(displayedBoard, hoverCoord);
    }

    if (abilityMode && canActivateSelectedAbility && selectedAbility) {
      if (isSharedBoard && isSelfBoardAbility) {
        return buildSelfAbilityGhosts(displayedBoard, hoverCoord);
      }
      if (!hoverCoord) return [];
      const islandSet = new Set(displayedBoard.terrain.islands.map(coordKey));
      if (selectedAbility.id === 'recon_ping') {
        return get2x2Cells(hoverCoord, displayedBoard.width, displayedBoard.height).map(
          (coord) => ({ coord, tone: 'sonar' })
        );
      }
      if (selectedAbility.id === 'sonar_sweep') {
        return getAreaCells(
          hoverCoord,
          VALKYRIE_SONAR_RADIUS,
          displayedBoard.width,
          displayedBoard.height
        ).map((coord) => ({ coord, tone: 'sonar' }));
      }
      if (selectedAbility.id === 'orbital_recon') {
        return getAreaCells(
          hoverCoord,
          VALKYRIE_ORBITAL_RADIUS,
          displayedBoard.width,
          displayedBoard.height
        ).map((coord) => ({ coord, tone: 'sonar' }));
      }
      if (selectedAbility.id === 'double_shot') {
        if (islandSet.has(coordKey(hoverCoord))) return [];
        return getLine2Cells(
          hoverCoord,
          relocateOrientation,
          displayedBoard.width,
          displayedBoard.height
        )
          .filter((c) => !islandSet.has(coordKey(c)))
          .map((coord) => ({ coord, tone: 'sonar' }));
      }
      if (selectedAbility.id === 'cross_salvo') {
        if (islandSet.has(coordKey(hoverCoord))) return [];
        return getCrossCells(hoverCoord, displayedBoard.width, displayedBoard.height)
          .filter((c) => !islandSet.has(coordKey(c)))
          .map((coord) => ({ coord, tone: 'sonar' }));
      }
      if (selectedAbility.id === 'broadside_barrage') {
        if (islandSet.has(coordKey(hoverCoord))) return [];
        return getAreaCells(hoverCoord, 1, displayedBoard.width, displayedBoard.height)
          .filter((c) => !islandSet.has(coordKey(c)))
          .map((coord) => ({ coord, tone: 'sonar' }));
      }
    }

    if (!hoverCoord) return [];
    const existingRevealed = displayedBoard.revealedCells.find(
      (c) => coordKey(c.coord) === coordKey(hoverCoord)
    );
    const ownShipCells = isSharedBoard ? myOwnShips.flatMap((s) => s.cells) : undefined;
    const targetCheck = checkCellTargetable({
      coord: hoverCoord,
      width: displayedBoard.width,
      height: displayedBoard.height,
      islands: displayedBoard.terrain.islands,
      existingState: existingRevealed?.state,
      ownOrAllyShipCells: ownShipCells
    });
    // Islands are completely unshootable: show no target reticle/ghost overlay
    if (targetCheck.reason === 'island') return [];

    return [
      {
        coord: hoverCoord,
        tone: targetCheck.targetable ? 'valid' : 'invalid'
      }
    ];
  }, [
    abilityMode,
    activeFriendlyPlayer?.id,
    activeView,
    buildSelfAbilityGhosts,
    canActivateSelectedAbility,
    canShoot,
    displayedBoard,
    hoverCoord,
    isSelfBoardAbility,
    isSharedBoard,
    me,
    myOwnShips,
    relocateOrientation,
    selectedAbility
  ]);

  const handleSelfAbilityClick = async (board: SanitizedBoardDto, coord: Coord) => {
    if (!selectedAbility || !me || firing) return;
    const ownerId = isSharedBoard ? SHARED_ARENA_BOARD_ID : me.id;
    const tierPayload = { tier: selectedAbility.tier, abilityId: selectedAbility.id };

    if (selectedAbility.id === 'armor_plate') {
      if (!intactOwnCells.has(coordKey(coord))) return;
      setFiring(true);
      await onUseAbility({ ...tierPayload, targetPlayerId: ownerId, coord });
      setSelectedAbilityTier(null);
      setFiring(false);
      return;
    }

    if (selectedAbility.id === 'emergency_repair') {
      if (!damagedOwnCells.has(coordKey(coord))) return;
      setFiring(true);
      await onUseAbility({ ...tierPayload, targetPlayerId: ownerId, coord });
      setSelectedAbilityTier(null);
      setFiring(false);
      return;
    }

    if (selectedAbility.id === 'deploy_decoy') {
      const alreadyTargeted = board.revealedCells.some((r) => coordKey(r.coord) === coordKey(coord));
      const blockedCoords = [
        ...board.ownMines.filter((m) => !m.triggered).map((m) => m.coord),
        ...(board.terrain.supplyCrates ?? []).filter((c) => !c.collected).map((c) => c.coord),
        ...board.ownDecoys.filter((d) => !d.triggered).map((d) => d.coord)
      ];
      const check = canPlaceDecoyBuoy(coord, board.ownShips, board.terrain, room.modeConfig, {
        blockedCoords
      });
      if (alreadyTargeted || !check.valid) return;
      setFiring(true);
      await onUseAbility({ ...tierPayload, targetPlayerId: ownerId, coord });
      setSelectedAbilityTier(null);
      setFiring(false);
      return;
    }

    if (selectedAbility.id === 'sea_mine') {
      const check = canPlaceSeaMine(
        coord,
        board.ownShips,
        board.ownMines.filter((m) => !m.triggered).map((m) => m.coord),
        board.revealedCells.map((r) => r.coord),
        board.terrain,
        room.modeConfig
      );
      if (!check.valid) return;
      setFiring(true);
      await onUseAbility({ ...tierPayload, targetPlayerId: ownerId, coord });
      setSelectedAbilityTier(null);
      setFiring(false);
      return;
    }

    if (selectedAbility.id === 'minefield_cluster') {
      const cross = getCrossCells(coord, board.width, board.height);
      const existingMines = board.ownMines.filter((m) => !m.triggered).map((m) => m.coord);
      const revealed = board.revealedCells.map((r) => r.coord);
      const hasAnyValid = cross.some(
        (c) =>
          canPlaceSeaMine(c, board.ownShips, existingMines, revealed, board.terrain, room.modeConfig)
            .valid
      );
      if (!hasAnyValid) return;
      setFiring(true);
      await onUseAbility({ ...tierPayload, targetPlayerId: ownerId, coord });
      setSelectedAbilityTier(null);
      setFiring(false);
      return;
    }

    if (selectedAbility.id === 'evasive_maneuver' || selectedAbility.id === 'phantom_shift') {
      if (!relocateShipId) {
        const clickedShip = myOwnShips.find(
          (s) =>
            !s.isSunk &&
            s.hits.length === 0 &&
            s.cells.some((c) => coordKey(c) === coordKey(coord))
        );
        if (clickedShip) {
          soundEngine.uiClick();
          setRelocateShipId(clickedShip.templateId);
          setRelocateOrientation(clickedShip.orientation);
        }
        return;
      }

      const ship = myOwnShips.find((s) => s.templateId === relocateShipId);
      if (!ship) return;
      const myFleet = getFleetForPlayer(room.modeConfig, me.commander.commanderId);
      const tmpl = myFleet.find((t) => t.id === ship.templateId);
      const blockedCoords = [
        ...board.ownMines.filter((m) => !m.triggered).map((m) => m.coord),
        ...(board.terrain.supplyCrates ?? []).filter((c) => !c.collected).map((c) => c.coord)
      ];
      const maxDist =
        selectedAbility.id === 'phantom_shift'
          ? MIRAGE_PHANTOM_RELOCATE_DISTANCE
          : MIRAGE_MAX_RELOCATE_DISTANCE;
      const check = canRelocateShip(
        { ...ship, ...(tmpl ? { shapeTemplate: tmpl } : {}) },
        coord,
        relocateOrientation,
        board.ownShips,
        board.terrain,
        room.modeConfig,
        maxDist,
        { blockedCoords }
      );
      if (!check.valid) return;

      setFiring(true);
      await onUseAbility({
        ...tierPayload,
        targetPlayerId: ownerId,
        shipTemplateId: ship.templateId,
        coord,
        orientation: relocateOrientation
      });
      setSelectedAbilityTier(null);
      setRelocateShipId(null);
      setFiring(false);
    }
  };

  const handleCellClick = async (coord: Coord) => {
    if (!isMyTurn || firing || firingRef.current || !displayedBoard || !displayedBoardOwnerId) return;

    if (activeView === 'own' && !isSharedBoard) {
      if (!abilityMode || !canActivateSelectedAbility || !isSelfBoardAbility) return;
      if (!me || activeFriendlyPlayer?.id !== me.id) return;
      await handleSelfAbilityClick(displayedBoard, coord);
      return;
    }

    if (abilityMode && canActivateSelectedAbility && selectedAbility) {
      if (isSharedBoard && isSelfBoardAbility) {
        await handleSelfAbilityClick(displayedBoard, coord);
        return;
      }
      if (selectedAbility.requiresTargetBoard) {
        const isStrike =
          selectedAbility.id === 'double_shot' ||
          selectedAbility.id === 'cross_salvo' ||
          selectedAbility.id === 'broadside_barrage';
        if (
          isStrike &&
          displayedBoard.terrain.islands.some((c) => c.x === coord.x && c.y === coord.y)
        ) {
          return;
        }
        firingRef.current = true;
        setFiring(true);
        triggerPostShotHold();
        await onUseAbility({
          tier: selectedAbility.tier,
          abilityId: selectedAbility.id,
          targetPlayerId: displayedBoardOwnerId,
          coord,
          ...(selectedAbility.id === 'double_shot' ? { orientation: relocateOrientation } : {})
        });
        setSelectedAbilityTier(null);
        setFiring(false);
        firingRef.current = false;
        return;
      }
    }

    const shotKey = `${displayedBoardOwnerId}:${coordKey(coord)}`;
    if (pendingShotKeyRef.current === shotKey) return;

    const existingCell = displayedBoard.revealedCells.find(
      (c) => c.coord.x === coord.x && c.coord.y === coord.y
    );
    const ownShipCells = isSharedBoard ? myOwnShips.flatMap((s) => s.cells) : undefined;
    const targetCheck = checkCellTargetable({
      coord,
      width: displayedBoard.width,
      height: displayedBoard.height,
      islands: displayedBoard.terrain.islands,
      existingState: existingCell?.state,
      ownOrAllyShipCells: ownShipCells
    });
    if (!targetCheck.targetable) return;

    firingRef.current = true;
    pendingShotKeyRef.current = shotKey;
    setFiring(true);
    triggerPostShotHold();
    try {
      await onFireShot(displayedBoardOwnerId, coord);
    } finally {
      setFiring(false);
      firingRef.current = false;
    }
  };

  const handleMapPing = (coord: Coord) => {
    if (!displayedBoardOwnerId) return;
    onSendMapPing(displayedBoardOwnerId, coord, pingKind);
    if (pingMode) setPingMode(false);
  };

  const disconnectedPlayers = room.players.filter((p) => p.connectionStatus === 'disconnected');

  // Deterministic dark enemy board colors per match (never burgundy/red; own board is always burgundy)
  const enemyColorMap = useMemo(() => {
    const enemyIds = room.players
      .filter((p) => p.id !== room.viewerId)
      .map((p) => p.id);
    return buildEnemyColorMap(room.roomCode, enemyIds);
  }, [room.players, room.roomCode, room.viewerId]);

  const activeBoardPalette: BoardColorPalette = useMemo(() => {
    if (isSharedBoard) {
      return isMyTurn
        ? (enemyColorMap[enemyPlayers[0]?.id ?? ''] ?? OWN_BOARD_PALETTE)
        : OWN_BOARD_PALETTE;
    }
    if (activeView === 'own') {
      return OWN_BOARD_PALETTE;
    }
    const targetId = activeEnemyPlayer?.id;
    return (targetId ? enemyColorMap[targetId] : undefined) ?? OWN_BOARD_PALETTE;
  }, [activeEnemyPlayer?.id, activeView, enemyColorMap, enemyPlayers, isMyTurn, isSharedBoard]);

  // Merge ownShips + sunkShips (deduplicated) so sunken ships ALWAYS render as exact 3D wrecks
  // on own board, enemy board, AND Battle Royale shared arena!
  const displayedShips = useMemo(() => {
    if (!displayedBoard) return [];
    const byKey = new Map<string, (typeof displayedBoard.ownShips)[number] | (typeof displayedBoard.sunkShips)[number]>();
    for (const s of displayedBoard.ownShips) {
      byKey.set(`${s.ownerId ?? 'own'}:${s.templateId}`, s);
    }
    for (const sunk of displayedBoard.sunkShips) {
      const k = `${sunk.ownerId ?? 'own'}:${sunk.templateId}`;
      if (!byKey.has(k)) {
        byKey.set(k, sunk);
      }
    }
    return Array.from(byKey.values());
  }, [displayedBoard]);

  // Defense-in-depth client sea mine visibility filter (server already enforces Fog of War authoritatively):
  // - 1v1 & 2v2: un-triggered mines visible strictly on the viewer's own board
  // - Battle Royale: un-triggered mines visible strictly if placed by the viewer (`ownerId === viewerId`)
  const visibleMines = useMemo(() => {
    if (!displayedBoard) return [];
    const active = displayedBoard.ownMines.filter((m) => !m.triggered);
    if (isFinished) return active;
    if (isSpectator) return [];
    if (isSharedBoard) {
      return active.filter((m) => {
        const placer = m.placedByPlayerId ?? m.ownerId;
        return placer !== null && placer === room.viewerId;
      });
    }
    if (displayedBoardOwnerId !== room.viewerId) {
      return [];
    }
    return active;
  }, [displayedBoard, displayedBoardOwnerId, isFinished, isSharedBoard, isSpectator, room.viewerId]);

  const lastShotHighlight =
    lastEvent?.type === 'shot_fired' &&
    displayedBoard &&
    lastEvent.targetPlayerId === displayedBoard.ownerId
      ? lastEvent.coord
      : null;

  const activeStorm = displayedBoard?.terrain.storm;

  const abilityInstruction = useMemo(() => {
    if (!abilityMode || !selectedAbility) return null;
    switch (selectedAbility.id) {
      case 'armor_plate':
        return t('battle.instArmorPlate');
      case 'emergency_repair':
        return t('battle.instRepair');
      case 'recon_ping':
        return t('battle.instReconPing');
      case 'sonar_sweep':
        return t('battle.instSonar');
      case 'orbital_recon':
        return t('battle.instOrbitalRecon');
      case 'double_shot':
        return t('battle.instDoubleShot');
      case 'cross_salvo':
        return t('battle.instSalvo');
      case 'broadside_barrage':
        return t('battle.instBroadsideBarrage');
      case 'deploy_decoy':
        return t('battle.instDeployDecoy');
      case 'evasive_maneuver':
        return relocateShipId ? t('battle.instRelocate2') : t('battle.instRelocate1');
      case 'phantom_shift':
        return relocateShipId ? t('battle.instPhantom2') : t('battle.instRelocate1');
      case 'sea_mine':
        return t('battle.instMine');
      case 'minefield_cluster':
        return t('battle.instMineCluster');
      default:
        return selectedAbility.description;
    }
  }, [abilityMode, relocateShipId, selectedAbility, t]);

  const energyPct = me
    ? Math.min(100, Math.round((me.commander.energy / Math.max(1, me.commander.maxEnergy)) * 100))
    : 0;

  const leftHeroPlayer = activeFriendlyPlayer ?? room.players[0] ?? null;
  const rightHeroPlayer = activeEnemyPlayer ?? room.players[1] ?? null;

  const hoverRevealedCell = useMemo(() => {
    if (!hoverCoord || !displayedBoard) return null;
    return (
      displayedBoard.revealedCells.find(
        (c) => c.coord.x === hoverCoord.x && c.coord.y === hoverCoord.y
      ) ?? null
    );
  }, [displayedBoard, hoverCoord]);

  const hoverTargetCheck = useMemo(() => {
    if (!hoverCoord || !displayedBoard) return null;
    return checkCellTargetable({
      coord: hoverCoord,
      width: displayedBoard.width,
      height: displayedBoard.height,
      islands: displayedBoard.terrain.islands,
      existingState: hoverRevealedCell?.state,
      ownOrAllyShipCells: isSharedBoard ? myOwnShips.flatMap((s) => s.cells) : undefined
    });
  }, [displayedBoard, hoverCoord, hoverRevealedCell?.state, isSharedBoard, myOwnShips]);

  const isHoveringIsland = hoverTargetCheck?.reason === 'island';
  const isHoveringLockedShotCell = Boolean(
    (activeView === 'target' || isSharedBoard) &&
      !abilityMode &&
      hoverTargetCheck &&
      !hoverTargetCheck.targetable
  );
  const isSonarAbility =
    selectedAbility?.id === 'recon_ping' ||
    selectedAbility?.id === 'sonar_sweep' ||
    selectedAbility?.id === 'orbital_recon';
  const suppressIslandTarget =
    !canShoot ||
    (isHoveringIsland && !(abilityMode && isSonarAbility)) ||
    isHoveringLockedShotCell;

  const boardIsInteractive = canShoot;

  const perspectiveLabel = isSharedBoard
    ? t('battle.perspectiveBr', {
        width: displayedBoard?.width ?? 18,
        height: displayedBoard?.height ?? 18
      })
    : activeView === 'target'
      ? t('battle.perspectiveTarget', {
          name: activeEnemyPlayer?.name ?? t('battle.enemyFallback')
        })
      : activeFriendlyPlayer?.id === room.viewerId
        ? t('battle.perspectiveOwn')
        : t('battle.perspectiveAlly', { name: activeFriendlyPlayer?.name ?? '' });

  const turnRhythmLabel = useMemo(() => {
    if (isSpectator) {
      return room.botThinking
        ? t('battle.rhythmSpectatorAiming', { name: activeTurnPlayer?.name ?? '...' })
        : t('battle.rhythmSpectator', { name: activeTurnPlayer?.name ?? '...' });
    }
    if (cloudTransition) {
      return cloudTransition.title;
    }
    if (holdActive) {
      if (holdReason === 'repair') {
        return t('battle.rhythmRepair');
      }
      if (holdReason === 'enemy_sunk') {
        return isMyTurn ? t('battle.rhythmEnemySunkNext') : t('battle.rhythmEnemySunk');
      }
      if (holdReason === 'enemy_impact') {
        return isMyTurn ? t('battle.rhythmEnemyImpactNext') : t('battle.rhythmEnemyImpact');
      }
      return t('battle.rhythmEvaluating');
    }
    if (isMyTurn) {
      return abilityInstruction ?? t('battle.rhythmYourTurn');
    }
    return t('battle.rhythmEnemyAiming', {
      name: activeTurnPlayer?.name ?? t('battle.enemyFallback')
    });
  }, [
    abilityInstruction,
    activeTurnPlayer?.name,
    cloudTransition,
    holdActive,
    holdReason,
    isMyTurn,
    isSpectator,
    room.botThinking,
    t
  ]);

  const displayedActiveTurnPlayer =
    room.players.find((p) => p.id === displayedActivePlayerId) ?? activeTurnPlayer;
  const displayedIsMyTurn = Boolean(
    !isSpectator && !isFinished && me && !me.eliminated && displayedActivePlayerId === me.id
  );
  const displayedIsAllyTurn = Boolean(
    !isSpectator &&
      !displayedIsMyTurn &&
      me &&
      room.modeConfig.teamsEnabled &&
      displayedActiveTurnPlayer &&
      displayedActiveTurnPlayer.teamId === me.teamId &&
      displayedActiveTurnPlayer.id !== me.id
  );

  const turnBannerHeadline = isSpectator
    ? t('battle.turnBannerSpectator')
    : displayedIsMyTurn
      ? t('battle.turnBannerYours')
      : displayedIsAllyTurn
        ? t('battle.turnBannerAlly')
        : t('battle.turnBannerEnemy');

  const turnBannerSubline = isSpectator
    ? turnRhythmLabel
    : displayedIsMyTurn
      ? abilityInstruction ??
        (isSharedBoard
          ? t('battle.turnSubShared')
          : t('battle.turnSubTarget', {
              name: activeEnemyPlayer?.name ?? t('battle.enemyFallback')
            }))
      : t('battle.turnSubOwnDefend', {
          name: displayedActiveTurnPlayer?.name ?? t('battle.enemyFallback')
        });

  return (
    <div
      className="battle-stage"
      style={
        {
          '--board-accent-frame': activeBoardPalette.frameOuter,
          '--board-accent-trim': activeBoardPalette.frameTrim,
          '--board-accent-border': activeBoardPalette.uiBorder,
          '--board-accent-bg': activeBoardPalette.uiBg
        } as CSSProperties
      }
    >
      {/* FULL-BLEED SINGLE 3D OCEAN VIEWPORT (≥ 80% of screen) */}
      {displayedBoard && displayedBoardOwnerId && (
        <BoardViewport
          fullBleed={true}
          perspectiveMode={activeView}
          boardPalette={activeBoardPalette}
          width={displayedBoard.width}
          height={displayedBoard.height}
          boardOwnerId={displayedBoardOwnerId}
          viewerId={room.viewerId}
          terrain={displayedBoard.terrain}
          ships={displayedShips}
          revealedCells={displayedBoard.revealedCells}
          ghostCells={displayedGhostCells}
          intelZones={
            isSharedBoard
              ? room.intelZones
              : room.intelZones.filter((z) => z.targetPlayerId === displayedBoardOwnerId)
          }
          decoys={displayedBoard.ownDecoys}
          mines={visibleMines}
          mapPings={mapPings.filter((p) => p.boardOwnerId === displayedBoardOwnerId)}
          repairedCoords={repairedCoordsMap[displayedBoardOwnerId] ?? []}
          battleEvents={battleEvents}
          sweepCommand={sweepCommand}
          highlightCoord={lastShotHighlight}
          celebrationOrbit={showVictoryOverlay}
          flagshipShieldActive={
            activeView === 'own' || isSharedBoard
              ? Boolean(
                  (isSharedBoard ? me : activeFriendlyPlayer)?.commander.flagshipShieldActive
                )
              : false
          }
          jammingActive={
            activeView === 'own' || isSharedBoard
              ? Boolean((isSharedBoard ? me : activeFriendlyPlayer)?.commander.jammingActive)
              : false
          }
          interactive={boardIsInteractive}
          pingModeActive={pingMode}
          largeBoard={isSharedBoard}
          suppressHoverReticle={suppressIslandTarget}
          cursorStyle={
            !canShoot
              ? 'not-allowed'
              : suppressIslandTarget && hoverCoord
                ? 'not-allowed'
                : activeView === 'target' || isSharedBoard
                  ? 'crosshair'
                  : 'pointer'
          }
          onCellClick={handleCellClick}
          onCellRightClick={() => {
            const canRotate =
              abilityMode &&
              (selectedAbility?.id === 'double_shot' ||
                ((selectedAbility?.id === 'evasive_maneuver' ||
                  selectedAbility?.id === 'phantom_shift') &&
                  Boolean(relocateShipId)));
            if (canRotate) {
              soundEngine.uiClick();
              setRelocateOrientation((prev) => rotateOrientationClockwise(prev));
            }
          }}
          onCellHover={setHoverCoord}
          onMapPing={handleMapPing}
        />
      )}

      {/* TOP FLOATING VERSUS & TURN HUD */}
      {!isFinished && (
        <header className="hud-top-bar">
          {/* Left Player (Friendly) */}
          {!isSharedBoard && leftHeroPlayer && (
            <div
              className={`hud-versus-side ${displayedActivePlayerId === leftHeroPlayer.id ? 'is-turn' : ''}`}
            >
              {room.modeConfig.allowCommanders && (
                <CommanderPortrait
                  commanderId={leftHeroPlayer.commander.commanderId}
                  size="sm"
                  active={displayedActivePlayerId === leftHeroPlayer.id}
                  eliminated={leftHeroPlayer.eliminated}
                />
              )}
              <div className="hud-versus-info">
                <div className="hud-versus-name">
                  {leftHeroPlayer.name}
                  {leftHeroPlayer.isBot && <BotBadge compact />}
                  {leftHeroPlayer.id === room.viewerId && (
                    <span className="hud-you-tag">{t('staging.youTagLower')}</span>
                  )}
                </div>
                <div className="hud-versus-sub">
                  {COMMANDER_BY_ID[leftHeroPlayer.commander.commanderId]
                    ? t(`cmd.${leftHeroPlayer.commander.commanderId}.name` as TranslationKey)
                    : t('battle.fleetFallback')}
                </div>
              </div>
            </div>
          )}

          {/* Center Status & Perspective Toggle */}
          <div className="hud-center-cluster">
            <div className="hud-status-meta">
              <span className="hud-meta-item">
                {t('battle.turnLabel', { turn: room.turnNumber })}
              </span>
              <span className="hud-meta-sep">·</span>
              <span className="hud-meta-item is-view">{perspectiveLabel}</span>
              {hoverCoord && (
                <>
                  <span className="hud-meta-sep">·</span>
                  <span className="hud-meta-item is-coord">
                    {formatCoord(hoverCoord)}
                    {hoverRevealedCell?.state === 'repaired'
                      ? t('battle.cellRepaired')
                      : hoverRevealedCell?.state === 'shielded'
                        ? t('battle.cellShielded')
                        : ''}
                  </span>
                </>
              )}
              {room.team2v2 && (
                <>
                  <span className="hud-meta-sep">·</span>
                  <span className="hud-meta-item">
                    {room.team2v2.phase === 'duels_1v1'
                      ? t('battle.duel1v1')
                      : room.team2v2.phase === 'flank_2v1'
                        ? t('battle.flank2v1')
                        : t('battle.finalDuel')}
                  </span>
                </>
              )}
              {remainingSeconds !== null && (
                <>
                  <span className="hud-meta-sep">·</span>
                  <span className={`hud-meta-item ${remainingSeconds <= 10 ? 'is-urgent' : ''}`}>
                    {String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:
                    {String(remainingSeconds % 60).padStart(2, '0')}
                  </span>
                </>
              )}
              {(room.shotsTotalThisTurn > 1 || room.modeConfig.turnRule === 'salvo') && (
                <>
                  <span className="hud-meta-sep">·</span>
                  <span className="hud-meta-item">
                    {t('battle.salvoStatus', {
                      remaining: room.shotsRemainingThisTurn,
                      total: room.shotsTotalThisTurn
                    })}
                  </span>
                </>
              )}
              {activeStorm && (
                <>
                  <span className="hud-meta-sep">·</span>
                  <span className="hud-meta-item is-storm">
                    {activeStorm.nextShrinkInRounds <= 1
                      ? t('battle.stormNext')
                      : t('battle.stormIn', { rounds: activeStorm.nextShrinkInRounds })}
                  </span>
                </>
              )}
            </div>

            <div
              key={turnBannerAnimKey}
              className={`hud-turn-banner is-pop ${
                isSpectator
                  ? 'is-spectator'
                  : displayedIsMyTurn
                    ? 'is-yours'
                    : displayedIsAllyTurn
                      ? 'is-ally'
                      : 'is-enemy'
              }`}
            >
              <span className="hud-turn-banner-dot" aria-hidden="true" />
              <span className="hud-turn-banner-title">{turnBannerHeadline}</span>
              <span className="hud-turn-banner-sep" aria-hidden="true">·</span>
              <span className="hud-turn-banner-sub">{turnBannerSubline}</span>
            </div>

            {/* Unobtrusive Manual Peek Toggle (Tab) + 2v2 Board Tabs */}
            {!isSharedBoard && (
              <div className="hud-peek-row">
                <button
                  type="button"
                  className={`hud-peek-btn ${activeView === 'own' ? 'is-active' : ''}`}
                  disabled={cloudTransition !== null}
                  onClick={() => {
                    if (sweepingRef.current) return;
                    soundEngine.uiClick();
                    setManualPeek('own');
                  }}
                  title={t('battle.peekOwnTitle')}
                >
                  <span
                    className="board-color-dot"
                    style={{ background: OWN_BOARD_PALETTE.swatch }}
                    aria-hidden="true"
                  />
                  {t('battle.peekOwn')}
                </button>
                <button
                  type="button"
                  className={`hud-peek-btn ${activeView === 'target' ? 'is-active' : ''}`}
                  disabled={cloudTransition !== null}
                  onClick={() => {
                    if (sweepingRef.current) return;
                    soundEngine.uiClick();
                    setManualPeek('target');
                  }}
                  title={t('battle.peekTargetTitle')}
                >
                  <span
                    className="board-color-dot"
                    style={{
                      background:
                        (activeEnemyPlayer ? enemyColorMap[activeEnemyPlayer.id]?.swatch : undefined) ??
                        '#1d4e7a'
                    }}
                    aria-hidden="true"
                  />
                  {t('battle.peekTarget')}
                </button>
                <span className="hud-kbd-hint" title={t('battle.quickSwitch')}>
                  Tab
                </span>

                {activeView === 'target' && selectableEnemyPlayers.length > 1 && (
                  <div className="hud-subtabs">
                    {selectableEnemyPlayers.map((ep) => {
                      const epPalette = enemyColorMap[ep.id];
                      return (
                        <button
                          key={ep.id}
                          type="button"
                          className={`hud-subtab-btn ${ep.id === activeEnemyPlayer?.id ? 'is-active' : ''} ${ep.eliminated ? 'is-eliminated' : ''}`}
                          style={
                            epPalette
                              ? {
                                  borderColor:
                                    ep.id === activeEnemyPlayer?.id
                                      ? epPalette.frameTrim
                                      : undefined
                                }
                              : undefined
                          }
                          onClick={() => {
                            soundEngine.uiClick();
                            setSelectedEnemyId(ep.id);
                          }}
                        >
                          {epPalette && (
                            <span
                              className="board-color-dot"
                              style={{ background: epPalette.swatch }}
                              aria-hidden="true"
                            />
                          )}
                          {ep.name}
                          {ep.isBot && <BotBadge compact />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {activeView === 'own' && friendlyPlayers.length > 1 && (
                  <div className="hud-subtabs">
                    {friendlyPlayers.map((fp) => (
                      <button
                        key={fp.id}
                        type="button"
                        className={`hud-subtab-btn ${fp.id === activeFriendlyPlayer?.id ? 'is-active' : ''}`}
                        onClick={() => {
                          soundEngine.uiClick();
                          setSelectedFriendlyId(fp.id);
                        }}
                      >
                        {fp.id === room.viewerId ? t('battle.ownShort') : fp.name}
                        {fp.isBot && <BotBadge compact />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Battle Royale compact player roster */}
            {isSharedBoard && (
              <div className="hud-br-roster">
                {room.players.map((p) => {
                  const pColor =
                    p.id === room.viewerId
                      ? OWN_BOARD_PALETTE.swatch
                      : enemyColorMap[p.id]?.swatch ?? '#1d4e7a';
                  return (
                    <span
                      key={p.id}
                      className={`hud-br-player ${p.eliminated ? 'is-eliminated' : ''} ${room.activeTurnPlayerId === p.id ? 'is-turn' : ''}`}
                    >
                      <span
                        className="board-color-dot"
                        style={{ background: pColor }}
                        aria-hidden="true"
                      />
                      {p.name}
                      {p.isBot && <BotBadge compact />}
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Player (Enemy) */}
          {!isSharedBoard && rightHeroPlayer && (
            <div
              className={`hud-versus-side is-right ${displayedActivePlayerId === rightHeroPlayer.id ? 'is-turn' : ''}`}
            >
              <div className="hud-versus-info">
                <div className="hud-versus-name">
                  {rightHeroPlayer.name}
                  {rightHeroPlayer.isBot && <BotBadge compact />}
                </div>
                <div className="hud-versus-sub">
                  {COMMANDER_BY_ID[rightHeroPlayer.commander.commanderId]
                    ? t(`cmd.${rightHeroPlayer.commander.commanderId}.name` as TranslationKey)
                    : t('battle.enemyFallback')}
                </div>
              </div>
              {room.modeConfig.allowCommanders && (
                <CommanderPortrait
                  commanderId={rightHeroPlayer.commander.commanderId}
                  size="sm"
                  active={displayedActivePlayerId === rightHeroPlayer.id}
                  eliminated={rightHeroPlayer.eliminated}
                />
              )}
            </div>
          )}
        </header>
      )}

      {/* Cinematic 4-phase "Through the Clouds" Transition Overlay (Phases 1-3; gone in Phase 4 settle) */}
      {cloudTransition && cloudTransition.phase !== 'settle' && !isFinished && (
        <CloudTransitionOverlay
          transitionId={cloudTransition.id}
          title={cloudTransition.title}
          subtitle={cloudTransition.subtitle}
          toView={cloudTransition.toView}
          ascentMs={CLOUD_PHASE1_ASCENT_MS}
          holdMs={CLOUD_PHASE2_HOLD_MS}
          descentMs={CLOUD_PHASE3_DESCENT_MS}
        />
      )}

      {/* Non-blocking Event Callout */}
      {tacticalBanner && !isFinished && (
        <div
          key={tacticalBanner.id}
          className={`battle-callout tone-${tacticalBanner.tone}`}
          role="status"
          aria-live="polite"
        >
          <div className="battle-callout-title">{tacticalBanner.headline}</div>
          {tacticalBanner.subline && (
            <div className="battle-callout-sub">{tacticalBanner.subline}</div>
          )}
        </div>
      )}

      {isSpectator && !isFinished && (
        <div className="hud-notice-strip">{t('battle.spectatorNotice')}</div>
      )}

      {disconnectedPlayers.map((dp) => (
        <div key={dp.id} className="hud-notice-strip is-warn">
          {t('battle.disconnectNotice', { name: dp.name })}
        </div>
      ))}

      {/* BOTTOM-LEFT: FLEET STATUS WITH REAL 2D SHIP SHAPES */}
      {!isFinished && displayedBoard && (
        <aside className="hud-bottom-left">
          <FleetShapeHud
            label={
              isSharedBoard
                ? t('battle.perspectiveOwn')
                : activeView === 'target'
                  ? t('battle.enemyFleetLabel', { name: activeEnemyPlayer?.name ?? '' })
                  : activeFriendlyPlayer?.id === room.viewerId
                    ? t('battle.perspectiveOwn')
                    : t('battle.allyFleetLabel', { name: activeFriendlyPlayer?.name ?? '' })
            }
            fleetStatus={displayedBoard.fleetStatus}
            modeConfig={room.modeConfig}
            commanderId={
              isSharedBoard
                ? me?.commander.commanderId
                : displayedPlayer?.commander.commanderId
            }
            ownShips={
              isSharedBoard
                ? myOwnShips
                : activeView === 'own'
                  ? displayedBoard.ownShips
                  : undefined
            }
          />
        </aside>
      )}

      {/* BOTTOM-RIGHT: COMMANDER ABILITY & MAP PING */}
      {!isFinished && (
        <aside className="hud-bottom-right">
          {/* Compact Map Ping control */}
          <div className="hud-ping-box" title={t('battle.pingTooltip')}>
            <button
              type="button"
              className={`hud-tool-btn ${pingMode ? 'is-active' : ''}`}
              onClick={() => {
                soundEngine.uiClick();
                setPingMode((p) => !p);
              }}
            >
              {pingMode ? t('battle.pingArm') : t('battle.pingBtn')}
            </button>
            <select
              className="hud-tool-select"
              value={pingKind}
              onChange={(e) => setPingKind(e.target.value as MapPingKind)}
              aria-label={t('battle.pingKindAria')}
            >
              {PING_KIND_OPTIONS.map((opt) => (
                <option key={opt.kind} value={opt.kind}>
                  {t(opt.key)}
                </option>
              ))}
            </select>
          </div>

          {/* Commander 3-Tier Ability Bar (Tier I Low · Tier II Medium · Tier III Ultimate) */}
          {room.modeConfig.commanderAbilitiesEnabled && me && commanderMeta && commanderAbilities && (
            <div
              className="hud-ability-stack is-three-tier"
              style={{ '--cmd-accent': commanderMeta.accentColor } as CSSProperties}
            >
              <div className="hud-passive-line">
                {me.commander.flagshipShieldActive && (
                  <span className="hud-passive-tag">{t('battle.passiveShield')}</span>
                )}
                {me.commander.jammingActive && (
                  <span className="hud-passive-tag">{t('battle.passiveEcm')}</span>
                )}
                {me.commander.decoyPlaced && !me.commander.decoyTriggered && (
                  <span className="hud-passive-tag">{t('battle.passiveDecoy')}</span>
                )}
                {me.commander.activeMinesCount > 0 && (
                  <span className="hud-passive-tag">
                    {t('battle.passiveMines', { count: me.commander.activeMinesCount })}
                  </span>
                )}
              </div>

              {/* Shared Commander Energy Gauge with Tier Cost Markers */}
              <div className="hud-energy-meter">
                <div className="hud-energy-meter-head">
                  <span className="hud-energy-meter-label">
                    {t('battle.energyLabel')}
                  </span>
                  <span className="hud-energy-meter-val">
                    {me.commander.energy}/{me.commander.maxEnergy}
                    {me.commander.cooldownRemaining > 0 && (
                      <span className="hud-energy-cd-pill">
                        {t('battle.cdShort', { turns: me.commander.cooldownRemaining })}
                      </span>
                    )}
                  </span>
                </div>
                <div className="hud-energy-track">
                  <span className="hud-energy-fill" style={{ width: `${energyPct}%` }} />
                  {commanderAbilities.map((ab) => {
                    const tickPct = Math.min(
                      100,
                      Math.round((ab.energyCost / Math.max(1, me.commander.maxEnergy)) * 100)
                    );
                    return (
                      <span
                        key={ab.id}
                        className={`hud-energy-tick is-t${ab.tier}`}
                        style={{ left: `${tickPct}%` }}
                      />
                    );
                  })}
                </div>
              </div>

              {/* 3 Tactical Tier Buttons: I (Low) · II (Medium) · III (Ultimate) */}
              <div className="hud-tier-bar" role="group" aria-label={t('battle.abilitiesAria')}>
                {commanderAbilities.map((ab) => {
                  const ready = isTierReady(ab);
                  const armed = selectedAbilityTier === ab.tier;
                  const tierFillPct = Math.min(
                    100,
                    Math.round((me.commander.energy / Math.max(1, ab.energyCost)) * 100)
                  );
                  const abName = t(`ab.${ab.id}.name` as TranslationKey);
                  const abShort = t(`ab.${ab.id}.short` as TranslationKey);
                  const abDesc = t(`ab.${ab.id}.desc` as TranslationKey);
                  const tierLabel = t(`tier.${ab.tier}.label` as TranslationKey);
                  const tooltipContent = `${TIER_ROMAN[ab.tier]} · ${abName} (${tierLabel} · ${ab.energyCost} E · CD ${ab.cooldownTurns}R) — ${abDesc}`;

                  return (
                    <MarineTooltip key={ab.id} content={tooltipContent}>
                      <button
                        type="button"
                        className={`hud-tier-btn is-tier-${ab.tier} ${armed ? 'is-armed' : ''} ${ready && !armed ? 'is-ready' : ''} ${!ready && !armed ? 'is-locked' : ''}`}
                        disabled={!ready && !armed}
                        onClick={() => {
                          if (armed) {
                            soundEngine.uiClick();
                            setSelectedAbilityTier(null);
                            setRelocateShipId(null);
                            return;
                          }
                          void handleSelectAbilityTier(ab);
                        }}
                      >
                        <span
                          className="hud-tier-progress"
                          style={{ width: `${tierFillPct}%` }}
                          aria-hidden="true"
                        />
                        <span className="hud-tier-inner">
                          <span className="hud-tier-top">
                            <span className="hud-tier-roman">{TIER_ROMAN[ab.tier]}</span>
                            <span className="hud-tier-icon" aria-hidden="true">
                              {ABILITY_ICONS[ab.id]}
                            </span>
                            <span className="hud-tier-cost">{ab.energyCost}</span>
                          </span>
                          <span className="hud-tier-name">
                            {armed ? t('battle.abilityCancel') : abShort}
                          </span>
                          <span className="hud-tier-key" aria-hidden="true">
                            [{ab.tier}]
                          </span>
                        </span>
                      </button>
                    </MarineTooltip>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      )}

      {/* COLLAPSIBLE CORNER CHAT & LOG OVERLAY */}
      <CombatLog
        variant="overlay"
        defaultCollapsed={true}
        entries={room.battleLog}
        chatMessages={chatMessages}
        teamsEnabled={room.modeConfig.teamsEnabled}
        canSendChat={true}
        onSendChatMessage={onSendChatMessage}
      />

      {showVictoryOverlay && isFinished && (
        <VictoryModal
          room={room}
          onVoteRematch={onVoteRematch}
          onReturnToLobby={onReturnToLobby}
          onLeaveRoom={onLeaveRoom}
        />
      )}
    </div>
  );
}
