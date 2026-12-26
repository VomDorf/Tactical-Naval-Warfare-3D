import { useEffect, useState, type ReactNode } from 'react';
import type { RoomPhase } from '@schiffe/shared';
import { soundEngine } from '../../audio/index.js';
import type { ToastNotice } from '../../state/useGameStore.js';
import { ARENA_THEME_LIST, useArenaTheme } from '../../themes/arenaThemes.js';
import { MenuOceanBackdrop } from '../board/three/MenuOceanBackdrop.js';

export interface CicShellProps {
  connected: boolean;
  roomCode: string | null;
  phase: RoomPhase | null;
  viewerRole: 'player' | 'spectator' | null;
  notices: ToastNotice[];
  onLeaveRoom?: () => void;
  children: ReactNode;
}

const PHASE_LABELS: Record<RoomPhase, string> = {
  LOBBY: 'Lobby',
  PLACEMENT: 'Aufstellung',
  BATTLE: 'Gefecht',
  FINISHED: 'Auswertung'
};

export function CicShell({
  connected,
  roomCode,
  phase,
  viewerRole,
  notices,
  onLeaveRoom,
  children
}: CicShellProps) {
  const [sfxMuted, setSfxMuted] = useState<boolean>(() => soundEngine.isSfxMuted());
  const [sfxVolume, setSfxVolume] = useState<number>(() =>
    Math.round(soundEngine.getSfxVolume() * 100)
  );
  const [ambienceMuted, setAmbienceMuted] = useState<boolean>(() => soundEngine.isAmbienceMuted());
  const [ambienceVolume, setAmbienceVolume] = useState<number>(() =>
    Math.round(soundEngine.getAmbienceVolume() * 100)
  );
  const { themeId, theme, isRoomSynced, setThemeId } = useArenaTheme();

  const isBattleMode = phase === 'BATTLE' || phase === 'FINISHED';
  const showMenuBackdrop = phase === null || phase === 'LOBBY';

  useEffect(() => {
    const unlockOnce = () => {
      soundEngine.unlock();
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
    window.addEventListener('keydown', unlockOnce, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
  }, []);

  const handleToggleSfxMute = () => {
    soundEngine.unlock();
    const nextMuted = soundEngine.toggleSfxMute();
    setSfxMuted(nextMuted);
    if (!nextMuted) {
      soundEngine.uiClick();
    }
  };

  const handleSfxVolumeChange = (nextPct: number) => {
    soundEngine.unlock();
    setSfxVolume(nextPct);
    soundEngine.setSfxVolume(nextPct / 100);
    if (sfxMuted && nextPct > 0) {
      soundEngine.setSfxMuted(false);
      setSfxMuted(false);
    }
  };

  const handleToggleAmbienceMute = () => {
    soundEngine.unlock();
    const next = soundEngine.toggleAmbienceMute();
    setAmbienceMuted(next);
    if (!sfxMuted) {
      soundEngine.uiClick();
    }
  };

  const handleAmbienceVolumeChange = (nextPct: number) => {
    soundEngine.unlock();
    setAmbienceVolume(nextPct);
    soundEngine.setAmbienceVolume(nextPct / 100);
    if (ambienceMuted && nextPct > 0) {
      soundEngine.setAmbienceMuted(false);
      setAmbienceMuted(false);
    }
  };

  return (
    <div className={`cic-app ${isBattleMode ? 'is-battle-mode' : 'is-menu-mode'}`}>
      {showMenuBackdrop && <MenuOceanBackdrop />}

      <header className={`cic-topbar ${isBattleMode ? 'is-compact' : ''}`}>
        <div className="cic-brand">
          <div className="cic-brand-emblem" aria-hidden="true">
            <svg viewBox="0 0 28 28" width="22" height="22">
              <circle cx="14" cy="14" r="10.5" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.65" />
              <polygon points="14,3.5 16.5,11.5 24.5,14 16.5,16.5 14,24.5 11.5,16.5 3.5,14 11.5,11.5" fill="currentColor" />
              <circle cx="14" cy="14" r="2.2" fill="#131b23" />
            </svg>
          </div>
          <div className="cic-brand-text">
            <span className="cic-brand-title">Schiffe Versenken</span>
            {!isBattleMode && <span className="cic-brand-sub">Seegefecht</span>}
          </div>
        </div>

        <div className="cic-telemetry">
          {/* 4-Arena Theme Switcher */}
          {isRoomSynced ? (
            <span className="nav-meta-chip" title={`See-Arena: ${theme.label}`}>
              <span className="arena-swatch-dot" style={{ background: theme.swatch }} />
              {theme.shortLabel}
            </span>
          ) : (
            <div className="arena-switcher" role="group" aria-label="See-Arena auswählen">
              {ARENA_THEME_LIST.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`arena-swatch-btn ${themeId === item.id ? 'is-active' : ''}`}
                  title={`See-Arena: ${item.label}`}
                  onClick={() => {
                    soundEngine.uiClick();
                    setThemeId(item.id);
                  }}
                >
                  <span className="arena-swatch-dot" style={{ background: item.swatch }} />
                  <span className="arena-swatch-label">{item.shortLabel}</span>
                </button>
              ))}
            </div>
          )}

          <div className="cic-audio-ctrl" title="Audio-Steuerung (Gefecht & Meer getrennt)">
            <div className="cic-audio-bus">
              <button
                type="button"
                className={`cic-audio-btn ${sfxMuted || sfxVolume === 0 ? 'is-muted' : ''}`}
                onClick={handleToggleSfxMute}
                aria-label={sfxMuted ? 'Gefechts-SFX einschalten' : 'Gefechts-SFX stummschalten'}
                title={sfxMuted ? 'Gefechts-SFX einschalten' : 'Gefechts-SFX stummschalten'}
              >
                {sfxMuted || sfxVolume === 0 ? 'SFX Aus' : 'Gefecht'}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={sfxMuted ? 0 : sfxVolume}
                onChange={(e) => handleSfxVolumeChange(Number(e.target.value))}
                className="cic-volume-slider"
                aria-label="Lautstärke Gefecht / SFX"
              />
            </div>

            <span className="cic-audio-sep" aria-hidden="true" />

            <div className="cic-audio-bus">
              <button
                type="button"
                className={`cic-audio-btn ${ambienceMuted || ambienceVolume === 0 ? 'is-muted' : ''}`}
                onClick={handleToggleAmbienceMute}
                aria-label={ambienceMuted ? 'Meeresrauschen einschalten' : 'Meeresrauschen stummschalten'}
                title={ambienceMuted ? 'Meeresrauschen einschalten' : 'Meeresrauschen stummschalten'}
              >
                {ambienceMuted || ambienceVolume === 0 ? 'Meer Aus' : 'Meer'}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={ambienceMuted ? 0 : ambienceVolume}
                onChange={(e) => handleAmbienceVolumeChange(Number(e.target.value))}
                className="cic-volume-slider"
                aria-label="Lautstärke Meer / Wellen"
              />
            </div>
          </div>

          <span className={`nav-status-dot ${connected ? 'is-online' : 'is-offline'}`} title={connected ? 'Verbunden' : 'Verbinde neu...'}>
            <span className="cic-status-led" />
            {!isBattleMode && <span>{connected ? 'Verbunden' : 'Reconnect'}</span>}
          </span>

          {roomCode && (
            <span className="nav-meta-chip is-code">
              Raum <strong>{roomCode}</strong>
            </span>
          )}

          {phase && !isBattleMode && (
            <span className="nav-meta-chip">{PHASE_LABELS[phase]}</span>
          )}

          {viewerRole === 'spectator' && (
            <span className="nav-meta-chip">Zuschauer</span>
          )}

          {roomCode && onLeaveRoom && (
            <button type="button" className="cic-btn cic-btn-ghost cic-btn-sm" onClick={onLeaveRoom}>
              Verlassen
            </button>
          )}
        </div>
      </header>

      {notices.length > 0 && (
        <div className="cic-toast-stack" role="status" aria-live="polite">
          {notices.map((n) => (
            <div key={n.id} className={`cic-toast is-${n.level}`}>
              <span>{n.message}</span>
            </div>
          ))}
        </div>
      )}

      <main className={`cic-main ${isBattleMode ? 'is-battle-main' : ''}`}>{children}</main>
    </div>
  );
}
