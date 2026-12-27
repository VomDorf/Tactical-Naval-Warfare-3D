import { useEffect } from 'react';
import { COMMANDER_BY_ID, type CommanderId } from '@schiffe/shared';
import { soundEngine } from '../../audio/index.js';
import { useI18n } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/index.js';
import { CommanderPortrait } from '../portraits/CommanderPortrait.js';
import { FleetShapePreview } from './FleetShapePreview.js';

export interface CommanderInfoModalProps {
  commanderId: CommanderId | null;
  abilitiesEnabled?: boolean;
  shapesEnabled?: boolean;
  onClose: () => void;
}

export function CommanderInfoModal({
  commanderId,
  abilitiesEnabled = true,
  shapesEnabled = true,
  onClose
}: CommanderInfoModalProps) {
  const { t } = useI18n();

  useEffect(() => {
    if (!commanderId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commanderId, onClose]);

  if (!commanderId) return null;
  const cmd = COMMANDER_BY_ID[commanderId];
  if (!cmd) return null;

  const cosmeticOnly = !abilitiesEnabled && !shapesEnabled;
  const tipsLines = t(`cmdInfo.${cmd.id}.tips` as TranslationKey)
    .split('\n')
    .filter((line) => line.trim().length > 0);

  return (
    <div
      className="cic-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t(`cmd.${cmd.id}.name` as TranslationKey)}
      onClick={onClose}
    >
      <div
        className="cic-modal-card is-commander-info"
        style={{ borderTopColor: cmd.accentColor }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cic-modal-head">
          <div className="cmd-info-hero">
            <CommanderPortrait commanderId={cmd.id} size="md" active={true} />
            <div>
              <div className="cmd-info-codename" style={{ color: cmd.accentColor }}>
                {cmd.codename}
              </div>
              <h2 className="cic-modal-title">{t(`cmd.${cmd.id}.name` as TranslationKey)}</h2>
              {abilitiesEnabled && (
                <div className="cmd-info-badges">
                  <span
                    className="tag-inline"
                    style={{ borderColor: cmd.accentColor, color: cmd.accentColor }}
                  >
                    {t('cmdInfo.costLabel')}: {cmd.abilities.map((a) => a.energyCost).join(' / ')}
                  </span>
                  <span className="tag-inline">
                    {t('cmdInfo.startEnergyLabel')}: {cmd.startingEnergy}
                  </span>
                  <span className="tag-inline">
                    {t('cmdInfo.maxEnergyLabel')}: {cmd.maxEnergy}
                  </span>
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            className="cic-modal-close-btn"
            onClick={() => {
              soundEngine.uiClick();
              onClose();
            }}
            aria-label={t('cmdInfo.close')}
          >
            ×
          </button>
        </div>

        <div className="cmd-info-body">
          {cosmeticOnly && (
            <section className="cmd-info-section">
              <div className="cmd-info-section-head">
                <span className="cmd-ability-pill">{t('commander.cosmeticOnlyHint')}</span>
              </div>
              <p className="cmd-info-text">{t('cmdInfo.cosmeticOnlyDesc')}</p>
            </section>
          )}

          {abilitiesEnabled && (
            <>
              {/* Passive Ability */}
              <section className="cmd-info-section">
                <div className="cmd-info-section-head">
                  <span className="cmd-ability-pill is-passive">{t('staging.passivePill')}</span>
                  <h3>
                    {t(`cmd.${cmd.id}.passiveName` as TranslationKey)} — {t('cmdInfo.passiveTitle')}
                  </h3>
                </div>
                <p className="cmd-info-text">
                  {t(`cmdInfo.${cmd.id}.passiveDetail` as TranslationKey)}
                </p>
              </section>

              {/* 3-Tier Active Abilities */}
              <section className="cmd-info-section">
                <div className="cmd-info-section-head">
                  <span
                    className="cmd-ability-pill is-active-ab"
                    style={{ borderColor: cmd.accentColor, color: cmd.accentColor }}
                  >
                    {t('staging.activePill')}
                  </span>
                  <h3>{t('cmdInfo.tiersTitle')}</h3>
                </div>

                <div className="cmd-info-tier-grid">
                  {cmd.abilities.map((ab) => {
                    const roman = ab.tier === 1 ? 'I' : ab.tier === 2 ? 'II' : 'III';
                    return (
                      <div
                        key={ab.id}
                        className={`cmd-info-tier-card is-t${ab.tier}`}
                        style={ab.tier === 3 ? { borderColor: cmd.accentColor } : undefined}
                      >
                        <div className="cmd-info-tier-head">
                          <div className="cmd-info-tier-title">
                            <span className={`cmd-info-tier-roman is-t${ab.tier}`}>{roman}</span>
                            <div>
                              <span className="cmd-info-tier-sublabel">
                                {t(`tier.${ab.tier}.label` as TranslationKey)}
                              </span>
                              <h4>{t(`ab.${ab.id}.name` as TranslationKey)}</h4>
                            </div>
                          </div>
                          <div className="cmd-info-tier-pills">
                            <span
                              className="tag-inline"
                              style={{ borderColor: cmd.accentColor, color: cmd.accentColor }}
                            >
                              {t('staging.energyBadge', { cost: ab.energyCost })}
                            </span>
                            <span className="tag-inline">
                              {t('staging.cooldownBadge', { turns: ab.cooldownTurns })}
                            </span>
                          </div>
                        </div>
                        <p className="cmd-info-text">
                          {t(`ab.${ab.id}.desc` as TranslationKey)}
                        </p>
                        <p className="cmd-info-tier-usage">
                          {t(`ab.${ab.id}.usage` as TranslationKey)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          )}

          {/* Special Ship Shapes with Visual Mini-Grid */}
          {shapesEnabled && (
            <section className="cmd-info-section">
              <div className="cmd-info-section-head">
                <span
                  className="cmd-ability-pill"
                  style={{ borderColor: cmd.accentColor, color: cmd.accentColor }}
                >
                  {t('staging.fleetPill')}
                </span>
                <h3>{t('cmdInfo.shapesTitle')}</h3>
              </div>
              <FleetShapePreview
                commanderId={cmd.id}
                accentColor={cmd.accentColor}
                variant="detailed"
              />
              <p className="cmd-info-text" style={{ marginTop: 10 }}>
                {t(`cmdInfo.${cmd.id}.shapesDetail` as TranslationKey)}
              </p>
            </section>
          )}

          {/* Tactical Tips (only relevant when abilities are active) */}
          {abilitiesEnabled && (
            <section className="cmd-info-section is-tips">
              <div className="cmd-info-subhead">{t('cmdInfo.tipsTitle')}</div>
              <div className="cmd-info-tips-list">
                {tipsLines.map((tip, idx) => (
                  <p key={idx} className="cmd-info-text">
                    {tip}
                  </p>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
