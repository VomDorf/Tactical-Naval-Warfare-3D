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
import { ARENA_THEME_LIST } from '../../themes/arenaThemes.js';

export interface LobbyBrowserProps {
  playerName: string;
  onChangePlayerName: (name: string) => void;
  publicRooms: PublicRoomSummary[];
  busy: boolean;
  onRefresh: () => void;
  onCreateRoom: (opts: Omit<RoomCreateOptions, 'playerName'>) => Promise<boolean>;
  onJoinRoom: (opts: Omit<RoomJoinOptions, 'playerName'>) => Promise<boolean>;
}

const MODE_META: Record<GameModeId, { label: string; badge: string; desc: string }> = {
  classic_1v1: {
    label: '1v1 Klassik',
    badge: '10×10 · 2P',
    desc: 'Klassisches Duell mit optionalen Kommandeuren.'
  },
  team_2v2: {
    label: '2v2 Team',
    badge: '10×10 · 4P',
    desc: 'Flotte Alpha vs. Bravo mit geteilter Aufklärung.'
  },
  battle_royale: {
    label: 'Battle Royale',
    badge: '18–30 · 3–6P',
    desc: 'Gemeinsame Arena mit wählbarer Kartendichte, Sturmzone & Kisten.'
  },
  custom: {
    label: 'Custom',
    badge: 'BAUKASTEN',
    desc: 'Kartengröße, Inseln, Salven, Timer & Hazards frei wählen.'
  }
};

const ISLAND_OPTIONS = [
  { label: 'Keine (0%)', value: 0 },
  { label: 'Wenig (4%)', value: 0.04 },
  { label: 'Mittel (8%)', value: 0.08 },
  { label: 'Viele (12%)', value: 0.12 }
];

