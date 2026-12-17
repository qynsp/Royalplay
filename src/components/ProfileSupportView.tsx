import { useCallback, useEffect, useState } from 'react';
import { Copy, LifeBuoy, Send, ShieldCheck, User, Volume2, VolumeX } from 'lucide-react';
import { apiRequest, formatEtb, formatShortDate } from '../lib/api';
import { isSoundMuted, setSoundMuted } from '../lib/sound';
import type { PlayerUser, SupportTicketItem, WalletData } from '../types/royalplay';

interface ProfileSupportViewProps {
  mode: 'profile' | 'support';
  user: PlayerUser;
  wallet: WalletData;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function ProfileSupportView({ mode, user, wallet, onNotify }: ProfileSupportViewProps) {
  const [muted, setMuted] = useState(() => isSoundMuted());
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadTickets = useCallback(async () => {
    try {
      const res = await apiRequest<{ tickets: SupportTicketItem[] }>('/api/support/tickets');
      setTickets(res.tickets);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (mode === 'support') loadTickets();
  }, [loadTickets, mode]);

  const handleToggleSound = () => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
    onNotify(next ? 'Game sound muted' : 'Game sound enabled', 'info');
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiRequest<{ ticket: SupportTicketItem }>('/api/support/tickets', {
        method: 'POST',
        body: JSON.stringify({ subject: subject.trim(), message: message.trim() }),
      });
      setTickets((prev) => [res.ticket, ...prev]);
      setSubject('');
      setMessage('');
      onNotify('Support ticket submitted.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to submit ticket', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (mode === 'profile') {
    return (
      <div className="space-y-4">
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/35 bg-amber-400/15 text-amber-300">
                <User className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-white">
                  {user.firstName} {user.lastName ?? ''}
                </h2>
                <p className="text-xs text-slate-400">
                  {user.username ? `@${user.username} · ` : ''}Telegram ID{' '}
                  <span className="font-mono-num text-slate-200">{user.telegramId}</span>
                </p>
                <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-emerald-400">
                  <ShieldCheck className="h-3.5 w-3.5" /> Status: {user.status}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleToggleSound}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3.5 text-xs font-semibold text-white hover:bg-white/10"
            >
              {muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4 text-emerald-400" />}
              {muted ? 'Audio Muted' : 'Audio On'}
            </button>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#171e2e] px-4 py-3">
            <div>
              <p className="text-xs text-slate-400">Your Referral Code</p>
              <p className="font-mono-num text-base font-bold text-amber-300">{user.referralCode}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(user.referralCode);
                onNotify('Referral code copied', 'success');
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-amber-400 px-3 text-xs font-bold text-slate-950"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Code
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: 'Total Wagered', val: `${formatEtb(wallet.totalWageredCents)} ETB` },
            { label: 'Total Won', val: `${formatEtb(wallet.totalWonCents)} ETB` },
            { label: 'Total Deposited', val: `${formatEtb(wallet.totalDepositedCents)} ETB` },
            { label: 'Total Withdrawn', val: `${formatEtb(wallet.totalWithdrawnCents)} ETB` },
          ].map((item) => (
            <div key={item.label} className="rounded-xl border border-white/8 bg-[#121826] p-4">
              <p className="text-xs text-slate-400">{item.label}</p>
              <p className="mt-1 font-mono-num text-base font-bold text-white">{item.val}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/10 bg-[#121826] p-5">
        <div className="flex items-center gap-2">
          <LifeBuoy className="h-5 w-5 text-amber-400" />
          <div>
            <h2 className="text-lg font-bold text-white">Axum Games Support Desk</h2>
            <p className="text-xs text-slate-400">
              Send deposit inquiries, match disputes, or account questions directly to platform admins.
            </p>
          </div>
        </div>

        <form onSubmit={handleCreateTicket} className="mt-4 space-y-3">
          <div>
            <label className="text-xs font-medium text-slate-400">Subject</label>
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Telebirr deposit reference inquiry"
              className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-400">Message</label>
            <textarea
              required
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Describe your issue with round ID or transaction reference..."
              className="mt-1 w-full rounded-xl border border-white/15 bg-[#0e1422] p-3 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-400 px-5 text-xs font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {submitting ? 'Sending...' : 'Submit Ticket'}
          </button>
        </form>
      </div>

      <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
        <h3 className="text-sm font-bold text-white">Your Support Tickets</h3>
        <div className="mt-3 space-y-2.5">
          {tickets.length === 0 ? (
            <p className="text-xs text-slate-400">No support tickets yet.</p>
          ) : (
            tickets.map((t) => (
              <div
                key={t.id}
                className="rounded-xl border border-white/8 bg-[#171e2e] p-3.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white">{t.subject}</span>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                      t.status === 'replied'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : t.status === 'closed'
                        ? 'bg-white/10 text-slate-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {t.status}
                  </span>
                </div>
                <p className="mt-1 text-slate-300">{t.message}</p>
                <p className="mt-1 text-[11px] text-slate-500">{formatShortDate(t.createdAt)}</p>
                {t.adminReply && (
                  <div className="mt-2.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-2.5 text-emerald-200">
                    <span className="font-bold">Admin Reply:</span> {t.adminReply}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
