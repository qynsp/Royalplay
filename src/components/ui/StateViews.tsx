import { useState, type ReactNode } from 'react';
import { Globe, Loader2, Volume2, VolumeX, WifiOff } from 'lucide-react';
import { isSoundMuted, setSoundMuted } from '../../lib/sound';
import { useI18n } from '../../i18n/I18nContext';

export function LoadingPanel({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div
      className="panel flex min-h-[200px] flex-col items-center justify-center gap-3 p-6 text-center"
      role="status"
      aria-live="polite"
    >
      <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
      <p className="text-sm text-slate-300">{label ?? t('common.loading')}</p>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="panel-elevated flex flex-col items-center justify-center gap-2 px-5 py-8 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-400">
        {icon}
      </div>
      <p className="text-sm font-semibold text-white">{title}</p>
      <p className="max-w-xs text-xs leading-relaxed text-slate-400">{description}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ConnectionBanner({ connected, label }: { connected: boolean; label?: string }) {
  const { t } = useI18n();
  if (connected) return null;
  return (
    <div
      role="alert"
      className="flex items-center gap-2.5 rounded-xl border border-amber-400/35 bg-amber-500/12 px-3.5 py-2.5 text-xs font-medium text-amber-200"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
      <span>{label ?? t('common.connectionLost')}</span>
    </div>
  );
}

export function SoundToggleButton({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const [muted, setMuted] = useState(() => isSoundMuted());

  const toggle = () => {
    const next = !muted;
    setSoundMuted(next);
    setMuted(next);
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={muted}
      aria-label={muted ? t('common.unmuteSounds') : t('common.muteSounds')}
      title={muted ? t('common.unmuteSounds') : t('common.muteSounds')}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/10 bg-white/5 text-xs font-semibold text-slate-200 transition hover:bg-white/10 ${
        compact ? 'min-h-[44px] min-w-[44px] px-2.5' : 'min-h-[40px] px-3'
      }`}
    >
      {muted ? (
        <VolumeX className="h-4 w-4 text-slate-400" />
      ) : (
        <Volume2 className="h-4 w-4 text-amber-400" />
      )}
      {!compact && <span>{muted ? t('common.soundMuted') : t('common.soundOn')}</span>}
    </button>
  );
}

export function LanguageSwitchButton({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale, t } = useI18n();
  const nextLocale = locale === 'en' ? 'am' : 'en';

  return (
    <button
      type="button"
      onClick={() => setLocale(nextLocale)}
      aria-label={t('common.switchLanguage')}
      title={t('common.switchLanguage')}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-white/10 bg-white/5 text-xs font-semibold text-slate-200 transition hover:bg-white/10 ${
        compact ? 'min-h-[44px] px-2.5' : 'min-h-[40px] px-3'
      }`}
    >
      <Globe className="h-4 w-4 text-amber-400" />
      <span>{locale === 'en' ? 'አማ' : 'EN'}</span>
    </button>
  );
}
