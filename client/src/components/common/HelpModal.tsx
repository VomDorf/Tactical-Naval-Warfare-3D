import { useEffect, useState } from 'react';
import { COMMANDER_CATALOG } from '@schiffe/shared';
import { soundEngine } from '../../audio/index.js';
import { useI18n } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/index.js';
import {
  DEFAULT_VISUAL_EFFECTS,
  HIT_MARKER_STYLES,
  MISS_MARKER_STYLES,
  useVisualEffects
} from '../../themes/visualEffects.js';

export type HelpTab = 'energy' | 'rules' | 'controls' | 'optics';

export interface HelpModalProps {
  open: boolean;
  initialTab?: HelpTab;
  opticsLocked?: boolean;
  onClose: () => void;
}

export function HelpModal({
  open,
  initialTab = 'energy',
  opticsLocked = false,
  onClose
}: HelpModalProps) {
  const { t } = useI18n();
  const { settings, setHitStyle, setMissStyle } = useVisualEffects();
  const [tab, setTab] = useState<HelpTab>(initialTab);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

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

  return (
    <div
      className="cic-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('help.title')}
      onClick={onClose}
    >
      <div className="cic-modal-card is-help" onClick={(e) => e.stopPropagation()}>
        <div className="cic-modal-head">
          <div>
            <h2 className="cic-modal-title">{t('help.title')}</h2>
            <p className="cic-modal-sub">{t('help.subtitle')}</p>
          </div>
          <button
            type="button"
            className="cic-modal-close-btn"
            onClick={() => {
              soundEngine.uiClick();
              onClose();
            }}
            aria-label={t('help.close')}
          >
            ×
          </button>
        </div>

        <div className="segmented-control cols-4 help-tabs">
          <button
            type="button"
            className={`seg-btn ${tab === 'energy' ? 'is-active' : ''}`}
            onClick={() => {
              soundEngine.uiClick();
              setTab('energy');
            }}
          >
            {t('help.tabEnergy')}
          </button>
          <button
            type="button"
            className={`seg-btn ${tab === 'rules' ? 'is-active' : ''}`}
            onClick={() => {
              soundEngine.uiClick();
              setTab('rules');
            }}
          >
            {t('help.tabRules')}
          </button>
          <button
            type="button"
            className={`seg-btn ${tab === 'controls' ? 'is-active' : ''}`}
            onClick={() => {
              soundEngine.uiClick();
              setTab('controls');
            }}
          >
            {t('help.tabControls')}
          </button>
          <button
            type="button"
            className={`seg-btn ${tab === 'optics' ? 'is-active' : ''}`}
            onClick={() => {
              soundEngine.uiClick();
              setTab('optics');
            }}
          >
            {t('help.tabOptics')}
          </button>
        </div>

        <div className="help-body">
          {tab === 'energy' && (
            <div className="help-section-stack">
              <p className="help-lead">{t('help.energy.intro')}</p>

              <div className="help-kv-grid">
                <div className="help-kv-item">
                  <span className="help-kv-label">{t('help.energy.startLabel')}</span>
                  <span className="help-kv-val">{t('help.energy.startValue')}</span>
                </div>
                <div className="help-kv-item">
                  <span className="help-kv-label">{t('help.energy.turnLabel')}</span>
                  <span className="help-kv-val is-pos">{t('help.energy.turnValue')}</span>
                </div>
                <div className="help-kv-item">
                  <span className="help-kv-label">{t('help.energy.hitLabel')}</span>
                  <span className="help-kv-val is-pos">{t('help.energy.hitValue')}</span>
                </div>
                <div className="help-kv-item">
                  <span className="help-kv-label">{t('help.energy.missLabel')}</span>
                  <span className="help-kv-val">{t('help.energy.missValue')}</span>
                </div>
                <div className="help-kv-item">
                  <span className="help-kv-label">{t('help.energy.crateLabel')}</span>
                  <span className="help-kv-val is-pos">{t('help.energy.crateValue')}</span>
                </div>
                <div className="help-kv-item">
                  <span className="help-kv-label">{t('help.energy.mineLabel')}</span>
                  <span className="help-kv-val is-neg">{t('help.energy.mineValue')}</span>
                </div>
                <div className="help-kv-item">
                  <span className="help-kv-label">{t('help.energy.capLabel')}</span>
                  <span className="help-kv-val">{t('help.energy.capValue')}</span>
                </div>
              </div>

              <div className="help-subbox">
                <h3>{t('help.energy.tiersTitle')}</h3>
                <ul className="help-bullet-list">
                  <li>
                    <strong>{t('tier.1.label')}:</strong> {t('help.energy.tier1Desc')}
                  </li>
                  <li>
                    <strong>{t('tier.2.label')}:</strong> {t('help.energy.tier2Desc')}
                  </li>
                  <li>
                    <strong>{t('tier.3.label')}:</strong> {t('help.energy.tier3Desc')}
                  </li>
                </ul>
              </div>

              <div className="help-subbox">
                <h3>{t('help.energy.costsTitle')}</h3>
                <div className="help-cmd-cost-list">
                  {COMMANDER_CATALOG.map((cmd) => (
                    <div key={cmd.id} className="help-cmd-tier-block">
                      <div className="help-cmd-tier-header">
                        <strong style={{ color: cmd.accentColor }}>
                          {t(`cmd.${cmd.id}.name` as TranslationKey)}
                        </strong>
                        <span className="tag-inline">
                          {t('cmdInfo.startEnergyLabel')}: {cmd.startingEnergy} · Max {cmd.maxEnergy}
                        </span>
                      </div>
                      <div className="help-cmd-tier-grid">
                        {cmd.abilities.map((ab) => (
                          <div key={ab.id} className={`help-cmd-tier-chip is-t${ab.tier}`}>
                            <span className="help-cmd-tier-roman">
                              {ab.tier === 1 ? 'I' : ab.tier === 2 ? 'II' : 'III'}
                            </span>
                            <span className="help-cmd-tier-name">
                              {t(`ab.${ab.id}.name` as TranslationKey)}
                            </span>
                            <span
                              className="tag-inline"
                              style={{ borderColor: cmd.accentColor, color: cmd.accentColor }}
                            >
                              {ab.energyCost} E
                            </span>
                            <span className="tag-inline">CD {ab.cooldownTurns}R</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="help-subbox">
                <h3>{t('help.energy.howTitle')}</h3>
                <p className="cmd-info-text">{t('help.energy.howSteps')}</p>
              </div>

              <div className="help-subbox is-tips">
                <h3>{t('help.energy.tipsTitle')}</h3>
                <ul className="help-bullet-list">
                  <li>{t('help.energy.tip1')}</li>
                  <li>{t('help.energy.tip2')}</li>
                  <li>{t('help.energy.tip3')}</li>
                </ul>
              </div>
            </div>
          )}

          {tab === 'rules' && (
            <div className="help-section-stack">
              <div className="help-subbox">
                <h3>{t('help.rules.turnTitle')}</h3>
                <ul className="help-bullet-list">
                  <li>
                    <strong>{t('help.rules.streakTitle')}:</strong> {t('help.rules.streakDesc')}
                  </li>
                  <li>
                    <strong>{t('help.rules.altTitle')}:</strong> {t('help.rules.altDesc')}
                  </li>
                  <li>
                    <strong>{t('help.rules.salvoTitle')}:</strong> {t('help.rules.salvoDesc')}
                  </li>
                </ul>
              </div>

              <div className="help-subbox">
                <h3>{t('help.rules.modesTitle')}</h3>
                <ul className="help-bullet-list">
                  <li>{t('help.rules.mode1v1')}</li>
                  <li>{t('help.rules.mode2v2')}</li>
                  <li>{t('help.rules.modeBr')}</li>
                </ul>
              </div>

              <div className="help-subbox">
                <h3>{t('help.rules.colorsTitle')}</h3>
                <ul className="help-color-list">
                  <li>
                    <span className="help-swatch is-hit" />
                    <span>{t('help.rules.colorHit')}</span>
                  </li>
                  <li>
                    <span className="help-swatch is-sunk" />
                    <span>{t('help.rules.colorSunk')}</span>
                  </li>
                  <li>
                    <span className="help-swatch is-miss" />
                    <span>{t('help.rules.colorMiss')}</span>
                  </li>
                  <li>
                    <span className="help-swatch is-shield" />
                    <span>{t('help.rules.colorShield')}</span>
                  </li>
                  <li>
                    <span className="help-swatch is-repaired" />
                    <span>{t('help.rules.colorRepaired')}</span>
                  </li>
                  <li>
                    <span className="help-swatch is-mine" />
                    <span>{t('help.rules.colorMine')}</span>
                  </li>
                  <li>
                    <span className="help-swatch is-crate" />
                    <span>{t('help.rules.colorCrate')}</span>
                  </li>
                </ul>
              </div>
            </div>
          )}

          {tab === 'controls' && (
            <div className="help-section-stack">
              <div className="help-subbox">
                <h3>{t('help.controls.title')}</h3>
                <table className="help-controls-table">
                  <thead>
                    <tr>
                      <th>{t('help.controls.colAction')}</th>
                      <th>{t('help.controls.colInput')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{t('help.controls.rotate')}</td>
                      <td>
                        <kbd className="help-kbd">{t('help.controls.rotateKey')}</kbd>
                      </td>
                    </tr>
                    <tr>
                      <td>{t('help.controls.peek')}</td>
                      <td>
                        <kbd className="help-kbd">{t('help.controls.peekKey')}</kbd>
                      </td>
                    </tr>
                    <tr>
                      <td>{t('help.controls.fire')}</td>
                      <td>
                        <kbd className="help-kbd">{t('help.controls.fireKey')}</kbd>
                      </td>
                    </tr>
                    <tr>
                      <td>{t('help.controls.cameraPan')}</td>
                      <td>
                        <kbd className="help-kbd">{t('help.controls.cameraPanKey')}</kbd>
                      </td>
                    </tr>
                    <tr>
                      <td>{t('help.controls.cameraZoom')}</td>
                      <td>
                        <kbd className="help-kbd">{t('help.controls.cameraZoomKey')}</kbd>
                      </td>
                    </tr>
                    <tr>
                      <td>{t('help.controls.ability')}</td>
                      <td>
                        <kbd className="help-kbd">{t('help.controls.abilityKey')}</kbd>
                      </td>
                    </tr>
                    <tr>
                      <td>{t('help.controls.ping')}</td>
                      <td>
                        <kbd className="help-kbd">{t('help.controls.pingKey')}</kbd>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'optics' && (
            <div className="help-section-stack">
              {opticsLocked && (
                <div className="optics-locked-banner" role="status">
                  <span className="optics-locked-icon" aria-hidden="true">🔒</span>
                  <span>{t('optics.lockedNotice')}</span>
                </div>
              )}

              <p className="help-lead">{t('optics.intro')}</p>

              <div className="help-subbox">
                <h3>{t('optics.hitTitle')}</h3>
                <div className="optics-option-grid">
                  {HIT_MARKER_STYLES.map((styleId) => {
                    const active = settings.hitStyle === styleId;
                    const isDefault = styleId === DEFAULT_VISUAL_EFFECTS.hitStyle;
                    return (
                      <button
                        key={styleId}
                        type="button"
                        disabled={opticsLocked}
                        className={`optics-card ${active ? 'is-active' : ''} ${opticsLocked ? 'is-locked' : ''}`}
                        onClick={() => {
                          if (opticsLocked) return;
                          soundEngine.uiClick();
                          setHitStyle(styleId);
                        }}
                      >
                        <div className="optics-card-head">
                          <strong>{t(`optics.hit.${styleId}.label` as TranslationKey)}</strong>
                          {isDefault && (
                            <span className="optics-default-pill">{t('optics.defaultBadge')}</span>
                          )}
                        </div>
                        <p className="optics-card-desc">
                          {t(`optics.hit.${styleId}.desc` as TranslationKey)}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="help-subbox">
                <h3>{t('optics.missTitle')}</h3>
                <div className="optics-option-grid">
                  {MISS_MARKER_STYLES.map((styleId) => {
                    const active = settings.missStyle === styleId;
                    const isDefault = styleId === DEFAULT_VISUAL_EFFECTS.missStyle;
                    return (
                      <button
                        key={styleId}
                        type="button"
                        disabled={opticsLocked}
                        className={`optics-card ${active ? 'is-active' : ''} ${opticsLocked ? 'is-locked' : ''}`}
                        onClick={() => {
                          if (opticsLocked) return;
                          soundEngine.uiClick();
                          setMissStyle(styleId);
                        }}
                      >
                        <div className="optics-card-head">
                          <strong>{t(`optics.miss.${styleId}.label` as TranslationKey)}</strong>
                          {isDefault && (
                            <span className="optics-default-pill">{t('optics.defaultBadge')}</span>
                          )}
                        </div>
                        <p className="optics-card-desc">
                          {t(`optics.miss.${styleId}.desc` as TranslationKey)}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="help-footer">
          <span className="help-version">
            {t('help.version', { version: __APP_VERSION__ })}
          </span>
          <a
            className="help-repo-link"
            href="https://github.com/VomDorf/Tactical-Naval-Warfare-3D"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('help.githubLink')}
          </a>
        </div>
      </div>
    </div>
  );
}
