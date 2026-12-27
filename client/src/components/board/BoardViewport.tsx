import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Coord,
  DecoyBuoyDto,
  DeploymentZoneDto,
  IntelZoneDto,
  MapPingDto,
  PlacedShipDto,
  RevealedCellDto,
  SeaMineDto,
  SunkShipDto,
  TerrainState
} from '@schiffe/shared';
import type { TimestampedBattleEvent } from '../../state/useGameStore.js';
import { useI18n } from '../../i18n/LanguageContext.js';
import { useArenaTheme } from '../../themes/arenaThemes.js';
import type { BoardColorPalette } from '../../themes/boardColors.js';
import { useVisualEffects } from '../../themes/visualEffects.js';
import type { GhostCellOverlay } from './boardRenderer.js';
import { BoardScene3D, type CameraViewSnapshot } from './three/BoardScene3D.js';

export type { GhostCellOverlay };

export interface CameraSweepCommand {
  id: number;
  phase: 'ascent' | 'hold' | 'descent';
  direction: 'target' | 'own';
  durationMs: number;
}

export interface BoardViewportProps {
  width: number;
  height: number;
  boardOwnerId?: string;
  viewerId?: string;
  title?: string;
  subtitle?: string;
  fullBleed?: boolean;
  perspectiveMode?: 'target' | 'own';
  boardPalette?: BoardColorPalette | null;
  terrain: TerrainState;
  ships?: ReadonlyArray<PlacedShipDto | SunkShipDto>;
  revealedCells?: ReadonlyArray<RevealedCellDto>;
  ghostCells?: ReadonlyArray<GhostCellOverlay>;
  intelZones?: ReadonlyArray<IntelZoneDto>;
  decoys?: ReadonlyArray<DecoyBuoyDto>;
  mines?: ReadonlyArray<SeaMineDto>;
  deploymentZone?: DeploymentZoneDto | null;
  mapPings?: ReadonlyArray<MapPingDto>;
  repairedCoords?: ReadonlyArray<Coord>;
  battleEvents?: ReadonlyArray<TimestampedBattleEvent>;
  sweepCommand?: CameraSweepCommand | null;
  highlightCoord?: Coord | null;
  flagshipShieldActive?: boolean;
  jammingActive?: boolean;
  interactive?: boolean;
  pingModeActive?: boolean;
  suppressHoverReticle?: boolean;
  celebrationOrbit?: boolean;
  cursorStyle?: 'crosshair' | 'pointer' | 'grab' | 'not-allowed';
  largeBoard?: boolean;
  onCellClick?: (coord: Coord) => void;
  onCellRightClick?: (coord: Coord) => void;
  onCellHover?: (coord: Coord | null) => void;
  onMapPing?: (coord: Coord) => void;
  onShipDragStart?: (coord: Coord) => boolean | void;
  onShipDragDrop?: (coord: Coord) => void;
  onShipDragCancel?: () => void;
  onExternalDrop?: (coord: Coord, templateId: string) => void;
}

