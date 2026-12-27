import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AbilityCastPayload,
  AbilityOutcomeDto,
  AckResponse,
  BattleRealtimeEvent,
  ChatMessageDto,
  ChatScope,
  CommanderId,
  Coord,
  ErrorCode,
  I18nParams,
  LobbyConfigUpdatePayload,
  MapPingDto,
  MapPingKind,
  ParticipantRole,
  PublicRoomSummary,
  RoomCreateOptions,
  RoomJoinOptions,
  SanitizedRoomState,
  ShipPlacementInput,
  ShotOutcomeDto,
  TeamId
} from '@schiffe/shared';
import { soundEngine } from '../audio/index.js';
import {
  SALVO_FLIGHT_DURATION_MS,
  SHOT_FLIGHT_DURATION_MS
} from '../components/board/three/combatEffects3D.js';
import { useI18n } from '../i18n/LanguageContext.js';
import { getStoredPlayerName, saveStoredPlayerName } from '../network/sessionToken.js';
import { getSocketClient, updateSocketAuthName } from '../network/socketClient.js';

export interface ToastNotice {
  id: string;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
}

export interface TimestampedBattleEvent {
  id: string;
  receivedAt: number;
  event: BattleRealtimeEvent;
}

type QueuedPresentationItem =
  | { kind: 'event'; event: BattleRealtimeEvent }
  | { kind: 'state'; state: SanitizedRoomState };

function isIncomingOpponentBattleEvent(
  evt: BattleRealtimeEvent,
  localParticipantId: string | null
): boolean {
  if (!localParticipantId) return false;
  switch (evt.type) {
    case 'shot_fired':
    case 'mine_triggered':
    case 'decoy_triggered':
      return evt.attackerId !== localParticipantId;
    case 'cross_salvo':
    case 'sonar_scan':
    case 'sonar_jammed':
    case 'ability_triggered':
      return evt.casterId !== localParticipantId;
    case 'ship_repaired':
    case 'ship_relocated':
      return evt.playerId !== localParticipantId;
    case 'shield_absorbed':
      return evt.boardOwnerId === localParticipantId;
    default:
      return false;
  }
}

function playSoundForBattleEvent(
  evt: BattleRealtimeEvent,
  localParticipantId: string | null
): void {
  switch (evt.type) {
    case 'shot_fired': {
      // Outgoing shots already fired cannonFire() on click; play cannonFire for incoming shots too
      if (evt.attackerId !== localParticipantId) {
        soundEngine.cannonFire();
      }
      window.setTimeout(() => {
        soundEngine.shellWhistle();
      }, 65);
      window.setTimeout(() => {
        if (evt.result === 'sunk') {
          soundEngine.shipSunk();
        } else if (
          evt.result === 'hit' ||
          evt.result === 'shield_absorbed' ||
          evt.result === 'mine_triggered'
        ) {
          soundEngine.hitExplosion();
        } else if (evt.result === 'crate_collected') {
          soundEngine.abilityTrigger();
        } else {
          soundEngine.waterSplash();
        }
      }, SHOT_FLIGHT_DURATION_MS);
      break;
    }
    case 'sonar_scan':
    case 'sonar_jammed':
      soundEngine.sonarPing();
      break;
    case 'cross_salvo': {
      soundEngine.cannonFire();
      window.setTimeout(() => {
        soundEngine.shellWhistle();
      }, 75);
      const anySunk = evt.impacts.some((i) => i.result === 'sunk');
      const anyHit = evt.impacts.some(
        (i) => i.result === 'hit' || i.result === 'shield_absorbed' || i.result === 'mine_triggered'
      );
      window.setTimeout(() => {
        if (anySunk) soundEngine.shipSunk();
        else if (anyHit) soundEngine.hitExplosion();
        else soundEngine.waterSplash();
      }, SALVO_FLIGHT_DURATION_MS);
      break;
    }
    case 'ship_repaired':
      soundEngine.shipRepair();
      break;
    case 'ship_relocated':
    case 'ability_triggered':
    case 'crate_collected':
    case 'flank_attack_unlocked':
      soundEngine.abilityTrigger();
      break;
    case 'mine_triggered':
    case 'decoy_triggered':
    case 'shield_absorbed':
      soundEngine.hitExplosion();
      break;
    case 'storm_updated':
      if (evt.damagedCells.some((c) => Boolean(c.sunkShip))) {
        soundEngine.shipSunk();
      } else if (evt.damagedCells.length > 0) {
        soundEngine.hitExplosion();
      }
      break;
    default:
      break;
  }
}

