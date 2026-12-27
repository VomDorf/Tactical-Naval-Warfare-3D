import { useEffect, useState, type FormEvent } from 'react';
import {
  COMMANDER_CATALOG,
  CUSTOM_BOARD_SIZES,
  DEFAULT_BATTLE_ROYALE_DENSITY,
  TEAM_IDS,
  TURN_TIMER_PRESETS,
  commanderModeToFlags,
  computeBattleRoyaleBoardSize,
  generateReadableLobbyPassword,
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
import { useI18n } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/index.js';
import { buildInviteUrl, copyTextToClipboard } from '../../network/inviteLink.js';
import { ARENA_THEME_LIST } from '../../themes/arenaThemes.js';
import { CombatLog } from '../battle/CombatLog.js';
import { BotBadge } from '../common/BotBadge.js';
import { CommanderInfoModal } from '../common/CommanderInfoModal.js';
import { FleetShapePreview } from '../common/FleetShapePreview.js';
import { MarineTooltip, SettingLabelWithTooltip } from '../common/MarineTooltip.js';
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
  onOpenLeaderboard: () => void;
}

const GAME_MODE_IDS: readonly GameModeId[] = ['classic_1v1', 'team_2v2', 'battle_royale', 'custom'];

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
  onStartMatch,
  onOpenLeaderboard
}: RoomStagingProps) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [pwCopied, setPwCopied] = useState(false);
  const [passwordDraft, setPasswordDraft] = useState<string>(room.lobbyPassword ?? '');
  const [infoCommanderId, setInfoCommanderId] = useState<CommanderId | null>(null);

  useEffect(() => {
    setPasswordDraft(room.lobbyPassword ?? '');
  }, [room.lobbyPassword]);

  const me = room.players.find((p) => p.id === room.viewerId) ?? null;
  const isSpectator = room.viewerRole === 'spectator';
  const isHost = Boolean(me?.isHost);
  const isPrivate = room.visibility === 'private';
  const passwordDirty =
    passwordDraft.trim().length > 0 && passwordDraft.trim() !== (room.lobbyPassword ?? '').trim();

  const copyPassword = async () => {
    const pw = (room.lobbyPassword ?? passwordDraft).trim();
    if (!pw) return;
    const ok = await copyTextToClipboard(pw);
    if (ok) {
      soundEngine.uiClick();
      setPwCopied(true);
      window.setTimeout(() => setPwCopied(false), 1800);
    }
  };

  const handleRerollPassword = () => {
    if (!isHost || !isPrivate) return;
    soundEngine.uiClick();
    const nextPw = generateReadableLobbyPassword();
    setPasswordDraft(nextPw);
    onUpdateConfig({ password: nextPw });
  };

  const handleApplyPassword = (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!isHost || !isPrivate) return;
    const trimmed = passwordDraft.trim().slice(0, 32);
    if (!trimmed) {
      setPasswordDraft(room.lobbyPassword ?? '');
      return;
    }
    if (trimmed !== (room.lobbyPassword ?? '').trim()) {
      soundEngine.uiClick();
      onUpdateConfig({ password: trimmed });
    }
  };
  const canAddBot = isHost && room.players.length < room.modeConfig.maxPlayers;
  const hasEnoughPlayers = room.players.length >= room.modeConfig.minPlayers;
  const teamsBalanced =
    !room.modeConfig.teamsEnabled ||
    (room.players.filter((p) => p.teamId === 'alpha').length >= 1 &&
      room.players.filter((p) => p.teamId === 'bravo').length >= 1);
  const allReady =
    hasEnoughPlayers && teamsBalanced && room.players.every((p) => p.ready || p.isHost);

  const copyCode = async () => {
    const ok = await copyTextToClipboard(room.roomCode);
    if (ok) {
      soundEngine.uiClick();
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const canCopyInviteLink = !isPrivate || Boolean((room.lobbyPassword ?? passwordDraft).trim());

  const copyInviteLink = async () => {
    const pw = isPrivate ? (room.lobbyPassword ?? passwordDraft).trim() : null;
    const url = buildInviteUrl(room.roomCode, pw);
    const ok = await copyTextToClipboard(url);
    if (ok) {
      soundEngine.uiClick();
      setInviteCopied(true);
      window.setTimeout(() => setInviteCopied(false), 2000);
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
              {player.id === room.viewerId && <span className="tag-inline">{t('staging.youTag')}</span>}
              {player.isHost && <span className="tag-inline is-accent">{t('staging.hostTag')}</span>}
              {player.isBot && <BotBadge />}
            </div>
            {room.modeConfig.allowCommanders && cmdMeta && (
              <div className="slot-commander" style={{ color: cmdMeta.accentColor }}>
                {t(`cmd.${cmdMeta.id}.name` as TranslationKey)}
                {room.modeConfig.commanderAbilitiesEnabled && (
                  <> · {t(`cmd.${cmdMeta.id}.abilityName` as TranslationKey)}</>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="slot-status">
          <span className={`ready-badge ${player.ready || player.isHost ? 'is-ready' : ''}`}>
            {player.ready || player.isHost ? t('staging.readyBadge') : t('staging.waitingBadge')}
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
          <div className="cic-label">{t('staging.roomCodeLabel')}</div>
          <div className="staging-code-line">
            <span className="staging-room-code">{room.roomCode}</span>
            <button type="button" className="cic-btn cic-btn-ghost cic-btn-sm" onClick={copyCode}>
              {copied ? t('staging.copied') : t('staging.copyCode')}
            </button>
            {canCopyInviteLink && (
              <button
                type="button"
                className={`cic-btn cic-btn-secondary cic-btn-sm invite-copy-btn ${inviteCopied ? 'is-copied' : ''}`}
                onClick={() => {
                  void copyInviteLink();
                }}
              >
                {inviteCopied ? (
                  <svg
                    viewBox="0 0 16 16"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3.2 8.5l3 3 6.6-6.6" />
                  </svg>
                ) : (
                  <svg
                    viewBox="0 0 16 16"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M6.8 9.2a3.2 3.2 0 0 0 4.5 0l2-2a3.2 3.2 0 0 0-4.5-4.5L7.6 3.9" />
                    <path d="M9.2 6.8a3.2 3.2 0 0 0-4.5 0l-2 2a3.2 3.2 0 0 0 4.5 4.5l1.2-1.2" />
                  </svg>
                )}
                <span>{inviteCopied ? t('invite.copied') : t('invite.copyBtn')}</span>
              </button>
            )}
            <span className="tag-inline is-accent">
              {t(`mode.${room.modeConfig.modeId}.label` as TranslationKey)} ·{' '}
              {room.modeConfig.boardWidth}×{room.modeConfig.boardHeight}
            </span>
            <span className="tag-inline">
              {room.visibility === 'public' ? t('staging.publicTag') : t('staging.privateTag')}
            </span>
            {room.hasPassword && <span className="tag-inline is-warn">{t('lobby.tagPassword')}</span>}
          </div>
        </div>

        <div className="staging-actions">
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

          {room.modeConfig.allowSpectators && !isHost && (
            <button
              type="button"
              className="cic-btn cic-btn-ghost cic-btn-sm"
              onClick={() => onSwitchRole(isSpectator ? 'player' : 'spectator')}
            >
              {isSpectator ? t('staging.switchToPlayer') : t('staging.switchToSpectator')}
            </button>
          )}

          {me && !me.isHost && (
            <button
              type="button"
              className={`cic-btn ${me.ready ? 'cic-btn-ghost' : 'cic-btn-primary'}`}
              onClick={() => onSetReady(!me.ready)}
            >
              {me.ready ? t('staging.unready') : t('staging.readyUp')}
            </button>
          )}

          {isHost && (
            <button
              type="button"
              className="cic-btn cic-btn-primary"
              disabled={!allReady}
              onClick={onStartMatch}
            >
              {t('staging.startPlacement')}
            </button>
          )}
        </div>
      </section>

      <div className="staging-grid">
        {/* PLAYER / TEAM SLOTS */}
        <section className="cic-panel">
          <div className="panel-header">
            <h2>
              {t('staging.slotsTitle', {
                current: room.players.length,
                max: room.modeConfig.maxPlayers,
                min: room.modeConfig.minPlayers
              })}
            </h2>
            {canAddBot && !room.modeConfig.teamsEnabled && (
              <button
                type="button"
                className="cic-btn cic-btn-secondary cic-btn-sm"
                onClick={() => onAddBot()}
              >
                {t('staging.addBot')}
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
                        {t(`team.${teamId}` as TranslationKey)} ({teamPlayers.length}/{maxPerTeam})
                      </strong>
                      <div className="team-col-actions">
                        {me && !isMyTeam && teamPlayers.length < maxPerTeam && (
                          <button
                            type="button"
                            className="cic-btn cic-btn-ghost cic-btn-xs"
                            onClick={() => onSetTeam(teamId)}
                          >
                            {t('staging.switchTeam')}
                          </button>
                        )}
                        {canAddBot && teamPlayers.length < maxPerTeam && (
                          <button
                            type="button"
                            className="cic-btn cic-btn-secondary cic-btn-xs"
                            onClick={() => onAddBot(teamId)}
                          >
                            {t('staging.addBotShort')}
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
                              <span className="slot-empty-text">{t('staging.emptyTeamSlot')}</span>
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
                {t('staging.team2v2Hint')}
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
                      <div className="slot-empty-text">{t('staging.emptySlot')}</div>
                    </div>
                  );
                }
                return renderPlayerCard(player, `SLOT 0${idx + 1}`);
              })}
            </div>
          )}

          <div className="spectator-box">
            <div className="cic-label">
              {t('staging.spectatorsTitle', { count: room.spectators.length })}
            </div>
            {room.spectators.length === 0 ? (
              <div className="cic-hint">{t('staging.noSpectators')}</div>
            ) : (
              <div className="spectator-tags">
                {room.spectators.map((s) => (
                  <span key={s.id} className="tag-inline">
                    {s.name}
                    {s.id === room.viewerId ? ` (${t('staging.youTag')})` : ''}
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* RULES & COMMANDER SELECTION */}
        <section className="cic-panel">
          <div className="panel-header">
            <h2>{t('staging.paramsTitle')}</h2>
            <span className="panel-tag">
              {isHost ? t('staging.hostControl') : t('staging.readOnly')}
            </span>
          </div>

          <div className="cic-form">
            <div className="form-group">
              <SettingLabelWithTooltip
                label={t('lobby.visibility')}
                tooltip={t('tooltip.visibility')}
              />
              <div className="segmented-control cols-2">
                <button
                  type="button"
                  disabled={!isHost}
                  className={`seg-btn ${room.visibility === 'public' ? 'is-active' : ''}`}
                  onClick={() => onUpdateConfig({ visibility: 'public' })}
                >
                  {t('lobby.publicOption')}
                </button>
                <button
                  type="button"
                  disabled={!isHost}
                  className={`seg-btn ${room.visibility === 'private' ? 'is-active' : ''}`}
                  onClick={() => onUpdateConfig({ visibility: 'private' })}
                >
                  {t('lobby.privateOption')}
                </button>
              </div>
            </div>

            <div className={`form-group lobby-pw-group ${!isPrivate ? 'is-disabled' : ''}`}>
              <SettingLabelWithTooltip
                label={t('lobby.passwordLabel')}
                tooltip={t('tooltip.password')}
              />
              {!isPrivate ? (
                <div className="lobby-pw-row">
                  <input
                    type="text"
                    className="cic-input lobby-pw-input"
                    disabled
                    value=""
                    placeholder={t('lobby.passwordPublicDisabled')}
                    aria-label={t('lobby.passwordLabel')}
                  />
                </div>
              ) : isHost ? (
                <form className="lobby-pw-row" onSubmit={handleApplyPassword}>
                  <input
                    type="text"
                    className="cic-input lobby-pw-input"
                    maxLength={32}
                    spellCheck={false}
                    autoComplete="off"
                    value={passwordDraft}
                    onChange={(e) => setPasswordDraft(e.target.value)}
                    onBlur={() => handleApplyPassword()}
                    placeholder={t('lobby.passwordEditPlaceholder')}
                    aria-label={t('lobby.passwordLabel')}
                  />
                  {passwordDirty && (
                    <button
                      type="submit"
                      className="cic-btn cic-btn-primary cic-btn-xs lobby-pw-btn"
                    >
                      {t('lobby.passwordApply')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="cic-btn cic-btn-ghost cic-btn-xs lobby-pw-btn"
                    onClick={() => {
                      void copyPassword();
                    }}
                  >
                    {pwCopied ? t('lobby.passwordCopied') : t('lobby.passwordCopy')}
                  </button>
                  <MarineTooltip content={t('lobby.passwordReroll')}>
                    <button
                      type="button"
                      className="cic-btn cic-btn-secondary cic-btn-xs lobby-pw-reroll-btn"
                      onClick={handleRerollPassword}
                      aria-label={t('lobby.passwordReroll')}
                    >
                      ↻
                    </button>
                  </MarineTooltip>
                </form>
              ) : (
                <div className="lobby-pw-guest-chip">{t('lobby.passwordGuestNotice')}</div>
              )}
            </div>

            <div className="form-group">
              <SettingLabelWithTooltip
                label={t('staging.modeLabel')}
                tooltip={t('tooltip.mode')}
              />
              <div className="chip-row">
                {GAME_MODE_IDS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    disabled={!isHost}
                    className={`chip-btn ${room.modeConfig.modeId === id ? 'is-active' : ''}`}
                    onClick={() => onUpdateConfig({ modeId: id })}
                  >
                    {t(`mode.${id}.label` as TranslationKey)}
                  </button>
                ))}
              </div>
            </div>

            {(room.modeConfig.modeId === 'battle_royale' ||
              room.modeConfig.modeId === 'custom') && (
              <div className="form-group">
                <SettingLabelWithTooltip
                  label={t('lobby.maxPlayers', { count: room.modeConfig.maxPlayers })}
                  tooltip={t('tooltip.maxPlayers')}
                />
                <div className="chip-row">
                  {(room.modeConfig.modeId === 'battle_royale'
                    ? [3, 4, 5, 6]
                    : [2, 3, 4, 5, 6]
                  ).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      disabled={!isHost || cnt < room.players.length}
                      className={`chip-btn ${room.modeConfig.maxPlayers === cnt ? 'is-active' : ''}`}
                      onClick={() => onUpdateConfig({ maxPlayers: cnt })}
                    >
                      {cnt}P
                    </button>
                  ))}
                </div>
              </div>
            )}

            {room.modeConfig.modeId === 'custom' && (
              <div className="form-group">
                <SettingLabelWithTooltip
                  label={t('lobby.boardSize', { size: room.modeConfig.boardWidth })}
                  tooltip={t('tooltip.boardSize')}
                />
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
                <SettingLabelWithTooltip
                  label={t('lobby.brDensityCurrent', {
                    width: room.modeConfig.boardWidth,
                    height: room.modeConfig.boardHeight
                  })}
                  tooltip={t('tooltip.brDensity')}
                />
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
                    {t('lobby.brCompact')}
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
                    {t('lobby.brSpacious')}
                  </button>
                </div>
              </div>
            )}

            <div className="form-group">
              <SettingLabelWithTooltip
                label={t('lobby.turnRule')}
                tooltip={t('tooltip.turnRule')}
              />
              <div className="segmented-control cols-3">
                <button
                  type="button"
                  disabled={!isHost}
                  className={`seg-btn ${room.modeConfig.turnRule === 'alternating' ? 'is-active' : ''}`}
                  onClick={() => onUpdateConfig({ turnRule: 'alternating' })}
                >
                  {t('lobby.turnAlternating')}
                </button>
                <button
                  type="button"
                  disabled={!isHost}
                  className={`seg-btn ${room.modeConfig.turnRule === 'streak_on_hit' ? 'is-active' : ''}`}
                  onClick={() => onUpdateConfig({ turnRule: 'streak_on_hit' })}
                >
                  {t('lobby.turnStreak')}
                </button>
                <button
                  type="button"
                  disabled={!isHost}
                  className={`seg-btn ${room.modeConfig.turnRule === 'salvo' ? 'is-active' : ''}`}
                  onClick={() => onUpdateConfig({ turnRule: 'salvo' })}
                >
                  {t('lobby.turnSalvoShort')}
                </button>
              </div>
            </div>

            <div className="form-group">
              <SettingLabelWithTooltip
                label={t('lobby.turnTimer')}
                tooltip={t('tooltip.turnTimer')}
              />
              <div className="chip-row">
                {TURN_TIMER_PRESETS.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    disabled={!isHost}
                    className={`chip-btn ${room.modeConfig.turnTimerSeconds === sec ? 'is-active' : ''}`}
                    onClick={() => onUpdateConfig({ turnTimerSeconds: sec })}
                  >
                    {sec === 0 ? t('lobby.off') : `${sec}s`}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <SettingLabelWithTooltip
                label={t('lobby.commanderMode')}
                tooltip={t('tooltip.commanderMode')}
              />
              <div className="chip-row">
                {(
                  [
                    { id: 'none', key: 'lobby.cmdModeNoneShort', tipKey: 'tooltip.commanderMode' },
                    { id: 'shapes_only', key: 'lobby.cmdModeShapesShort', tipKey: 'tooltip.commanderShapes' },
                    { id: 'abilities_only', key: 'lobby.cmdModeAbilitiesShort', tipKey: 'tooltip.commanderAbilities' },
                    { id: 'full', key: 'lobby.cmdModeFullShort', tipKey: 'tooltip.commanderMode' }
                  ] as ReadonlyArray<{
                    id: CommanderModeId;
                    key: TranslationKey;
                    tipKey: TranslationKey;
                  }>
                ).map((opt) => (
                  <MarineTooltip key={opt.id} content={t(opt.tipKey)}>
                    <button
                      type="button"
                      disabled={!isHost}
                      className={`chip-btn ${getCommanderModeId(room.modeConfig) === opt.id ? 'is-active' : ''}`}
                      onClick={() => onUpdateConfig(commanderModeToFlags(opt.id))}
                    >
                      {t(opt.key)}
                    </button>
                  </MarineTooltip>
                ))}
              </div>
            </div>

            <div className="form-group">
              <SettingLabelWithTooltip
                label={t('lobby.arenaRoom')}
                tooltip={t('tooltip.arenaTheme')}
              />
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
                    {t(`theme.${item.id}.short` as TranslationKey)}
                  </button>
                ))}
              </div>
            </div>

            {(room.modeConfig.modeId === 'battle_royale' ||
              room.modeConfig.modeId === 'custom') && (
              <div className="form-group">
                <SettingLabelWithTooltip
                  label={t('lobby.stormToggle')}
                  tooltip={t('tooltip.stormZone')}
                />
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
                    {t('lobby.stormOn')}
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
                    {t('lobby.stormOff')}
                  </button>
                </div>
              </div>
            )}

            <div className="form-group toggle-grid">
              <MarineTooltip content={t('tooltip.allowAdjacent')}>
                <label className="cic-checkbox">
                  <input
                    type="checkbox"
                    disabled={!isHost}
                    checked={room.modeConfig.allowAdjacentShips}
                    onChange={(e) => onUpdateConfig({ allowAdjacentShips: e.target.checked })}
                  />
                  <span>{t('lobby.allowAdjacent')}</span>
                </label>
              </MarineTooltip>
              <MarineTooltip content={t('tooltip.mines')}>
                <label className="cic-checkbox">
                  <input
                    type="checkbox"
                    disabled={!isHost}
                    checked={room.modeConfig.minesEnabled}
                    onChange={(e) => onUpdateConfig({ minesEnabled: e.target.checked })}
                  />
                  <span>{t('lobby.minesShort')}</span>
                </label>
              </MarineTooltip>
              <MarineTooltip content={t('tooltip.crates')}>
                <label className="cic-checkbox">
                  <input
                    type="checkbox"
                    disabled={!isHost}
                    checked={room.modeConfig.supplyCratesEnabled}
                    onChange={(e) => onUpdateConfig({ supplyCratesEnabled: e.target.checked })}
                  />
                  <span>{t('lobby.cratesShort')}</span>
                </label>
              </MarineTooltip>
              <MarineTooltip content={t('tooltip.islands')}>
                <label className="cic-checkbox">
                  <input
                    type="checkbox"
                    disabled={!isHost}
                    checked={room.modeConfig.islandRatio > 0}
                    onChange={(e) => onUpdateConfig({ islandRatio: e.target.checked ? 0.06 : 0 })}
                  />
                  <span>{t('lobby.islandsPct', { pct: Math.round(room.modeConfig.islandRatio * 100) })}</span>
                </label>
              </MarineTooltip>
            </div>
          </div>
        </section>
      </div>

      {/* 5 COMMANDERS CATALOG — dynamically adapts to active lobby settings */}
      <section className="cic-panel">
        <div className="panel-header">
          <h2>{t('staging.commandersTitle')}</h2>
          <span className="panel-tag">
            {me
              ? t('staging.activeCommander', { id: me.commander.commanderId.toUpperCase() })
              : t('staging.spectatorTag')}
          </span>
        </div>

        <div className="commander-grid">
          {COMMANDER_CATALOG.map((cmd) => {
            const isSelected = me?.commander.commanderId === cmd.id;
            const cmdName = t(`cmd.${cmd.id}.name` as TranslationKey);
            const abilitiesEnabled = room.modeConfig.commanderAbilitiesEnabled;
            const shapesEnabled = room.modeConfig.commanderShapesEnabled;
            const cosmeticOnly = !abilitiesEnabled && !shapesEnabled;

            return (
              <div
                key={cmd.id}
                role="button"
                tabIndex={me ? 0 : -1}
                aria-disabled={!me}
                aria-pressed={isSelected}
                className={`commander-card ${isSelected ? 'is-selected' : ''} ${!me ? 'is-disabled' : ''} ${cosmeticOnly ? 'is-cosmetic' : ''}`}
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
                onKeyDown={(e) => {
                  if (me && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    soundEngine.uiClick();
                    onSelectCommander(cmd.id);
                  }
                }}
              >
                <button
                  type="button"
                  className="commander-info-btn"
                  title={t('cmdInfo.buttonTitle')}
                  aria-label={t('cmdInfo.buttonAria', { name: cmdName })}
                  onClick={(e) => {
                    e.stopPropagation();
                    soundEngine.uiClick();
                    setInfoCommanderId(cmd.id);
                  }}
                >
                  i
                </button>
                <div className="commander-card-top">
                  <CommanderPortrait commanderId={cmd.id} size="md" active={isSelected} />
                  <div className="commander-card-id">
                    <span
                      className="commander-codename"
                      style={{ color: cmd.accentColor }}
                    >
                      {cmd.codename}
                    </span>
                    <strong className="commander-fullname">{cmdName}</strong>
                    {abilitiesEnabled && (
                      <div className="commander-cost-row">
                        <span className="tag-inline" style={{ borderColor: cmd.accentColor, color: cmd.accentColor }}>
                          {cmd.abilities.map((a) => a.energyCost).join(' / ')} E
                        </span>
                        <span className="tag-inline">
                          {t('staging.threeTiersTag')}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {abilitiesEnabled && (
                  <div className="commander-abilities">
                    <p className="commander-line">
                      <span className="cmd-ability-pill is-passive">{t('staging.passivePill')}</span>{' '}
                      <strong>{t(`cmd.${cmd.id}.passiveName` as TranslationKey)}:</strong>{' '}
                      {t(`cmd.${cmd.id}.passiveDesc` as TranslationKey)}
                    </p>
                    <div className="commander-tier-list">
                      {cmd.abilities.map((ab) => (
                        <div key={ab.id} className={`commander-tier-row is-t${ab.tier}`}>
                          <span
                            className="commander-tier-badge"
                            style={
                              ab.tier === 3
                                ? { borderColor: cmd.accentColor, color: cmd.accentColor }
                                : undefined
                            }
                          >
                            {ab.tier === 1 ? 'I' : ab.tier === 2 ? 'II' : 'III'}
                          </span>
                          <span className="commander-tier-name">
                            {t(`ab.${ab.id}.name` as TranslationKey)}
                          </span>
                          <span className="commander-tier-cost">{ab.energyCost} E</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {shapesEnabled && (
                  <div className={`commander-shapes-block ${abilitiesEnabled ? 'has-divider' : ''}`}>
                    <div className="commander-shapes-head">
                      <span
                        className="cmd-ability-pill"
                        style={{ borderColor: cmd.accentColor, color: cmd.accentColor }}
                      >
                        {t('fleetPreview.sectionLabel')}
                      </span>
                    </div>
                    <FleetShapePreview
                      commanderId={cmd.id}
                      accentColor={cmd.accentColor}
                      variant="compact"
                    />
                  </div>
                )}

                {cosmeticOnly && (
                  <div className="commander-cosmetic-note">
                    {t('commander.cosmeticOnlyHint')}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <CommanderInfoModal
        commanderId={infoCommanderId}
        abilitiesEnabled={room.modeConfig.commanderAbilitiesEnabled}
        shapesEnabled={room.modeConfig.commanderShapesEnabled}
        onClose={() => setInfoCommanderId(null)}
      />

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
