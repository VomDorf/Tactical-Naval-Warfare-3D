import type { SanitizedRoomState } from '@schiffe/shared';
import { useI18n } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/index.js';
import { BotBadge } from '../common/BotBadge.js';

export interface VictoryModalProps {
  room: SanitizedRoomState;
  onVoteRematch: () => void;
  onReturnToLobby: () => void;
}

export function VictoryModal({
  room,
  onVoteRematch,
  onReturnToLobby
}: VictoryModalProps) {
  const { t } = useI18n();
  const winner = room.players.find((p) => p.id === room.winnerId) ?? null;
  const me = room.players.find((p) => p.id === room.viewerId) ?? null;
  const isSpectator = room.viewerRole === 'spectator';

  const isWinner = Boolean(
    me &&
      ((room.winnerTeamId && me.teamId === room.winnerTeamId) ||
        (!room.winnerTeamId && room.winnerId === me.id))
  );

  const acceptedCount = room.players.filter((p) => p.rematchAccepted).length;
  const totalPlayers = room.players.length;

  const winnerLabel = room.winnerTeamId
    ? t(`team.${room.winnerTeamId}` as TranslationKey)
    : winner?.name ?? t('victory.unknown');

  const reasonText =
    room.victoryReason === 'opponent_forfeit'
      ? t('victory.reasonForfeit')
      : room.victoryReason === 'team_victory'
        ? t('victory.reasonTeam', { winner: winnerLabel })
        : room.victoryReason === 'last_standing'
          ? t('victory.reasonLastStanding')
          : t('victory.reasonDestroyed');

  return (
    <section
      className={`cic-panel victory-banner ${isSpectator ? 'is-neutral' : isWinner ? 'is-victory' : 'is-defeat'}`}
    >
      <div className="victory-top">
        <div>
          <div className="cic-label">{t('victory.kicker')}</div>
          <h2 className="victory-headline">
            {isSpectator
              ? t('victory.spectatorHeadline', { winner: winnerLabel.toUpperCase() })
              : isWinner
                ? t('victory.winHeadline')
                : t('victory.loseHeadline', { winner: winnerLabel })}
            {!room.winnerTeamId && winner?.isBot && <BotBadge />}
          </h2>
          <div className="victory-sub">{reasonText}</div>
        </div>

        {!isSpectator && me && (
          <div className="victory-actions">
            <button
              type="button"
              className="cic-btn cic-btn-primary"
              disabled={me.rematchAccepted || totalPlayers < room.modeConfig.minPlayers}
              onClick={onVoteRematch}
            >
              {me.rematchAccepted
                ? t('victory.rematchConfirmed', { accepted: acceptedCount, total: totalPlayers })
                : t('victory.rematchVote', { accepted: acceptedCount, total: totalPlayers })}
            </button>
            <button
              type="button"
              className="cic-btn cic-btn-secondary"
              onClick={onReturnToLobby}
            >
              {t('victory.returnLobby')}
            </button>
          </div>
        )}
      </div>

      <div className="stats-table-wrap">
        <table className="stats-table">
          <thead>
            <tr>
              <th>{t('victory.colCommander')}</th>
              {room.modeConfig.teamsEnabled && <th>{t('victory.colTeam')}</th>}
              <th>{t('victory.colShots')}</th>
              <th>{t('victory.colHits')}</th>
              <th>{t('victory.colAccuracy')}</th>
              <th>{t('victory.colSunk')}</th>
              <th>{t('victory.colLost')}</th>
              <th>{t('victory.colAbilities')}</th>
              <th>{t('victory.colMinesCrates')}</th>
            </tr>
          </thead>
          <tbody>
            {room.stats.map((st) => {
              const rowWinner =
                (room.winnerTeamId && st.teamId === room.winnerTeamId) ||
                st.playerId === room.winnerId;
              const isRowBot =
                st.isBot ?? room.players.find((p) => p.id === st.playerId)?.isBot ?? false;
              return (
                <tr key={st.playerId} className={rowWinner ? 'is-winner-row' : ''}>
                  <td>
                    <strong>{st.playerName}</strong>
                    {isRowBot && <BotBadge compact />}
                    {rowWinner && (
                      <span className="tag-inline is-accent">{t('victory.winnerTag')}</span>
                    )}
                  </td>
                  {room.modeConfig.teamsEnabled && (
                    <td>{st.teamId ? t(`team.${st.teamId}` as TranslationKey) : '—'}</td>
                  )}
                  <td>{st.shotsFired}</td>
                  <td>{st.hits}</td>
                  <td>{st.accuracyPercent}%</td>
                  <td>{st.shipsSunk}</td>
                  <td>{st.shipsLost}</td>
                  <td>{st.abilitiesUsed}</td>
                  <td>
                    {st.minesTriggered}/{st.cratesCollected}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
