import { useEffect, useState, type FormEvent } from 'react';
import {
  GAME_MODE_PRESETS,
  type ErrorCode,
  type PublicRoomSummary,
  type RoomCreateOptions,
  type RoomJoinOptions
} from '@schiffe/shared';
import { soundEngine } from '../../audio/index.js';
import { useI18n } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/index.js';
import type { PendingInvite } from '../../network/inviteLink.js';
import { getPlayerTag } from '../../network/sessionToken.js';
import { useArenaTheme } from '../../themes/arenaThemes.js';

export interface LobbyBrowserProps {
  playerName: string;
  onChangePlayerName: (name: string) => void;
  publicRooms: PublicRoomSummary[];
  busy: boolean;
  pendingInvite?: PendingInvite | null;
  prefilledJoinCode?: string | null;
  onClearPrefilledJoinCode?: () => void;
  onCancelInvite?: () => void;
  onJoinFromInvite?: (invite: PendingInvite) => Promise<{ ok: boolean; code?: ErrorCode }>;
  onRefresh: () => void;
  onCreateRoom: (opts: Omit<RoomCreateOptions, 'playerName'>) => Promise<boolean>;
  onJoinRoom: (
    opts: Omit<RoomJoinOptions, 'playerName'>
  ) => Promise<{ ok: boolean; code?: ErrorCode }>;
  onOpenLeaderboard: () => void;
}

