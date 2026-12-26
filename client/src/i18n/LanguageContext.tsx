import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react';
import {
  detectInitialLocale,
  saveStoredLocale,
  translate,
  translateDynamic,
  translateError,
  translateShipName,
  type Locale,
  type TranslationKey,
  type TranslationParams
} from './index.js';

export interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: TranslationKey, params?: TranslationParams) => string;
  tDynamic: (key: string | undefined, params?: TranslationParams, fallback?: string) => string;
  tShip: (templateId: string | undefined, fallback: string) => string;
  tError: (err: {
    code?: string;
    message?: string;
    i18nKey?: string;
    i18nParams?: TranslationParams;
  }) => string;
}

const LanguageContext = createContext<I18nContextValue>({
  locale: 'en',
  setLocale: () => undefined,
  t: (key, params) => translate('en', key, params),
  tDynamic: (key, params, fallback) => translateDynamic('en', key, params, fallback),
  tShip: (templateId, fallback) => translateShipName('en', templateId, fallback),
  tError: (err) => translateError('en', err)
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => detectInitialLocale());

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    saveStoredLocale(next);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = translate(locale, 'app.pageTitle');
  }, [locale]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      t: (key, params) => translate(locale, key, params),
      tDynamic: (key, params, fallback) => translateDynamic(locale, key, params, fallback),
      tShip: (templateId, fallback) => translateShipName(locale, templateId, fallback),
      tError: (err) => translateError(locale, err)
    }),
    [locale, setLocale]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(LanguageContext);
}
