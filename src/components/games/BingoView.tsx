import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import {
  Award,
  Check,
  CheckCircle2,
  Clock,
  Grid3X3,
  History,
  LayoutGrid,
  RefreshCw,
  Trophy,
  Users,
} from 'lucide-react';
import { apiRequest, formatEtb, triggerHaptic } from '../../lib/api';
import { connectNamespace } from '../../lib/socket';
import { soundFx } from '../../lib/sound';
import { useI18n } from '../../i18n/I18nContext';
import type { BingoGameData, BingoSettingsData, BingoTicketData, WalletData } from '../../types/royalplay';
import { ConnectionBanner, EmptyState, LoadingPanel, SoundToggleButton } from '../ui/StateViews';

interface BingoViewProps {
  userId: number;
  wallet: WalletData;
  onWalletSync: (w: { availableCents: number; reservedCents: number }) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface BingoCurrentResponse {
  game: BingoGameData;
  settings: BingoSettingsData;
  myTickets: BingoTicketData[];
  takenCartelas: number[];
  totalCartelas: number;
  recentGames: Array<{
    id: number;
    status: string;
    prizePoolCents: number;
    playerCount: number;
    winPattern: string | null;
    drawnNumbersJson: number[];
  }>;
}

type BingoSectionTab = 'play' | 'board' | 'pick';

const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'] as const;

const COLUMN_RANGES: Array<{ letter: (typeof BINGO_LETTERS)[number]; start: number; end: number }> = [
  { letter: 'B', start: 1, end: 15 },
  { letter: 'I', start: 16, end: 30 },
  { letter: 'N', start: 31, end: 45 },
  { letter: 'G', start: 46, end: 60 },
  { letter: 'O', start: 61, end: 75 },
];

function getLetterForNumber(n: number): (typeof BINGO_LETTERS)[number] {
  if (n <= 15) return 'B';
  if (n <= 30) return 'I';
  if (n <= 45) return 'N';
  if (n <= 60) return 'G';
  return 'O';
}

function getCardProgress(card: number[][], drawnSet: Set<number>): { hits: number; bestLineRemaining: number } {
  let hits = 0;
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      if (r === 2 && c === 2) continue;
      if (card[r]?.[c] > 0 && drawnSet.has(card[r][c])) hits++;
    }
  }

  let bestLineRemaining = 5;
  const isMarked = (r: number, c: number) => (r === 2 && c === 2) || drawnSet.has(card[r]?.[c] ?? -1);

  for (let r = 0; r < 5; r++) {
    let rem = 0;
    for (let c = 0; c < 5; c++) if (!isMarked(r, c)) rem++;
    if (rem < bestLineRemaining) bestLineRemaining = rem;
  }
  for (let c = 0; c < 5; c++) {
    let rem = 0;
    for (let r = 0; r < 5; r++) if (!isMarked(r, c)) rem++;
    if (rem < bestLineRemaining) bestLineRemaining = rem;
  }
  let d1 = 0;
  let d2 = 0;
  for (let i = 0; i < 5; i++) {
    if (!isMarked(i, i)) d1++;
    if (!isMarked(i, 4 - i)) d2++;
  }
  bestLineRemaining = Math.min(bestLineRemaining, d1, d2);
  return { hits, bestLineRemaining };
}

