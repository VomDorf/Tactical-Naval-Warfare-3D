import { useEffect, useState, type ReactNode } from 'react';
import type { RoomPhase } from '@schiffe/shared';
import { soundEngine } from '../../audio/index.js';
import { useI18n } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/index.js';
import type { ToastNotice } from '../../state/useGameStore.js';
import { ARENA_THEME_LIST, useArenaTheme } from '../../themes/arenaThemes.js';
import { MenuOceanBackdrop } from '../board/three/MenuOceanBackdrop.js';
import { HelpModal, type HelpTab } from '../common/HelpModal.js';

export interface CicShellProps {
  connected: boolean;
  roomCode: string | null;
  phase: RoomPhase | null;
  viewerRole: 'player' | 'spectator' | null;
  notices: ToastNotice[];
  onLeaveRoom?: () => void;
  children: ReactNode;
}

export function CicShell({
  connected,
  roomCode,
  phase,
  viewerRole,
  notices,
  onLeaveRoom,
  children
}: CicShellProps) {
  const { locale, setLocale, t } = useI18n();
  const [sfxMuted, setSfxMuted] = useState<boolean>(() => soundEngine.isSfxMuted());
  const [sfxVolume, setSfxVolume] = useState<number>(() =>
    Math.round(soundEngine.getSfxVolume() * 100)
  );
  const [ambienceMuted, setAmbienceMuted] = useState<boolean>(() => soundEngine.isAmbienceMuted());
  const [ambienceVolume, setAmbienceVolume] = useState<number>(() =>
    Math.round(soundEngine.getAmbienceVolume() * 100)
  );
  const [helpOpen, setHelpOpen] = useState<boolean>(false);
  const [helpInitialTab, setHelpInitialTab] = useState<HelpTab>('energy');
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
    <div className={`cic-app ${isBattleMode ? 'is-battle-mode' : 'is-menu-mode'} ${phase === null ? 'is-home-screen' : ''}`}>
      {showMenuBackdrop && <MenuOceanBackdrop heroMode={phase === null} />}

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
            <span className="cic-brand-title">{t('app.brandTitle')}</span>
            {!isBattleMode && <span className="cic-brand-sub">{t('app.brandSub')}</span>}
          </div>
        </div>

        <div className="cic-telemetry">
          {/* Compact DE | EN Language Switcher */}
          <div className="lang-toggle" role="group" aria-label={t('header.langAria')}>
            <button
              type="button"
              className={`lang-toggle-btn ${locale === 'de' ? 'is-active' : ''}`}
              onClick={() => {
                soundEngine.uiClick();
                setLocale('de');
              }}
            >
              DE
            </button>
            <span className="lang-toggle-sep" aria-hidden="true">|</span>
            <button
              type="button"
              className={`lang-toggle-btn ${locale === 'en' ? 'is-active' : ''}`}
              onClick={() => {
                soundEngine.uiClick();
                setLocale('en');
              }}
            >
              EN
            </button>
          </div>

          {/* 4-Arena Theme Switcher */}
          {isRoomSynced ? (
            <span
              className="nav-meta-chip"
              title={t('header.arenaTitle', {
                label: t(`theme.${theme.id}.label` as TranslationKey)
              })}
            >
              <span className="arena-swatch-dot" style={{ background: theme.swatch }} />
              {t(`theme.${theme.id}.short` as TranslationKey)}
            </span>
          ) : (
            <div className="arena-switcher" role="group" aria-label={t('header.arenaSelectAria')}>
              {ARENA_THEME_LIST.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`arena-swatch-btn ${themeId === item.id ? 'is-active' : ''}`}
                  title={t('header.arenaTitle', {
                    label: t(`theme.${item.id}.label` as TranslationKey)
                  })}
                  onClick={() => {
                    soundEngine.uiClick();
                    setThemeId(item.id);
                  }}
                >
                  <span className="arena-swatch-dot" style={{ background: item.swatch }} />
                  <span className="arena-swatch-label">
                    {t(`theme.${item.id}.short` as TranslationKey)}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="cic-audio-ctrl" title={t('header.audioTooltip')}>
            <div className="cic-audio-bus">
              <button
                type="button"
                className={`cic-audio-btn ${sfxMuted || sfxVolume === 0 ? 'is-muted' : ''}`}
                onClick={handleToggleSfxMute}
                aria-label={sfxMuted ? t('header.sfxEnable') : t('header.sfxMute')}
                title={sfxMuted ? t('header.sfxEnable') : t('header.sfxMute')}
              >
                {sfxMuted || sfxVolume === 0 ? t('header.sfxOff') : t('header.sfxLabel')}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={sfxMuted ? 0 : sfxVolume}
                onChange={(e) => handleSfxVolumeChange(Number(e.target.value))}
                className="cic-volume-slider"
                aria-label={t('header.sfxVolumeAria')}
              />
            </div>

            <span className="cic-audio-sep" aria-hidden="true" />

            <div className="cic-audio-bus">
              <button
                type="button"
                className={`cic-audio-btn ${ambienceMuted || ambienceVolume === 0 ? 'is-muted' : ''}`}
                onClick={handleToggleAmbienceMute}
                aria-label={ambienceMuted ? t('header.oceanEnable') : t('header.oceanMute')}
                title={ambienceMuted ? t('header.oceanEnable') : t('header.oceanMute')}
              >
                {ambienceMuted || ambienceVolume === 0 ? t('header.oceanOff') : t('header.oceanLabel')}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={ambienceMuted ? 0 : ambienceVolume}
                onChange={(e) => handleAmbienceVolumeChange(Number(e.target.value))}
                className="cic-volume-slider"
                aria-label={t('header.oceanVolumeAria')}
              />
            </div>
          </div>

          <button
            type="button"
            className="cic-help-btn is-optics"
            onClick={() => {
              soundEngine.uiClick();
              setHelpInitialTab('optics');
              setHelpOpen(true);
            }}
            aria-label={t('header.opticsAria')}
            title={t('header.opticsAria')}
          >
            <span className="cic-help-icon" aria-hidden="true">✦</span>
            <span>{t('header.opticsBtn')}</span>
          </button>

          <button
            type="button"
            className="cic-help-btn"
            onClick={() => {
              soundEngine.uiClick();
              setHelpInitialTab('energy');
              setHelpOpen(true);
            }}
            aria-label={t('header.helpAria')}
            title={t('header.helpAria')}
          >
            <span className="cic-help-icon" aria-hidden="true">?</span>
            <span>{t('header.helpBtn')}</span>
          </button>

          <span
            className={`nav-status-dot ${connected ? 'is-online' : 'is-offline'}`}
            title={connected ? t('header.connected') : t('header.reconnecting')}
          >
            <span className="cic-status-led" />
            {!isBattleMode && (
              <span>{connected ? t('header.connected') : t('header.reconnectShort')}</span>
            )}
          </span>

          {roomCode && (
            <span className="nav-meta-chip is-code">
              {t('header.room')} <strong>{roomCode}</strong>
            </span>
          )}

          {viewerRole === 'spectator' && (
            <span className="nav-meta-chip">{t('header.spectator')}</span>
          )}

          {roomCode && onLeaveRoom && (
            <button
              type="button"
              className="cic-btn cic-btn-leave cic-btn-sm"
              onClick={onLeaveRoom}
            >
              <span className="cic-leave-icon" aria-hidden="true">↪</span>
              <span>{t('header.leave')}</span>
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

      <HelpModal
        open={helpOpen}
        initialTab={helpInitialTab}
        opticsLocked={phase === 'PLACEMENT' || phase === 'BATTLE'}
        onClose={() => setHelpOpen(false)}
      />
    </div>
  );
}
