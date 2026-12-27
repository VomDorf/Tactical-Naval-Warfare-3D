import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type {
  LeaderboardEntryDto,
  LeaderboardFilter,
  LeaderboardResponseDto
} from '@schiffe/shared';
import { soundEngine } from '../../audio/index.js';
import { getApiUrl } from '../../config/runtimeConfig.js';
import { useI18n } from '../../i18n/LanguageContext.js';
import {
  getOrCreatePlayerToken,
  getPlayerTag,
  restorePlayerToken
} from '../../network/sessionToken.js';
import { reconnectSocketWithToken } from '../../network/socketClient.js';

export interface LeaderboardModalProps {
  open: boolean;
  playerName: string;
  onClose: () => void;
}

export function LeaderboardModal({ open, playerName, onClose }: LeaderboardModalProps) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<LeaderboardFilter>('all');
  const [data, setData] = useState<LeaderboardResponseDto | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [playerId, setPlayerId] = useState<string>(() => getOrCreatePlayerToken());
  const playerTag = getPlayerTag(playerId);

  const [showIdPanel, setShowIdPanel] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<boolean>(false);
  const [restoreInput, setRestoreInput] = useState<string>('');
  const [restoreStatus, setRestoreStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const fetchLeaderboard = useCallback(
    async (activeFilter: LeaderboardFilter, currentPlayerId: string) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          filter: activeFilter,
          playerId: currentPlayerId,
          limit: '50'
        });
        const res = await fetch(`${getApiUrl('/api/leaderboard')}?${params.toString()}`, {
          cache: 'no-store'
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json = (await res.json()) as LeaderboardResponseDto;
        setData(json);
      } catch {
        setError(t('leaderboard.error'));
      } finally {
        setLoading(false);
      }
    },
    [t]
  );

  useEffect(() => {
    if (!open) return;
    const currentId = getOrCreatePlayerToken();
    setPlayerId(currentId);
    void fetchLeaderboard(filter, currentId);
  }, [open, filter, fetchLeaderboard]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const formatLastActive = (ts: number): string => {
    const diffMs = Math.max(0, Date.now() - ts);
    const mins = Math.floor(diffMs / 60_000);
    if (mins < 1) return t('leaderboard.justNow');
    if (mins < 60) return t('leaderboard.minutesAgo', { n: mins });
    const hours = Math.floor(mins / 60);
    if (hours < 24) return t('leaderboard.hoursAgo', { n: hours });
    const days = Math.floor(hours / 24);
    return t('leaderboard.daysAgo', { n: days });
  };

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(playerId);
      setCopiedId(true);
      soundEngine.uiClick();
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts
    }
  };

  const handleRestoreSubmit = (e: FormEvent) => {
    e.preventDefault();
    const res = restorePlayerToken(restoreInput);
    if (!res.ok) {
      setRestoreStatus({ ok: false, text: t('leaderboard.idRestoreInvalid') });
      return;
    }
    soundEngine.uiClick();
    setPlayerId(res.token);
    setRestoreInput('');
    setRestoreStatus({
      ok: true,
      text: t('leaderboard.idRestoreSuccess', { tag: res.tag })
    });
    reconnectSocketWithToken(playerName);
    void fetchLeaderboard(filter, res.token);
  };

  const renderRow = (entry: LeaderboardEntryDto, isPinnedSelf = false) => {
    const isSelf = entry.playerId === playerId;
    return (
      <tr
        key={`${isPinnedSelf ? 'self-' : ''}${entry.playerId}`}
        className={`${isSelf ? 'is-self-row' : ''} ${isPinnedSelf ? 'is-pinned-self' : ''}`}
      >
        <td className="lb-col-rank">
          <span className={`lb-rank-pill ${entry.rank <= 3 ? `is-top-${entry.rank}` : ''}`}>
            #{entry.rank}
          </span>
        </td>
        <td className="lb-col-player">
          <span className="lb-player-name">{entry.name}</span>{' '}
          <span className="lb-player-tag">{entry.tag}</span>
          {isSelf && <span className="lb-you-badge">{t('leaderboard.youBadge')}</span>}
        </td>
        <td className="lb-col-num is-wins">{entry.wins}</td>
        <td className="lb-col-num">{entry.losses}</td>
        <td className="lb-col-num">{entry.matchesPlayed}</td>
        <td className="lb-col-num">{entry.winRatePercent}%</td>
        <td className="lb-col-num">{entry.shipsSunk}</td>
        <td className="lb-col-num">{entry.accuracyPercent}%</td>
        <td className="lb-col-active">{formatLastActive(entry.lastActiveAt)}</td>
      </tr>
    );
  };

  return (
    <div
      className="cic-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('leaderboard.title')}
      onClick={onClose}
    >
      <div className="cic-modal-card is-leaderboard" onClick={(e) => e.stopPropagation()}>
        <div className="cic-modal-head">
          <div>
            <h2 className="cic-modal-title">{t('leaderboard.title')}</h2>
            <p className="cic-modal-sub">
              {t('leaderboard.subtitle', { name: playerName || 'Commander', tag: playerTag })}
            </p>
          </div>
          <div className="cic-modal-head-actions">
            <button
              type="button"
              className="cic-btn cic-btn-ghost cic-btn-sm"
              onClick={() => {
                soundEngine.uiClick();
                void fetchLeaderboard(filter, playerId);
              }}
              disabled={loading}
            >
              {t('leaderboard.refresh')}
            </button>
            <button
              type="button"
              className="cic-modal-close-btn"
              onClick={() => {
                soundEngine.uiClick();
                onClose();
              }}
              aria-label={t('leaderboard.close')}
            >
              ×
            </button>
          </div>
        </div>

        {/* Filter Tabs + ID Recovery Toggle */}
        <div className="lb-toolbar">
          <div className="segmented-control cols-2 lb-filter-switch">
            <button
              type="button"
              className={`seg-btn ${filter === 'all' ? 'is-active' : ''}`}
              onClick={() => {
                soundEngine.uiClick();
                setFilter('all');
              }}
            >
              {t('leaderboard.filterAll')}
            </button>
            <button
              type="button"
              className={`seg-btn ${filter === 'pvp' ? 'is-active' : ''}`}
              onClick={() => {
                soundEngine.uiClick();
                setFilter('pvp');
              }}
            >
              {t('leaderboard.filterPvp')}
            </button>
          </div>

          <button
            type="button"
            className={`cic-btn cic-btn-ghost cic-btn-sm ${showIdPanel ? 'is-active' : ''}`}
            onClick={() => {
              soundEngine.uiClick();
              setShowIdPanel((v) => !v);
            }}
          >
            {t('leaderboard.idToggle')}
          </button>
        </div>

        {filter === 'pvp' && <div className="lb-pvp-note">{t('leaderboard.pvpHint')}</div>}

        {/* Optional ID Copy / Restore Drawer */}
        {showIdPanel && (
          <div className="lb-id-panel">
            <div className="lb-id-row">
              <span className="lb-id-label">{t('leaderboard.idYourCode', { tag: playerTag })}</span>
              <code className="lb-id-code">{playerId}</code>
              <button
                type="button"
                className="cic-btn cic-btn-secondary cic-btn-xs"
                onClick={handleCopyId}
              >
                {copiedId ? t('leaderboard.idCopied') : t('leaderboard.idCopy')}
              </button>
            </div>
            <form className="lb-id-restore-form" onSubmit={handleRestoreSubmit}>
              <label className="lb-id-label" htmlFor="lb-restore-id-input">
                {t('leaderboard.idRestoreLabel')}
              </label>
              <div className="lb-id-restore-controls">
                <input
                  id="lb-restore-id-input"
                  type="text"
                  className="cic-input lb-id-input"
                  value={restoreInput}
                  onChange={(e) => setRestoreInput(e.target.value)}
                  placeholder={t('leaderboard.idRestorePlaceholder')}
                  maxLength={128}
                />
                <button
                  type="submit"
                  className="cic-btn cic-btn-primary cic-btn-xs"
                  disabled={restoreInput.trim().length < 16}
                >
                  {t('leaderboard.idRestoreBtn')}
                </button>
              </div>
              {restoreStatus && (
                <div className={`lb-id-status ${restoreStatus.ok ? 'is-ok' : 'is-err'}`}>
                  {restoreStatus.text}
                </div>
              )}
            </form>
          </div>
        )}

        {/* Main Table */}
        <div className="lb-table-scroll">
          {loading && !data ? (
            <div className="lb-empty-state">{t('leaderboard.loading')}</div>
          ) : error ? (
            <div className="lb-empty-state is-error">{error}</div>
          ) : !data || data.entries.length === 0 ? (
            <div className="lb-empty-state">
              {filter === 'pvp' ? t('leaderboard.emptyPvp') : t('leaderboard.emptyAll')}
            </div>
          ) : (
            <table className="lb-table">
              <thead>
                <tr>
                  <th>{t('leaderboard.colRank')}</th>
                  <th>{t('leaderboard.colPlayer')}</th>
                  <th className="lb-col-num">{t('leaderboard.colWins')}</th>
                  <th className="lb-col-num">{t('leaderboard.colLosses')}</th>
                  <th className="lb-col-num">{t('leaderboard.colMatches')}</th>
                  <th className="lb-col-num">{t('leaderboard.colWinRate')}</th>
                  <th className="lb-col-num">{t('leaderboard.colSunk')}</th>
                  <th className="lb-col-num">{t('leaderboard.colAccuracy')}</th>
                  <th className="lb-col-active">{t('leaderboard.colLastActive')}</th>
                </tr>
              </thead>
              <tbody>{data.entries.map((entry) => renderRow(entry, false))}</tbody>
            </table>
          )}
        </div>

        {/* Sticky Own Rank Footer */}
        <div className="lb-self-footer">
          <div className="lb-self-footer-label">{t('leaderboard.yourRankLabel')}</div>
          {data?.selfEntry ? (
            <table className="lb-table lb-table-self">
              <tbody>{renderRow(data.selfEntry, true)}</tbody>
            </table>
          ) : (
            <div className="lb-unranked-note">
              {t('leaderboard.unrankedSelf', { tag: playerTag })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
