import { TEAM_LABELS, type SanitizedRoomState } from '@schiffe/shared';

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
    ? TEAM_LABELS[room.winnerTeamId]
    : winner?.name ?? 'Unbekannt';

  const reasonText =
    room.victoryReason === 'opponent_forfeit'
      ? 'Sieg durch Aufgabe / Verbindungsabbruch.'
      : room.victoryReason === 'team_victory'
        ? `${winnerLabel} hat die gegnerische Flotte vollständig neutralisiert.`
        : room.victoryReason === 'last_standing'
          ? 'Letzte überlebende Flotte in der Arena.'
          : 'Vollständige Vernichtung der gegnerischen Flotte.';

  return (
    <section
      className={`cic-panel victory-banner ${isSpectator ? 'is-neutral' : isWinner ? 'is-victory' : 'is-defeat'}`}
    >
      <div className="victory-top">
        <div>
          <div className="cic-label">GEFECHTSAUSGANG // VOLLSTÄNDIGE FLOTTENAUFDECKUNG AKTIV</div>
          <h2 className="victory-headline">
            {isSpectator
              ? `SIEGER: ${winnerLabel.toUpperCase()}`
              : isWinner
                ? 'OPERATION ERFOLGREICH — SIEG!'
                : `NIEDERLAGE — ${winnerLabel} GEWINNT`}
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
                ? `Rematch bestätigt (${acceptedCount}/${totalPlayers})`
                : `Rematch im selben Raum (${acceptedCount}/${totalPlayers})`}
            </button>
            <button
              type="button"
              className="cic-btn cic-btn-secondary"
              onClick={onReturnToLobby}
            >
              Zurück zur Raum-Lobby
            </button>
          </div>
        )}
      </div>

      <div className="stats-table-wrap">
        <table className="stats-table">
          <thead>
            <tr>
              <th>KOMMANDANT</th>
              {room.modeConfig.teamsEnabled && <th>TEAM</th>}
              <th>SCHÜSSE</th>
              <th>TREFFER</th>
              <th>QUOTE</th>
              <th>VERSENKT</th>
              <th>VERLUSTE</th>
              <th>FÄHIGK.</th>
              <th>MINEN/KISTEN</th>
            </tr>
          </thead>
          <tbody>
            {room.stats.map((st) => {
              const rowWinner =
                (room.winnerTeamId && st.teamId === room.winnerTeamId) ||
                st.playerId === room.winnerId;
              return (
                <tr key={st.playerId} className={rowWinner ? 'is-winner-row' : ''}>
                  <td>
                    <strong>{st.playerName}</strong>
                    {rowWinner && <span className="tag-inline is-accent">SIEGER</span>}
                  </td>
                  {room.modeConfig.teamsEnabled && (
                    <td>{st.teamId ? TEAM_LABELS[st.teamId] : '—'}</td>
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
