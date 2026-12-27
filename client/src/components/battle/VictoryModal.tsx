import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { COMMANDER_BY_ID, type SanitizedRoomState } from '@schiffe/shared';
import { soundEngine } from '../../audio/index.js';
import { useI18n } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/index.js';
import { BotBadge } from '../common/BotBadge.js';
import { CommanderPortrait } from '../portraits/CommanderPortrait.js';

export interface VictoryModalProps {
  room: SanitizedRoomState;
  onVoteRematch: () => void;
  onReturnToLobby: () => void;
  onLeaveRoom: () => void;
}

interface ParticleSpec {
  id: number;
  leftPct: number;
  delaySec: number;
  durationSec: number;
  sizePx: number;
  driftPx: number;
  opacity: number;
}

function buildParticles(count: number, seedOffset: number): ParticleSpec[] {
  const list: ParticleSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    const h1 = ((i * 73 + seedOffset * 19) % 100) / 100;
    const h2 = ((i * 41 + seedOffset * 31) % 100) / 100;
    const h3 = ((i * 29 + seedOffset * 47) % 100) / 100;
    list.push({
      id: i,
      leftPct: 4 + h1 * 92,
      delaySec: -(h2 * 6.5),
      durationSec: 4.4 + h3 * 4.8,
      sizePx: 3 + Math.round(h2 * 4),
      driftPx: Math.round((h3 - 0.5) * 68),
      opacity: 0.48 + h1 * 0.45
    });
  }
  return list;
}

