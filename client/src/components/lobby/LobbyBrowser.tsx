import { useState, type FormEvent } from 'react';
import {
  CUSTOM_BOARD_SIZES,
  DEFAULT_ARENA_THEME,
  DEFAULT_BATTLE_ROYALE_DENSITY,
  GAME_MODE_PRESETS,
  TURN_TIMER_PRESETS,
  commanderModeToFlags,
  computeBattleRoyaleBoardSize,
  getCommanderModeId,
  type ArenaThemeId,
  type BattleRoyaleDensity,
  type CommanderModeId,
  type GameModeId,
  type PublicRoomSummary,
  type RoomCreateOptions,
  type RoomJoinOptions,
  type RoomVisibility,
  type TurnRule
} from '@schiffe/shared';
import { soundEngine } from '../../audio/index.js';
import { useI18n } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/index.js';
import { getPlayerTag } from '../../network/sessionToken.js';
import { ARENA_THEME_LIST } from '../../themes/arenaThemes.js';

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

const GAME_MODE_IDS: readonly GameModeId[] = ['classic_1v1', 'team_2v2', 'battle_royale', 'custom'];

const ISLAND_OPTIONS: ReadonlyArray<{ key: TranslationKey; value: number }> = [
  { key: 'lobby.islandsNone', value: 0 },
  { key: 'lobby.islandsLow', value: 0.04 },
  { key: 'lobby.islandsMed', value: 0.08 },
  { key: 'lobby.islandsHigh', value: 0.12 }
];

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
  const playerTag = getPlayerTag();
  // Create Room State
  const [modeId, setModeId] = useState<GameModeId>('classic_1v1');
  const [visibility, setVisibility] = useState<RoomVisibility>('public');
  const [createPassword, setCreatePassword] = useState('');
  const [boardSize, setBoardSize] = useState<number>(10);
  const [brDensity, setBrDensity] = useState<BattleRoyaleDensity>(DEFAULT_BATTLE_ROYALE_DENSITY);
  const [maxPlayers, setMaxPlayers] = useState<number>(2);
  const [turnRule, setTurnRule] = useState<TurnRule>('streak_on_hit');
  const [turnTimerSeconds, setTurnTimerSeconds] = useState<number>(0);
  const [islandRatio, setIslandRatio] = useState<number>(0);
  const [allowAdjacentShips, setAllowAdjacentShips] = useState<boolean>(false);
  const [commanderMode, setCommanderMode] = useState<CommanderModeId>('abilities_only');
  const [arenaTheme, setArenaTheme] = useState<ArenaThemeId>(DEFAULT_ARENA_THEME);
  const [allowSpectators, setAllowSpectators] = useState<boolean>(true);
  const [minesEnabled, setMinesEnabled] = useState<boolean>(false);
  const [supplyCratesEnabled, setSupplyCratesEnabled] = useState<boolean>(false);
  const [stormEnabled, setStormEnabled] = useState<boolean>(false);

  // Direct Join State
  const [joinCode, setJoinCode] = useState('');
  const [joinPassword, setJoinPassword] = useState('');
  const [joinAsSpectator, setJoinAsSpectator] = useState(false);

  // Quick-join password prompt for protected public rooms
  const [selectedProtectedRoom, setSelectedProtectedRoom] = useState<string | null>(null);
  const [quickPassword, setQuickPassword] = useState('');

  const applyModePreset = (nextMode: GameModeId) => {
    soundEngine.uiClick();
    setModeId(nextMode);
    const preset = GAME_MODE_PRESETS[nextMode];
    const nextDensity = preset.brDensity ?? DEFAULT_BATTLE_ROYALE_DENSITY;
    setBrDensity(nextDensity);
    setBoardSize(
      nextMode === 'battle_royale'
        ? computeBattleRoyaleBoardSize(preset.maxPlayers, nextDensity)
        : preset.boardWidth
    );
    setMaxPlayers(preset.maxPlayers);
    setTurnRule(preset.turnRule);
    setTurnTimerSeconds(preset.turnTimerSeconds);
    setIslandRatio(preset.islandRatio);
    setAllowAdjacentShips(preset.allowAdjacentShips);
    setCommanderMode(getCommanderModeId(preset));
    setAllowSpectators(preset.allowSpectators);
    setMinesEnabled(preset.minesEnabled);
    setSupplyCratesEnabled(preset.supplyCratesEnabled);
    setStormEnabled(preset.storm.enabled);
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cmdFlags = commanderModeToFlags(commanderMode);
    const effectiveSize =
      modeId === 'battle_royale'
        ? computeBattleRoyaleBoardSize(maxPlayers, brDensity)
        : boardSize;
    await onCreateRoom({
      visibility,
      ...(createPassword.trim() ? { password: createPassword.trim() } : {}),
      modeId,
      boardWidth: effectiveSize,
      boardHeight: effectiveSize,
      ...(modeId === 'battle_royale' ? { brDensity } : {}),
      maxPlayers,
      turnRule,
      turnTimerSeconds,
      islandRatio,
      allowAdjacentShips,
      ...cmdFlags,
      arenaTheme,
      allowSpectators,
      minesEnabled,
      supplyCratesEnabled,
      stormEnabled,
      storm: {
        enabled: stormEnabled,
        shrinkEveryRounds: stormEnabled ? 3 : 0,
        damagePerTick: stormEnabled ? 1 : 0,
        graceRounds: stormEnabled ? 3 : 0
      }
    });
  };

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    await onJoinRoom({
      roomCode: joinCode.trim().toUpperCase(),
      ...(joinPassword.trim() ? { password: joinPassword.trim() } : {}),
      asSpectator: joinAsSpectator
    });
  };

  const showCustomControls = modeId === 'custom';
  const showBrSizePicker = modeId === 'battle_royale';

  return (
    <div className="lobby-layout">
      <section className="cic-panel lobby-identity-bar">
        <div className="field-inline">
          <label htmlFor="callsign-input" className="cic-label">
            {t('lobby.callsignLabel')}
          </label>
          <input
            id="callsign-input"
            type="text"
            className="cic-input cic-input-callsign"
            maxLength={20}
            value={playerName}
            onChange={(e) => onChangePlayerName(e.target.value)}
            placeholder={t('lobby.callsignPlaceholder')}
          />
          <span className="player-tag-chip" title={playerTag}>
            {playerTag}
          </span>
        </div>
        <div className="lobby-identity-right">
          <div className="cic-hint">{t('lobby.sessionHint')}</div>
          <button
            type="button"
            className="cic-btn cic-btn-secondary cic-btn-sm lb-open-btn"
            onClick={() => {
              soundEngine.uiClick();
              onOpenLeaderboard();
            }}
          >
            <span aria-hidden="true">🏆</span>
            <span>{t('leaderboard.openBtn')}</span>
          </button>
        </div>
      </section>

      <div className="lobby-columns">
        {/* CREATE ROOM */}
        <section className="cic-panel">
          <div className="panel-header">
            <h2>{t('lobby.createTitle')}</h2>
            <span className="panel-tag">{t(`mode.${modeId}.badge` as TranslationKey)}</span>
          </div>

          <form onSubmit={handleCreateSubmit} className="cic-form">
            <div className="form-group">
              <span className="cic-label">{t('lobby.gameMode')}</span>
              <div className="mode-grid">
                {GAME_MODE_IDS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={`mode-card ${modeId === id ? 'is-active' : ''}`}
                    onClick={() => applyModePreset(id)}
                  >
                    <div className="mode-card-top">
                      <strong>{t(`mode.${id}.label` as TranslationKey)}</strong>
                      <span className="mode-card-badge">
                        {t(`mode.${id}.badge` as TranslationKey)}
                      </span>
                    </div>
                    <div className="mode-card-desc">
                      {t(`mode.${id}.desc` as TranslationKey)}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <span className="cic-label">{t('lobby.visibility')}</span>
              <div className="segmented-control">
                <button
                  type="button"
                  className={`seg-btn ${visibility === 'public' ? 'is-active' : ''}`}
                  onClick={() => {
                    soundEngine.uiClick();
                    setVisibility('public');
                  }}
                >
                  {t('lobby.publicOption')}
                </button>
                <button
                  type="button"
                  className={`seg-btn ${visibility === 'private' ? 'is-active' : ''}`}
                  onClick={() => {
                    soundEngine.uiClick();
                    setVisibility('private');
                  }}
                >
                  {t('lobby.privateOption')}
                </button>
              </div>
            </div>

            {showCustomControls && (
              <div className="form-group">
                <span className="cic-label">{t('lobby.boardSize', { size: boardSize })}</span>
                <div className="chip-row">
                  {CUSTOM_BOARD_SIZES.map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      className={`chip-btn ${boardSize === sz ? 'is-active' : ''}`}
                      onClick={() => {
                        soundEngine.uiClick();
                        setBoardSize(sz);
                      }}
                    >
                      {sz}×{sz}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {showBrSizePicker && (
              <div className="form-group">
                <span className="cic-label">
                  {t('lobby.brDensity', {
                    players: maxPlayers,
                    size: computeBattleRoyaleBoardSize(maxPlayers, brDensity)
                  })}
                </span>
                <div className="segmented-control cols-2">
                  <button
                    type="button"
                    className={`seg-btn ${brDensity === 'compact' ? 'is-active' : ''}`}
                    onClick={() => {
                      soundEngine.uiClick();
                      setBrDensity('compact');
                      setBoardSize(computeBattleRoyaleBoardSize(maxPlayers, 'compact'));
                    }}
                  >
                    {t('lobby.brCompact')}
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${brDensity === 'spacious' ? 'is-active' : ''}`}
                    onClick={() => {
                      soundEngine.uiClick();
                      setBrDensity('spacious');
                      setBoardSize(computeBattleRoyaleBoardSize(maxPlayers, 'spacious'));
                    }}
                  >
                    {t('lobby.brSpacious')}
                  </button>
                </div>
              </div>
            )}

            {(showCustomControls || modeId === 'battle_royale') && (
              <div className="form-group">
                <span className="cic-label">{t('lobby.maxPlayers', { count: maxPlayers })}</span>
                <div className="chip-row">
                  {(modeId === 'battle_royale' ? [3, 4, 5, 6] : [2, 3, 4, 5, 6]).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      className={`chip-btn ${maxPlayers === cnt ? 'is-active' : ''}`}
                      onClick={() => {
                        soundEngine.uiClick();
                        setMaxPlayers(cnt);
                      }}
                    >
                      {cnt}P
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="form-group">
              <span className="cic-label">{t('lobby.turnRule')}</span>
              <div className="segmented-control cols-3">
                <button
                  type="button"
                  className={`seg-btn ${turnRule === 'alternating' ? 'is-active' : ''}`}
                  onClick={() => {
                    soundEngine.uiClick();
                    setTurnRule('alternating');
                  }}
                >
                  {t('lobby.turnAlternating')}
                </button>
                <button
                  type="button"
                  className={`seg-btn ${turnRule === 'streak_on_hit' ? 'is-active' : ''}`}
                  onClick={() => {
                    soundEngine.uiClick();
                    setTurnRule('streak_on_hit');
                  }}
                >
                  {t('lobby.turnStreak')}
                </button>
                <button
                  type="button"
                  className={`seg-btn ${turnRule === 'salvo' ? 'is-active' : ''}`}
                  onClick={() => {
                    soundEngine.uiClick();
                    setTurnRule('salvo');
                  }}
                >
                  {t('lobby.turnSalvo')}
                </button>
              </div>
            </div>

            <div className="form-group">
              <span className="cic-label">{t('lobby.turnTimer')}</span>
              <div className="chip-row">
                {TURN_TIMER_PRESETS.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={`chip-btn ${turnTimerSeconds === sec ? 'is-active' : ''}`}
                    onClick={() => {
                      soundEngine.uiClick();
                      setTurnTimerSeconds(sec);
                    }}
                  >
                    {sec === 0 ? t('lobby.off') : `${sec}s`}
                  </button>
                ))}
              </div>
            </div>

            {showCustomControls && (
              <div className="form-group">
                <span className="cic-label">{t('lobby.islandsGen')}</span>
                <div className="chip-row">
                  {ISLAND_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`chip-btn ${islandRatio === opt.value ? 'is-active' : ''}`}
                      onClick={() => {
                        soundEngine.uiClick();
                        setIslandRatio(opt.value);
                      }}
                    >
                      {t(opt.key)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="form-group">
              <span className="cic-label">{t('lobby.commanderMode')}</span>
              <div className="chip-row">
                {(
                  [
                    { id: 'none', key: 'lobby.cmdModeNone' },
                    { id: 'shapes_only', key: 'lobby.cmdModeShapes' },
                    { id: 'abilities_only', key: 'lobby.cmdModeAbilities' },
                    { id: 'full', key: 'lobby.cmdModeFull' }
                  ] as ReadonlyArray<{ id: CommanderModeId; key: TranslationKey }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`chip-btn ${commanderMode === opt.id ? 'is-active' : ''}`}
                    onClick={() => {
                      soundEngine.uiClick();
                      setCommanderMode(opt.id);
                    }}
                  >
                    {t(opt.key)}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <span className="cic-label">{t('lobby.arenaAll')}</span>
              <div className="chip-row">
                {ARENA_THEME_LIST.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`chip-btn ${arenaTheme === item.id ? 'is-active' : ''}`}
                    onClick={() => {
                      soundEngine.uiClick();
                      setArenaTheme(item.id);
                    }}
                  >
                    <span
                      className="arena-swatch-dot"
                      style={{ background: item.swatch, display: 'inline-block', marginRight: 6 }}
                    />
                    {t(`theme.${item.id}.short` as TranslationKey)}
                  </button>
                ))}
              </div>
            </div>

            {(showBrSizePicker || showCustomControls) && (
              <div className="form-group">
                <span className="cic-label">{t('lobby.stormToggle')}</span>
                <div className="segmented-control cols-2">
                  <button
                    type="button"
                    className={`seg-btn ${stormEnabled ? 'is-active' : ''}`}
                    onClick={() => {
                      soundEngine.uiClick();
                      setStormEnabled(true);
                    }}
                  >
                    {t('lobby.stormOn')}
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${!stormEnabled ? 'is-active' : ''}`}
                    onClick={() => {
                      soundEngine.uiClick();
                      setStormEnabled(false);
                    }}
                  >
                    {t('lobby.stormOff')}
                  </button>
                </div>
              </div>
            )}

            <div className="form-group toggle-grid">
              <label className="cic-checkbox">
                <input
                  type="checkbox"
                  checked={allowAdjacentShips}
                  onChange={(e) => setAllowAdjacentShips(e.target.checked)}
                />
                <span>{t('lobby.allowAdjacent')}</span>
              </label>
              <label className="cic-checkbox">
                <input
                  type="checkbox"
                  checked={allowSpectators}
                  onChange={(e) => setAllowSpectators(e.target.checked)}
                />
                <span>{t('lobby.allowSpectators')}</span>
              </label>
              {showCustomControls && (
                <>
                  <label className="cic-checkbox">
                    <input
                      type="checkbox"
                      checked={minesEnabled}
                      onChange={(e) => setMinesEnabled(e.target.checked)}
                    />
                    <span>{t('lobby.minesActive')}</span>
                  </label>
                  <label className="cic-checkbox">
                    <input
                      type="checkbox"
                      checked={supplyCratesEnabled}
                      onChange={(e) => setSupplyCratesEnabled(e.target.checked)}
                    />
                    <span>{t('lobby.crates')}</span>
                  </label>
                </>
              )}
            </div>

            <div className="form-group">
              <label htmlFor="create-pw" className="cic-label">
                {t('lobby.optionalPassword')}
              </label>
              <input
                id="create-pw"
                type="password"
                className="cic-input"
                maxLength={32}
                value={createPassword}
                onChange={(e) => setCreatePassword(e.target.value)}
                placeholder={t('lobby.passwordPlaceholder')}
              />
            </div>

            <button type="submit" className="cic-btn cic-btn-primary" disabled={busy}>
              {t('lobby.initRoom')}
            </button>
          </form>
        </section>

        {/* JOIN BY CODE + PUBLIC LIST */}
        <div className="lobby-right-stack">
          <section className="cic-panel">
            <div className="panel-header">
              <h2>{t('lobby.directJoinTitle')}</h2>
              <span className="panel-tag">{t('lobby.fourDigit')}</span>
            </div>

            <form onSubmit={handleJoinSubmit} className="cic-form">
              <div className="join-code-row">
                <input
                  type="text"
                  className="cic-input cic-input-code"
                  maxLength={4}
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="K7M4"
                  aria-label={t('lobby.roomCodeAria')}
                />
                <input
                  type="password"
                  className="cic-input"
                  maxLength={32}
                  value={joinPassword}
                  onChange={(e) => setJoinPassword(e.target.value)}
                  placeholder={t('lobby.joinPasswordPlaceholder')}
                />
                <button
                  type="submit"
                  className="cic-btn cic-btn-primary"
                  disabled={busy || joinCode.trim().length < 4}
                >
                  {t('lobby.connect')}
                </button>
              </div>
              <label className="cic-checkbox">
                <input
                  type="checkbox"
                  checked={joinAsSpectator}
                  onChange={(e) => setJoinAsSpectator(e.target.checked)}
                />
                <span>{t('lobby.joinAsSpectator')}</span>
              </label>
            </form>
          </section>

          <section className="cic-panel lobby-list-panel">
            <div className="panel-header">
              <h2>{t('lobby.publicRoomsTitle', { count: publicRooms.length })}</h2>
              <button type="button" className="cic-btn cic-btn-ghost cic-btn-sm" onClick={onRefresh}>
                {t('lobby.refresh')}
              </button>
            </div>

            {publicRooms.length === 0 ? (
              <div className="empty-state">{t('lobby.emptyRooms')}</div>
            ) : (
              <div className="room-table">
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
                              <span className="tag-inline is-warn">{t('lobby.tagPassword')}</span>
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
                            {room.spectatorCount > 0 && (
                              <>
                                <span>·</span>
                                <span>
                                  {t('lobby.spectatorsCount', { count: room.spectatorCount })}
                                </span>
                              </>
                            )}
                            <span>·</span>
                            <span>
                              {room.turnRule === 'salvo'
                                ? t('lobby.turnSalvoShort')
                                : room.turnRule === 'streak_on_hit'
                                  ? t('lobby.turnStreak')
                                  : t('lobby.turnAlternating')}
                            </span>
                            {room.turnTimerSeconds > 0 && (
                              <>
                                <span>·</span>
                                <span>{t('lobby.timerSec', { sec: room.turnTimerSeconds })}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="room-row-actions">
                        {!isFull ? (
                          <button
                            type="button"
                            className="cic-btn cic-btn-primary cic-btn-sm"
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
                            className="cic-btn cic-btn-ghost cic-btn-sm"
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
                            className="cic-btn cic-btn-primary cic-btn-sm"
                            onClick={() => {
                              void onJoinRoom({
                                roomCode: room.roomCode,
                                password: quickPassword,
                                asSpectator: isFull
                              });
                            }}
                          >
                            {t('lobby.confirm')}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
