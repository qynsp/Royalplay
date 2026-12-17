import { useCallback, useEffect, useState } from 'react';
import { History, RefreshCw } from 'lucide-react';
import { apiRequest, formatEtb, formatShortDate } from '../lib/api';
import type { WalletTransactionItem } from '../types/royalplay';

interface HistoryResponse {
  ledger: WalletTransactionItem[];
  bingo: Array<{
    id: number;
    gameId: number;
    cartelaNumber: number;
    stakeCents: number;
    isWinner: boolean;
    prizeCents: number;
    purchasedAt: string;
    gameStatus: string;
    winPattern: string | null;
  }>;
  keno: Array<{
    id: number;
    ticketCode: string;
    roundId: number;
    selectedNumbers: number[];
    stakeCents: number;
    status: string;
    winAmountCents: number;
    matchedCount: number;
    createdAt: string;
    roundCode: string;
  }>;
  ludo: Array<{
    matchId: number;
    matchCode: string;
    mode: string;
    maxPlayers: number;
    entryFeeCents: number;
    prizePoolCents: number;
    status: string;
    winnerUserId: number | null;
    color: string;
    createdAt: string;
  }>;
}

export function HistoryView({
  userId,
  onNotify,
}: {
  userId: number;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}) {
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [section, setSection] = useState<'ledger' | 'bingo' | 'keno' | 'ludo'>('ledger');
  const [gameFilter, setGameFilter] = useState<'all' | 'platform' | 'bingo' | 'keno' | 'ludo'>('all');

  const loadHistory = useCallback(async () => {
    try {
      const res = await apiRequest<HistoryResponse>('/api/history');
      setData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load history', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  if (loading || !data) {
    return (
      <div className="rounded-2xl border border-white/10 bg-[#121826] p-8 text-center text-sm text-slate-400">
        Loading transaction & game history...
      </div>
    );
  }

  const filteredLedger =
    gameFilter === 'all'
      ? data.ledger
      : data.ledger.filter((tx) => tx.gameCode === gameFilter);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#121826] p-4">
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-amber-400" />
          <div>
            <h2 className="text-lg font-bold text-white">Unified History & Ledger</h2>
            <p className="text-xs text-slate-400">
              Immutable wallet transactions and cross-game match records
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadHistory}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-medium text-slate-200 hover:bg-white/10"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      {/* Section Tabs */}
      <div className="grid grid-cols-4 gap-2 rounded-2xl border border-white/10 bg-[#121826] p-1.5">
        {(['ledger', 'bingo', 'keno', 'ludo'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setSection(tab)}
            className={`min-h-[40px] rounded-xl text-xs font-bold capitalize transition ${
              section === tab ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {section === 'ledger' && (
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
          <div className="mb-3 flex flex-wrap gap-1.5">
            {(['all', 'platform', 'bingo', 'keno', 'ludo'] as const).map((gf) => (
              <button
                key={gf}
                type="button"
                onClick={() => setGameFilter(gf)}
                className={`min-h-[32px] rounded-lg px-2.5 text-xs font-semibold uppercase ${
                  gameFilter === gf
                    ? 'bg-emerald-500 text-slate-950'
                    : 'border border-white/10 bg-white/5 text-slate-300'
                }`}
              >
                {gf}
              </button>
            ))}
          </div>

          <div className="space-y-2">
            {filteredLedger.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-400">No ledger entries found.</p>
            ) : (
              filteredLedger.map((tx) => (
                <div
                  key={tx.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#171e2e] px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-white">{tx.description}</span>
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 uppercase">
                        {tx.gameCode}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono-num text-[11px] text-slate-400">
                      {tx.reference} · {tx.balanceType} · {formatShortDate(tx.createdAt)}
                    </p>
                  </div>
                  <div className="text-right font-mono-num">
                    <p
                      className={`text-sm font-bold ${
                        tx.direction === 'credit' ? 'text-emerald-400' : 'text-rose-300'
                      }`}
                    >
                      {tx.direction === 'credit' ? '+' : '-'}
                      {formatEtb(tx.amountCents)} ETB
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Avail {formatEtb(tx.availableAfterCents)} · Res {formatEtb(tx.reservedAfterCents)}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {section === 'bingo' && (
        <div className="space-y-2 rounded-2xl border border-white/10 bg-[#121826] p-4">
          {data.bingo.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-400">No Bingo tickets yet.</p>
          ) : (
            data.bingo.map((b) => (
              <div
                key={b.id}
                className="flex items-center justify-between rounded-xl border border-white/8 bg-[#171e2e] px-3.5 py-2.5 text-xs"
              >
                <div>
                  <p className="font-semibold text-white">
                    Round #{b.gameId} · Cartela #{b.cartelaNumber}
                  </p>
                  <p className="mt-0.5 text-slate-400">
                    {b.gameStatus} {b.winPattern ? `· ${b.winPattern}` : ''} ·{' '}
                    {formatShortDate(b.purchasedAt)}
                  </p>
                </div>
                <div className="text-right font-mono-num">
                  <p className="text-slate-300">Stake {formatEtb(b.stakeCents)}</p>
                  {b.isWinner && (
                    <p className="font-bold text-emerald-400">Won +{formatEtb(b.prizeCents)} ETB</p>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {section === 'keno' && (
        <div className="space-y-2 rounded-2xl border border-white/10 bg-[#121826] p-4">
          {data.keno.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-400">No Keno tickets yet.</p>
          ) : (
            data.keno.map((k) => (
              <div
                key={k.id}
                className="flex items-center justify-between rounded-xl border border-white/8 bg-[#171e2e] px-3.5 py-2.5 text-xs"
              >
                <div>
                  <p className="font-semibold text-white">
                    {k.roundCode} · {k.ticketCode}
                  </p>
                  <p className="mt-0.5 font-mono-num text-slate-400">
                    Picks [{k.selectedNumbers.join(', ')}] · {k.matchedCount} hits ·{' '}
                    {formatShortDate(k.createdAt)}
                  </p>
                </div>
                <div className="text-right font-mono-num">
                  <p className="text-slate-300">{formatEtb(k.stakeCents)} ETB</p>
                  <p
                    className={`font-bold ${
                      k.status === 'WON'
                        ? 'text-emerald-400'
                        : k.status === 'LOST'
                        ? 'text-rose-300'
                        : 'text-amber-300'
                    }`}
                  >
                    {k.status === 'WON' ? `+${formatEtb(k.winAmountCents)} ETB` : k.status}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {section === 'ludo' && (
        <div className="space-y-2 rounded-2xl border border-white/10 bg-[#121826] p-4">
          {data.ludo.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-400">No Ludo matches yet.</p>
          ) : (
            data.ludo.map((l) => {
              const won = l.winnerUserId === userId;
              return (
                <div
                  key={l.matchId}
                  className="flex items-center justify-between rounded-xl border border-white/8 bg-[#171e2e] px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-white">
                      {l.matchCode} · {l.maxPlayers}P {l.mode} ({l.color})
                    </p>
                    <p className="mt-0.5 text-slate-400">
                      Status: {l.status} · {formatShortDate(l.createdAt)}
                    </p>
                  </div>
                  <div className="text-right font-mono-num">
                    <p className="text-slate-300">Entry {formatEtb(l.entryFeeCents)}</p>
                    <p className={`font-bold ${won ? 'text-emerald-400' : 'text-slate-400'}`}>
                      {won ? `Winner · Pool ${formatEtb(l.prizePoolCents)}` : `Pool ${formatEtb(l.prizePoolCents)}`}
                    </p>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
