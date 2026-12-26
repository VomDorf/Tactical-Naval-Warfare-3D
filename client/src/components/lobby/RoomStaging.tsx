import { useState } from 'react';
import {
  COMMANDER_CATALOG,
  CUSTOM_BOARD_SIZES,
  DEFAULT_BATTLE_ROYALE_DENSITY,
  TEAM_IDS,
  TEAM_LABELS,
  TURN_TIMER_PRESETS,
  commanderModeToFlags,
  computeBattleRoyaleBoardSize,
  getCommanderModeId,
  type CommanderId,
  type CommanderModeId,
  type GameModeId,
  type LobbyConfigUpdatePayload,
  type ParticipantRole,
  type SanitizedRoomState,
  type TeamId
} from '@schiffe/shared';

import type { ChatMessageDto, ChatScope } from '@schiffe/shared';
import { soundEngine } from '../../audio/index.js';
import { ARENA_THEME_LIST } from '../../themes/arenaThemes.js';
import { CombatLog } from '../battle/CombatLog.js';
import { CommanderPortrait } from '../portraits/CommanderPortrait.js';

export interface RoomStagingProps {
  room: SanitizedRoomState;
  chatMessages: ReadonlyArray<ChatMessageDto>;
  onSendChatMessage: (text: string, scope?: ChatScope) => Promise<boolean>;
  onSetReady: (ready: boolean) => void;
  onSelectCommander: (commanderId: CommanderId) => void;
  onUpdateConfig: (updates: LobbyConfigUpdatePayload) => void;
  onSetTeam: (teamId: TeamId, targetPlayerId?: string) => void;
  onSwitchRole: (role: ParticipantRole) => void;
  onAddBot: (teamId?: TeamId) => void;
  onRemoveBot: (botId: string) => void;
  onStartMatch: () => void;
}

const MODE_LABELS: Record<GameModeId, string> = {
  classic_1v1: '1v1 Klassik',
  team_2v2: '2v2 Team',
  battle_royale: 'Battle Royale',
  custom: 'Custom'
};