export function LobbyBrowser({
  playerName,
  onChangePlayerName,
  publicRooms,
  busy,
  onRefresh,
  onCreateRoom,
  onJoinRoom
}: LobbyBrowserProps) {
  // Create Room State
  const [modeId, setModeId] = useState<GameModeId>('classic_1v1');
  const [visibility, setVisibility] = useState<RoomVisibility>('public');
  const [createPassword, setCreatePassword] = useState('');
  const [boardSize, setBoardSize] = useState<number>(10);
  const [brDensity, setBrDensity] = useState<BattleRoyaleDensity>(DEFAULT_BATTLE_ROYALE_DENSITY);
  const [maxPlayers, setMaxPlayers] = useState<number>(2);
  const [turnRule, setTurnRule] = useState<TurnRule>('alternating');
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
            KOMMANDANTEN-KENNUNG (RUFNAME)
          </label>
          <input
            id="callsign-input"
            type="text"
            className="cic-input cic-input-callsign"
            maxLength={20}
            value={playerName}
            onChange={(e) => onChangePlayerName(e.target.value)}
            placeholder="z. B. Kpt. Lindemann"
          />
        </div>
        <div className="cic-hint">
          Session-Token aktiv — laufende Gefechte werden bei Seiten-Reload automatisch wiederaufgenommen.
        </div>
      </section>

      <div className="lobby-columns">
        {/* CREATE ROOM */}
        <section className="cic-panel">
          <div className="panel-header">
            <h2>NEUEN OPERATIONSRAUM ERSTELLEN</h2>
            <span className="panel-tag">{MODE_META[modeId].badge}</span>
          </div>

          <form onSubmit={handleCreateSubmit} className="cic-form">
            <div className="form-group">
              <span className="cic-label">SPIELMODUS</span>
              <div className="mode-grid">
                {(Object.keys(MODE_META) as GameModeId[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={`mode-card ${modeId === id ? 'is-active' : ''}`}
                    onClick={() => applyModePreset(id)}
                  >
                    <div className="mode-card-top">
                      <strong>{MODE_META[id].label}</strong>
                      <span className="mode-card-badge">{MODE_META[id].badge}</span>
                    </div>
                    <div className="mode-card-desc">{MODE_META[id].desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <span className="cic-label">SICHTBARKEIT</span>
              <div className="segmented-control">
                <button
                  type="button"
                  className={`seg-btn ${visibility === 'public' ? 'is-active' : ''}`}
                  onClick={() => {
                    soundEngine.uiClick();
                    setVisibility('public');
                  }}
                >
                  Öffentlich (Lobby)
                </button>
                <button
                  type="button"
                  className={`seg-btn ${visibility === 'private' ? 'is-active' : ''}`}
                  onClick={() => {
                    soundEngine.uiClick();
                    setVisibility('private');
                  }}
                >
                  Privat (Code)
                </button>
              </div>
            </div>

            {showCustomControls && (
              <div className="form-group">
                <span className="cic-label">KARTENGRÖSSE ({boardSize}×{boardSize})</span>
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
                  KARTENDICHTE (BEI {maxPlayers}P:{' '}
                  {computeBattleRoyaleBoardSize(maxPlayers, brDensity)}×
                  {computeBattleRoyaleBoardSize(maxPlayers, brDensity)})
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
                    Kompakt (18 / 20 / 24)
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
                    Weitläufig (22 / 26 / 30)
                  </button>
                </div>
              </div>
            )}

            {(showCustomControls || modeId === 'battle_royale') && (
              <div className="form-group">
                <span className="cic-label">MAX. SPIELER ({maxPlayers})</span>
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
              <span className="cic-label">ZUGREGEL</span>
              <div className="segmented-control cols-3">
                <button
                  type="button"
                  className={`seg-btn ${turnRule === 'alternating' ? 'is-active' : ''}`}
                  onClick={() => {
                    soundEngine.uiClick();
                    setTurnRule('alternating');
                  }}
                >
                  Abwechselnd
                </button>
                <button
                  type="button"
                  className={`seg-btn ${turnRule === 'streak_on_hit' ? 'is-active' : ''}`}
                  onClick={() => {
                    soundEngine.uiClick();
                    setTurnRule('streak_on_hit');
                  }}
                >
                  Treffer-Serie
                </button>
                <button
                  type="button"
                  className={`seg-btn ${turnRule === 'salvo' ? 'is-active' : ''}`}
                  onClick={() => {
                    soundEngine.uiClick();
                    setTurnRule('salvo');
                  }}
                >
                  Salven-Modus
                </button>
              </div>
            </div>

            <div className="form-group">
              <span className="cic-label">ZUG-TIMER</span>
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
                    {sec === 0 ? 'Aus' : `${sec}s`}
                  </button>
                ))}
              </div>
            </div>

            {showCustomControls && (
              <div className="form-group">
                <span className="cic-label">INSEL-GENERIERUNG</span>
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
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="form-group">
              <span className="cic-label">KOMMANDANTEN-MODUS</span>
              <div className="chip-row">
                {(
                  [
                    { id: 'none', label: 'Keine Kommandeure' },
                    { id: 'shapes_only', label: 'Nur 2D-Schiffsformen' },
                    { id: 'abilities_only', label: 'Nur Fähigkeiten' },
                    { id: 'full', label: 'Formen + Fähigkeiten' }
                  ] as const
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
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <span className="cic-label">SEE-ARENA (FÜR ALLE IM RAUM)</span>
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
                    {item.shortLabel}
                  </button>
                ))}
              </div>
            </div>

            {(showBrSizePicker || showCustomControls) && (
              <div className="form-group">
                <span className="cic-label">STURMZONE AKTIVIEREN (EIN / AUS)</span>
                <div className="segmented-control cols-2">
                  <button
                    type="button"
                    className={`seg-btn ${stormEnabled ? 'is-active' : ''}`}
                    onClick={() => {
                      soundEngine.uiClick();
                      setStormEnabled(true);
                    }}
                  >
                    Ein (Zufalls-Zentrum)
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${!stormEnabled ? 'is-active' : ''}`}
                    onClick={() => {
                      soundEngine.uiClick();
                      setStormEnabled(false);
                    }}
                  >
                    Aus (Kein Sturm)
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
                <span>Angrenzen erlaubt</span>
              </label>
              <label className="cic-checkbox">
                <input
                  type="checkbox"
                  checked={allowSpectators}
                  onChange={(e) => setAllowSpectators(e.target.checked)}
                />
                <span>Zuschauer erlauben</span>
              </label>
              {showCustomControls && (
                <>
                  <label className="cic-checkbox">
                    <input
                      type="checkbox"
                      checked={minesEnabled}
                      onChange={(e) => setMinesEnabled(e.target.checked)}
                    />
                    <span>Seeminen aktiv</span>
                  </label>
                  <label className="cic-checkbox">
                    <input
                      type="checkbox"
                      checked={supplyCratesEnabled}
                      onChange={(e) => setSupplyCratesEnabled(e.target.checked)}
                    />
                    <span>Versorgungskisten</span>
                  </label>
                </>
              )}
            </div>

            <div className="form-group">
              <label htmlFor="create-pw" className="cic-label">
                OPTIONALES PASSWORT
              </label>
              <input
                id="create-pw"
                type="password"
                className="cic-input"
                maxLength={32}
                value={createPassword}
                onChange={(e) => setCreatePassword(e.target.value)}
                placeholder="Leer lassen für offenen Zugang"
              />
            </div>

            <button type="submit" className="cic-btn cic-btn-primary" disabled={busy}>
              Raum initialisieren
            </button>
          </form>
        </section>

        {/* JOIN BY CODE + PUBLIC LIST */}
        <div className="lobby-right-stack">
          <section className="cic-panel">
            <div className="panel-header">
              <h2>DIREKTBEITRITT PER RAUMCODE</h2>
              <span className="panel-tag">4-STELLIG</span>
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
                  aria-label="4-stelliger Raumcode"
                />
                <input
                  type="password"
                  className="cic-input"
                  maxLength={32}
                  value={joinPassword}
                  onChange={(e) => setJoinPassword(e.target.value)}
                  placeholder="Passwort (falls gesetzt)"
                />
                <button
                  type="submit"
                  className="cic-btn cic-btn-primary"
                  disabled={busy || joinCode.trim().length < 4}
                >
                  Verbinden
                </button>
              </div>
              <label className="cic-checkbox">
                <input
                  type="checkbox"
                  checked={joinAsSpectator}
                  onChange={(e) => setJoinAsSpectator(e.target.checked)}
                />
                <span>Als Zuschauer (Spectator) beitreten</span>
              </label>
            </form>
          </section>

          <section className="cic-panel lobby-list-panel">
            <div className="panel-header">
              <h2>ÖFFENTLICHE OPERATIONSRÄUME ({publicRooms.length})</h2>
              <button type="button" className="cic-btn cic-btn-ghost cic-btn-sm" onClick={onRefresh}>
                Aktualisieren
              </button>
            </div>

            {publicRooms.length === 0 ? (
              <div className="empty-state">
                Keine offenen Räume im Sektor. Erstelle links einen neuen Raum (inkl. KI-Bots für 1v1, 2v2 oder Battle Royale).
              </div>
            ) : (
              <div className="room-table">
                {publicRooms.map((room) => {
                  const isFull = room.playerCount >= room.maxPlayers || room.phase !== 'LOBBY';
                  const needsPwPrompt = selectedProtectedRoom === room.roomCode;
                  const modeLabel = MODE_META[room.modeId]?.label ?? room.modeId;

                  return (
                    <div key={room.roomCode} className="room-row">
                      <div className="room-row-main">
                        <span className="room-code-badge">{room.roomCode}</span>
                        <div>
                          <div className="room-host">
                            <strong>{room.hostName}</strong>
                            <span className="tag-inline is-accent">{modeLabel}</span>
                            {room.hasPassword && <span className="tag-inline is-warn">PASSWORT</span>}
                          </div>
                          <div className="room-meta">
                            <span>
                              {room.boardWidth}×{room.boardHeight}
                            </span>
                            <span>·</span>
                            <span>
                              Spieler: {room.playerCount}/{room.maxPlayers}
                            </span>
                            {room.spectatorCount > 0 && (
                              <>
                                <span>·</span>
                                <span>Zuschauer: {room.spectatorCount}</span>
                              </>
                            )}
                            <span>·</span>
                            <span>
                              {room.turnRule === 'salvo'
                                ? 'Salven'
                                : room.turnRule === 'streak_on_hit'
                                  ? 'Treffer-Serie'
                                  : 'Abwechselnd'}
                            </span>
                            {room.turnTimerSeconds > 0 && (
                              <>
                                <span>·</span>
                                <span>{room.turnTimerSeconds}s Timer</span>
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
                            Beitreten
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
                            Zuschauen
                          </button>
                        ) : (
                          <span className="tag-inline">VOLL</span>
                        )}
                      </div>

                      {needsPwPrompt && (
                        <div className="room-pw-bar">
                          <input
                            type="password"
                            className="cic-input cic-input-sm"
                            placeholder="Raumpasswort eingeben..."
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
                            Bestätigen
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