function formatMatchDuration(ms: number | undefined): string {
  const totalSec = Math.max(0, Math.round((ms ?? 0) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function VictoryEmblemSvg() {
  return (
    <svg
      className="vc-emblem-svg is-victory"
      viewBox="0 0 120 120"
      width="104"
      height="104"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="vcGoldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fff2b2" />
          <stop offset="45%" stopColor="#e3b659" />
          <stop offset="100%" stopColor="#9c7224" />
        </linearGradient>
        <linearGradient id="vcSteelGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#263648" />
          <stop offset="100%" stopColor="#0f1722" />
        </linearGradient>
      </defs>

      {/* Outer ornamental compass ring */}
      <circle
        cx="60"
        cy="60"
        r="53"
        fill="none"
        stroke="url(#vcGoldGrad)"
        strokeWidth="1.5"
        strokeDasharray="4 4"
        opacity="0.7"
      />
      <circle
        cx="60"
        cy="60"
        r="44"
        fill="url(#vcSteelGrad)"
        stroke="url(#vcGoldGrad)"
        strokeWidth="2.5"
      />

      {/* Left & Right Laurel Wreaths */}
      <g fill="url(#vcGoldGrad)" opacity="0.94">
        <path d="M23 79 C14 66 15 47 26 33 C23 47 24 63 32 76 Z" />
        <path d="M18 66 C10 56 11 42 20 30 C18 42 19 54 25 65 Z" opacity="0.78" />
        <path d="M31 87 C22 79 20 66 26 54 C26 65 29 75 39 83 Z" opacity="0.86" />

        <path d="M97 79 C106 66 105 47 94 33 C97 47 96 63 88 76 Z" />
        <path d="M102 66 C110 56 109 42 100 30 C102 42 101 54 95 65 Z" opacity="0.78" />
        <path d="M89 87 C98 79 100 66 94 54 C94 65 91 75 81 83 Z" opacity="0.86" />
      </g>

      {/* Central Naval Star & Anchor */}
      <polygon
        points="60,20 64.5,33 78,33 67,41 71,54 60,46 49,54 53,41 42,33 55.5,33"
        fill="url(#vcGoldGrad)"
        opacity="0.92"
      />
      <g stroke="url(#vcGoldGrad)" strokeWidth="3.4" strokeLinecap="round" fill="none">
        <line x1="60" y1="48" x2="60" y2="85" />
        <line x1="47" y1="58" x2="73" y2="58" />
        <path d="M40 73 C44 87 76 87 80 73" />
      </g>
      <circle cx="60" cy="45" r="4.2" fill="#0f1722" stroke="url(#vcGoldGrad)" strokeWidth="2.4" />
    </svg>
  );
}

function DefeatEmblemSvg() {
  return (
    <svg
      className="vc-emblem-svg is-defeat"
      viewBox="0 0 120 120"
      width="104"
      height="104"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="vcCrimsonGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#f87171" />
          <stop offset="50%" stopColor="#b91c1c" />
          <stop offset="100%" stopColor="#5c0d14" />
        </linearGradient>
        <linearGradient id="vcDarkShield" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#261318" />
          <stop offset="100%" stopColor="#12090c" />
        </linearGradient>
      </defs>

      {/* Cracked Outer Tactical Ring */}
      <circle
        cx="60"
        cy="60"
        r="52"
        fill="none"
        stroke="url(#vcCrimsonGrad)"
        strokeWidth="1.6"
        strokeDasharray="18 7 9 6"
        opacity="0.65"
      />

      {/* Left Shield Half (slightly fractured left) */}
      <g transform="translate(-2.2, 1.2) rotate(-2.5 60 60)">
        <path
          d="M60 18 L26 30 L26 62 C26 84 42 97 58 103 L54 76 L62 61 L55 44 Z"
          fill="url(#vcDarkShield)"
          stroke="url(#vcCrimsonGrad)"
          strokeWidth="2.4"
        />
      </g>

      {/* Right Shield Half (slightly fractured right) */}
      <g transform="translate(2.4, -0.8) rotate(2.5 60 60)">
        <path
          d="M60 18 L94 30 L94 62 C94 84 78 97 62 103 L58 76 L66 61 L59 44 Z"
          fill="url(#vcDarkShield)"
          stroke="url(#vcCrimsonGrad)"
          strokeWidth="2.4"
        />
      </g>

      {/* Broken Anchor Silhouette */}
      <g stroke="url(#vcCrimsonGrad)" strokeWidth="3.2" strokeLinecap="round" fill="none" opacity="0.88">
        <line x1="59" y1="36" x2="57" y2="55" />
        <line x1="62" y1="66" x2="61" y2="84" />
        <line x1="46" y1="47" x2="56" y2="47" />
        <line x1="65" y1="49" x2="74" y2="51" />
        <path d="M41 73 C45 84 54 86 59 86" />
        <path d="M64 85 C71 84 77 79 80 71" />
      </g>

      {/* Glowing Fracture Line */}
      <polyline
        points="61,20 55,44 63,61 54,77 60,101"
        fill="none"
        stroke="#fca5a5"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.9"
      />
    </svg>
  );
}

function SpectatorEmblemSvg() {
  return (
    <svg
      className="vc-emblem-svg is-neutral"
      viewBox="0 0 120 120"
      width="96"
      height="96"
      aria-hidden="true"
    >
      <circle
        cx="60"
        cy="60"
        r="46"
        fill="#141e29"
        stroke="#c99f4d"
        strokeWidth="2.2"
      />
      <polygon
        points="60,22 68,52 98,60 68,68 60,98 52,68 22,60 52,52"
        fill="#c99f4d"
        opacity="0.88"
      />
      <circle cx="60" cy="60" r="8" fill="#141e29" stroke="#e8c87a" strokeWidth="2" />
    </svg>
  );
}

export function VictoryModal({
  room,
  onVoteRematch,
  onReturnToLobby,
  onLeaveRoom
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

  // Trigger dramatic Victory Fanfare or Defeat Stinger once per match-end reveal
  // (SoundEngine strictly honors the user's SFX volume & mute controls)
  const playedStingerRef = useRef(false);
  useEffect(() => {
    if (playedStingerRef.current) return;
    playedStingerRef.current = true;
    if (isSpectator || isWinner) {
      soundEngine.victoryFanfare();
    } else {
      soundEngine.defeatStinger();
    }
  }, [isSpectator, isWinner]);

  const particles = useMemo(
    () => buildParticles(isSpectator ? 14 : isWinner ? 28 : 22, isWinner ? 7 : 13),
    [isSpectator, isWinner]
  );

  const acceptedCount = room.players.filter((p) => p.rematchAccepted).length;
  const totalPlayers = room.players.length;

  const winningTeamPlayers = useMemo(() => {
    if (!room.winnerTeamId) return winner ? [winner] : [];
    return room.players.filter((p) => p.teamId === room.winnerTeamId);
  }, [room.players, room.winnerTeamId, winner]);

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

  const focusStat = useMemo(() => {
    if (me) {
      return room.stats.find((s) => s.playerId === me.id) ?? room.stats[0] ?? null;
    }
    if (winner) {
      return room.stats.find((s) => s.playerId === winner.id) ?? room.stats[0] ?? null;
    }
    return room.stats[0] ?? null;
  }, [me, room.stats, winner]);

  const sortedStats = useMemo(() => {
    return [...room.stats].sort((a, b) => {
      const aWin = (room.winnerTeamId && a.teamId === room.winnerTeamId) || a.playerId === room.winnerId;
      const bWin = (room.winnerTeamId && b.teamId === room.winnerTeamId) || b.playerId === room.winnerId;
      if (aWin !== bWin) return aWin ? -1 : 1;
      if (b.shipsSunk !== a.shipsSunk) return b.shipsSunk - a.shipsSunk;
      return b.accuracyPercent - a.accuracyPercent;
    });
  }, [room.stats, room.winnerId, room.winnerTeamId]);

  const toneClass = isSpectator ? 'is-neutral' : isWinner ? 'is-victory' : 'is-defeat';

  const kickerText = isSpectator
    ? t('victory.kickerSpectator')
    : isWinner
      ? t('victory.kickerWin')
      : t('victory.kickerLose');

  const headlineText = isSpectator
    ? t('victory.spectatorHeadline', { winner: winnerLabel.toUpperCase() })
    : isWinner
      ? t('victory.winHeadline')
      : t('victory.loseHeadline');

  const durationLabel = formatMatchDuration(room.matchDurationMs);

  return (
    <div
      className={`vc-cinema-overlay ${toneClass}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="vc-cinema-headline"
    >
      {/* Atmospheric cinema layers over the live, slowly orbiting 3D ocean */}
      <div className="vc-backdrop-vignette" aria-hidden="true" />
      {isWinner && !isSpectator && <div className="vc-lightbeam" aria-hidden="true" />}
      {!isWinner && !isSpectator && <div className="vc-smoke-veil" aria-hidden="true" />}

      {/* Rising Gold Sparks (Victory) or Crimson Embers (Defeat) */}
      <div className="vc-particles" aria-hidden="true">
        {particles.map((p) => (
          <span
            key={p.id}
            className="vc-particle"
            style={
              {
                left: `${p.leftPct}%`,
                width: `${p.sizePx}px`,
                height: `${p.sizePx}px`,
                animationDelay: `${p.delaySec}s`,
                animationDuration: `${p.durationSec}s`,
                '--vc-drift': `${p.driftPx}px`,
                '--vc-p-opacity': p.opacity
              } as CSSProperties
            }
          />
        ))}
      </div>

      {/* Main Marine-Steel & Brass Cinema Debrief Panel */}
      <section className={`vc-card ${toneClass}`}>
        <div className="vc-card-trim-top" aria-hidden="true" />

        {/* HERO HEADER: Emblem + Dramatic Title */}
        <header className="vc-hero">
          <div className="vc-emblem-wrap">
            <div className="vc-emblem-halo" aria-hidden="true" />
            {isSpectator ? (
              <SpectatorEmblemSvg />
            ) : isWinner ? (
              <VictoryEmblemSvg />
            ) : (
              <DefeatEmblemSvg />
            )}
          </div>

          <div className="vc-kicker">{kickerText}</div>
          <h1 id="vc-cinema-headline" className="vc-headline">
            {headlineText}
          </h1>
          <p className="vc-reason">{reasonText}</p>
        </header>

        {/* WINNER SPOTLIGHT STRIP */}
        <div className="vc-winner-strip">
          <div className="vc-winner-strip-label">
            {room.winnerTeamId ? t('victory.winnerTeamLabel') : t('victory.winnerBannerLabel')}
          </div>
          <div className="vc-winner-entities">
            {room.winnerTeamId && (
              <span className={`vc-team-pill is-${room.winnerTeamId}`}>
                {t(`team.${room.winnerTeamId}` as TranslationKey)}
              </span>
            )}
            {winningTeamPlayers.map((wp) => {
              const cmdMeta = COMMANDER_BY_ID[wp.commander.commanderId];
              return (
                <div key={wp.id} className="vc-winner-chip">
                  {room.modeConfig.allowCommanders && (
                    <CommanderPortrait
                      commanderId={wp.commander.commanderId}
                      size="sm"
                      active={true}
                    />
                  )}
                  <div className="vc-winner-chip-text">
                    <div className="vc-winner-chip-name">
                      <span>{wp.name}</span>
                      {wp.isBot && <BotBadge compact />}
                    </div>
                    {cmdMeta && (
                      <div className="vc-winner-chip-cmd">
                        {t(`cmd.${wp.commander.commanderId}.name` as TranslationKey)}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* PERSONAL KPI HIGHLIGHTS (5 Clean Cards) */}
        {focusStat && (
          <div className="vc-kpi-section">
            <div className="vc-section-label">
              {me ? t('victory.yourStatsTitle') : t('victory.winnerStatsTitle')}
            </div>
            <div className="vc-kpi-grid">
              <div className="vc-kpi-card">
                <span className="vc-kpi-label">{t('victory.statShots')}</span>
                <strong className="vc-kpi-value">{focusStat.shotsFired}</strong>
                <span className="vc-kpi-sub">
                  {t('victory.statShotsSub', { hits: focusStat.hits })}
                </span>
              </div>

              <div className="vc-kpi-card">
                <span className="vc-kpi-label">{t('victory.statAccuracy')}</span>
                <strong className="vc-kpi-value is-accent">{focusStat.accuracyPercent}%</strong>
                <span className="vc-kpi-sub">
                  {focusStat.hits}/{focusStat.shotsFired}
                </span>
              </div>

              <div className="vc-kpi-card">
                <span className="vc-kpi-label">{t('victory.statSunk')}</span>
                <strong className="vc-kpi-value">{focusStat.shipsSunk}</strong>
                <span className="vc-kpi-sub">
                  {t('victory.statSunkSub', { lost: focusStat.shipsLost })}
                </span>
              </div>

              <div className="vc-kpi-card">
                <span className="vc-kpi-label">{t('victory.statStreak')}</span>
                <strong className="vc-kpi-value">{focusStat.longestHitStreak ?? 0}</strong>
                <span className="vc-kpi-sub">{t('victory.statStreakSub')}</span>
              </div>

              <div className="vc-kpi-card">
                <span className="vc-kpi-label">{t('victory.statDuration')}</span>
                <strong className="vc-kpi-value">{durationLabel}</strong>
                <span className="vc-kpi-sub">
                  {t('victory.statDurationSub', { turns: room.turnNumber })}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* COMPACT PARTICIPANT SCOREBOARD */}
        <div className="vc-scoreboard-section">
          <div className="vc-section-label">{t('victory.scoreboardTitle')}</div>
          <div className="vc-table-wrap">
            <table className="vc-stats-table">
              <thead>
                <tr>
                  <th>{t('victory.colCommander')}</th>
                  {room.modeConfig.teamsEnabled && <th>{t('victory.colTeam')}</th>}
                  <th>{t('victory.colShots')}</th>
                  <th>{t('victory.colAccuracy')}</th>
                  <th>{t('victory.colSunk')}</th>
                  <th>{t('victory.colStreak')}</th>
                  <th>{t('victory.colLost')}</th>
                </tr>
              </thead>
              <tbody>
                {sortedStats.map((st) => {
                  const rowWinner =
                    (room.winnerTeamId && st.teamId === room.winnerTeamId) ||
                    st.playerId === room.winnerId;
                  const rowPlayer = room.players.find((p) => p.id === st.playerId);
                  const isRowBot = st.isBot ?? rowPlayer?.isBot ?? false;
                  const isRowSelf = st.playerId === room.viewerId;
                  return (
                    <tr
                      key={st.playerId}
                      className={`${rowWinner ? 'is-winner-row' : ''} ${isRowSelf ? 'is-self-row' : ''}`}
                    >
                      <td>
                        <div className="vc-td-name">
                          <strong>{st.playerName}</strong>
                          {isRowSelf && (
                            <span className="vc-tag-you">{t('staging.youTag')}</span>
                          )}
                          {isRowBot && <BotBadge compact />}
                          {rowWinner && (
                            <span className="vc-tag-winner">{t('victory.winnerTag')}</span>
                          )}
                        </div>
                      </td>
                      {room.modeConfig.teamsEnabled && (
                        <td>{st.teamId ? t(`team.${st.teamId}` as TranslationKey) : '—'}</td>
                      )}
                      <td>
                        {st.shotsFired} <span className="vc-td-muted">({st.hits})</span>
                      </td>
                      <td className="is-num-strong">{st.accuracyPercent}%</td>
                      <td>{st.shipsSunk}</td>
                      <td>{st.longestHitStreak ?? 0}</td>
                      <td>{st.shipsLost}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* PROMINENT ACTION BUTTONS */}
        <footer className="vc-actions">
          {!isSpectator && me && (
            <>
              <button
                type="button"
                className="vc-btn vc-btn-primary"
                disabled={me.rematchAccepted || totalPlayers < room.modeConfig.minPlayers}
                onClick={onVoteRematch}
              >
                {me.rematchAccepted
                  ? t('victory.rematchConfirmed', {
                      accepted: acceptedCount,
                      total: totalPlayers
                    })
                  : t('victory.rematchVote', {
                      accepted: acceptedCount,
                      total: totalPlayers
                    })}
              </button>
              <button
                type="button"
                className="vc-btn vc-btn-secondary"
                onClick={onReturnToLobby}
              >
                {t('victory.returnLobby')}
              </button>
            </>
          )}
          <button
            type="button"
            className="vc-btn vc-btn-ghost"
            onClick={onLeaveRoom}
          >
            {t('victory.mainMenu')}
          </button>
        </footer>
      </section>
    </div>
  );
}
