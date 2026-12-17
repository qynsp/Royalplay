import { useCallback, useEffect, useMemo, useState } from 'react';
import confetti from 'canvas-confetti';
import { Clock, Dices, HelpCircle, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
import { apiRequest, formatEtb, triggerHaptic } from '../../lib/api';
import { connectNamespace } from '../../lib/socket';
import { soundFx } from '../../lib/sound';
import type {
  KenoPayoutTier,
  KenoRoundData,
  KenoSettingsData,
  KenoTicketData,
  WalletData,
} from '../../types/royalplay';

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
  const [data, setData] = useState<KenoCurrentResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<number[]>([]);
  const [stakeCents, setStakeCents] = useState<number>(1000);
  const [submitting, setSubmitting] = useState(false);
  const [showPayouts, setShowPayouts] = useState(false);

  const loadCurrent = useCallback(async () => {
    try {
      const res = await apiRequest<KenoCurrentResponse>('/api/keno/current');
      setData(res);
      setStakeCents((prev) => {
        if (prev < res.settings.minStakeCents) return res.settings.minStakeCents;
        if (prev > res.settings.maxStakeCents) return res.settings.maxStakeCents;
        return prev;
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load Keno round', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadCurrent();
  }, [loadCurrent]);

  useEffect(() => {
    const sock = connectNamespace('/keno');
    if (!sock) return;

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
    const wonAny = data?.myTickets.some((t) => t.status === 'WON');
    if (wonAny && data?.round?.status === 'RESULT') {
      confetti({ particleCount: 75, spread: 65, origin: { y: 0.7 } });
    }
  }, [data?.myTickets, data?.round?.status]);

  const drawnSet = useMemo(() => new Set(data?.drawnSoFar ?? []), [data?.drawnSoFar]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const toggleNumber = (n: number) => {
    triggerHaptic('light');
    setSelected((prev) => {
      if (prev.includes(n)) return prev.filter((x) => x !== n);
      if (prev.length >= 10) {
        onNotify('Maximum 10 picks per Keno ticket.', 'info');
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
    if (selected.length < 1 || selected.length > 10) {
      onNotify('Select 1 to 10 numbers first.', 'error');
      return;
    }
    if (wallet.availableCents < stakeCents) {
      onNotify('Insufficient available ETB balance.', 'error');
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
      onNotify(`Keno ticket ${res.ticket.ticketCode} placed`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to place Keno ticket', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading || !data) {
    return (
      <div className="rounded-2xl border border-white/8 bg-[#121826] p-8 text-center text-sm text-slate-400">
        Connecting to Axum Keno 20/80 draw engine...
      </div>
    );
  }

  const { round, settings, remainingSeconds, drawnSoFar, payoutTiers, myTickets, recentRounds } = data;
  const stakeOptions = [500, 1000, 2500, 5000, 10000].filter(
    (s) => s >= settings.minStakeCents && s <= settings.maxStakeCents
  );
  if (stakeOptions.length === 0) stakeOptions.push(settings.minStakeCents);

  const activePickCount = selected.length || 5;
  const activeTiers = payoutTiers
    .filter((t) => t.picks === activePickCount)
    .sort((a, b) => b.hits - a.hits);

  const canBet = round?.status === 'WAITING' && remainingSeconds > 1 && !settings.maintenanceMode;

  return (
    <div className="space-y-4">
      {/* Round Status Card */}
      <div className="rounded-2xl border border-white/10 bg-[#121826] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-amber-400">
              <span>{round?.roundCode ?? 'Waiting'}</span>
              <span>·</span>
              <span className="uppercase">{round?.status ?? 'PAUSED'}</span>
              {round?.status === 'WAITING' && (
                <>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 text-emerald-400 tabular-nums">
                    <Clock className="h-3.5 w-3.5" /> {remainingSeconds}s left
                  </span>
                </>
              )}
            </div>
            <h2 className="mt-1 text-xl font-bold text-white">Axum Keno 20/80</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Pick 1–10 numbers · 20 balls drawn every {settings.roundDurationSeconds}s · Stake{' '}
              {formatEtb(settings.minStakeCents)}–{formatEtb(settings.maxStakeCents)} ETB
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowPayouts(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              <HelpCircle className="h-3.5 w-3.5 text-amber-400" />
              Payouts
            </button>
            <button
              type="button"
              onClick={loadCurrent}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {settings.maintenanceMode && (
          <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            Keno is currently paused for maintenance.
          </div>
        )}
      </div>

      {/* Live 20-Ball Draw Strip */}
      {drawnSoFar.length > 0 && (
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
          <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
            <span>Drawn Balls ({drawnSoFar.length}/20)</span>
            <span className="text-emerald-400">Gold ring = matched pick</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {drawnSoFar.map((ball, idx) => {
              const matched = selectedSet.has(ball);
              return (
                <span
                  key={`${ball}-${idx}`}
                  className={`inline-flex h-9 w-9 items-center justify-center rounded-full font-mono-num text-xs font-bold animate-ball-pop ${
                    matched
                      ? 'bg-emerald-500 text-slate-950 ring-2 ring-amber-400'
                      : 'border border-white/15 bg-[#1b2436] text-white'
                  }`}
                >
                  {ball}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* 1–80 Keno Grid + Ticket Slip */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-4 lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-300 tabular-nums">
              Selected: {selected.length} / 10
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => quickPick(5)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 text-xs font-medium text-slate-200 hover:bg-white/10"
              >
                <Dices className="h-3.5 w-3.5 text-amber-400" />
                Quick 5
              </button>
              <button
                type="button"
                onClick={() => quickPick(8)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 text-xs font-medium text-slate-200 hover:bg-white/10"
              >
                Quick 8
              </button>
              <button
                type="button"
                onClick={() => setSelected([])}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 text-xs font-medium text-slate-300 hover:bg-white/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>
          </div>

          <div className="grid grid-cols-8 gap-1.5 sm:grid-cols-10">
            {Array.from({ length: 80 }, (_, idx) => idx + 1).map((n) => {
              const isPicked = selectedSet.has(n);
              const isDrawn = drawnSet.has(n);
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => toggleNumber(n)}
                  className={`min-h-[40px] rounded-lg font-mono-num text-xs font-bold transition ${
                    isPicked && isDrawn
                      ? 'bg-emerald-500 text-slate-950 ring-2 ring-amber-300'
                      : isPicked
                      ? 'bg-amber-400 text-slate-950'
                      : isDrawn
                      ? 'border border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                      : 'border border-white/10 bg-[#182032] text-slate-200 hover:border-amber-400/50'
                  }`}
                >
                  {n}
                </button>
              );
            })}
          </div>
        </div>

        {/* Bet Slip */}
        <div className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#121826] p-4">
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Place Keno Ticket</h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Choose stake and confirm before draw starts.
              </p>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-400">Stake (ETB)</label>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {stakeOptions.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setStakeCents(amt)}
                    className={`min-h-[40px] rounded-xl font-mono-num text-xs font-bold transition ${
                      stakeCents === amt
                        ? 'bg-amber-400 text-slate-950'
                        : 'border border-white/10 bg-[#182032] text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    {(amt / 100).toFixed(0)} ETB
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-white/8 bg-[#171e2e] p-3 text-xs">
              <div className="flex items-center justify-between text-slate-400">
                <span>Picks</span>
                <span className="font-mono-num text-white">{selected.length} numbers</span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-slate-400">
                <span>Top Multiplier</span>
                <span className="font-mono-num text-amber-300">
                  {activeTiers[0] ? `${activeTiers[0].multiplier}x` : '—'}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-slate-400">
                <span>Max Win</span>
                <span className="font-mono-num font-semibold text-emerald-400">
                  {activeTiers[0]
                    ? `${formatEtb(Math.round(stakeCents * activeTiers[0].multiplier))} ETB`
                    : '—'}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={!canBet || submitting || selected.length === 0}
            onClick={handlePlaceBet}
            className="mt-4 min-h-[46px] w-full rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {submitting
              ? 'Placing Ticket...'
              : canBet
              ? `Place Bet · ${formatEtb(stakeCents)} ETB`
              : 'Sales Closed (Drawing)'}
          </button>
        </div>
      </div>

      {/* Current Round Tickets */}
      {myTickets.length > 0 && (
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
          <h3 className="text-sm font-semibold text-white">Your Tickets This Round</h3>
          <div className="mt-3 space-y-2">
            {myTickets.map((t) => (
              <div
                key={t.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2.5 text-xs"
              >
                <div>
                  <span className="font-mono-num font-semibold text-white">{t.ticketCode}</span>
                  <span className="mx-2 text-slate-500">·</span>
                  <span className="font-mono-num text-slate-300">
                    [{t.selectedNumbersJson.join(', ')}]
                  </span>
                </div>
                <div className="flex items-center gap-3 font-mono-num">
                  <span className="text-slate-400">{formatEtb(t.stakeCents)} ETB</span>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                      t.status === 'WON'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : t.status === 'LOST'
                        ? 'bg-rose-500/15 text-rose-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {t.status === 'WON'
                      ? `WON +${formatEtb(t.winAmountCents)}`
                      : t.status === 'LOST'
                      ? `${t.matchedCount} hits`
                      : 'PENDING'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Keno Draws */}
      <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Sparkles className="h-4 w-4 text-amber-400" />
          <span>Recent Keno Rounds</span>
        </div>
        <div className="mt-3 space-y-2">
          {recentRounds.slice(0, 5).map((r) => (
            <div
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2 text-xs"
            >
              <span className="font-mono-num font-semibold text-white">{r.roundCode}</span>
              <span className="font-mono-num text-slate-300">
                {r.drawnNumbersJson.length > 0 ? r.drawnNumbersJson.slice(0, 10).join(', ') + '...' : 'In progress'}
              </span>
              <span className="text-slate-400 uppercase">{r.status}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Payout Modal */}
      {showPayouts && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#121826] p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Keno Payouts ({activePickCount} Picks)
              </h3>
              <button
                type="button"
                onClick={() => setShowPayouts(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 divide-y divide-white/8">
              {activeTiers.map((tier) => (
                <div
                  key={`${tier.picks}-${tier.hits}`}
                  className="flex items-center justify-between py-2 text-sm"
                >
                  <span className="text-slate-300">{tier.hits} Hits</span>
                  <span className="font-mono-num font-bold text-amber-300">
                    {tier.multiplier}x
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