export function BingoView({ userId, wallet, onWalletSync, onNotify }: BingoViewProps) {
  const { t } = useI18n();
  const [data, setData] = useState<BingoCurrentResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [socketConnected, setSocketConnected] = useState(true);
  const [buyingCartela, setBuyingCartela] = useState<number | null>(null);
  const [claimingTicketId, setClaimingTicketId] = useState<number | null>(null);
  const [rangePage, setRangePage] = useState<number>(0);
  const [manualMarks, setManualMarks] = useState<Record<string, boolean>>({});
  const [mobileTab, setMobileTab] = useState<BingoSectionTab>('pick');
  const [autoSwitchedGameId, setAutoSwitchedGameId] = useState<number | null>(null);
  const [winnerBanner, setWinnerBanner] = useState<{ username: string; prizeCents: number; pattern: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const prevStatusRef = useRef<string | null>(null);

  const formatStatusLabel = (status: string): string => {
    switch (status) {
      case 'waiting':
        return t('bingo.statusWaiting');
      case 'starting':
        return t('bingo.statusStarting');
      case 'active':
        return t('bingo.statusActive');
      case 'finished':
        return t('bingo.statusFinished');
      case 'cancelled':
        return t('bingo.statusCancelled');
      default:
        return status;
    }
  };

  const loadCurrent = useCallback(
    async (isManual = false) => {
      if (isManual) setSyncing(true);
      try {
        const res = await apiRequest<BingoCurrentResponse>('/api/bingo/current');
        setData(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : t('bingo.errLoad'), 'error');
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
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const sock = connectNamespace('/bingo');
    if (!sock) return;

    sock.on('connect', () => setSocketConnected(true));
    sock.on('disconnect', () => setSocketConnected(false));

    sock.on('gameUpdate', ({ game }: { game: BingoGameData }) => {
      setData((prev) => (prev ? { ...prev, game } : prev));
    });

    sock.on('newGame', () => {
      setWinnerBanner(null);
      setManualMarks({});
      setAutoSwitchedGameId(null);
      loadCurrent();
    });

    sock.on('gameStarting', ({ game }: { game: BingoGameData }) => {
      setData((prev) => (prev ? { ...prev, game } : prev));
    });

    sock.on('gameStarted', ({ game }: { game: BingoGameData }) => {
      setData((prev) => (prev ? { ...prev, game } : prev));
      soundFx.ballDraw();
    });

    sock.on('numberDrawn', ({ game }: { number: number; game: BingoGameData }) => {
      setData((prev) => (prev ? { ...prev, game } : prev));
      soundFx.ballDraw();
    });

    sock.on(
      'bingoWinner',
      ({
        winner,
        game,
      }: {
        winner: { userId: number; username: string; prizeCents: number; pattern: string };
        game: BingoGameData;
      }) => {
        setData((prev) => (prev ? { ...prev, game } : prev));
        setWinnerBanner({
          username: winner.username,
          prizeCents: winner.prizeCents,
          pattern: winner.pattern,
        });
        soundFx.win();
        if (winner.userId === userId) {
          confetti({ particleCount: 90, spread: 70, origin: { y: 0.65 } });
        }
        setTimeout(() => loadCurrent(), 1500);
      }
    );

    sock.on('gameCancelled', ({ reason }: { reason: string }) => {
      onNotify(t('bingo.cancelledNotice', { reason }), 'info');
      loadCurrent();
    });

    return () => {
      sock.disconnect();
    };
  }, [loadCurrent, onNotify, t, userId]);

  const game = data?.game;

  useEffect(() => {
    if (!data || !game) return;
    const prevStatus = prevStatusRef.current;
    prevStatusRef.current = game.status;

    if (autoSwitchedGameId !== game.id) {
      if (data.myTickets.length > 0 || game.status === 'active') {
        setMobileTab('play');
      } else {
        setMobileTab('pick');
      }
      setAutoSwitchedGameId(game.id);
    } else if (prevStatus !== 'active' && game.status === 'active') {
      setMobileTab('play');
    }
  }, [autoSwitchedGameId, data, game]);

  const drawnSet = useMemo(() => new Set(game?.drawnNumbers ?? []), [game?.drawnNumbers]);
  const takenSet = useMemo(() => new Set(data?.takenCartelas ?? []), [data?.takenCartelas]);
  const myCartelaSet = useMemo(
    () => new Set((data?.myTickets ?? []).map((tk) => tk.cartelaNumber)),
    [data?.myTickets]
  );

  const countdownSecs = useMemo(() => {
    if (!game?.startingAt || game.status !== 'starting') return null;
    const diff = Math.ceil((new Date(game.startingAt).getTime() - nowMs) / 1000);
    return Math.max(0, diff);
  }, [game?.startingAt, game?.status, nowMs]);

  const handleBuyCartela = async (cartelaNumber: number) => {
    if (!game || buyingCartela !== null) return;
    if (data && data.myTickets.length >= 2) {
      onNotify(t('bingo.errMaxCartelas'), 'error');
      return;
    }
    if (wallet.availableCents < game.ticketPriceCents) {
      onNotify(t('bingo.errLowBalance'), 'error');
      return;
    }
    setBuyingCartela(cartelaNumber);
    triggerHaptic('light');
    try {
      const res = await apiRequest<{ ticket: BingoTicketData; game: BingoGameData; wallet: WalletData }>(
        `/api/bingo/games/${game.id}/tickets`,
        {
          method: 'POST',
          body: JSON.stringify({ cartelaNumber }),
        }
      );
      onWalletSync({ availableCents: res.wallet.availableCents, reservedCents: res.wallet.reservedCents });
      setData((prev) =>
        prev
          ? {
              ...prev,
              game: res.game,
              myTickets: [...prev.myTickets, res.ticket],
              takenCartelas: [...prev.takenCartelas, cartelaNumber],
            }
          : prev
      );
      soundFx.tokenMove();
      onNotify(t('bingo.cartelaReserved', { num: cartelaNumber }), 'success');
      if (data && data.myTickets.length >= 1) {
        setMobileTab('play');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('bingo.errPurchase'), 'error');
    } finally {
      setBuyingCartela(null);
    }
  };

  const handleClaimBingo = async (ticketId: number) => {
    if (!game || claimingTicketId !== null) return;
    setClaimingTicketId(ticketId);
    triggerHaptic('medium');
    try {
      const res = await apiRequest<{
        ok: boolean;
        valid: boolean;
        pattern: string | null;
        prizeCents: number;
        message?: string;
      }>(`/api/bingo/games/${game.id}/claim`, {
        method: 'POST',
        body: JSON.stringify({ ticketId }),
      });
      if (!res.valid) {
        triggerHaptic('error');
        onNotify(res.message || t('bingo.errNotCompleted'), 'error');
      } else {
        triggerHaptic('success');
        soundFx.win();
        confetti({ particleCount: 100, spread: 75, origin: { y: 0.6 } });
        onNotify(
          t('bingo.wonNotice', {
            amount: formatEtb(res.prizeCents),
            pattern: res.pattern ?? '',
          }),
          'success'
        );
        loadCurrent();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('bingo.errClaim'), 'error');
    } finally {
      setClaimingTicketId(null);
    }
  };

  if (loading || !data || !game) {
    return <LoadingPanel label={t('bingo.connecting')} />;
  }

  const lastDrawn = game.drawnNumbers[game.drawnNumbers.length - 1] ?? null;
  const recentDrawnDesc = game.drawnNumbers.slice(-8).reverse();
  const pageStart = rangePage * 100 + 1;
  const cartelaSlice = Array.from({ length: 100 }, (_, i) => pageStart + i);
  const canBuy = (game.status === 'waiting' || game.status === 'starting') && !data.settings.paused;
  const drawActiveOrStarted = game.status === 'active' || game.drawnNumbers.length > 0;
  const drawPct = Math.min(100, (game.drawnNumbers.length / 75) * 100);

  const renderMasterBoard = () => (
    <div className="panel p-3 sm:p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            key={lastDrawn ?? 'none'}
            className={`flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-2xl border-2 ${
              lastDrawn !== null
                ? 'animate-ball-pop border-amber-400 bg-amber-400/20'
                : 'border-white/10 bg-white/5'
            }`}
          >
            <span className="text-[11px] font-bold tracking-wider text-amber-300">
              {lastDrawn !== null ? getLetterForNumber(lastDrawn) : '—'}
            </span>
            <span className="font-mono-num text-2xl font-extrabold leading-none text-white">
              {lastDrawn ?? '--'}
            </span>
          </div>
          <div>
            <p className="text-[11px] font-medium text-slate-400">{t('bingo.latestBall')}</p>
            <p className="font-mono-num text-base font-bold text-white">
              {t('bingo.calledCount', { count: game.drawnNumbers.length })}
            </p>
            <div className="mt-1.5 h-1.5 w-32 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-amber-400 transition-all duration-300"
                style={{ width: `${drawPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {recentDrawnDesc.length > 0 && (
        <div className="mt-3 border-t border-white/8 pt-3">
          <p className="mb-1.5 text-[11px] font-medium text-slate-400">
            {t('bingo.mostRecentCalls')}
          </p>
          <div className="thin-scroll flex items-center gap-1.5 overflow-x-auto pb-1">
            {recentDrawnDesc.map((n, idx) => (
              <span
                key={n}
                className={`inline-flex h-8 min-w-[40px] shrink-0 items-center justify-center rounded-lg px-2 font-mono-num text-xs font-bold ${
                  idx === 0
                    ? 'bg-amber-400 text-slate-950'
                    : 'border border-white/10 bg-[#182135] text-slate-200'
                }`}
              >
                {getLetterForNumber(n)}
                {n}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="mt-3 border-t border-white/8 pt-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold text-slate-300">{t('bingo.all75Numbers')}</p>
          <div className="flex items-center gap-2.5 text-[10px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-amber-400" /> {t('bingo.legendLatest')}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-emerald-500" /> {t('bingo.legendCalled')}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-5 gap-1">
          {COLUMN_RANGES.map((col) => (
            <div key={col.letter} className="space-y-1">
              <div className="rounded-md bg-amber-400/15 py-1 text-center text-xs font-bold text-amber-300">
                {col.letter}
              </div>
              {Array.from({ length: col.end - col.start + 1 }, (_, i) => col.start + i).map((n) => {
                const isCalled = drawnSet.has(n);
                const isLatest = n === lastDrawn;
                return (
                  <div
                    key={n}
                    className={`flex h-6 items-center justify-center rounded font-mono-num text-[11px] font-semibold transition-colors ${
                      isLatest
                        ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-300/70'
                        : isCalled
                        ? 'bg-emerald-500/90 text-slate-950'
                        : 'bg-white/[0.04] text-slate-500'
                    }`}
                  >
                    {n}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  const renderCartelaLegend = () => (
    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> {t('bingo.legendCalled')}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" /> {t('bingo.legendLatest')}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm border border-amber-400/70 bg-amber-400/20" />{' '}
          {t('bingo.legendMarked')}
        </span>
      </div>
      <span>{t('bingo.tapToMark')}</span>
    </div>
  );

  const renderCartelaCard = (ticket: BingoTicketData, isDual = false) => {
    const progress = getCardProgress(ticket.cardJson, drawnSet);
    const isOneAway = progress.bestLineRemaining === 1 && game.status === 'active';
    const isLineReady = progress.bestLineRemaining === 0 && game.status === 'active';

    return (
      <div
        key={ticket.id}
        className={`panel flex min-w-0 flex-col ${
          isDual ? 'p-1.5 sm:p-3.5' : 'p-3 sm:p-4'
        } ${
          isLineReady
            ? 'border-emerald-400/70 ring-2 ring-emerald-400/50'
            : isOneAway
            ? 'border-amber-400/50'
            : ''
        }`}
      >
        <div className={`${isDual ? 'mb-1.5 sm:mb-2.5' : 'mb-2.5'} flex flex-wrap items-center justify-between gap-1`}>
          <div className="min-w-0">
            <div className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 ${isDual ? 'text-[11px] sm:text-sm' : 'text-sm'}`}>
              <span className="font-bold text-amber-400 tabular-nums">
                {t('bingo.cartelaLabel', { num: ticket.cartelaNumber })}
              </span>
              <span className="hidden text-slate-600 sm:inline">·</span>
              <span className={`${isDual ? 'text-[10px] sm:text-xs' : 'text-xs'} text-slate-300 tabular-nums`}>
                {t('bingo.hitsOutOf24', { hits: progress.hits })}
              </span>
            </div>
            <p
              className={`${isDual ? 'text-[10px] sm:text-[11px]' : 'text-[11px]'} tabular-nums ${
                isLineReady
                  ? 'font-bold text-emerald-300'
                  : isOneAway
                  ? 'font-semibold text-amber-300'
                  : 'text-slate-400'
              }`}
            >
              {isLineReady
                ? t('bingo.lineReady')
                : isOneAway
                ? t('bingo.oneAway')
                : t('bingo.stakeLabel', { amount: formatEtb(ticket.stakeCents) })}
            </p>
          </div>
        </div>

        <div className={`grid grid-cols-5 text-center ${isDual ? 'gap-0.5 sm:gap-1.5' : 'gap-1.5 sm:gap-2'}`}>
          {BINGO_LETTERS.map((letter) => (
            <div
              key={letter}
              className={`rounded-md bg-amber-400/15 font-extrabold tracking-wide text-amber-300 ${
                isDual ? 'py-1 text-[10px] sm:rounded-lg sm:py-1.5 sm:text-sm' : 'rounded-lg py-1.5 text-xs sm:text-sm'
              }`}
            >
              {letter}
            </div>
          ))}
          {ticket.cardJson.map((row, rIdx) =>
            row.map((num, cIdx) => {
              const isFree = rIdx === 2 && cIdx === 2;
              const isDrawn = num > 0 && drawnSet.has(num);
              const isLatest = num > 0 && num === lastDrawn;
              const markKey = `${ticket.id}:${rIdx}:${cIdx}`;
              const isManual = Boolean(manualMarks[markKey]);

              return (
                <button
                  key={markKey}
                  type="button"
                  onClick={() => {
                    if (isFree) return;
                    triggerHaptic('light');
                    setManualMarks((prev) => ({ ...prev, [markKey]: !prev[markKey] }));
                  }}
                  aria-pressed={isFree || isDrawn || isManual}
                  aria-label={
                    isFree
                      ? t('bingo.ariaFree')
                      : `${t('bingo.ariaCell', { letter: getLetterForNumber(num), num })}${
                          isLatest
                            ? t('bingo.ariaLatest')
                            : isDrawn
                            ? t('bingo.ariaCalled')
                            : isManual
                            ? t('bingo.ariaMarked')
                            : ''
                        }`
                  }
                  className={`relative flex items-center justify-center font-mono-num font-bold transition ${
                    isDual
                      ? 'min-h-[36px] rounded-md text-[12px] sm:min-h-[48px] sm:rounded-xl sm:text-base'
                      : 'min-h-[48px] rounded-xl text-base sm:min-h-[54px] sm:text-lg'
                  } ${
                    isFree
                      ? `cursor-default border border-amber-400/50 bg-amber-400/18 font-extrabold text-amber-300 ${
                          isDual ? 'text-[8px] sm:text-xs' : 'text-xs'
                        }`
                      : isLatest
                      ? 'animate-match-flash border-2 border-amber-300 bg-amber-400 text-slate-950 shadow-lg shadow-amber-400/30'
                      : isDrawn
                      ? 'bg-emerald-500 text-slate-950'
                      : isManual
                      ? 'border-2 border-amber-400/70 bg-amber-400/20 text-amber-100'
                      : 'border border-white/10 bg-[#172034] text-slate-100 hover:border-white/25 hover:bg-[#1e2942]'
                  }`}
                >
                  {isFree ? t('bingo.free') : num}
                  {!isFree && isDrawn && !isLatest && (
                    <Check
                      className={`absolute top-0.5 right-0.5 h-2.5 w-2.5 text-slate-950/80 ${
                        isDual ? 'hidden sm:block sm:top-1 sm:right-1' : 'top-1 right-1'
                      }`}
                    />
                  )}
                  {!isFree && isManual && !isDrawn && (
                    <span
                      className={`absolute rounded-full bg-amber-300 ${
                        isDual ? 'top-0.5 right-0.5 h-1 w-1 sm:top-1.5 sm:right-1.5 sm:h-1.5 sm:w-1.5' : 'top-1.5 right-1.5 h-1.5 w-1.5'
                      }`}
                    />
                  )}
                </button>
              );
            })
          )}
        </div>

        {game.status === 'active' && (
          <button
            type="button"
            disabled={claimingTicketId !== null}
            onClick={() => handleClaimBingo(ticket.id)}
            className={`mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-xl font-extrabold tracking-wide transition active:scale-[0.98] disabled:opacity-50 ${
              isDual
                ? 'min-h-[48px] px-2 text-xs sm:mt-3 sm:min-h-[54px] sm:gap-2 sm:px-4 sm:text-sm'
                : 'min-h-[56px] px-5 text-base shadow-lg'
            } ${
              isLineReady
                ? 'animate-pulse bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-400/35 hover:bg-emerald-300'
                : 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20 hover:bg-emerald-400'
            }`}
          >
            <Award className={`${isDual ? 'h-4 w-4 sm:h-5 sm:w-5' : 'h-5 w-5'} shrink-0`} />
            <span className="truncate">
              {claimingTicketId === ticket.id ? t('bingo.checking') : t('bingo.claimBingo')}
            </span>
          </button>
        )}

        {!isDual && <div className="mt-2.5">{renderCartelaLegend()}</div>}
      </div>
    );
  };

  const renderCartelaPicker = () => (
    <div className="panel p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Grid3X3 className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-bold text-white">{t('bingo.pickTitle')}</h3>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            {canBuy
              ? t('bingo.pickHintOpen', {
                  count: data.myTickets.length,
                  price: formatEtb(game.ticketPriceCents),
                })
              : t('bingo.pickHintClosed')}
          </p>
        </div>

        <div className="thin-scroll flex gap-1.5 overflow-x-auto pb-0.5">
          {[
            { label: '1–100', page: 0 },
            { label: '101–200', page: 1 },
            { label: '201–300', page: 2 },
            { label: '301–400', page: 3 },
          ].map((tab) => (
            <button
              key={tab.page}
              type="button"
              onClick={() => setRangePage(tab.page)}
              className={`min-h-[38px] shrink-0 whitespace-nowrap rounded-lg px-3 text-xs font-semibold tabular-nums transition ${
                rangePage === tab.page
                  ? 'bg-amber-400 text-slate-950'
                  : 'border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-5 gap-1.5 sm:grid-cols-8 md:grid-cols-10">
        {cartelaSlice.map((num) => {
          const mine = myCartelaSet.has(num);
          const taken = takenSet.has(num);
          const busy = buyingCartela === num;
          return (
            <button
              key={num}
              type="button"
              disabled={!canBuy || taken || busy || buyingCartela !== null}
              onClick={() => handleBuyCartela(num)}
              aria-label={`${t('bingo.ariaCartela', { num })}${
                mine ? t('bingo.ariaOwned') : taken ? t('bingo.ariaTaken') : ''
              }`}
              className={`min-h-[44px] rounded-lg font-mono-num text-xs font-semibold transition ${
                mine
                  ? 'border border-emerald-400 bg-emerald-500/20 text-emerald-300'
                  : taken
                  ? 'bg-white/[0.03] text-slate-600 line-through'
                  : canBuy
                  ? 'border border-white/10 bg-[#172034] text-slate-100 hover:border-amber-400/60 hover:bg-amber-400/15'
                  : 'border border-white/5 bg-white/[0.03] text-slate-500'
              }`}
            >
              {busy ? '…' : mine ? `#${num}` : num}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-3.5 sm:space-y-4">
      <ConnectionBanner connected={socketConnected} label={t('bingo.connectionLost')} />

      {/* Compact Round Header */}
      <div className="panel p-3.5 sm:p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold">
              <span className="text-amber-400 tabular-nums">
                {t('bingo.roundLabel', { id: game.id })}
              </span>
              <span className="text-slate-600">·</span>
              <span
                className={
                  game.status === 'active'
                    ? 'text-emerald-400'
                    : game.status === 'starting'
                    ? 'text-amber-300'
                    : 'text-slate-300'
                }
              >
                {formatStatusLabel(game.status)}
              </span>
            </div>
            <h2 className="mt-0.5 text-xl font-bold text-white">{t('bingo.title')}</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {t('bingo.ticketPrice')}{' '}
              <span className="font-mono-num font-semibold text-slate-200">
                {formatEtb(game.ticketPriceCents)} {t('common.etb')}
              </span>{' '}
              · {t('bingo.prizePool')}{' '}
              <span className="font-mono-num font-semibold text-emerald-400">
                {formatEtb(game.prizePoolCents)} {t('common.etb')}
              </span>{' '}
              ·{' '}
              <span className="tabular-nums">
                {game.playerCount} {t('common.players')}
              </span>
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {countdownSecs !== null && (
              <div
                className={`flex items-center gap-2 rounded-2xl border-2 px-3.5 py-2 sm:px-4 sm:py-2.5 ${
                  countdownSecs <= 5
                    ? 'animate-pulse border-rose-400 bg-rose-500/20 text-rose-200'
                    : 'border-amber-400/70 bg-amber-400/15 text-amber-200'
                }`}
                aria-live="polite"
              >
                <Clock className="h-5 w-5 shrink-0 sm:h-6 sm:w-6" />
                <span className="font-mono-num text-2xl font-extrabold leading-none tracking-tight text-white sm:text-3xl">
                  {countdownSecs}s
                </span>
              </div>
            )}
            <SoundToggleButton compact />
            <button
              type="button"
              disabled={syncing}
              onClick={() => loadCurrent(true)}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{t('common.sync')}</span>
            </button>
          </div>
        </div>

        {data.settings.paused && (
          <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            {t('bingo.paused')}
          </div>
        )}

        {winnerBanner && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <Trophy className="h-5 w-5 shrink-0 text-amber-400" />
              <div>
                <p className="text-sm font-bold text-white">
                  {t('bingo.winnerTitle', {
                    username: winnerBanner.username,
                    pattern: winnerBanner.pattern,
                  })}
                </p>
                <p className="font-mono-num text-xs text-emerald-300">
                  {t('bingo.winnerPayout', { amount: formatEtb(winnerBanner.prizeCents) })}
                </p>
              </div>
            </div>
            <span className="text-xs font-medium text-slate-300">
              {t('bingo.nextRoundOpening')}
            </span>
          </div>
        )}
      </div>

      {/* Mobile Compact Live Caller + View Switcher */}
      <div className="space-y-2.5 lg:hidden">
        {drawActiveOrStarted && (
          <div className="panel flex items-center gap-2.5 px-3 py-2">
            <div
              key={lastDrawn ?? 'mob-none'}
              className="animate-ball-pop flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl border-2 border-amber-400 bg-amber-400/20"
            >
              <span className="text-[10px] font-bold leading-none text-amber-300">
                {lastDrawn !== null ? getLetterForNumber(lastDrawn) : '—'}
              </span>
              <span className="font-mono-num text-lg font-extrabold leading-tight text-white">
                {lastDrawn ?? '--'}
              </span>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-300">{t('bingo.calledNumbers')}</span>
                <span className="font-mono-num text-slate-400">{game.drawnNumbers.length}/75</span>
              </div>
              <div className="thin-scroll mt-1 flex items-center gap-1 overflow-x-auto pb-0.5">
                {recentDrawnDesc.slice(0, 6).map((n, idx) => (
                  <span
                    key={n}
                    className={`inline-flex h-6 min-w-[34px] shrink-0 items-center justify-center rounded-md px-1 font-mono-num text-[11px] font-bold ${
                      idx === 0
                        ? 'bg-amber-400 text-slate-950'
                        : 'border border-white/10 bg-[#182135] text-slate-200'
                    }`}
                  >
                    {getLetterForNumber(n)}
                    {n}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/8 bg-[#0f1522] p-1">
          {[
            { id: 'play' as const, label: t('bingo.tabMyCards', { count: data.myTickets.length }), icon: LayoutGrid },
            { id: 'board' as const, label: t('bingo.tabAll75', { count: game.drawnNumbers.length }), icon: History },
            { id: 'pick' as const, label: t('bingo.tabPick'), icon: Grid3X3 },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = mobileTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMobileTab(tab.id)}
                className={`flex min-h-[42px] items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1.5 text-[11px] font-bold transition ${
                  active ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:bg-white/5'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {mobileTab === 'play' && (
          <div className="space-y-2.5">
            {data.myTickets.length > 0 ? (
              <>
                <div className={`grid ${data.myTickets.length > 1 ? 'grid-cols-2 gap-1.5 sm:gap-3' : 'grid-cols-1'}`}>
                  {data.myTickets.map((ticket) =>
                    renderCartelaCard(ticket, data.myTickets.length > 1)
                  )}
                </div>
                {data.myTickets.length > 1 && (
                  <div className="panel px-3 py-2">{renderCartelaLegend()}</div>
                )}
              </>
            ) : (
              <EmptyState
                icon={<Grid3X3 className="h-5 w-5" />}
                title={t('bingo.emptyCardsTitle')}
                description={
                  canBuy
                    ? t('bingo.emptyCardsOpen', { price: formatEtb(game.ticketPriceCents) })
                    : t('bingo.emptyCardsClosed')
                }
                action={
                  canBuy ? (
                    <button
                      type="button"
                      onClick={() => setMobileTab('pick')}
                      className="inline-flex min-h-[42px] items-center rounded-xl bg-amber-400 px-4 text-xs font-bold text-slate-950"
                    >
                      {t('bingo.browseCartelas')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setMobileTab('board')}
                      className="inline-flex min-h-[42px] items-center rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-semibold text-white"
                    >
                      {t('bingo.viewAll75')}
                    </button>
                  )
                }
              />
            )}
          </div>
        )}

        {mobileTab === 'board' && renderMasterBoard()}
        {mobileTab === 'pick' && renderCartelaPicker()}
      </div>

      {/* Desktop Split-Screen Layout */}
      <div className="hidden lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          {data.myTickets.length > 0 ? (
            <>
              <div className={`grid gap-3 ${data.myTickets.length > 1 ? 'grid-cols-2' : 'max-w-lg'}`}>
                {data.myTickets.map((ticket) =>
                  renderCartelaCard(ticket, data.myTickets.length > 1)
                )}
              </div>
              {data.myTickets.length > 1 && (
                <div className="panel px-3.5 py-2.5">{renderCartelaLegend()}</div>
              )}
            </>
          ) : (
            <EmptyState
              icon={<Grid3X3 className="h-5 w-5" />}
              title={canBuy ? t('bingo.desktopJoinTitle') : t('bingo.desktopSpectateTitle')}
              description={
                canBuy
                  ? t('bingo.desktopJoinDesc', { price: formatEtb(game.ticketPriceCents) })
                  : t('bingo.desktopSpectateDesc')
              }
            />
          )}

          {renderCartelaPicker()}
        </div>

        <aside className="sticky top-4 space-y-3">{renderMasterBoard()}</aside>
      </div>

      {/* Recent Bingo Rounds */}
      <div className="panel p-3.5 sm:p-4">
        <h3 className="text-sm font-bold text-white">{t('bingo.recentRounds')}</h3>
        {data.recentGames.length === 0 ? (
          <p className="mt-2 text-xs text-slate-400">{t('bingo.noRecentRounds')}</p>
        ) : (
          <div className="mt-2.5 divide-y divide-white/6">
            {data.recentGames.slice(0, 6).map((g) => (
              <div
                key={g.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-300">
                  <span className="font-mono-num font-semibold text-white">#{g.id}</span>
                  <span className="text-slate-600">·</span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Users className="h-3.5 w-3.5 text-slate-400" />
                    {g.playerCount}
                  </span>
                  {g.winPattern && (
                    <>
                      <span className="text-slate-600">·</span>
                      <span className="text-emerald-400">{g.winPattern}</span>
                    </>
                  )}
                  {g.drawnNumbersJson?.length > 0 && (
                    <>
                      <span className="text-slate-600">·</span>
                      <span className="text-slate-400 tabular-nums">
                        {t('bingo.callsCount', { count: g.drawnNumbersJson.length })}
                      </span>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono-num font-semibold text-amber-300">
                    {formatEtb(g.prizePoolCents)} {t('common.etb')}
                  </span>
                  {g.status === 'finished' && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
