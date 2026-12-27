import { useState, type FormEvent } from 'react';
import {
  GAME_MODE_PRESETS,
  type PublicRoomSummary,
  type RoomCreateOptions,
  type RoomJoinOptions
} from '@schiffe/shared';
import { soundEngine } from '../../audio/index.js';
import { useI18n } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/index.js';
import { getPlayerTag } from '../../network/sessionToken.js';
import { useArenaTheme } from '../../themes/arenaThemes.js';

export interface LobbyBrowserProps {
  playerName: string;
  onChangePlayerName: (name: string) => void;
  publicRooms: PublicRoomSummary[];
  busy: boolean;
  onRefresh: () => void;
  onCreateRoom: (opts: Omit<RoomCreateOptions, 'playerName'>) => Promise<boolean>;
  onJoinRoom: (opts: Omit<RoomJoinOptions, 'playerName'>) => Promise<boolean>;
  onOpenLeaderboard: () => void;
}

export function LobbyBrowser({
  playerName,
  onChangePlayerName,
  publicRooms,
  busy,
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

  // Quick-join password prompt for protected public rooms
  const [selectedProtectedRoom, setSelectedProtectedRoom] = useState<string | null>(null);
  const [quickPassword, setQuickPassword] = useState('');

  const handleInstantCreateLobby = async () => {
    soundEngine.uiClick();
    const preset = GAME_MODE_PRESETS.classic_1v1;
    await onCreateRoom({
      visibility: 'public',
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
    if (!joinCode.trim()) return;
    soundEngine.uiClick();
    await onJoinRoom({
      roomCode: joinCode.trim().toUpperCase(),
      ...(joinPassword.trim() ? { password: joinPassword.trim() } : {}),
      asSpectator: joinAsSpectator
    });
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
                      const needsPwPrompt = selectedProtectedRoom === room.roomCode;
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
                                onClick={() => {
                                  if (room.hasPassword && !needsPwPrompt) {
                                    setSelectedProtectedRoom(room.roomCode);
                                    setQuickPassword('');
                                    return;
                                  }
                                  void onJoinRoom({
                                    roomCode: room.roomCode,
                                    ...(quickPassword ? { password: quickPassword } : {}),
                                    asSpectator: false
                                  });
                                }}
                              >
                                {t('lobby.join')}
                              </button>
                            ) : room.allowSpectators ? (
                              <button
                                type="button"
                                className="cic-btn cic-btn-ghost cic-btn-xs"
                                disabled={busy}
                                onClick={() => {
                                  if (room.hasPassword && !needsPwPrompt) {
                                    setSelectedProtectedRoom(room.roomCode);
                                    setQuickPassword('');
                                    return;
                                  }
                                  void onJoinRoom({
                                    roomCode: room.roomCode,
                                    ...(quickPassword ? { password: quickPassword } : {}),
                                    asSpectator: true
                                  });
                                }}
                              >
                                {t('lobby.spectate')}
                              </button>
                            ) : (
                              <span className="tag-inline">{t('lobby.full')}</span>
                            )}
                          </div>

                          {needsPwPrompt && (
                            <div className="room-pw-bar">
                              <input
                                type="password"
                                className="cic-input cic-input-sm"
                                placeholder={t('lobby.enterRoomPassword')}
                                value={quickPassword}
                                onChange={(e) => setQuickPassword(e.target.value)}
                              />
                              <button
                                type="button"
                                className="cic-btn cic-btn-primary cic-btn-xs"
                                onClick={() => {
                                  void onJoinRoom({
                                    roomCode: room.roomCode,
                                    password: quickPassword,
                                    asSpectator: isFull
                                  });
                                  setSelectedProtectedRoom(null);
                                }}
                              >
                                OK
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
