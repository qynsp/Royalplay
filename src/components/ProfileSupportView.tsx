import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Globe, LifeBuoy, Send, ShieldCheck, User, Volume2, VolumeX } from 'lucide-react';
import { apiRequest, formatEtb, formatShortDate } from '../lib/api';
import { isSoundMuted, setSoundMuted } from '../lib/sound';
import { useI18n } from '../i18n/I18nContext';
import type { Locale } from '../i18n/types';
import type { PlayerUser, SupportTicketItem, WalletData } from '../types/royalplay';
import { EmptyState, LoadingPanel } from './ui/StateViews';

interface ProfileSupportViewProps {
  mode: 'profile' | 'support';
  user: PlayerUser;
  wallet: WalletData;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function ProfileSupportView({ mode, user, wallet, onNotify }: ProfileSupportViewProps) {
  const { locale, setLocale, t } = useI18n();
  const [muted, setMuted] = useState(() => isSoundMuted());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadTickets = useCallback(async () => {
    setLoadingTickets(true);
    try {
      const res = await apiRequest<{ tickets: SupportTicketItem[] }>('/api/support/tickets');
      setTickets(res.tickets);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('support.errLoad'), 'error');
    } finally {
      setLoadingTickets(false);
    }
  }, [onNotify, t]);

  useEffect(() => {
    if (mode === 'support') loadTickets();
  }, [loadTickets, mode]);

  const copyField = (key: string, value: string, notice: string) => {
    navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    onNotify(notice, 'success');
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
  };

