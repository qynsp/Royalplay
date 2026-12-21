import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Dices,
  HelpCircle,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, formatEtb, triggerHaptic } from '../../lib/api';
import { connectNamespace } from '../../lib/socket';
import { soundFx } from '../../lib/sound';
import { useI18n } from '../../i18n/I18nContext';
import type {
  KenoPayoutTier,
  KenoRoundData,
  KenoSettingsData,
  KenoTicketData,
  WalletData,
} from '../../types/royalplay';
import { ConnectionBanner, LoadingPanel, SoundToggleButton } from '../ui/StateViews';

interface KenoViewProps {
  wallet: WalletData;
  onWalletSync: (w: { availableCents: number; reservedCents: number }) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface KenoCurrentResponse {
  round: KenoRoundData | null;
  remainingSeconds: number;
  drawnSoFar: number[];
  settings: KenoSettingsData;
  payoutTiers: KenoPayoutTier[];
  myTickets: KenoTicketData[];
  recentRounds: KenoRoundData[];
}

export function KenoView({ wallet, onWalletSync, onNotify }: KenoViewProps) {
  const { t } = useI18n();
  const [data, setData] = useState<KenoCurrentResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [socketConnected, setSocketConnected] = useState(true);
  const [selected, setSelected] = useState<number[]>([]);
  const [stakeCents, setStakeCents] = useState<number>(1000);
  const [submitting, setSubmitting] = useState(false);
  const [showPayouts, setShowPayouts] = useState(false);
  const [payoutTabPicks, setPayoutTabPicks] = useState<number>(5);
  const [expandedRoundId, setExpandedRoundId] = useState<number | null>(null);
  const slipRef = useRef<HTMLDivElement | null>(null);

  const getPhaseLabel = (status: string | undefined): string => {
    switch (status) {
      case 'WAITING':
        return t('keno.phaseWaiting');
      case 'DRAWING':
        return t('keno.phaseDrawing');
      case 'RESULT':
        return t('keno.phaseResult');
      default:
        return t('keno.phasePaused');
    }
  };

  const loadCurrent = useCallback(
    async (isManual = false) => {
      if (isManual) setSyncing(true);
      try {
        const res = await apiRequest<KenoCurrentResponse>('/api/keno/current');
        setData(res);
        setStakeCents((prev) => {
          if (prev < res.settings.minStakeCents) return res.settings.minStakeCents;
          if (prev > res.settings.maxStakeCents) return res.settings.maxStakeCents;
          return prev;
        });
      } catch (err) {
        onNotify(err instanceof Error ? err.message : t('keno.errLoad'), 'error');
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [onNotify, t]
  );

  useEffect(() => {
    loadCurrent();
  }, [loadCurrent]);

  useEffect(() => {
    const sock = connectNamespace('/keno');
    if (!sock) return;

    sock.on('connect', () => setSocketConnected(true));
    sock.on('disconnect', () => setSocketConnected(false));

    sock.on('keno:state', (snap: { round: KenoRoundData | null; remainingSeconds: number; drawnSoFar: number[] }) => {
      setData((prev) =>
        prev
          ? {
              ...prev,
              round: snap.round,
              remainingSeconds: snap.remainingSeconds,
              drawnSoFar: snap.drawnSoFar,
            }
          : prev
      );
    });

    sock.on('round_started', (round: KenoRoundData) => {
      setData((prev) => (prev ? { ...prev, round, drawnSoFar: [], myTickets: [] } : prev));
      loadCurrent();
    });

    sock.on('timer_update', (p: { remainingSeconds: number }) => {
      setData((prev) => (prev ? { ...prev, remainingSeconds: p.remainingSeconds } : prev));
    });

    sock.on('draw_started', () => {
      setData((prev) =>
        prev && prev.round
          ? { ...prev, round: { ...prev.round, status: 'DRAWING' }, drawnSoFar: [] }
          : prev
      );
    });

    sock.on('number_drawn', (p: { number: number; drawnSoFar: number[] }) => {
      soundFx.ballDraw();
      setData((prev) => (prev ? { ...prev, drawnSoFar: p.drawnSoFar } : prev));
    });

    sock.on('round_finished', (p: { winnersCount: number; totalPayoutCents: number }) => {
      loadCurrent();
      if (p.totalPayoutCents > 0) {
        soundFx.win();
      }
    });

    return () => {
      sock.disconnect();
    };
  }, [loadCurrent]);

  useEffect(() => {
    const wonAny = data?.myTickets.some((tk) => tk.status === 'WON');
    if (wonAny && data?.round?.status === 'RESULT') {
      confetti({ particleCount: 75, spread: 65, origin: { y: 0.7 } });
    }
  }, [data?.myTickets, data?.round?.status]);

  useEffect(() => {
    if (!showPayouts) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowPayouts(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showPayouts]);

  const drawnSet = useMemo(() => new Set(data?.drawnSoFar ?? []), [data?.drawnSoFar]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const toggleNumber = (n: number) => {
    triggerHaptic('light');
    setSelected((prev) => {
      if (prev.includes(n)) return prev.filter((x) => x !== n);
      if (prev.length >= 10) {
        onNotify(t('keno.errMaxPicks'), 'info');
        return prev;
      }
      return [...prev, n].sort((a, b) => a - b);
    });
  };

  const quickPick = (count = 5) => {
    triggerHaptic('light');
    const pool = Array.from({ length: 80 }, (_, i) => i + 1);
    const picked: number[] = [];
    while (picked.length < count && pool.length > 0) {
      const idx = Math.floor(Math.random() * pool.length);
      picked.push(pool.splice(idx, 1)[0]);
    }
    setSelected(picked.sort((a, b) => a - b));
  };

  const handlePlaceBet = async () => {
    if (submitting) return;
    if (selected.length < 1 || selected.length > 10) {
      onNotify(t('keno.errPickRange'), 'error');
      return;
    }
    if (wallet.availableCents < stakeCents) {
      onNotify(t('keno.errLowBalance'), 'error');
      return;
    }
    setSubmitting(true);
    triggerHaptic('medium');
    try {
      const res = await apiRequest<{ ticket: KenoTicketData; wallet: WalletData }>('/api/keno/tickets', {
        method: 'POST',
        body: JSON.stringify({ selectedNumbers: selected, stakeCents }),
      });
      onWalletSync({ availableCents: res.wallet.availableCents, reservedCents: res.wallet.reservedCents });
      setData((prev) => (prev ? { ...prev, myTickets: [res.ticket, ...prev.myTickets] } : prev));
      soundFx.tokenMove();
      onNotify(t('keno.ticketPlaced', { code: res.ticket.ticketCode }), 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('keno.errPlace'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || !data) {
    return <LoadingPanel label={t('keno.connecting')} />;
  }

  const { round, settings, remainingSeconds, drawnSoFar, payoutTiers, myTickets, recentRounds } = data;
  const stakeOptions = [500, 1000, 2500, 5000, 10000].filter(
    (s) => s >= settings.minStakeCents && s <= settings.maxStakeCents
  );
  if (stakeOptions.length === 0) stakeOptions.push(settings.minStakeCents);

  const activePickCount = selected.length || 5;
  const activeTiers = payoutTiers
    .filter((tr) => tr.picks === activePickCount)
    .sort((a, b) => b.hits - a.hits);

  const modalPickCounts = Array.from(new Set(payoutTiers.map((tr) => tr.picks))).sort((a, b) => a - b);
  const modalTiers = payoutTiers
    .filter((tr) => tr.picks === payoutTabPicks)
    .sort((a, b) => b.hits - a.hits);

  const canBet = round?.status === 'WAITING' && remainingSeconds > 1 && !settings.maintenanceMode;
  const insufficientBalance = wallet.availableCents < stakeCents;
  const timerPct =
    round?.status === 'WAITING' && settings.roundDurationSeconds > 0
      ? Math.max(0, Math.min(100, (remainingSeconds / settings.roundDurationSeconds) * 100))
      : 0;
  const matchedSoFarCount = drawnSoFar.filter((b) => selectedSet.has(b)).length;

  return (
    <div className="space-y-3.5 sm:space-y-4">
      <ConnectionBanner connected={socketConnected} label={t('keno.connectionLost')} />

      {/* Round Status Header + Progress */}
      <div className="panel p-3.5 sm:p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold">
              <span className="font-mono-num text-amber-400">
                {round?.roundCode ?? t('keno.waiting')}
              </span>
              <span className="text-slate-600">·</span>
              <span
                className={
                  round?.status === 'WAITING'
                    ? 'text-emerald-400'
                    : round?.status === 'DRAWING'
                    ? 'text-amber-300'
                    : 'text-slate-300'
                }
              >
                {getPhaseLabel(round?.status)}
              </span>
            </div>
            <h2 className="mt-0.5 text-xl font-bold text-white">{t('keno.title')}</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {t('keno.subtitle', {
                secs: settings.roundDurationSeconds,
                min: formatEtb(settings.minStakeCents),
                max: formatEtb(settings.maxStakeCents),
              })}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {round?.status === 'WAITING' && (
              <div
                className={`flex items-center gap-2 rounded-2xl border-2 px-3.5 py-2 sm:px-4 sm:py-2.5 ${
                  remainingSeconds <= 5
                    ? 'animate-pulse border-rose-400 bg-rose-500/20 text-rose-200'
                    : 'border-amber-400/70 bg-amber-400/15 text-amber-200'
                }`}
                aria-live="polite"
              >
                <Clock className="h-5 w-5 shrink-0 sm:h-6 sm:w-6" />
                <span className="font-mono-num text-2xl font-extrabold leading-none tracking-tight text-white sm:text-3xl">
                  {remainingSeconds}s
                </span>
              </div>
            )}
            <SoundToggleButton compact />
            <button
              type="button"
              onClick={() => {
                setPayoutTabPicks(selected.length || 5);
                setShowPayouts(true);
              }}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
            >
              <HelpCircle className="h-4 w-4 text-amber-400" />
              <span>{t('keno.payouts')}</span>
            </button>
            <button
              type="button"
              disabled={syncing}
              onClick={() => loadCurrent(true)}
              aria-label={t('keno.refreshAria')}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-200 transition hover:bg-white/10 disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {round?.status === 'WAITING' && (
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full rounded-full transition-all duration-700 ${
                remainingSeconds <= 5 ? 'bg-rose-400' : 'bg-emerald-400'
              }`}
              style={{ width: `${timerPct}%` }}
            />
          </div>
        )}

        {settings.maintenanceMode && (
          <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            {t('keno.paused')}
          </div>
        )}
      </div>

      {/* Live 20-Ball Draw Strip */}
      {drawnSoFar.length > 0 && (
        <div className="panel p-3.5 sm:p-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-white tabular-nums">
              {t('keno.drawnBalls', { count: drawnSoFar.length })}
            </span>
            <span className="text-slate-400">
              {selected.length > 0
                ? t('keno.matchesSoFar', { count: matchedSoFarCount })
                : t('keno.selectHint')}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {drawnSoFar.map((ball, idx) => {
              const matched = selectedSet.has(ball);
              return (
                <span
                  key={`${ball}-${idx}`}
                  className={`animate-ball-pop inline-flex h-9 w-9 items-center justify-center rounded-full font-mono-num text-xs font-bold ${
                    matched
                      ? 'bg-emerald-500 text-slate-950 ring-2 ring-amber-300'
                      : 'border border-white/12 bg-[#1a2438] text-white'
                  }`}
                >
                  {ball}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* 1–80 Keno Grid + Bet Slip */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div className="panel p-3 sm:p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold text-white tabular-nums">
                {t('keno.selectedCount', { count: selected.length })}
              </span>
              {selected.length > 0 && (
                <button
                  type="button"
                  onClick={() => slipRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                  className="text-amber-400 underline underline-offset-2 lg:hidden"
                >
                  {t('keno.goToSlip')}
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => quickPick(5)}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
              >
                <Dices className="h-3.5 w-3.5 text-amber-400" />
                {t('keno.quick5')}
              </button>
              <button
                type="button"
                onClick={() => quickPick(8)}
                className="inline-flex min-h-[38px] items-center rounded-lg border border-white/10 bg-white/5 px-2.5 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
              >
                {t('keno.quick8')}
              </button>
              <button
                type="button"
                disabled={selected.length === 0}
                onClick={() => setSelected([])}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 text-xs font-semibold text-slate-300 transition hover:bg-white/10 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t('common.clear')}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-8 gap-1 sm:grid-cols-10 sm:gap-1.5">
            {Array.from({ length: 80 }, (_, idx) => idx + 1).map((n) => {
              const isPicked = selectedSet.has(n);
              const isDrawn = drawnSet.has(n);
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => toggleNumber(n)}
                  aria-pressed={isPicked}
                  aria-label={`${t('keno.ariaNumber', { num: n })}${
                    isPicked && isDrawn
                      ? t('keno.ariaHit')
                      : isPicked
                      ? t('keno.ariaSelected')
                      : isDrawn
                      ? t('keno.ariaDrawn')
                      : ''
                  }`}
                  className={`relative flex min-h-[42px] items-center justify-center rounded-lg font-mono-num text-xs font-bold transition sm:text-sm ${
                    isPicked && isDrawn
                      ? 'animate-match-flash bg-emerald-500 text-slate-950 ring-2 ring-amber-300'
                      : isPicked
                      ? 'bg-amber-400 text-slate-950'
                      : isDrawn
                      ? 'border border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                      : 'border border-white/8 bg-[#172034] text-slate-100 hover:border-amber-400/55 hover:bg-[#1d2842]'
                  }`}
                >
                  {n}
                  {isPicked && isDrawn && (
                    <Check className="absolute top-0.5 right-0.5 h-2.5 w-2.5 text-slate-950" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" /> {t('keno.legendSelected')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm border border-emerald-400/50 bg-emerald-500/15" />{' '}
              {t('keno.legendDrawn')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500 ring-1 ring-amber-300" />{' '}
              {t('keno.legendMatched')}
            </span>
          </div>
        </div>

        {/* Sticky Bet Slip */}
        <div ref={slipRef} className="panel space-y-4 p-4 lg:sticky lg:top-4">
          <div>
            <h3 className="text-sm font-bold text-white">{t('keno.betSlip')}</h3>
            <p className="mt-0.5 text-xs text-slate-400">{t('keno.betSlipDesc')}</p>
          </div>

          <div className="rounded-xl border border-white/8 bg-[#141c2d] p-3">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{t('keno.yourPicks', { count: selected.length })}</span>
              {selected.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelected([])}
                  className="font-medium text-rose-300 hover:text-rose-200"
                >
                  {t('common.clearAll')}
                </button>
              )}
            </div>
            {selected.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">{t('keno.noPicks')}</p>
            ) : (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {selected.map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => toggleNumber(num)}
                    title={t('keno.removeNumber')}
                    className="inline-flex h-7 items-center gap-1 rounded-lg bg-amber-400/15 px-2 font-mono-num text-xs font-bold text-amber-300 transition hover:bg-rose-500/20 hover:text-rose-200"
                  >
                    {num}
                    <X className="h-3 w-3 opacity-70" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="text-xs font-medium text-slate-400">{t('keno.stakeLabel')}</label>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {stakeOptions.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setStakeCents(amt)}
                  className={`min-h-[42px] rounded-xl font-mono-num text-xs font-bold transition ${
                    stakeCents === amt
                      ? 'bg-amber-400 text-slate-950'
                      : 'border border-white/10 bg-[#172034] text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {(amt / 100).toFixed(0)} {t('common.etb')}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5 rounded-xl border border-white/8 bg-[#141c2d] p-3 text-xs">
            <div className="flex items-center justify-between text-slate-400">
              <span>{t('keno.topMultiplier', { count: activePickCount })}</span>
              <span className="font-mono-num font-semibold text-amber-300">
                {activeTiers[0] ? `${activeTiers[0].multiplier}x` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span>{t('keno.maxPotentialWin')}</span>
              <span className="font-mono-num font-bold text-emerald-400">
                {activeTiers[0]
                  ? `${formatEtb(Math.round(stakeCents * activeTiers[0].multiplier))} ${t('common.etb')}`
                  : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-white/6 pt-1.5 text-slate-400">
              <span>{t('keno.availableBalance')}</span>
              <span className={`font-mono-num ${insufficientBalance ? 'text-rose-300' : 'text-slate-200'}`}>
                {formatEtb(wallet.availableCents)} {t('common.etb')}
              </span>
            </div>
          </div>

          {insufficientBalance && (
            <p className="text-xs text-rose-300">
              {t('keno.lowBalanceHint', { amount: formatEtb(stakeCents) })}
            </p>
          )}

          <button
            type="button"
            disabled={!canBet || submitting || selected.length === 0 || insufficientBalance}
            onClick={handlePlaceBet}
            className="min-h-[46px] w-full rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-45"
          >
            {submitting
              ? t('keno.placing')
              : !canBet
              ? round?.status === 'DRAWING'
                ? t('keno.drawingProgress')
                : t('keno.bettingClosed')
              : selected.length === 0
              ? t('keno.pickPrompt')
              : t('keno.placeBet', { amount: formatEtb(stakeCents) })}
          </button>
        </div>
      </div>

      {/* Current Round Tickets */}
      {myTickets.length > 0 && (
        <div className="panel p-3.5 sm:p-4">
          <h3 className="text-sm font-bold text-white">
            {t('keno.yourTickets', { count: myTickets.length })}
          </h3>
          <div className="mt-2.5 divide-y divide-white/6">
            {myTickets.map((tk) => (
              <div
                key={tk.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono-num font-semibold text-white">{tk.ticketCode}</span>
                  <span className="mx-2 text-slate-600">·</span>
                  <span className="font-mono-num text-slate-300">
                    {tk.selectedNumbersJson.join(', ')}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2 font-mono-num">
                  <span className="text-slate-400">
                    {formatEtb(tk.stakeCents)} {t('common.etb')}
                  </span>
                  <span className="text-slate-600">·</span>
                  <span
                    className={`font-bold ${
                      tk.status === 'WON'
                        ? 'text-emerald-400'
                        : tk.status === 'LOST'
                        ? 'text-rose-300'
                        : 'text-amber-300'
                    }`}
                  >
                    {tk.status === 'WON'
                      ? t('keno.ticketWon', { amount: formatEtb(tk.winAmountCents) })
                      : tk.status === 'LOST'
                      ? t('keno.ticketHits', { hits: tk.matchedCount })
                      : t('common.pending')}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Keno Draws */}
      <div className="panel p-3.5 sm:p-4">
        <h3 className="text-sm font-bold text-white">{t('keno.recentRounds')}</h3>
        {recentRounds.length === 0 ? (
          <p className="mt-2 text-xs text-slate-400">{t('keno.noRecentRounds')}</p>
        ) : (
          <div className="mt-2.5 divide-y divide-white/6">
            {recentRounds.slice(0, 6).map((r) => {
              const expanded = expandedRoundId === r.id;
              return (
                <div key={r.id} className="py-2.5">
                  <button
                    type="button"
                    onClick={() => setExpandedRoundId(expanded ? null : r.id)}
                    className="flex w-full items-center justify-between gap-2 text-left text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 font-mono-num font-semibold text-white">
                        {r.roundCode}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="truncate font-mono-num text-slate-300">
                        {r.drawnNumbersJson.length > 0
                          ? r.drawnNumbersJson.slice(0, 8).join(', ') +
                            (r.drawnNumbersJson.length > 8 ? '…' : '')
                          : t('common.inProgress')}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-slate-400">
                      <span>{getPhaseLabel(r.status)}</span>
                      {r.drawnNumbersJson.length > 0 &&
                        (expanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ))}
                    </div>
                  </button>
                  {expanded && r.drawnNumbersJson.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {r.drawnNumbersJson.map((num, idx) => (
                        <span
                          key={`${r.id}-${num}-${idx}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-[#172034] font-mono-num text-[11px] font-semibold text-slate-200"
                        >
                          {num}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Payout Modal */}
      {showPayouts && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
          onClick={() => setShowPayouts(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('keno.payoutTableTitle')}
            className="panel w-full max-w-md border-white/15 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">{t('keno.payoutTableTitle')}</h3>
              <button
                type="button"
                onClick={() => setShowPayouts(false)}
                aria-label={t('keno.closePayoutAria')}
                className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalPickCounts.length > 1 && (
              <div className="thin-scroll mt-3 flex gap-1.5 overflow-x-auto pb-1">
                {modalPickCounts.map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => setPayoutTabPicks(count)}
                    className={`min-h-[34px] shrink-0 whitespace-nowrap rounded-lg px-2.5 font-mono-num text-xs font-semibold transition ${
                      payoutTabPicks === count
                        ? 'bg-amber-400 text-slate-950'
                        : 'border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {t('keno.picksTab', { count })}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-3 divide-y divide-white/8">
              {modalTiers.map((tier) => (
                <div
                  key={`${tier.picks}-${tier.hits}`}
                  className="flex items-center justify-between py-2.5 text-sm"
                >
                  <span className="text-slate-300">{t('keno.hitsLabel', { hits: tier.hits })}</span>
                  <div className="flex items-center gap-3 font-mono-num">
                    <span className="text-xs text-slate-400">
                      {formatEtb(Math.round(stakeCents * tier.multiplier))} {t('common.etb')}
                    </span>
                    <span className="font-bold text-amber-300">{tier.multiplier}x</span>
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] text-slate-400">
              {t('keno.payoutFootnote', { amount: formatEtb(stakeCents) })}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
