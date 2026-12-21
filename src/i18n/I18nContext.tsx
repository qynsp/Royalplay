import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { am } from './am';
import { en, type TranslationDict, type TranslationKey } from './en';
import type { Locale, TranslationVars } from './types';

const STORAGE_KEY = 'axum_games_lang';

const DICTS: Record<Locale, TranslationDict> = {
  en,
  am,
};

function readStoredLocale(): Locale | null {
  try {
    const val = window.localStorage.getItem(STORAGE_KEY);
    if (val === 'en' || val === 'am') return val;
    return null;
  } catch {
    return null;
  }
}

interface I18nContextValue {
  locale: Locale;
  hasChosenLanguage: boolean;
  setLocale: (next: Locale) => void;
  t: (key: TranslationKey, vars?: TranslationVars) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [storedLocale, setStoredLocale] = useState<Locale | null>(() => readStoredLocale());
  const locale: Locale = storedLocale ?? 'en';
  const hasChosenLanguage = storedLocale !== null;

  const setLocale = useCallback((next: Locale) => {
    setStoredLocale(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const t = useCallback(
    (key: TranslationKey, vars?: TranslationVars): string => {
      const template = DICTS[locale][key] ?? DICTS.en[key] ?? key;
      if (!vars) return template;
      return template.replace(/\{(\w+)\}/g, (_, k) =>
        Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : `{${k}}`
      );
    },
    [locale]
  );

  const value = useMemo(
    () => ({ locale, hasChosenLanguage, setLocale, t }),
    [locale, hasChosenLanguage, setLocale, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return ctx;
}
