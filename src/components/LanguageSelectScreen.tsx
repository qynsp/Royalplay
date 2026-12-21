import { ArrowRight, Crown } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type { Locale } from '../i18n/types';

export function LanguageSelectScreen({ onSelect }: { onSelect: (locale: Locale) => void }) {
  const { t } = useI18n();

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#080b12] px-4 py-8 text-slate-100">
      <div className="panel w-full max-w-md border-white/12 bg-gradient-to-b from-[#131b2c] to-[#0d1320] p-6 shadow-2xl sm:p-8">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/35 bg-amber-400/12">
            <Crown className="h-7 w-7 text-amber-400" />
          </div>
          <p className="mt-3 text-xs font-semibold tracking-wide text-amber-300">Axum Games</p>

          <h1 className="mt-3 text-2xl font-extrabold text-white">
            {t('langSelect.titleEn')}
          </h1>
          <p className="mt-1 text-xl font-bold text-amber-200/95">
            {t('langSelect.titleAm')}
          </p>
          <p className="mt-3 text-xs leading-relaxed text-slate-400">
            {t('langSelect.subtitle')}
            <br />
            {t('langSelect.subtitleAm')}
          </p>
        </div>

        <div className="mt-6 space-y-3">
          <button
            type="button"
            onClick={() => onSelect('en')}
            className="group flex min-h-[68px] w-full items-center justify-between gap-3 rounded-2xl border border-white/12 bg-[#172034] px-4 py-3 text-left transition hover:border-amber-400/70 hover:bg-amber-400/12"
          >
            <div className="flex items-center gap-3.5">
              <span className="text-3xl leading-none" aria-hidden="true">
                🇬🇧
              </span>
              <div>
                <p className="text-base font-bold text-white">English</p>
                <p className="text-xs text-slate-400">{t('langSelect.enHint')}</p>
              </div>
            </div>
            <ArrowRight className="h-5 w-5 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-amber-300" />
          </button>

          <button
            type="button"
            onClick={() => onSelect('am')}
            className="group flex min-h-[68px] w-full items-center justify-between gap-3 rounded-2xl border border-white/12 bg-[#172034] px-4 py-3 text-left transition hover:border-amber-400/70 hover:bg-amber-400/12"
          >
            <div className="flex items-center gap-3.5">
              <span className="text-3xl leading-none" aria-hidden="true">
                🇪🇹
              </span>
              <div>
                <p className="text-base font-bold text-white">አማርኛ (Amharic)</p>
                <p className="text-xs text-slate-400">{t('langSelect.amHint')}</p>
              </div>
            </div>
            <ArrowRight className="h-5 w-5 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-amber-300" />
          </button>
        </div>
      </div>
    </div>
  );
}
