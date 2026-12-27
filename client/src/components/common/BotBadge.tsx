import { useI18n } from '../../i18n/LanguageContext.js';

export interface BotBadgeProps {
  compact?: boolean;
}

export function BotBadge({ compact = false }: BotBadgeProps) {
  const { t } = useI18n();
  return (
    <span className={`bot-tag-badge ${compact ? 'is-compact' : ''}`}>
      {t('staging.botTag')}
    </span>
  );
}
