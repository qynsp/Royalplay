import { useCallback, useEffect, useState } from 'react';
import { History, RefreshCw } from 'lucide-react';
import { apiRequest, formatEtb, formatShortDate } from '../lib/api';
import { useI18n } from '../i18n/I18nContext';
import type { WalletTransactionItem } from '../types/royalplay';
import { EmptyState, LoadingPanel } from './ui/StateViews';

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
  const { t } = useI18n();
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [section, setSection] = useState<'ledger' | 'bingo' | 'keno' | 'ludo'>('ledger');
  const [gameFilter, setGameFilter] = useState<'all' | 'platform' | 'bingo' | 'keno' | 'ludo'>('all');

  const filterLabel = (gf: 'all' | 'platform' | 'bingo' | 'keno' | 'ludo'): string => {
    switch (gf) {
      case 'all':
        return t('history.filterAll');
      case 'platform':
        return t('history.filterPlatform');
      case 'bingo':
        return t('history.tabBingo');
      case 'keno':
        return t('history.tabKeno');
      case 'ludo':
        return t('history.tabLudo');
    }
  };

  const loadHistory = useCallback(
    async (isManual = false) => {
      if (isManual) setSyncing(true);
      try {
        const res = await apiRequest<HistoryResponse>('/api/history');
        setData(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : t('history.errLoad'), 'error');
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [onNotify, t]
  );

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  if (loading || !data) {
    return <LoadingPanel label={t('history.loading')} />;
  }

  const filteredLedger =
    gameFilter === 'all'
      ? data.ledger
      : data.ledger.filter((tx) => tx.gameCode === gameFilter);

  const sectionTabs: Array<{ id: 'ledger' | 'bingo' | 'keno' | 'ludo'; label: string }> = [
    { id: 'ledger', label: t('history.tabLedger') },
    { id: 'bingo', label: t('history.tabBingo') },
    { id: 'keno', label: t('history.tabKeno') },
    { id: 'ludo', label: t('history.tabLudo') },
  ];

  return (
    <div className="space-y-4">
      <div className="panel flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-2.5">
          <History className="h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <h2 className="text-lg font-bold text-white">{t('history.title')}</h2>
            <p className="text-xs text-slate-400">{t('history.subtitle')}</p>
          </div>
        </div>
        <button
          type="button"
          disabled={syncing}
          onClick={() => loadHistory(true)}
          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
          {t('common.refresh')}
        </button>
      </div>

      {/* Section Tabs */}
      <div className="grid grid-cols-4 gap-1.5 rounded-2xl border border-white/8 bg-[#0f1522] p-1.5">
        {sectionTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSection(tab.id)}
            className={`min-h-[42px] truncate rounded-xl px-1 text-xs font-bold transition ${
              section === tab.id ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {section === 'ledger' && (
        <div className="panel p-4">
          <div className="thin-scroll mb-3 flex gap-1.5 overflow-x-auto pb-1">
            {(['all', 'platform', 'bingo', 'keno', 'ludo'] as const).map((gf) => (
              <button
                key={gf}
                type="button"
                onClick={() => setGameFilter(gf)}
                className={`min-h-[38px] shrink-0 whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition ${
                  gameFilter === gf
                    ? 'bg-emerald-500 text-slate-950'
                    : 'border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {filterLabel(gf)}
              </button>
            ))}
          </div>

          {filteredLedger.length === 0 ? (
            <EmptyState
              icon={<History className="h-5 w-5" />}
              title={t('history.noTxTitle')}
              description={
                gameFilter === 'all'
                  ? t('history.noTxAll')
                  : t('history.noTxFilter', { game: filterLabel(gameFilter) })
              }
            />
          ) : (
            <div className="divide-y divide-white/6">
              {filteredLedger.map((tx) => (
                <div
                  key={tx.id}
                  className="flex flex-wrap items-start justify-between gap-2 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-white">
                      {tx.description}{' '}
                      <span className="font-medium capitalize text-amber-300/90">
                        · {tx.gameCode}
                      </span>
                    </p>
                    <p className="mt-0.5 font-mono-num text-[11px] text-slate-400">
                      {tx.reference} · {tx.balanceType} · {formatShortDate(tx.createdAt)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right font-mono-num">
                    <p
                      className={`text-sm font-bold ${
                        tx.direction === 'credit' ? 'text-emerald-400' : 'text-rose-300'
                      }`}
                    >
                      {tx.direction === 'credit' ? '+' : '-'}
                      {formatEtb(tx.amountCents)} {t('common.etb')}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {t('history.availRes', {
                        avail: formatEtb(tx.availableAfterCents),
                        res: formatEtb(tx.reservedAfterCents),
                      })}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {section === 'bingo' && (
        <div className="panel p-4">
          {data.bingo.length === 0 ? (
            <EmptyState
              icon={<History className="h-5 w-5" />}
              title={t('history.noBingoTitle')}
              description={t('history.noBingoDesc')}
            />
          ) : (
            <div className="divide-y divide-white/6">
              {data.bingo.map((b) => (
                <div
                  key={b.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"
                >
                  <div>
                    <p className="font-semibold text-white tabular-nums">
                      {t('history.bingoEntry', { id: b.gameId, num: b.cartelaNumber })}
                    </p>
                    <p className="mt-0.5 capitalize text-slate-400">
                      {b.gameStatus}
                      {b.winPattern ? ` · ${b.winPattern}` : ''} · {formatShortDate(b.purchasedAt)}
                    </p>
                  </div>
                  <div className="text-right font-mono-num">
                    <p className="text-slate-300">
                      {t('history.stakeAmount', { amount: formatEtb(b.stakeCents) })}
                    </p>
                    {b.isWinner && (
                      <p className="font-bold text-emerald-400">
                        {t('history.wonPlus', { amount: formatEtb(b.prizeCents) })}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {section === 'keno' && (
        <div className="panel p-4">
          {data.keno.length === 0 ? (
            <EmptyState
              icon={<History className="h-5 w-5" />}
              title={t('history.noKenoTitle')}
              description={t('history.noKenoDesc')}
            />
          ) : (
            <div className="divide-y divide-white/6">
              {data.keno.map((k) => (
                <div
                  key={k.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-white">
                      {k.roundCode} · {k.ticketCode}
                    </p>
                    <p className="mt-0.5 font-mono-num text-slate-400">
                      {t('history.picksHits', {
                        picks: k.selectedNumbers.join(', '),
                        hits: k.matchedCount,
                      })}{' '}
                      · {formatShortDate(k.createdAt)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right font-mono-num">
                    <p className="text-slate-300">
                      {formatEtb(k.stakeCents)} {t('common.etb')}
                    </p>
                    <p
                      className={`font-bold ${
                        k.status === 'WON'
                          ? 'text-emerald-400'
                          : k.status === 'LOST'
                          ? 'text-rose-300'
                          : 'text-amber-300'
                      }`}
                    >
                      {k.status === 'WON'
                        ? `+${formatEtb(k.winAmountCents)} ${t('common.etb')}`
                        : k.status}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {section === 'ludo' && (
        <div className="panel p-4">
          {data.ludo.length === 0 ? (
            <EmptyState
              icon={<History className="h-5 w-5" />}
              title={t('history.noLudoTitle')}
              description={t('history.noLudoDesc')}
            />
          ) : (
            <div className="divide-y divide-white/6">
              {data.ludo.map((l) => {
                const won = l.winnerUserId === userId;
                return (
                  <div
                    key={l.matchId}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-white">
                        {l.matchCode} · {l.maxPlayers}P {l.mode}{' '}
                        <span className="capitalize text-slate-400">({l.color})</span>
                      </p>
                      <p className="mt-0.5 capitalize text-slate-400">
                        {l.status} · {formatShortDate(l.createdAt)}
                      </p>
                    </div>
                    <div className="text-right font-mono-num">
                      <p className="text-slate-300">
                        {t('history.entryAmount', { amount: formatEtb(l.entryFeeCents) })}
                      </p>
                      <p className={`font-bold ${won ? 'text-emerald-400' : 'text-slate-400'}`}>
                        {won
                          ? t('history.wonPool', { amount: formatEtb(l.prizePoolCents) })
                          : t('history.poolOnly', { amount: formatEtb(l.prizePoolCents) })}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