  const handleToggleSound = () => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
    onNotify(next ? t('profile.audioMutedNotice') : t('profile.audioOnNotice'), 'info');
  };

  const handleSelectLocale = (next: Locale) => {
    if (next === locale) return;
    setLocale(next);
    onNotify(
      next === 'am' ? 'ቋንቋ ወደ አማርኛ ተቀይሯል' : 'Language changed to English',
      'success'
    );
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<{ ticket: SupportTicketItem }>('/api/support/tickets', {
        method: 'POST',
        body: JSON.stringify({ subject: subject.trim(), message: message.trim() }),
      });
      setTickets((prev) => [res.ticket, ...prev]);
      setSubject('');
      setMessage('');
      onNotify(t('support.submitted'), 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('support.errSubmit'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const translateTicketStatus = (status: string): string => {
    switch (status) {
      case 'replied':
        return t('support.statusReplied');
      case 'closed':
        return t('support.statusClosed');
      default:
        return t('support.statusOpen');
    }
  };

  if (mode === 'profile') {
    return (
      <div className="space-y-4">
        <div className="panel p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-amber-400/35 bg-amber-400/12 text-amber-300">
                <User className="h-6 w-6" />
              </div>
              <div className="min-w-0">
                <h2 className="truncate text-lg font-bold text-white">
                  {user.firstName} {user.lastName ?? ''}
                </h2>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
                  {user.username && <span>@{user.username}</span>}
                  {user.username && <span>·</span>}
                  <button
                    type="button"
                    onClick={() => copyField('tg', user.telegramId, t('common.copied'))}
                    className="inline-flex items-center gap-1 hover:text-white"
                  >
                    <span>{t('profile.idLabel')}</span>
                    <span className="font-mono-num text-slate-200">{user.telegramId}</span>
                    {copiedKey === 'tg' ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3 opacity-60" />
                    )}
                  </button>
                </div>
                <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium capitalize text-emerald-400">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>{t('profile.accountStatus', { status: user.status })}</span>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleToggleSound}
              aria-pressed={muted}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3.5 text-xs font-semibold text-white transition hover:bg-white/10"
            >
              {muted ? (
                <VolumeX className="h-4 w-4 text-slate-400" />
              ) : (
                <Volume2 className="h-4 w-4 text-amber-400" />
              )}
              {muted ? t('profile.audioMuted') : t('profile.audioOn')}
            </button>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#141c2d] px-4 py-3">
            <div>
              <p className="text-xs text-slate-400">{t('profile.referralCode')}</p>
              <p className="font-mono-num text-base font-bold text-amber-300">{user.referralCode}</p>
            </div>
            <button
              type="button"
              onClick={() => copyField('ref', user.referralCode, t('profile.referralCopied'))}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 text-xs font-bold text-slate-950 transition hover:bg-amber-300"
            >
              {copiedKey === 'ref' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedKey === 'ref' ? t('common.copied') : t('profile.copyCode')}
            </button>
          </div>
        </div>

        {/* Language Setting Card */}
        <div className="panel p-4 sm:p-5">
          <div className="flex items-start gap-2.5">
            <Globe className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold text-white">{t('profile.languageSetting')}</h3>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                {t('profile.languageDesc')}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:max-w-sm">
                <button
                  type="button"
                  onClick={() => handleSelectLocale('en')}
                  aria-pressed={locale === 'en'}
                  className={`flex min-h-[46px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-bold transition ${
                    locale === 'en'
                      ? 'border-amber-400 bg-amber-400 text-slate-950'
                      : 'border-white/10 bg-[#141c2d] text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <span aria-hidden="true">🇬🇧</span>
                  <span>English</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectLocale('am')}
                  aria-pressed={locale === 'am'}
                  className={`flex min-h-[46px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-bold transition ${
                    locale === 'am'
                      ? 'border-amber-400 bg-amber-400 text-slate-950'
                      : 'border-white/10 bg-[#141c2d] text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <span aria-hidden="true">🇪🇹</span>
                  <span>አማርኛ</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            {
              label: t('profile.totalWagered'),
              val: `${formatEtb(wallet.totalWageredCents)} ${t('common.etb')}`,
            },
            {
              label: t('profile.totalWon'),
              val: `${formatEtb(wallet.totalWonCents)} ${t('common.etb')}`,
            },
            {
              label: t('profile.totalDeposited'),
              val: `${formatEtb(wallet.totalDepositedCents)} ${t('common.etb')}`,
            },
            {
              label: t('profile.totalWithdrawn'),
              val: `${formatEtb(wallet.totalWithdrawnCents)} ${t('common.etb')}`,
            },
          ].map((item) => (
            <div key={item.label} className="panel p-4">
              <p className="text-xs text-slate-400">{item.label}</p>
              <p className="mt-1 font-mono-num text-sm font-bold text-white sm:text-base">
                {item.val}
              </p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="panel p-4 sm:p-5">
        <div className="flex items-center gap-2.5">
          <LifeBuoy className="h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <h2 className="text-lg font-bold text-white">{t('support.title')}</h2>
            <p className="text-xs text-slate-400">{t('support.subtitle')}</p>
          </div>
        </div>

        <form onSubmit={handleCreateTicket} className="mt-4 space-y-3">
          <div>
            <label className="text-xs font-medium text-slate-400">{t('support.subject')}</label>
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={t('support.subjectPlaceholder')}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0c121e] px-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-400"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-400">{t('support.message')}</label>
            <textarea
              required
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={t('support.messagePlaceholder')}
              className="mt-1 w-full rounded-xl border border-white/15 bg-[#0c121e] p-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-400"
            />
          </div>
          <button
            type="submit"
            disabled={submitting || !subject.trim() || !message.trim()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-400 px-5 text-xs font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            {submitting ? t('support.sending') : t('support.submit')}
          </button>
        </form>
      </div>

      <div className="panel p-4">
        <h3 className="text-sm font-bold text-white">{t('support.yourTickets')}</h3>
        <div className="mt-3">
          {loadingTickets ? (
            <LoadingPanel label={t('support.loadingTickets')} />
          ) : tickets.length === 0 ? (
            <EmptyState
              icon={<LifeBuoy className="h-5 w-5" />}
              title={t('support.emptyTitle')}
              description={t('support.emptyDesc')}
            />
          ) : (
            <div className="divide-y divide-white/6">
              {tickets.map((ticket) => (
                <div key={ticket.id} className="py-3 text-xs first:pt-0 last:pb-0">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-bold text-white">{ticket.subject}</span>
                    <span
                      className={`shrink-0 font-bold ${
                        ticket.status === 'replied'
                          ? 'text-emerald-400'
                          : ticket.status === 'closed'
                          ? 'text-slate-400'
                          : 'text-amber-300'
                      }`}
                    >
                      {translateTicketStatus(ticket.status)}
                    </span>
                  </div>
                  <p className="mt-1 leading-relaxed text-slate-300">{ticket.message}</p>
                  <p className="mt-1 text-[11px] text-slate-500">{formatShortDate(ticket.createdAt)}</p>
                  {ticket.adminReply && (
                    <div className="mt-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 text-emerald-200">
                      <span className="font-bold">{t('support.adminReply')}</span> {ticket.adminReply}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