export function LobbyBrowser({
  playerName,
  onChangePlayerName,
  publicRooms,
  busy,
  pendingInvite = null,
  prefilledJoinCode = null,
  onClearPrefilledJoinCode,
  onCancelInvite,
  onJoinFromInvite,
  onRefresh,
  onCreateRoom,
  onJoinRoom,
  onOpenLeaderboard
}: LobbyBrowserProps) {
  const { t } = useI18n();
  const { themeId } = useArenaTheme();
  const playerTag = getPlayerTag();

  // Compact Join State
  const [joinCode, setJoinCode] = useState('');
  const [joinPassword, setJoinPassword] = useState('');
  const [joinAsSpectator, setJoinAsSpectator] = useState(false);
  const [openLobbiesExpanded, setOpenLobbiesExpanded] = useState(false);

  // Quick-join password modal for private / password-protected rooms
  const [passwordModal, setPasswordModal] = useState<{
    roomCode: string;
    asSpectator: boolean;
    error: string | null;
  } | null>(null);
  const [modalPassword, setModalPassword] = useState('');

  useEffect(() => {
    if (!prefilledJoinCode) return;
    setJoinCode(prefilledJoinCode.toUpperCase());
    setJoinPassword('');
    setPasswordModal({
      roomCode: prefilledJoinCode.toUpperCase(),
      asSpectator: false,
      error: t('invite.wrongPassword')
    });
    setModalPassword('');
    onClearPrefilledJoinCode?.();
  }, [prefilledJoinCode, onClearPrefilledJoinCode, t]);

  const handleInviteJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingInvite || !onJoinFromInvite) return;
    soundEngine.uiClick();
    await onJoinFromInvite(pendingInvite);
  };

  const handleInstantCreateLobby = async () => {
    soundEngine.uiClick();
    const preset = GAME_MODE_PRESETS.classic_1v1;
    await onCreateRoom({
      visibility: 'private',
      modeId: 'classic_1v1',
      boardWidth: preset.boardWidth,
      boardHeight: preset.boardHeight,
      maxPlayers: preset.maxPlayers,
      turnRule: 'streak_on_hit',
      turnTimerSeconds: preset.turnTimerSeconds,
      islandRatio: preset.islandRatio,
      allowAdjacentShips: preset.allowAdjacentShips,
      allowCommanders: preset.allowCommanders,
      commanderAbilitiesEnabled: preset.commanderAbilitiesEnabled,
      commanderShapesEnabled: preset.commanderShapesEnabled,
      arenaTheme: themeId,
      allowSpectators: preset.allowSpectators,
      minesEnabled: preset.minesEnabled,
      supplyCratesEnabled: preset.supplyCratesEnabled,
      stormEnabled: false
    });
  };

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (!code) return;
    soundEngine.uiClick();
    const trimmedPw = joinPassword.trim();
    const res = await onJoinRoom({
      roomCode: code,
      ...(trimmedPw ? { password: trimmedPw } : {}),
      asSpectator: joinAsSpectator
    });
    if (!res.ok && res.code === 'WRONG_PASSWORD') {
      setModalPassword(trimmedPw);
      setPasswordModal({
        roomCode: code,
        asSpectator: joinAsSpectator,
        error: trimmedPw.length > 0 ? t('joinModal.wrongPassword') : null
      });
    }
  };

  const handlePasswordModalSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!passwordModal) return;
    soundEngine.uiClick();
    const res = await onJoinRoom({
      roomCode: passwordModal.roomCode,
      password: modalPassword.trim(),
      asSpectator: passwordModal.asSpectator
    });
    if (res.ok) {
      setPasswordModal(null);
      setModalPassword('');
    } else if (res.code === 'WRONG_PASSWORD') {
      setPasswordModal((prev) =>
        prev ? { ...prev, error: t('joinModal.wrongPassword') } : null
      );
    } else {
      setPasswordModal(null);
    }
  };

  return (
    <div className="hero-home-shell">
      <div className="hero-home-column">
        {/* HEROIC AAA TITLE BLOCK */}
        <header className="hero-title-block">
          <div className="hero-kicker">{t('home.kicker')}</div>
          <h1 className="hero-title-heading">
            <span className="hero-title-main">{t('home.titleMain')}</span>
            <span className="hero-title-badge">3D</span>
          </h1>
          <div className="hero-brass-rule" aria-hidden="true" />
          <p className="hero-subtitle">{t('home.subtitle')}</p>
        </header>

        {/* SOLID MARINE-STEEL COMMAND DOCK */}
        <section className="hero-command-dock">
          {pendingInvite && onJoinFromInvite && (
            <form onSubmit={handleInviteJoinSubmit} className="invite-welcome-card">
              <div className="invite-welcome-head">
                <span className="invite-welcome-icon" aria-hidden="true">
                  <svg
                    viewBox="0 0 16 16"
                    width="15"
                    height="15"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M6.8 9.2a3.2 3.2 0 0 0 4.5 0l2-2a3.2 3.2 0 0 0-4.5-4.5L7.6 3.9" />
                    <path d="M9.2 6.8a3.2 3.2 0 0 0-4.5 0l-2 2a3.2 3.2 0 0 0 4.5 4.5l1.2-1.2" />
                  </svg>
                </span>
                <div>
                  <div className="invite-welcome-title">
                    {t('invite.title', { code: pendingInvite.roomCode })}
                  </div>
                  <div className="invite-welcome-sub">
                    {pendingInvite.password
                      ? t('invite.subtitlePrivate')
                      : t('invite.subtitlePublic')}
                  </div>
                </div>
              </div>

              <div className="invite-welcome-fields">
                <label htmlFor="invite-callsign-input" className="cic-label">
                  {t('lobby.callsignLabel')}
                </label>
                <input
                  id="invite-callsign-input"
                  type="text"
                  autoFocus
                  className="cic-input hero-callsign-input"
                  maxLength={20}
                  value={playerName}
                  onChange={(e) => onChangePlayerName(e.target.value)}
                  placeholder={t('lobby.callsignPlaceholder')}
                />
              </div>

              <button
                type="submit"
                className="hero-create-cta invite-join-cta"
                disabled={busy || playerName.trim().length < 2}
              >
                <span className="hero-create-cta-main">{t('invite.joinNowBtn')}</span>
              </button>

              {onCancelInvite && (
                <button
                  type="button"
                  className="invite-dismiss-btn"
                  onClick={() => {
                    soundEngine.uiClick();
                    onCancelInvite();
                  }}
                >
                  {t('invite.dismiss')}
                </button>
              )}
            </form>
          )}

          {!(pendingInvite && onJoinFromInvite) && (
            <>
          {/* Compact Callsign + Player Tag + Leaderboard */}
          <div className="hero-identity-row">
            <div className="hero-callsign-wrap">
              <label htmlFor="callsign-input" className="cic-label">
                {t('lobby.callsignLabel')}
              </label>
              <div className="hero-callsign-input-row">
                <input
                  id="callsign-input"
                  type="text"
                  className="cic-input hero-callsign-input"
                  maxLength={20}
                  value={playerName}
                  onChange={(e) => onChangePlayerName(e.target.value)}
                  placeholder={t('lobby.callsignPlaceholder')}
                />
                <span className="player-tag-chip" title={playerTag}>
                  {playerTag}
                </span>
              </div>
            </div>

            <button
              type="button"
              className="cic-btn cic-btn-secondary hero-lb-btn"
              onClick={() => {
                soundEngine.uiClick();
                onOpenLeaderboard();
              }}
            >
              <span aria-hidden="true">🏆</span>
              <span>{t('leaderboard.openBtn')}</span>
            </button>
          </div>

          {/* PRIMARY 1-CLICK CREATE LOBBY CTA */}
          <button
            type="button"
            className="hero-create-cta"
            disabled={busy}
            onClick={() => {
              void handleInstantCreateLobby();
            }}
          >
            <span className="hero-create-cta-main">{t('home.createLobbyBtn')}</span>
            <span className="hero-create-cta-sub">{t('home.createLobbySub')}</span>
          </button>

          {/* COMPACT JOIN LOBBY + COLLAPSIBLE OPEN LOBBIES */}
          <div className="hero-join-block">
            <div className="hero-join-head">
              <span className="cic-label">{t('home.joinSectionTitle')}</span>
              <button
                type="button"
                className={`hero-open-lobbies-toggle ${openLobbiesExpanded ? 'is-open' : ''}`}
                onClick={() => {
                  soundEngine.uiClick();
                  if (!openLobbiesExpanded) onRefresh();
                  setOpenLobbiesExpanded((v) => !v);
                }}
              >
                <span>
                  {openLobbiesExpanded
                    ? t('home.hideLobbies')
                    : t('home.openLobbiesToggle', { count: publicRooms.length })}
                </span>
                <span className="hero-toggle-caret" aria-hidden="true">
                  {openLobbiesExpanded ? '▲' : '▼'}
                </span>
              </button>
            </div>

            <form onSubmit={handleJoinSubmit} className="hero-join-form">
              <div className="hero-join-inputs">
                <input
                  type="text"
                  className="cic-input cic-input-code hero-code-input"
                  maxLength={4}
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="K7M4"
                  aria-label={t('lobby.roomCodeAria')}
                />
                <input
                  type="password"
                  className="cic-input hero-pw-input"
                  maxLength={32}
                  value={joinPassword}
                  onChange={(e) => setJoinPassword(e.target.value)}
                  placeholder={t('lobby.joinPasswordPlaceholder')}
                />
                <button
                  type="submit"
                  className="cic-btn cic-btn-secondary hero-join-submit"
                  disabled={busy || joinCode.trim().length < 4}
                >
                  {t('lobby.connect')}
                </button>
              </div>
              <label className="cic-checkbox hero-spectator-check">
                <input
                  type="checkbox"
                  checked={joinAsSpectator}
                  onChange={(e) => setJoinAsSpectator(e.target.checked)}
                />
                <span>{t('lobby.joinAsSpectator')}</span>
              </label>
            </form>

            {openLobbiesExpanded && (
              <div className="hero-open-lobbies-drawer">
                <div className="hero-drawer-bar">
                  <span className="cic-label">
                    {t('lobby.publicRoomsTitle', { count: publicRooms.length })}
                  </span>
                  <button
                    type="button"
                    className="cic-btn cic-btn-ghost cic-btn-xs"
                    onClick={() => {
                      soundEngine.uiClick();
                      onRefresh();
                    }}
                  >
                    {t('lobby.refresh')}
                  </button>
                </div>

                {publicRooms.length === 0 ? (
                  <div className="hero-drawer-empty">{t('home.noOpenLobbies')}</div>
                ) : (
                  <div className="room-table hero-room-table">
                    {publicRooms.map((room) => {
                      const isFull = room.playerCount >= room.maxPlayers || room.phase !== 'LOBBY';
                      const modeLabel = t(`mode.${room.modeId}.label` as TranslationKey);

                      return (
                        <div key={room.roomCode} className="room-row">
                          <div className="room-row-main">
                            <span className="room-code-badge">{room.roomCode}</span>
                            <div>
                              <div className="room-host">
                                <strong>{room.hostName}</strong>
                                <span className="tag-inline is-accent">{modeLabel}</span>
                                {room.hasPassword && (
                                  <span className="tag-inline is-warn">
                                    {t('lobby.tagPassword')}
                                  </span>
                                )}
                              </div>
                              <div className="room-meta">
                                <span>
                                  {room.boardWidth}×{room.boardHeight}
                                </span>
                                <span>·</span>
                                <span>
                                  {t('lobby.playersCount', {
                                    current: room.playerCount,
                                    max: room.maxPlayers
                                  })}
                                </span>
                                <span>·</span>
                                <span>
                                  {room.turnRule === 'salvo'
                                    ? t('lobby.turnSalvoShort')
                                    : room.turnRule === 'streak_on_hit'
                                      ? t('lobby.turnStreak')
                                      : t('lobby.turnAlternating')}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="room-row-actions">
                            {!isFull ? (
                              <button
                                type="button"
                                className="cic-btn cic-btn-primary cic-btn-xs"
                                disabled={busy}
                                onClick={async () => {
                                  if (room.hasPassword) {
                                    setModalPassword('');
                                    setPasswordModal({
                                      roomCode: room.roomCode,
                                      asSpectator: false,
                                      error: null
                                    });
                                    return;
                                  }
                                  const res = await onJoinRoom({
                                    roomCode: room.roomCode,
                                    asSpectator: false
                                  });
                                  if (!res.ok && res.code === 'WRONG_PASSWORD') {
                                    setModalPassword('');
                                    setPasswordModal({
                                      roomCode: room.roomCode,
                                      asSpectator: false,
                                      error: null
                                    });
                                  }
                                }}
                              >
                                {t('lobby.join')}
                              </button>
                            ) : room.allowSpectators ? (
                              <button
                                type="button"
                                className="cic-btn cic-btn-ghost cic-btn-xs"
                                disabled={busy}
                                onClick={async () => {
                                  if (room.hasPassword) {
                                    setModalPassword('');
                                    setPasswordModal({
                                      roomCode: room.roomCode,
                                      asSpectator: true,
                                      error: null
                                    });
                                    return;
                                  }
                                  const res = await onJoinRoom({
                                    roomCode: room.roomCode,
                                    asSpectator: true
                                  });
                                  if (!res.ok && res.code === 'WRONG_PASSWORD') {
                                    setModalPassword('');
                                    setPasswordModal({
                                      roomCode: room.roomCode,
                                      asSpectator: true,
                                      error: null
                                    });
                                  }
                                }}
                              >
                                {t('lobby.spectate')}
                              </button>
                            ) : (
                              <span className="tag-inline">{t('lobby.full')}</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
            </>
          )}
        </section>
      </div>

      {passwordModal && (
        <div
          className="cic-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t('joinModal.title')}
          onClick={() => setPasswordModal(null)}
        >
          <div
            className="cic-modal-card is-password-prompt"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cic-modal-head">
              <div>
                <h2 className="cic-modal-title">{t('joinModal.title')}</h2>
                <p className="cic-modal-sub">
                  {t('joinModal.subtitle', { code: passwordModal.roomCode })}
                </p>
              </div>
              <button
                type="button"
                className="cic-modal-close-btn"
                onClick={() => {
                  soundEngine.uiClick();
                  setPasswordModal(null);
                }}
                aria-label={t('joinModal.cancel')}
              >
                ×
              </button>
            </div>

            <form onSubmit={handlePasswordModalSubmit} className="join-pw-modal-form">
              <div className="form-group">
                <label htmlFor="join-modal-pw-input" className="cic-label">
                  {t('joinModal.label')}
                </label>
                <input
                  id="join-modal-pw-input"
                  type="text"
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={32}
                  className="cic-input join-pw-modal-input"
                  value={modalPassword}
                  onChange={(e) => {
                    setModalPassword(e.target.value);
                    if (passwordModal.error) {
                      setPasswordModal((prev) => (prev ? { ...prev, error: null } : null));
                    }
                  }}
                  placeholder={t('joinModal.placeholder')}
                />
              </div>

              {passwordModal.error && (
                <div className="join-pw-modal-error" role="alert">
                  {passwordModal.error}
                </div>
              )}

              <div className="join-pw-modal-actions">
                <button
                  type="button"
                  className="cic-btn cic-btn-ghost"
                  onClick={() => {
                    soundEngine.uiClick();
                    setPasswordModal(null);
                  }}
                >
                  {t('joinModal.cancel')}
                </button>
                <button
                  type="submit"
                  className="cic-btn cic-btn-primary"
                  disabled={busy || modalPassword.trim().length === 0}
                >
                  {t('joinModal.submit')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