export function BoardViewport({
  width,
  height,
  boardOwnerId,
  viewerId,
  title,
  subtitle,
  fullBleed = false,
  perspectiveMode,
  boardPalette = null,
  terrain,
  ships = [],
  revealedCells = [],
  ghostCells = [],
  intelZones = [],
  decoys = [],
  mines = [],
  deploymentZone = null,
  mapPings = [],
  repairedCoords = [],
  battleEvents = [],
  sweepCommand = null,
  highlightCoord = null,
  flagshipShieldActive = false,
  jammingActive = false,
  interactive = false,
  pingModeActive = false,
  suppressHoverReticle = false,
  celebrationOrbit = false,
  cursorStyle = 'crosshair',
  largeBoard = false,
  onCellClick,
  onCellRightClick,
  onCellHover,
  onMapPing,
  onShipDragStart,
  onShipDragDrop,
  onShipDragCancel,
  onExternalDrop
}: BoardViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<BoardScene3D | null>(null);
  const hoverCoordRef = useRef<Coord | null>(null);
  const prevBoardOwnerRef = useRef<string | undefined>(boardOwnerId);

  const { t } = useI18n();
  const { theme } = useArenaTheme();
  const { settings: visualEffects } = useVisualEffects();
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const visualEffectsRef = useRef(visualEffects);
  visualEffectsRef.current = visualEffects;

  const [camView, setCamView] = useState<CameraViewSnapshot>({
    zoomPercent: 100,
    isModified: false
  });
  const [panMode, setPanMode] = useState(false);

  const dragCameraRef = useRef<{
    mode: 'none' | 'pan' | 'orbit';
    moved: boolean;
    lastX: number;
    lastY: number;
    startX: number;
    startY: number;
  }>({
    mode: 'none',
    moved: false,
    lastX: 0,
    lastY: 0,
    startX: 0,
    startY: 0
  });
  const suppressNextContextMenuRef = useRef(false);

  const shipDragStateRef = useRef<{
    armed: boolean;
    dragging: boolean;
    startX: number;
    startY: number;
    startCoord: Coord | null;
  }>({
    armed: false,
    dragging: false,
    startX: 0,
    startY: 0,
    startCoord: null
  });

  // Keep latest render props in a ref so the WebGL rAF loop never restarts on state changes
  const renderDataRef = useRef({
    terrain,
    ships,
    revealedCells,
    ghostCells,
    intelZones,
    decoys,
    mines,
    deploymentZone,
    mapPings,
    repairedCoords,
    highlightCoord,
    flagshipShieldActive,
    jammingActive,
    suppressHoverReticle,
    celebrationOrbit,
    boardOwnerId,
    viewerId,
    boardPalette
  });
  renderDataRef.current = {
    terrain,
    ships,
    revealedCells,
    ghostCells,
    intelZones,
    decoys,
    mines,
    deploymentZone,
    mapPings,
    repairedCoords,
    highlightCoord,
    flagshipShieldActive,
    jammingActive,
    suppressHoverReticle,
    celebrationOrbit,
    boardOwnerId,
    viewerId,
    boardPalette
  };

  // Mount & cleanly dispose a single Three.js WebGL scene per board dimension
  // Switching boardOwnerId reuses the active WebGLRenderer with a smooth camera sweep!
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const highDetail = fullBleed || largeBoard || width > 12 || height > 12;
    const engine = new BoardScene3D(canvas, width, height, highDetail, themeRef.current);
    sceneRef.current = engine;
    setCamView(engine.getCameraSnapshot());

    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      engine.resize(Math.max(240, rect.width), Math.max(240, rect.height || rect.width));
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(container);

    let rafId = 0;
    let lastTs = performance.now();

    const frame = (now: number) => {
      const dt = now - lastTs;
      lastTs = now;
      const d = renderDataRef.current;
      engine.renderFrame(
        now,
        dt,
        {
          ...d,
          hoverCoord: hoverCoordRef.current,
          visualEffects: visualEffectsRef.current
        },
        themeRef.current
      );
      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      engine.dispose();
      if (sceneRef.current === engine) {
        sceneRef.current = null;
      }
    };
  }, [width, height, largeBoard, fullBleed]);

  const lastSweepIdRef = useRef<number>(0);

  // Immediately clear hover state when board becomes non-interactive (enemy turn, hold, clouds)
  useEffect(() => {
    if (!interactive && hoverCoordRef.current !== null) {
      hoverCoordRef.current = null;
      onCellHover?.(null);
    }
  }, [interactive, onCellHover]);

  // Execute explicit "Through the Clouds" camera choreography driven by BattleView
  useEffect(() => {
    if (!sweepCommand || sweepCommand.id === lastSweepIdRef.current) return;
    lastSweepIdRef.current = sweepCommand.id;
    const engine = sceneRef.current;
    if (!engine) return;
    hoverCoordRef.current = null;
    onCellHover?.(null);
    if (sweepCommand.phase === 'ascent') {
      engine.beginCloudAscent(sweepCommand.direction, sweepCommand.durationMs);
    } else if (sweepCommand.phase === 'hold') {
      engine.beginCloudHold(sweepCommand.direction);
    } else {
      engine.beginCloudDescent(sweepCommand.direction, sweepCommand.durationMs);
    }
    setCamView(engine.getCameraSnapshot());
  }, [sweepCommand, onCellHover]);

  // Fallback smooth camera transition when boardOwnerId changes without an active 2-phase sweep (e.g. manual Tab peek)
  useEffect(() => {
    if (prevBoardOwnerRef.current !== boardOwnerId) {
      prevBoardOwnerRef.current = boardOwnerId;
      hoverCoordRef.current = null;
      onCellHover?.(null);
      if (sceneRef.current && !sweepCommand) {
        sceneRef.current.playPerspectiveTransition(perspectiveMode ?? 'target');
        setCamView(sceneRef.current.getCameraSnapshot());
      }
    }
  }, [boardOwnerId, perspectiveMode, sweepCommand, onCellHover]);

  // Ingest incoming battle events into the 3D combat VFX engine
  // Skip stale historical events (> 900ms old) so perspective switches never suppress hit markers.
  useEffect(() => {
    const engine = sceneRef.current;
    if (!engine || !battleEvents.length || !boardOwnerId) return;
    const now = performance.now();
    for (const item of battleEvents) {
      if (now - item.receivedAt > 900) continue;
      engine.ingestBattleEvent(item.id, item.event, boardOwnerId);
    }
  }, [battleEvents, boardOwnerId]);

  const getCoordFromClientPoint = useCallback((clientX: number, clientY: number): Coord | null => {
    const engine = sceneRef.current;
    if (!engine) return null;
    return engine.raycastClientPoint(clientX, clientY);
  }, []);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const engine = sceneRef.current;
    if (!engine) return;
    const factor = e.deltaY < 0 ? 0.9 : 1.11;
    setCamView(engine.zoomByFactor(factor));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const isRight = e.button === 2;
    const isMiddle = e.button === 1;
    const shouldPan = isMiddle || (e.button === 0 && (panMode || e.shiftKey));

    if (isRight || shouldPan) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      dragCameraRef.current = {
        mode: isRight ? 'orbit' : 'pan',
        moved: false,
        lastX: e.clientX,
        lastY: e.clientY,
        startX: e.clientX,
        startY: e.clientY
      };
      return;
    }

    if (e.button === 0 && interactive && onShipDragStart) {
      const coord = getCoordFromClientPoint(e.clientX, e.clientY);
      if (coord) {
        shipDragStateRef.current = {
          armed: true,
          dragging: false,
          startX: e.clientX,
          startY: e.clientY,
          startCoord: coord
        };
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const camDrag = dragCameraRef.current;
    if (camDrag.mode !== 'none') {
      const dx = e.clientX - camDrag.lastX;
      const dy = e.clientY - camDrag.lastY;
      camDrag.lastX = e.clientX;
      camDrag.lastY = e.clientY;
      if (Math.hypot(e.clientX - camDrag.startX, e.clientY - camDrag.startY) >= 5) {
        camDrag.moved = true;
      }
      const engine = sceneRef.current;
      if (engine && camDrag.moved) {
        if (camDrag.mode === 'orbit') {
          setCamView(engine.orbitByPixels(dx, dy));
        } else {
          setCamView(engine.panByPixels(dx, dy));
        }
      }
      return;
    }

    if (shipDragStateRef.current.armed && !shipDragStateRef.current.dragging) {
      const dist = Math.hypot(
        e.clientX - shipDragStateRef.current.startX,
        e.clientY - shipDragStateRef.current.startY
      );
      if (dist > 6 && shipDragStateRef.current.startCoord) {
        const started = onShipDragStart?.(shipDragStateRef.current.startCoord);
        if (started !== false) {
          shipDragStateRef.current.dragging = true;
        } else {
          shipDragStateRef.current.armed = false;
        }
      }
    }

    const coord = getCoordFromClientPoint(e.clientX, e.clientY);
    const prev = hoverCoordRef.current;
    if (coord?.x !== prev?.x || coord?.y !== prev?.y) {
      hoverCoordRef.current = coord;
      onCellHover?.(coord);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const camDrag = dragCameraRef.current;
    if (camDrag.mode !== 'none') {
      const wasOrbitMoved = camDrag.mode === 'orbit' && camDrag.moved;
      camDrag.mode = 'none';
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (wasOrbitMoved) {
        suppressNextContextMenuRef.current = true;
      }
      return;
    }

    const coord = getCoordFromClientPoint(e.clientX, e.clientY);

    if (shipDragStateRef.current.dragging) {
      shipDragStateRef.current = {
        armed: false,
        dragging: false,
        startX: 0,
        startY: 0,
        startCoord: null
      };
      if (coord && onShipDragDrop) {
        onShipDragDrop(coord);
      } else {
        onShipDragCancel?.();
      }
      return;
    }

    shipDragStateRef.current.armed = false;
    shipDragStateRef.current.startCoord = null;

    if (e.button !== 0 || !coord) return;

    if ((e.altKey || pingModeActive) && onMapPing) {
      e.preventDefault();
      onMapPing(coord);
      return;
    }

    if (interactive && onCellClick) {
      onCellClick(coord);
    }
  };

  const handlePointerLeave = () => {
    dragCameraRef.current.mode = 'none';
    if (shipDragStateRef.current.dragging) {
      onShipDragCancel?.();
    }
    shipDragStateRef.current = {
      armed: false,
      dragging: false,
      startX: 0,
      startY: 0,
      startCoord: null
    };
    hoverCoordRef.current = null;
    onCellHover?.(null);
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (suppressNextContextMenuRef.current) {
      suppressNextContextMenuRef.current = false;
      return;
    }
    if (!onCellRightClick) return;
    const coord = getCoordFromClientPoint(e.clientX, e.clientY);
    onCellRightClick(coord ?? { x: 0, y: 0 });
  };

  const handleDragOver = (e: React.DragEvent<HTMLCanvasElement>) => {
    if (!onExternalDrop) return;
    e.preventDefault();
    const coord = getCoordFromClientPoint(e.clientX, e.clientY);
    const prev = hoverCoordRef.current;
    if (coord?.x !== prev?.x || coord?.y !== prev?.y) {
      hoverCoordRef.current = coord;
      onCellHover?.(coord);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLCanvasElement>) => {
    if (!onExternalDrop) return;
    e.preventDefault();
    const templateId = e.dataTransfer.getData('text/plain');
    const coord = getCoordFromClientPoint(e.clientX, e.clientY);
    if (coord && templateId) {
      onExternalDrop(coord, templateId);
    }
  };

  const resetCamera = () => {
    const engine = sceneRef.current;
    if (!engine) return;
    setCamView(engine.resetCamera());
  };

  const adjustZoom = (zoomIn: boolean) => {
    const engine = sceneRef.current;
    if (!engine) return;
    setCamView(engine.zoomByFactor(zoomIn ? 0.86 : 1.16));
  };

  const effectiveCursor = panMode
    ? 'grab'
    : pingModeActive
      ? 'cell'
      : interactive
        ? cursorStyle
        : 'default';

  if (fullBleed) {
    return (
      <div ref={containerRef} className="board-fullbleed-stage">
        <canvas
          ref={canvasRef}
          className="board-canvas"
          style={{ cursor: effectiveCursor }}
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          onContextMenu={handleContextMenu}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
        />

        {/* Compact floating camera utility strip (unobtrusive, bottom-center-right) */}
        <div className="board-floating-cam">
          <button
            type="button"
            className="cam-mini-btn"
            onClick={() => adjustZoom(false)}
            title={t('cam.zoomOut')}
          >
            −
          </button>
          <span className="cam-mini-readout">{camView.zoomPercent}%</span>
          <button
            type="button"
            className="cam-mini-btn"
            onClick={() => adjustZoom(true)}
            title={t('cam.zoomIn')}
          >
            +
          </button>
          <button
            type="button"
            className={`cam-mini-btn ${panMode ? 'is-active' : ''}`}
            onClick={() => setPanMode((p) => !p)}
            title={t('cam.panTitle')}
          >
            {t('cam.pan')}
          </button>
          {camView.isModified && (
            <button
              type="button"
              className="cam-mini-btn is-reset"
              onClick={resetCamera}
              title={t('cam.resetTitle')}
            >
              {t('cam.reset')}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <section className={`board-viewport ${largeBoard ? 'is-large-board' : ''}`}>
      {(title || subtitle) && (
        <div className="board-header">
          <div>
            {title && <div className="board-title">{title}</div>}
            {subtitle && <div className="board-subtitle">{subtitle}</div>}
          </div>

          <div className="board-camera-bar">
            <button
              type="button"
              className="cic-btn cic-btn-ghost cic-btn-xs"
              onClick={() => adjustZoom(false)}
              title={t('cam.zoomOut')}
            >
              −
            </button>
            <span className="board-zoom-readout">{camView.zoomPercent}%</span>
            <button
              type="button"
              className="cic-btn cic-btn-ghost cic-btn-xs"
              onClick={() => adjustZoom(true)}
              title={t('cam.zoomIn')}
            >
              +
            </button>
            <button
              type="button"
              className={`cic-btn cic-btn-xs ${panMode ? 'cic-btn-primary' : 'cic-btn-ghost'}`}
              onClick={() => setPanMode((p) => !p)}
              title={t('cam.panTitle')}
            >
              {t('cam.pan')}
            </button>
            {camView.isModified && (
              <button
                type="button"
                className="cic-btn cic-btn-secondary cic-btn-xs"
                onClick={resetCamera}
                title={t('cam.resetTitle')}
              >
                {t('cam.reset')}
              </button>
            )}
          </div>
        </div>
      )}

      <div
        ref={containerRef}
        className={`board-canvas-frame ${interactive ? 'is-interactive' : ''} ${largeBoard ? 'is-large' : ''}`}
      >
        <canvas
          ref={canvasRef}
          className="board-canvas"
          style={{ cursor: effectiveCursor }}
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          onContextMenu={handleContextMenu}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
        />
      </div>
    </section>
  );
}