export function useGameStore() {
  const { t, tDynamic, tError } = useI18n();
  const i18nRef = useRef({ t, tDynamic, tError });
  i18nRef.current = { t, tDynamic, tError };
  const [connected, setConnected] = useState<boolean>(false);
  const [participantId, setParticipantId] = useState<string | null>(null);
  const participantIdRef = useRef<string | null>(null);
  participantIdRef.current = participantId;
  const [playerName, setPlayerNameState] = useState<string>(() => getStoredPlayerName());
  const [publicRooms, setPublicRooms] = useState<PublicRoomSummary[]>([]);
  const [roomState, setRoomState] = useState<SanitizedRoomState | null>(null);
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState<number>(0);
  const [lastBattleEvent, setLastBattleEvent] = useState<BattleRealtimeEvent | null>(null);
  const [battleEvents, setBattleEvents] = useState<TimestampedBattleEvent[]>([]);
  const [mapPings, setMapPings] = useState<MapPingDto[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageDto[]>([]);
  const [notices, setNotices] = useState<ToastNotice[]>([]);
  const [busyAction, setBusyAction] = useState<boolean>(false);

  // Strict 1v1 presentation queue: buffers incoming opponent/bot events & states until
  // (a) own shot + post-impact hold finishes AND (b) camera sweep to own board + 0.5s buffer completes.
  const pendingQueueRef = useRef<QueuedPresentationItem[]>([]);
  const queueSpacingTimerRef = useRef<number | null>(null);
  const finishFlushTimerRef = useRef<number | null>(null);
  const enemyGateReadyRef = useRef<boolean>(false);
  const is1v1BattleActiveRef = useRef<boolean>(false);
  const lastRoomCodeRef = useRef<string | null>(null);

  const clearPresentationQueue = useCallback((resetGate = false) => {
    pendingQueueRef.current = [];
    if (queueSpacingTimerRef.current !== null) {
      window.clearTimeout(queueSpacingTimerRef.current);
      queueSpacingTimerRef.current = null;
    }
    if (finishFlushTimerRef.current !== null) {
      window.clearTimeout(finishFlushTimerRef.current);
      finishFlushTimerRef.current = null;
    }
    if (resetGate) {
      enemyGateReadyRef.current = false;
      is1v1BattleActiveRef.current = false;
    }
  }, []);

  const emitPresentedBattleEvent = useCallback((evt: BattleRealtimeEvent) => {
    setLastBattleEvent(evt);
    setBattleEvents((prev) => [
      ...prev.slice(-24),
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        receivedAt: performance.now(),
        event: evt
      }
    ]);
    playSoundForBattleEvent(evt, participantIdRef.current);
  }, []);

  const applyPresentedRoomState = useCallback((nextState: SanitizedRoomState) => {
    if (typeof nextState.serverTimeMs === 'number') {
      setServerClockOffsetMs(nextState.serverTimeMs - Date.now());
    }
    lastRoomCodeRef.current = nextState.roomCode;
    is1v1BattleActiveRef.current =
      nextState.phase === 'BATTLE' &&
      !nextState.modeConfig.sharedBoard &&
      nextState.viewerRole === 'player';
    setRoomState(nextState);
    if (Array.isArray(nextState.chatHistory)) {
      setChatMessages(nextState.chatHistory);
    }
  }, []);

  const drainPresentationQueue = useCallback(() => {
    if (
      !enemyGateReadyRef.current ||
      queueSpacingTimerRef.current !== null ||
      pendingQueueRef.current.length === 0
    ) {
      return;
    }

    const queue = pendingQueueRef.current;
    const batchEvents: BattleRealtimeEvent[] = [];
    let batchState: SanitizedRoomState | null = null;

    // Pop one logical action: leading battle events + their resulting room state
    while (queue.length > 0 && queue[0]!.kind === 'event') {
      const item = queue.shift() as { kind: 'event'; event: BattleRealtimeEvent };
      batchEvents.push(item.event);
    }
    while (queue.length > 0 && queue[0]!.kind === 'state') {
      const item = queue.shift() as { kind: 'state'; state: SanitizedRoomState };
      batchState = item.state;
    }

    for (const evt of batchEvents) {
      emitPresentedBattleEvent(evt);
    }
    if (batchState) {
      applyPresentedRoomState(batchState);
      if (batchState.phase === 'FINISHED') {
        // Match reached terminal state — flush any trailing events and stop further spacing timers
        const trailing = pendingQueueRef.current.splice(0);
        if (finishFlushTimerRef.current !== null) {
          window.clearTimeout(finishFlushTimerRef.current);
          finishFlushTimerRef.current = null;
        }
        let latestFinished: SanitizedRoomState | null = null;
        for (const item of trailing) {
          if (item.kind === 'event') emitPresentedBattleEvent(item.event);
          else latestFinished = item.state;
        }
        if (latestFinished) applyPresentedRoomState(latestFinished);
        return;
      }
    }

    // If more enemy actions remain queued (e.g., fast human streak/salvo or ability + shot),
    // pace them cleanly so each shell & explosion plays out visibly.
    if (queue.length > 0) {
      const hasSunk = batchEvents.some(
        (e) =>
          (e.type === 'shot_fired' && e.result === 'sunk') ||
          (e.type === 'cross_salvo' && e.impacts.some((i) => i.result === 'sunk'))
      );
      const hasShot = batchEvents.some(
        (e) => e.type === 'shot_fired' || e.type === 'cross_salvo'
      );
      const spacingMs = hasSunk ? 2400 : hasShot ? 1600 : 900;
      queueSpacingTimerRef.current = window.setTimeout(() => {
        queueSpacingTimerRef.current = null;
        drainPresentationQueue();
      }, spacingMs);
    }
  }, [applyPresentedRoomState, emitPresentedBattleEvent]);

  /**
   * Hard fallback flush: guarantees that a queued FINISHED state can NEVER stall indefinitely
   * even if a cloud transition or presentation gate race condition occurs.
   */
  const scheduleGuaranteedFinishFlush = useCallback(() => {
    if (finishFlushTimerRef.current !== null) return;
    finishFlushTimerRef.current = window.setTimeout(() => {
      finishFlushTimerRef.current = null;
      if (queueSpacingTimerRef.current !== null) {
        window.clearTimeout(queueSpacingTimerRef.current);
        queueSpacingTimerRef.current = null;
      }
      const remaining = pendingQueueRef.current.splice(0);
      let latestState: SanitizedRoomState | null = null;
      for (const item of remaining) {
        if (item.kind === 'event') {
          emitPresentedBattleEvent(item.event);
        } else {
          latestState = item.state;
        }
      }
      if (latestState) {
        applyPresentedRoomState(latestState);
      }
    }, 5500);
  }, [applyPresentedRoomState, emitPresentedBattleEvent]);

  const setEnemyPresentationGate = useCallback(
    (ready: boolean) => {
      enemyGateReadyRef.current = ready;
      if (ready) {
        drainPresentationQueue();
      }
    },
    [drainPresentationQueue]
  );

  const pushNotice = useCallback((level: ToastNotice['level'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setNotices((prev) => [...prev.slice(-3), { id, level, message }]);
    window.setTimeout(() => {
      setNotices((prev) => prev.filter((n) => n.id !== id));
    }, 4500);
  }, []);

  const setPlayerName = useCallback((name: string) => {
    setPlayerNameState(name);
    if (name.trim().length >= 2) {
      const clean = saveStoredPlayerName(name);
      updateSocketAuthName(clean);
    }
  }, []);

  // Prune expired map pings periodically
  useEffect(() => {
    if (mapPings.length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now() + serverClockOffsetMs;
      setMapPings((prev) => prev.filter((p) => p.expiresAtMs > now));
    }, 400);
    return () => window.clearInterval(timer);
  }, [mapPings.length, serverClockOffsetMs]);

  useEffect(() => {
    const socket = getSocketClient();

    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);

    const onWelcome = (payload: { participantId: string; reconnectedRoomCode: string | null }) => {
      setParticipantId(payload.participantId);
      if (payload.reconnectedRoomCode) {
        pushNotice(
          'info',
          i18nRef.current.t('notice.reconnected', { code: payload.reconnectedRoomCode })
        );
      }
    };

    const onRoomState = (nextState: SanitizedRoomState) => {
      const roomChanged =
        lastRoomCodeRef.current !== null && nextState.roomCode !== lastRoomCodeRef.current;
      const shouldBypassQueue =
        roomChanged ||
        nextState.phase === 'LOBBY' ||
        nextState.phase === 'PLACEMENT' ||
        nextState.modeConfig.sharedBoard ||
        nextState.viewerRole === 'spectator' ||
        (nextState.phase === 'FINISHED' && nextState.victoryReason === 'opponent_forfeit');

      if (shouldBypassQueue) {
        clearPresentationQueue(roomChanged || nextState.phase !== 'BATTLE');
        applyPresentedRoomState(nextState);
        return;
      }

      if (pendingQueueRef.current.length > 0) {
        pendingQueueRef.current.push({ kind: 'state', state: nextState });
        if (nextState.phase === 'FINISHED') {
          scheduleGuaranteedFinishFlush();
        }
        return;
      }

      applyPresentedRoomState(nextState);
    };

    const onLobbyUpdated = (rooms: PublicRoomSummary[]) => {
      setPublicRooms(rooms);
    };

    const onBattleEvent = (evt: BattleRealtimeEvent) => {
      if (is1v1BattleActiveRef.current) {
        const incomingEnemy = isIncomingOpponentBattleEvent(evt, participantIdRef.current);
        const mustBuffer =
          pendingQueueRef.current.length > 0 ||
          (incomingEnemy &&
            (!enemyGateReadyRef.current || queueSpacingTimerRef.current !== null));

        if (mustBuffer) {
          pendingQueueRef.current.push({ kind: 'event', event: evt });
          return;
        }
      }

      emitPresentedBattleEvent(evt);
    };

    const onMapPing = (ping: MapPingDto) => {
      soundEngine.mapPing();
      setMapPings((prev) => [...prev.slice(-15), ping]);
    };

    const onChatMessage = (message: ChatMessageDto) => {
      soundEngine.uiClick();
      setChatMessages((prev) => {
        if (prev.some((m) => m.id === message.id)) return prev;
        return [...prev.slice(-59), message];
      });
    };

    const onRoomNotice = (notice: {
      level: 'info' | 'warn';
      message: string;
      i18nKey?: string;
      i18nParams?: I18nParams;
    }) => {
      const msg = notice.i18nKey
        ? i18nRef.current.tDynamic(notice.i18nKey, notice.i18nParams, notice.message)
        : notice.message;
      pushNotice(notice.level, msg);
    };

    setConnected(socket.connected);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('session:welcome', onWelcome);
    socket.on('room:state', onRoomState);
    socket.on('lobby:updated', onLobbyUpdated);
    socket.on('battle:event', onBattleEvent);
    socket.on('comms:ping', onMapPing);
    socket.on('chat:message', onChatMessage);
    socket.on('room:notice', onRoomNotice);

    if (socket.connected) {
      socket.emit('lobby:list', (res) => {
        if (res.ok) {
          setPublicRooms(res.data);
        }
      });
    }

    return () => {
      clearPresentationQueue(true);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('session:welcome', onWelcome);
      socket.off('room:state', onRoomState);
      socket.off('lobby:updated', onLobbyUpdated);
      socket.off('battle:event', onBattleEvent);
      socket.off('comms:ping', onMapPing);
      socket.off('chat:message', onChatMessage);
      socket.off('room:notice', onRoomNotice);
    };
  }, [
    applyPresentedRoomState,
    clearPresentationQueue,
    emitPresentedBattleEvent,
    pushNotice,
    scheduleGuaranteedFinishFlush
  ]);

  const refreshLobby = useCallback(() => {
    soundEngine.uiClick();
    const socket = getSocketClient();
    socket.emit('lobby:list', (res) => {
      if (res.ok) {
        setPublicRooms(res.data);
      }
    });
  }, []);

  const createRoom = useCallback(
    (opts: Omit<RoomCreateOptions, 'playerName'>): Promise<boolean> => {
      soundEngine.uiClick();
      const cleanName = saveStoredPlayerName(playerName);
      if (cleanName.length < 2) {
        pushNotice('error', i18nRef.current.t('notice.callsignTooShort'));
        return Promise.resolve(false);
      }
      updateSocketAuthName(cleanName);
      setBusyAction(true);
      return new Promise((resolve) => {
        getSocketClient().emit('room:create', { ...opts, playerName: cleanName }, (res) => {
          setBusyAction(false);
          if (!res.ok) {
            pushNotice('error', i18nRef.current.tError(res));
            resolve(false);
            return;
          }
          clearPresentationQueue(true);
          lastRoomCodeRef.current = null;
          setChatMessages([]);
          setMapPings([]);
          setBattleEvents([]);
          resolve(true);
        });
      });
    },
    [clearPresentationQueue, playerName, pushNotice]
  );

  const joinRoom = useCallback(
    (
      opts: Omit<RoomJoinOptions, 'playerName'>
    ): Promise<{ ok: boolean; code?: ErrorCode }> => {
      soundEngine.uiClick();
      const cleanName = saveStoredPlayerName(playerName);
      if (cleanName.length < 2) {
        pushNotice('error', i18nRef.current.t('notice.callsignTooShort'));
        return Promise.resolve({ ok: false, code: 'INVALID_PAYLOAD' });
      }
      updateSocketAuthName(cleanName);
      setBusyAction(true);
      return new Promise((resolve) => {
        getSocketClient().emit('room:join', { ...opts, playerName: cleanName }, (res) => {
          setBusyAction(false);
          if (!res.ok) {
            if (res.code !== 'WRONG_PASSWORD') {
              pushNotice('error', i18nRef.current.tError(res));
            }
            resolve({ ok: false, code: res.code });
            return;
          }
          clearPresentationQueue(true);
          lastRoomCodeRef.current = null;
          setChatMessages([]);
          setMapPings([]);
          setBattleEvents([]);
          resolve({ ok: true });
        });
      });
    },
    [clearPresentationQueue, playerName, pushNotice]
  );

  const leaveRoom = useCallback(() => {
    soundEngine.uiClick();
    clearPresentationQueue(true);
    lastRoomCodeRef.current = null;
    getSocketClient().emit('room:leave', () => {
      setRoomState(null);
      setLastBattleEvent(null);
      setBattleEvents([]);
      setMapPings([]);
      setChatMessages([]);
    });
  }, [clearPresentationQueue]);

  const updateLobbyConfig = useCallback(
    (updates: LobbyConfigUpdatePayload) => {
      soundEngine.uiClick();
      getSocketClient().emit('lobby:updateConfig', updates, (res) => {
        if (!res.ok) pushNotice('error', i18nRef.current.tError(res));
      });
    },
    [pushNotice]
  );

  const setReady = useCallback(
    (ready: boolean) => {
      soundEngine.uiClick();
      getSocketClient().emit('lobby:ready', { ready }, (res) => {
        if (!res.ok) pushNotice('error', i18nRef.current.tError(res));
      });
    },
    [pushNotice]
  );

  const selectCommander = useCallback(
    (commanderId: CommanderId) => {
      soundEngine.uiClick();
      getSocketClient().emit('lobby:selectCommander', { commanderId }, (res) => {
        if (!res.ok) pushNotice('error', i18nRef.current.tError(res));
      });
    },
    [pushNotice]
  );

  const setTeam = useCallback(
    (teamId: TeamId, targetPlayerId?: string) => {
      soundEngine.uiClick();
      getSocketClient().emit('lobby:setTeam', { teamId, targetPlayerId }, (res) => {
        if (!res.ok) pushNotice('error', i18nRef.current.tError(res));
      });
    },
    [pushNotice]
  );

  const switchRole = useCallback(
    (role: ParticipantRole) => {
      soundEngine.uiClick();
      getSocketClient().emit('lobby:switchRole', { role }, (res) => {
        if (!res.ok) pushNotice('error', i18nRef.current.tError(res));
      });
    },
    [pushNotice]
  );

  const addBot = useCallback(
    (teamId?: TeamId) => {
      soundEngine.uiClick();
      getSocketClient().emit('lobby:addBot', teamId ? { teamId } : undefined, (res) => {
        if (!res.ok) pushNotice('error', i18nRef.current.tError(res));
      });
    },
    [pushNotice]
  );

  const removeBot = useCallback(
    (botId: string) => {
      soundEngine.uiClick();
      getSocketClient().emit('lobby:removeBot', { botId }, (res) => {
        if (!res.ok) pushNotice('error', i18nRef.current.tError(res));
      });
    },
    [pushNotice]
  );

  const startMatch = useCallback(() => {
    soundEngine.uiClick();
    getSocketClient().emit('lobby:start', (res) => {
      if (!res.ok) pushNotice('error', i18nRef.current.tError(res));
    });
  }, [pushNotice]);

  const lockPlacement = useCallback(
    (ships: ShipPlacementInput[], decoyCoord?: Coord | null): Promise<boolean> => {
      soundEngine.uiClick();
      setBusyAction(true);
      return new Promise((resolve) => {
        getSocketClient().emit(
          'placement:lock',
          { ships, ...(decoyCoord !== undefined ? { decoyCoord } : {}) },
          (res) => {
            setBusyAction(false);
            if (!res.ok) {
              pushNotice('error', i18nRef.current.tError(res));
              resolve(false);
              return;
            }
            pushNotice('success', i18nRef.current.t('notice.placementLocked'));
            resolve(true);
          }
        );
      });
    },
    [pushNotice]
  );

  const unlockPlacement = useCallback(() => {
    soundEngine.uiClick();
    getSocketClient().emit('placement:unlock', (res) => {
      if (!res.ok) pushNotice('error', i18nRef.current.tError(res));
    });
  }, [pushNotice]);

  const fireShot = useCallback(
    (targetPlayerId: string, coord: Coord): Promise<AckResponse<ShotOutcomeDto>> => {
      soundEngine.cannonFire();
      return new Promise((resolve) => {
        getSocketClient().emit('battle:fire', { targetPlayerId, coord }, (res) => {
          if (!res.ok) {
            pushNotice('error', i18nRef.current.tError(res));
          }
          resolve(res);
        });
      });
    },
    [pushNotice]
  );

  const useAbility = useCallback(
    (input: AbilityCastPayload): Promise<AckResponse<AbilityOutcomeDto>> => {
      return new Promise((resolve) => {
        getSocketClient().emit('battle:ability', input, (res) => {
          if (!res.ok) {
            pushNotice('error', i18nRef.current.tError(res));
          } else {
            const summaryText = res.data.summaryKey
              ? i18nRef.current.tDynamic(
                  res.data.summaryKey,
                  res.data.summaryParams,
                  res.data.summary
                )
              : res.data.summary;
            pushNotice('info', summaryText);
          }
          resolve(res);
        });
      });
    },
    [pushNotice]
  );

  const sendMapPing = useCallback(
    (boardOwnerId: string, coord: Coord, kind: MapPingKind) => {
      getSocketClient().emit('comms:ping', { boardOwnerId, coord, kind }, (res) => {
        if (!res.ok) {
          pushNotice('warn', i18nRef.current.tError(res));
        }
      });
    },
    [pushNotice]
  );

  const sendChatMessage = useCallback(
    (text: string, scope?: ChatScope): Promise<boolean> => {
      return new Promise((resolve) => {
        getSocketClient().emit('chat:send', { text, ...(scope ? { scope } : {}) }, (res) => {
          if (!res.ok) {
            pushNotice('warn', i18nRef.current.tError(res));
            resolve(false);
            return;
          }
          resolve(true);
        });
      });
    },
    [pushNotice]
  );

  const voteRematch = useCallback(() => {
    soundEngine.uiClick();
    getSocketClient().emit('room:rematch', (res) => {
      if (!res.ok) pushNotice('error', i18nRef.current.tError(res));
    });
  }, [pushNotice]);

  const returnToLobby = useCallback(() => {
    soundEngine.uiClick();
    getSocketClient().emit('room:returnToLobby', (res) => {
      if (!res.ok) pushNotice('error', i18nRef.current.tError(res));
    });
  }, [pushNotice]);

  return {
    connected,
    participantId,
    playerName,
    setPlayerName,
    publicRooms,
    roomState,
    serverClockOffsetMs,
    lastBattleEvent,
    battleEvents,
    mapPings,
    chatMessages,
    notices,
    busyAction,
    pushNotice,
    refreshLobby,
    createRoom,
    joinRoom,
    leaveRoom,
    updateLobbyConfig,
    setReady,
    selectCommander,
    setTeam,
    switchRole,
    addBot,
    removeBot,
    startMatch,
    lockPlacement,
    unlockPlacement,
    fireShot,
    useAbility,
    sendMapPing,
    sendChatMessage,
    voteRematch,
    returnToLobby,
    setEnemyPresentationGate
  };
}
