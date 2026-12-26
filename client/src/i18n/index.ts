import type { I18nParams } from '@schiffe/shared';
import { de, type TranslationKey } from './de.js';
import { en } from './en.js';

export type Locale = 'de' | 'en';
export type { TranslationKey };
export type TranslationParams = I18nParams;

export const LANGUAGE_STORAGE_KEY = 'tnw_language';

const DICTIONARIES: Record<Locale, Record<TranslationKey, string>> = { de, en };

export function detectInitialLocale(): Locale {
  try {
    const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (stored === 'de' || stored === 'en') {
      return stored;
    }
  } catch {
    // Ignore storage errors
  }

  try {
    const navLang = (
      navigator.language ||
      (Array.isArray(navigator.languages) ? navigator.languages[0] : '') ||
      'en'
    ).toLowerCase();
    return navLang.startsWith('de') ? 'de' : 'en';
  } catch {
    return 'en';
  }
}

export function saveStoredLocale(locale: Locale): void {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage errors
  }
}

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const val = params[key];
    return val !== undefined ? String(val) : match;
  });
}

export function translate(
  locale: Locale,
  key: TranslationKey,
  params?: TranslationParams
): string {
  const dict = DICTIONARIES[locale] ?? DICTIONARIES.en;
  const raw = dict[key] ?? DICTIONARIES.en[key] ?? key;
  return interpolate(raw, params);
}

/**
 * Translates a dynamic server/shared key if known, otherwise falls back to `fallback`.
 * Automatically resolves `params.ship` template IDs into localized ship names when applicable.
 */
export function translateDynamic(
  locale: Locale,
  key: string | undefined,
  params?: TranslationParams,
  fallback?: string
): string {
  const dict = DICTIONARIES[locale] ?? DICTIONARIES.en;
  if (key && key in dict) {
    let resolvedParams = params;
    if (params && typeof params.ship === 'string') {
      const shipKey = `ship.${params.ship}`;
      if (shipKey in dict) {
        resolvedParams = {
          ...params,
          ship: dict[shipKey as TranslationKey]
        };
      }
    }
    return interpolate(dict[key as TranslationKey], resolvedParams);
  }
  return fallback ?? key ?? '';
}

export function translateShipName(
  locale: Locale,
  templateId: string | undefined,
  fallback: string
): string {
  if (!templateId) return fallback;
  const key = `ship.${templateId}`;
  const dict = DICTIONARIES[locale] ?? DICTIONARIES.en;
  return key in dict ? dict[key as TranslationKey] : fallback;
}

export function translateError(
  locale: Locale,
  err: { code?: string; message?: string; i18nKey?: string; i18nParams?: TranslationParams }
): string {
  if (err.i18nKey) {
    return translateDynamic(locale, err.i18nKey, err.i18nParams, err.message);
  }
  if (err.code) {
    const codeKey = `error.${err.code}`;
    const dict = DICTIONARIES[locale] ?? DICTIONARIES.en;
    if (codeKey in dict) {
      return interpolate(dict[codeKey as TranslationKey], err.i18nParams);
    }
  }
  return err.message ?? translate(locale, 'error.INTERNAL_ERROR');
}