export function RoomStaging({
  room,
  chatMessages,
  onSendChatMessage,
  onSetReady,
  onSelectCommander,
  onUpdateConfig,
  onSetTeam,
  onSwitchRole,
  onAddBot,
  onRemoveBot,
  onStartMatch
}: RoomStagingProps) {
  const [copied, setCopied] = useState(false);

  const me = room.players.find((p) => p.id === room.viewerId) ?? null;
  const isSpectator = room.viewerRole === 'spectator';
  const isHost = Boolean(me?.isHost);
  const canAddBot = isHost && room.players.length < room.modeConfig.maxPlayers;
  const hasEnoughPlayers = room.players.length >= room.modeConfig.minPlayers;
  const teamsBalanced =
    !room.modeConfig.teamsEnabled ||
    (room.players.filter((p) => p.teamId === 'alpha').length >= 1 &&
      room.players.filter((p) => p.teamId === 'bravo').length >= 1);
  const allReady =
    hasEnoughPlayers && teamsBalanced && room.players.every((p) => p.ready || p.isHost);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.roomCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts
    }
  };

  const renderPlayerCard = (player: SanitizedRoomState['players'][number], slotLabel: string) => {
    const cmdMeta = COMMANDER_CATALOG.find((c) => c.id === player.commander.commanderId);
    return (
      <div
        key={player.id}
        className={`slot-card ${player.id === room.viewerId ? 'is-self' : ''}`}
      >
        <div className="slot-info-wrap">
          {room.modeConfig.allowCommanders && (
            <CommanderPortrait
              commanderId={player.commander.commanderId}
              size="xs"
              active={player.ready || player.isHost}
            />
          )}
          <div className="slot-info">
            <div className="slot-name-row">
              <span className="slot-index">{slotLabel}</span>
              <strong>{player.name}</strong>
              {player.id === room.viewerId && <span className="tag-inline">DU</span>}
              {player.isHost && <span className="tag-inline is-accent">HOST</span>}
              {player.isBot && <span className="tag-inline is-bot">KI-BOT</span>}
            </div>
            {room.modeConfig.allowCommanders && cmdMeta && (
              <div className="slot-commander" style={{ color: cmdMeta.accentColor }}>
                {cmdMeta.name} · {cmdMeta.activeAbility.name}
              </div>
            )}
          </div>
        </div>

        <div className="slot-status">
          <span className={`ready-badge ${player.ready || player.isHost ? 'is-ready' : ''}`}>
            {player.ready || player.isHost ? 'BEREIT' : 'WARTET'}
          </span>
          {isHost && player.isBot && (
            <button
              type="button"
              className="cic-btn cic-btn-ghost cic-btn-xs"
              onClick={() => onRemoveBot(player.id)}
            >
              ×
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="staging-layout">
      <section className="cic-panel staging-header-panel">
        <div>
          <div className="cic-label">OPERATIONSRAUM-CODE</div>
          <div className="staging-code-line">
            <span className="staging-room-code">{room.roomCode}</span>
            <button type="button" className="cic-btn cic-btn-ghost cic-btn-sm" onClick={copyCode}>
              {copied ? 'Kopiert!' : 'Code kopieren'}
            </button>
            <span className="tag-inline is-accent">
              {MODE_LABELS[room.modeConfig.modeId]} · {room.modeConfig.boardWidth}×
              {room.modeConfig.boardHeight}
            </span>
            <span className="tag-inline">
              {room.visibility === 'public' ? 'ÖFFENTLICH' : 'PRIVAT'}
            </span>
            {room.hasPassword && <span className="tag-inline is-warn">PASSWORT</span>}
          </div>
        </div>

        <div className="staging-actions">
          {room.modeConfig.allowSpectators && !isHost && (
            <button
              type="button"
              className="cic-btn cic-btn-ghost cic-btn-sm"
              onClick={() => onSwitchRole(isSpectator ? 'player' : 'spectator')}
            >
              {isSpectator ? 'Als Spieler beitreten' : 'Als Zuschauer wechseln'}
            </button>
          )}

          {me && !me.isHost && (
            <button
              type="button"
              className={`cic-btn ${me.ready ? 'cic-btn-ghost' : 'cic-btn-primary'}`}
              onClick={() => onSetReady(!me.ready)}
            >
              {me.ready ? 'Bereitschaft zurücknehmen' : 'Bereit melden'}
            </button>
          )}

          {isHost && (
            <button
              type="button"
              className="cic-btn cic-btn-primary"
              disabled={!allReady}
              onClick={onStartMatch}
            >
              Flottenaufstellung starten
            </button>
          )}
        </div>
      </section>

      <div className="staging-grid">
        {/* PLAYER / TEAM SLOTS */}
        <section className="cic-panel">
          <div className="panel-header">
            <h2>
              GEFECHTS-SLOTS ({room.players.length}/{room.modeConfig.maxPlayers} · min.{' '}
              {room.modeConfig.minPlayers})
            </h2>
            {canAddBot && !room.modeConfig.teamsEnabled && (
              <button
                type="button"
                className="cic-btn cic-btn-secondary cic-btn-sm"
                onClick={() => onAddBot()}
              >
                + KI-Bot
              </button>
            )}
          </div>

          {room.modeConfig.teamsEnabled ? (
            <>
            <div className="team-columns">
              {TEAM_IDS.map((teamId) => {
                const teamPlayers = room.players.filter((p) => p.teamId === teamId);
                const maxPerTeam = Math.ceil(room.modeConfig.maxPlayers / 2);
                const isMyTeam = me?.teamId === teamId;
                return (
                  <div key={teamId} className={`team-column team-${teamId}`}>
                    <div className="team-col-header">
                      <strong>
                        {TEAM_LABELS[teamId]} ({teamPlayers.length}/{maxPerTeam})
                      </strong>
                      <div className="team-col-actions">
                        {me && !isMyTeam && teamPlayers.length < maxPerTeam && (
                          <button
                            type="button"
                            className="cic-btn cic-btn-ghost cic-btn-xs"
                            onClick={() => onSetTeam(teamId)}
                          >
                            Wechseln
                          </button>
                        )}
                        {canAddBot && teamPlayers.length < maxPerTeam && (
                          <button
                            type="button"
                            className="cic-btn cic-btn-secondary cic-btn-xs"
                            onClick={() => onAddBot(teamId)}
                          >
                            + Bot
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="slot-list">
                      {Array.from({ length: maxPerTeam }, (_, idx) => {
                        const player = teamPlayers[idx];
                        if (!player) {
                          return (
                            <div key={`${teamId}-empty-${idx}`} className="slot-card is-empty">
                              <span className="slot-index">
                                {teamId.toUpperCase()}-0{idx + 1}
                              </span>
                              <span className="slot-empty-text">Freier Team-Slot</span>
                            </div>
                          );
                        }
                        return renderPlayerCard(player, `${teamId.toUpperCase()}-0${idx + 1}`);
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
            {room.modeConfig.modeId === 'team_2v2' && (
              <div className="cic-hint" style={{ marginTop: 8 }}>
                Startphase: Feste 1v1-Duelle (ALPHA-01 ↔ BRAVO-01 &amp; ALPHA-02 ↔ BRAVO-02). Nach der ersten Eliminierung folgt automatisch der 2v1-Flankenangriff!
              </div>
            )}
            </>
          ) : (
            <div className="slot-list">
              {Array.from({ length: room.modeConfig.maxPlayers }, (_, idx) => {
                const player = room.players[idx];
                if (!player) {
                  return (
                    <div key={`empty-${idx}`} className="slot-card is-empty">
                      <div className="slot-index">SLOT 0{idx + 1}</div>
                      <div className="slot-empty-text">
                        Warte auf Kommandant oder füge einen KI-Bot hinzu...
                      </div>
                    </div>
                  );
                }
                return renderPlayerCard(player, `SLOT 0${idx + 1}`);
              })}
            </div>
          )}

          <div className="spectator-box">
            <div className="cic-label">ZUSCHAUER ({room.spectators.length})</div>
            {room.spectators.length === 0 ? (
              <div className="cic-hint">Keine Zuschauer im Raum.</div>
            ) : (
              <div className="spectator-tags">
                {room.spectators.map((s) => (
                  <span key={s.id} className="tag-inline">
                    {s.name}
                    {s.id === room.viewerId ? ' (DU)' : ''}
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* RULES & COMMANDER SELECTION */}
        <section className="cic-panel">
          <div className="panel-header">
            <h2>EINSATZPARAMETER &amp; KOMMANDEUR</h2>
            <span className="panel-tag">{isHost ? 'HOST-STEUERUNG' : 'LESEMODUS'}</span>
          </div>

          <div className="cic-form">
            <div className="form-group">
              <span className="cic-label">MODUS</span>
              <div className="chip-row">
                {(Object.keys(MODE_LABELS) as GameModeId[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    disabled={!isHost}
                    className={`chip-btn ${room.modeConfig.modeId === id ? 'is-active' : ''}`}
                    onClick={() => onUpdateConfig({ modeId: id })}
                  >
                    {MODE_LABELS[id]}
                  </button>
                ))}
              </div>
            </div>

            {room.modeConfig.modeId === 'custom' && (
              <div className="form-group">
                <span className="cic-label">
                  KARTENGRÖSSE ({room.modeConfig.boardWidth}×{room.modeConfig.boardHeight})
                </span>
                <div className="chip-row">
                  {CUSTOM_BOARD_SIZES.map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      disabled={!isHost}
                      className={`chip-btn ${room.modeConfig.boardWidth === sz ? 'is-active' : ''}`}
                      onClick={() => onUpdateConfig({ boardWidth: sz, boardHeight: sz })}
                    >
                      {sz}×{sz}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {room.modeConfig.modeId === 'battle_royale' && (
              <div className="form-group">
                <span className="cic-label">
                  KARTENDICHTE (AKTUELL {room.modeConfig.boardWidth}×{room.modeConfig.boardHeight})
                </span>
                <div className="segmented-control cols-2">
                  <button
                    type="button"
                    disabled={!isHost}
                    className={`seg-btn ${(room.modeConfig.brDensity ?? DEFAULT_BATTLE_ROYALE_DENSITY) === 'compact' ? 'is-active' : ''}`}
                    onClick={() => {
                      const nextSize = computeBattleRoyaleBoardSize(
                        Math.max(3, room.players.length || room.modeConfig.maxPlayers),
                        'compact'
                      );
                      onUpdateConfig({
                        brDensity: 'compact',
                        boardWidth: nextSize,
                        boardHeight: nextSize
                      });
                    }}
                  >
                    Kompakt (18 / 20 / 24)
                  </button>
                  <button
                    type="button"
                    disabled={!isHost}
                    className={`seg-btn ${room.modeConfig.brDensity === 'spacious' ? 'is-active' : ''}`}
                    onClick={() => {
                      const nextSize = computeBattleRoyaleBoardSize(
                        Math.max(3, room.players.length || room.modeConfig.maxPlayers),
                        'spacious'
                      );
                      onUpdateConfig({
                        brDensity: 'spacious',
                        boardWidth: nextSize,
                        boardHeight: nextSize
                      });
                    }}
                  >
                    Weitläufig (22 / 26 / 30)
                  </button>
                </div>
              </div>
            )}

            <div className="form-group">
              <span className="cic-label">ZUGREGEL</span>
              <div className="segmented-control cols-3">
                <button
                  type="button"
                  disabled={!isHost}
                  className={`seg-btn ${room.modeConfig.turnRule === 'alternating' ? 'is-active' : ''}`}
                  onClick={() => onUpdateConfig({ turnRule: 'alternating' })}
                >
                  Abwechselnd
                </button>
                <button
                  type="button"
                  disabled={!isHost}
                  className={`seg-btn ${room.modeConfig.turnRule === 'streak_on_hit' ? 'is-active' : ''}`}
                  onClick={() => onUpdateConfig({ turnRule: 'streak_on_hit' })}
                >
                  Treffer-Serie
                </button>
                <button
                  type="button"
                  disabled={!isHost}
                  className={`seg-btn ${room.modeConfig.turnRule === 'salvo' ? 'is-active' : ''}`}
                  onClick={() => onUpdateConfig({ turnRule: 'salvo' })}
                >
                  Salven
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
                    disabled={!isHost}
                    className={`chip-btn ${room.modeConfig.turnTimerSeconds === sec ? 'is-active' : ''}`}
                    onClick={() => onUpdateConfig({ turnTimerSeconds: sec })}
                  >
                    {sec === 0 ? 'Aus' : `${sec}s`}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <span className="cic-label">KOMMANDANTEN-MODUS</span>
              <div className="chip-row">
                {(
                  [
                    { id: 'none', label: 'Keine' },
                    { id: 'shapes_only', label: 'Nur Formen' },
                    { id: 'abilities_only', label: 'Nur Fähigkeiten' },
                    { id: 'full', label: 'Beide' }
                  ] as ReadonlyArray<{ id: CommanderModeId; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!isHost}
                    className={`chip-btn ${getCommanderModeId(room.modeConfig) === opt.id ? 'is-active' : ''}`}
                    onClick={() => onUpdateConfig(commanderModeToFlags(opt.id))}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <span className="cic-label">SEE-ARENA (RAUM-THEME)</span>
              <div className="chip-row">
                {ARENA_THEME_LIST.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={!isHost}
                    className={`chip-btn ${room.modeConfig.arenaTheme === item.id ? 'is-active' : ''}`}
                    onClick={() => onUpdateConfig({ arenaTheme: item.id })}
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

            {(room.modeConfig.modeId === 'battle_royale' ||
              room.modeConfig.modeId === 'custom') && (
              <div className="form-group">
                <span className="cic-label">STURMZONE AKTIVIEREN (EIN / AUS)</span>
                <div className="segmented-control cols-2">
                  <button
                    type="button"
                    disabled={!isHost}
                    className={`seg-btn ${room.modeConfig.storm.enabled ? 'is-active' : ''}`}
                    onClick={() =>
                      onUpdateConfig({
                        stormEnabled: true,
                        storm: {
                          enabled: true,
                          shrinkEveryRounds: 3,
                          damagePerTick: 1,
                          graceRounds: 3
                        }
                      })
                    }
                  >
                    Ein (Zufalls-Zentrum)
                  </button>
                  <button
                    type="button"
                    disabled={!isHost}
                    className={`seg-btn ${!room.modeConfig.storm.enabled ? 'is-active' : ''}`}
                    onClick={() =>
                      onUpdateConfig({
                        stormEnabled: false,
                        storm: {
                          enabled: false,
                          shrinkEveryRounds: 0,
                          damagePerTick: 0
                        }
                      })
                    }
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
                  disabled={!isHost}
                  checked={room.modeConfig.allowAdjacentShips}
                  onChange={(e) => onUpdateConfig({ allowAdjacentShips: e.target.checked })}
                />
                <span>Angrenzen erlaubt</span>
              </label>
              <label className="cic-checkbox">
                <input
                  type="checkbox"
                  disabled={!isHost}
                  checked={room.modeConfig.minesEnabled}
                  onChange={(e) => onUpdateConfig({ minesEnabled: e.target.checked })}
                />
                <span>Seeminen</span>
              </label>
              <label className="cic-checkbox">
                <input
                  type="checkbox"
                  disabled={!isHost}
                  checked={room.modeConfig.supplyCratesEnabled}
                  onChange={(e) => onUpdateConfig({ supplyCratesEnabled: e.target.checked })}
                />
                <span>Kisten</span>
              </label>
              <label className="cic-checkbox">
                <input
                  type="checkbox"
                  disabled={!isHost}
                  checked={room.modeConfig.islandRatio > 0}
                  onChange={(e) => onUpdateConfig({ islandRatio: e.target.checked ? 0.06 : 0 })}
                />
                <span>Inseln ({Math.round(room.modeConfig.islandRatio * 100)}%)</span>
              </label>
            </div>
          </div>
        </section>
      </div>

      {/* 5 COMMANDERS CATALOG */}
      {room.modeConfig.allowCommanders && (
        <section className="cic-panel">
          <div className="panel-header">
            <h2>KOMMANDANTEN-AUSWAHL (5 SPEZIALISTEN)</h2>
            <span className="panel-tag">
              {me ? `AKTIV: ${me.commander.commanderId.toUpperCase()}` : 'ZUSCHAUER'}
            </span>
          </div>

          <div className="commander-grid">
            {COMMANDER_CATALOG.map((cmd) => {
              const isSelected = me?.commander.commanderId === cmd.id;
              return (
                <button
                  key={cmd.id}
                  type="button"
                  disabled={!me}
                  className={`commander-card ${isSelected ? 'is-selected' : ''}`}
                  style={{
                    borderTopColor: cmd.accentColor,
                    boxShadow: isSelected ? `0 0 0 1px ${cmd.accentColor}, 0 10px 26px rgba(0,0,0,0.4)` : undefined
                  }}
                  onClick={() => {
                    if (me) {
                      soundEngine.uiClick();
                      onSelectCommander(cmd.id);
                    }
                  }}
                >
                  <div className="commander-card-top">
                    <CommanderPortrait commanderId={cmd.id} size="md" active={isSelected} />
                    <div className="commander-card-id">
                      <span
                        className="commander-codename"
                        style={{ color: cmd.accentColor }}
                      >
                        {cmd.codename}
                      </span>
                      <strong className="commander-fullname">{cmd.name}</strong>
                      <div className="commander-cost-row">
                        <span className="tag-inline" style={{ borderColor: cmd.accentColor, color: cmd.accentColor }}>
                          Energie {cmd.activeAbility.energyCost}
                        </span>
                        <span className="tag-inline">CD {cmd.activeAbility.cooldownTurns}R</span>
                      </div>
                    </div>
                  </div>
                  <div className="commander-abilities">
                    {room.modeConfig.commanderShapesEnabled && (
                      <p className="commander-line">
                        <span
                          className="cmd-ability-pill"
                          style={{ borderColor: cmd.accentColor, color: cmd.accentColor }}
                        >
                          FLOTTE
                        </span>{' '}
                        {cmd.fleetSummary}
                      </p>
                    )}
                    {room.modeConfig.commanderAbilitiesEnabled && (
                      <>
                        <p className="commander-line">
                          <span className="cmd-ability-pill is-passive">PASSIV</span>{' '}
                          <strong>{cmd.passiveName}:</strong> {cmd.passiveDescription}
                        </p>
                        <p className="commander-line">
                          <span
                            className="cmd-ability-pill is-active-ab"
                            style={{ borderColor: cmd.accentColor, color: cmd.accentColor }}
                          >
                            AKTIV
                          </span>{' '}
                          <strong>{cmd.activeAbility.name}:</strong> {cmd.activeAbility.description}
                        </p>
                      </>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* LOBBY TEXT CHAT */}
      <CombatLog
        variant="docked"
        defaultCollapsed={false}
        entries={[]}
        chatMessages={chatMessages}
        teamsEnabled={room.modeConfig.teamsEnabled}
        canSendChat={true}
        onSendChatMessage={onSendChatMessage}
      />
    </div>
  );
}
