import { useCallback, useEffect, useMemo, useState } from 'react';
import confetti from 'canvas-confetti';
import { Award, CheckCircle2, Clock, Grid3X3, RefreshCw, Sparkles, Trophy, Users } from 'lucide-react';
import { apiRequest, formatEtb, triggerHaptic } from '../../lib/api';
import { connectNamespace } from '../../lib/socket';
import { soundFx } from '../../lib/sound';
import type { BingoGameData, BingoSettingsData, BingoTicketData, WalletData } from '../../types/royalplay';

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

const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'] as const;

function getLetterForNumber(n: number): string {
  if (n <= 15) return 'B';
  if (n <= 30) return 'I';
  if (n <= 45) return 'N';
  if (n <= 60) return 'G';
  return 'O';
}

export function BingoView({ userId, wallet, onWalletSync, onNotify }: BingoViewProps) {
  const [data, setData] = useState<BingoCurrentResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [buyingCartela, setBuyingCartela] = useState<number | null>(null);
  const [claimingTicketId, setClaimingTicketId] = useState<number | null>(null);
  const [rangePage, setRangePage] = useState<number>(0); // 0:1-100, 1:101-200, 2:201-300, 3:301-400
  const [manualMarks, setManualMarks] = useState<Record<string, boolean>>({});
  const [winnerBanner, setWinnerBanner] = useState<{ username: string; prizeCents: number; pattern: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadCurrent = useCallback(async () => {
    try {
      const res = await apiRequest<BingoCurrentResponse>('/api/bingo/current');
      setData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load Bingo room', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadCurrent();
  }, [loadCurrent]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const sock = connectNamespace('/bingo');
    if (!sock) return;

    sock.on('gameUpdate', ({ game }: { game: BingoGameData }) => {
      setData((prev) => (prev ? { ...prev, game } : prev));
    });

    sock.on('newGame', () => {
      setWinnerBanner(null);
      setManualMarks({});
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
      onNotify(`Bingo round cancelled & refunded: ${reason}`, 'info');
      loadCurrent();
    });

    return () => {
      sock.disconnect();
    };
  }, [loadCurrent, onNotify, userId]);

  const game = data?.game;
  const drawnSet = useMemo(() => new Set(game?.drawnNumbers ?? []), [game?.drawnNumbers]);
  const takenSet = useMemo(() => new Set(data?.takenCartelas ?? []), [data?.takenCartelas]);
  const myCartelaSet = useMemo(
    () => new Set((data?.myTickets ?? []).map((t) => t.cartelaNumber)),
    [data?.myTickets]
  );

  const countdownSecs = useMemo(() => {
    if (!game?.startingAt || game.status !== 'starting') return null;
    const diff = Math.ceil((new Date(game.startingAt).getTime() - nowMs) / 1000);
    return Math.max(0, diff);
  }, [game?.startingAt, game?.status, nowMs]);

  const handleBuyCartela = async (cartelaNumber: number) => {
    if (!game) return;
    if (data && data.myTickets.length >= 2) {
      onNotify('Maximum 2 cartelas allowed per round.', 'error');
      return;
    }
    if (wallet.availableCents < game.ticketPriceCents) {
      onNotify('Insufficient available ETB balance. Deposit or claim a voucher first.', 'error');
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
      onNotify(`Cartela #${cartelaNumber} reserved`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Purchase failed', 'error');
    } finally {
      setBuyingCartela(null);
    }
  };

  const handleClaimBingo = async (ticketId: number) => {
    if (!game) return;
    setClaimingTicketId(ticketId);
    triggerHaptic('medium');
    try {
      const res = await apiRequest<{ ok: boolean; valid: boolean; pattern: string | null; prizeCents: number; message?: string }>(
        `/api/bingo/games/${game.id}/claim`,
        {
          method: 'POST',
          body: JSON.stringify({ ticketId }),
        }
      );
      if (!res.valid) {
        triggerHaptic('error');
        onNotify(res.message || 'Pattern not completed yet. Keep watching drawn balls.', 'error');
      } else {
        triggerHaptic('success');
        soundFx.win();
        confetti({ particleCount: 100, spread: 75, origin: { y: 0.6 } });
        onNotify(`BINGO! Won ${formatEtb(res.prizeCents)} ETB (${res.pattern})`, 'success');
        loadCurrent();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to claim Bingo', 'error');
    } finally {
      setClaimingTicketId(null);
    }
  };

  if (loading || !data || !game) {
    return (
      <div className="rounded-2xl border border-white/8 bg-[#121826] p-8 text-center text-sm text-slate-400">
        Connecting to Axum Bingo room...
      </div>
    );
  }

  const lastDrawn = game.drawnNumbers[game.drawnNumbers.length - 1] ?? null;
  const pageStart = rangePage * 100 + 1;
  const cartelaSlice = Array.from({ length: 100 }, (_, i) => pageStart + i);
  const canBuy = (game.status === 'waiting' || game.status === 'starting') && !data.settings.paused;

  return (
    <div className="space-y-4">
      {/* Live Round Header */}
      <div className="rounded-2xl border border-white/10 bg-[#121826] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-amber-400">
              <span>Round #{game.id}</span>
              <span>·</span>
              <span className="uppercase">{game.status}</span>
              {countdownSecs !== null && (
                <>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 text-emerald-400 tabular-nums">
                    <Clock className="h-3.5 w-3.5" /> Starts in {countdownSecs}s
                  </span>
                </>
              )}
            </div>
            <h2 className="mt-1 text-xl font-bold text-white">Axum Bingo 75-Ball</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Ticket {formatEtb(game.ticketPriceCents)} ETB · Prize Pool{' '}
              <span className="font-semibold text-emerald-400 tabular-nums">
                {formatEtb(game.prizePoolCents)} ETB
              </span>{' '}
              · {game.playerCount} players
            </p>
          </div>

          <button
            type="button"
            onClick={loadCurrent}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync
          </button>
        </div>

        {data.settings.paused && (
          <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            Bingo ticket sales are temporarily paused by the administrator.
          </div>
        )}

        {winnerBanner && (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <Trophy className="h-5 w-5 text-amber-400" />
              <div>
                <p className="text-sm font-semibold text-white">
                  {winnerBanner.username} called BINGO ({winnerBanner.pattern})
                </p>
                <p className="text-xs text-emerald-300 tabular-nums">
                  Payout: {formatEtb(winnerBanner.prizeCents)} ETB
                </p>
              </div>
            </div>
            <span className="text-xs text-slate-300">Next round opening...</span>
          </div>
        )}
      </div>

      {/* Live Caller & Drawn Numbers */}
      {(game.status === 'active' || game.drawnNumbers.length > 0) && (
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-14 w-14 flex-col items-center justify-center rounded-2xl border border-amber-400/40 bg-amber-400/15 animate-ball-pop">
                <span className="text-[10px] font-bold text-amber-300">
                  {lastDrawn ? getLetterForNumber(lastDrawn) : '—'}
                </span>
                <span className="font-mono-num text-xl font-bold text-white">
                  {lastDrawn ?? '--'}
                </span>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-400">Latest Ball Called</p>
                <p className="text-sm font-semibold text-white tabular-nums">
                  {game.drawnNumbers.length} / 75 drawn
                </p>
              </div>
            </div>

            <div className="flex max-w-full flex-wrap gap-1.5">
              {game.drawnNumbers.slice(-10).map((n) => (
                <span
                  key={n}
                  className={`inline-flex h-8 min-w-[34px] items-center justify-center rounded-lg px-1.5 font-mono-num text-xs font-semibold ${
                    n === lastDrawn
                      ? 'bg-amber-400 text-slate-950'
                      : 'border border-white/10 bg-white/5 text-slate-200'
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

      {/* My Active Cartelas */}
      {data.myTickets.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">
              Your Cartelas ({data.myTickets.length}/2)
            </h3>
            <span className="text-xs text-slate-400">
              Tap cells to mark manually · Drawn balls highlight automatically
            </span>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {data.myTickets.map((ticket) => (
              <div
                key={ticket.id}
                className="rounded-2xl border border-white/10 bg-[#121826] p-4"
              >
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <span className="text-sm font-bold text-amber-400 tabular-nums">
                      Cartela #{ticket.cartelaNumber}
                    </span>
                    <span className="ml-2 text-xs text-slate-400 tabular-nums">
                      Stake {formatEtb(ticket.stakeCents)} ETB
                    </span>
                  </div>
                  {game.status === 'active' && (
                    <button
                      type="button"
                      disabled={claimingTicketId === ticket.id}
                      onClick={() => handleClaimBingo(ticket.id)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                    >
                      <Award className="h-4 w-4" />
                      {claimingTicketId === ticket.id ? 'Checking...' : 'Claim Bingo'}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-5 gap-1.5 text-center">
                  {BINGO_LETTERS.map((letter) => (
                    <div
                      key={letter}
                      className="rounded-lg bg-amber-400/15 py-1.5 text-xs font-bold text-amber-300"
                    >
                      {letter}
                    </div>
                  ))}
                  {ticket.cardJson.map((row, rIdx) =>
                    row.map((num, cIdx) => {
                      const isFree = rIdx === 2 && cIdx === 2;
                      const isDrawn = num > 0 && drawnSet.has(num);
                      const markKey = `${ticket.id}:${rIdx}:${cIdx}`;
                      const isManual = Boolean(manualMarks[markKey]);
                      const active = isFree || isDrawn || isManual;

                      return (
                        <button
                          key={markKey}
                          type="button"
                          onClick={() =>
                            setManualMarks((prev) => ({ ...prev, [markKey]: !prev[markKey] }))
                          }
                          className={`flex min-h-[42px] items-center justify-center rounded-xl font-mono-num text-sm font-bold transition ${
                            isFree
                              ? 'border border-amber-400/40 bg-amber-400/20 text-amber-300'
                              : isDrawn
                              ? 'bg-emerald-500 text-slate-950 shadow-sm'
                              : isManual
                              ? 'border border-amber-400/60 bg-amber-400/25 text-amber-200'
                              : 'border border-white/10 bg-[#182032] text-slate-200 hover:bg-white/10'
                          }`}
                          aria-label={isFree ? 'Free center square' : `Bingo number ${num}`}
                        >
                          {isFree ? 'FREE' : active && !isDrawn ? `${num}` : num}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 1–400 Cartela Picker */}
      <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Grid3X3 className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-white">Select Cartela (1–400)</h3>
          </div>
          <div className="flex flex-wrap gap-1.5">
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
                className={`min-h-[34px] rounded-lg px-2.5 text-xs font-semibold tabular-nums transition ${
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

        <p className="mt-2 text-xs text-slate-400">
          {canBuy
            ? `Tap any open number to reserve for ${formatEtb(game.ticketPriceCents)} ETB (max 2 cartelas per round).`
            : 'Sales open again as soon as the current draw completes.'}
        </p>

        <div className="mt-3 grid grid-cols-5 gap-1.5 sm:grid-cols-10">
          {cartelaSlice.map((num) => {
            const mine = myCartelaSet.has(num);
            const taken = takenSet.has(num);
            const busy = buyingCartela === num;
            return (
              <button
                key={num}
                type="button"
                disabled={!canBuy || taken || busy}
                onClick={() => handleBuyCartela(num)}
                className={`min-h-[40px] rounded-lg font-mono-num text-xs font-semibold transition ${
                  mine
                    ? 'border border-emerald-400 bg-emerald-500/20 text-emerald-300'
                    : taken
                    ? 'cursor-not-allowed bg-white/5 text-slate-600 line-through'
                    : canBuy
                    ? 'border border-white/10 bg-[#182032] text-slate-200 hover:border-amber-400/60 hover:bg-amber-400/15'
                    : 'cursor-not-allowed border border-white/5 bg-white/5 text-slate-500'
                }`}
              >
                {busy ? '...' : mine ? `#${num}` : num}
              </button>
            );
          })}
        </div>
      </div>

      {/* Recent Bingo Rounds */}
      <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Sparkles className="h-4 w-4 text-amber-400" />
          <span>Recent Rounds</span>
        </div>
        <div className="mt-3 space-y-2">
          {data.recentGames.slice(0, 6).map((g) => (
            <div
              key={g.id}
              className="flex items-center justify-between rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2 text-xs"
            >
              <div className="flex items-center gap-2 text-slate-300">
                <span className="font-semibold text-white tabular-nums">Round #{g.id}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <Users className="h-3.5 w-3.5 text-slate-400" />
                  {g.playerCount}
                </span>
                {g.winPattern && (
                  <>
                    <span>·</span>
                    <span className="text-emerald-400">{g.winPattern}</span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono-num font-semibold text-amber-300">
                  {formatEtb(g.prizePoolCents)} ETB
                </span>
                {g.status === 'finished' && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
