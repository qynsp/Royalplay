import { useCallback, useEffect, useMemo, useState } from 'react';
import confetti from 'canvas-confetti';
import {
  Check,
  Copy,
  Crown,
  Dices,
  Flag,
  KeyRound,
  LogOut,
  Play,
  RefreshCw,
  Search,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, formatEtb, triggerHaptic } from '../../lib/api';
import { connectNamespace } from '../../lib/socket';
import { soundFx } from '../../lib/sound';
import { useI18n } from '../../i18n/I18nContext';
import type { LudoColor, LudoGameState } from '../../shared/ludo';
import type { LudoRoomDetails, LudoSettingsData, WalletData } from '../../types/royalplay';
import { LudoBoard } from './LudoBoard';
import { ConnectionBanner, LoadingPanel, SoundToggleButton } from '../ui/StateViews';

interface LudoViewProps {
  userId: number;
  wallet: WalletData;
  onWalletSync: (w: { availableCents: number; reservedCents: number }) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface LobbyResponse {
  settings: LudoSettingsData;
  activeMatch: LudoGameState | null;
  matchmaking: { maxPlayers: number; entryFeeCents: number; status: string } | null;
  activeRoom: LudoRoomDetails | null;
}

const DIE_PIPS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function DieFace({
  value,
  rolling,
  size = 'lg',
  label,
}: {
  value: number | null;
  rolling: boolean;
  size?: 'sm' | 'lg';
  label: string;
}) {
  const pips = value && DIE_PIPS[value] ? DIE_PIPS[value] : null;
  const dim = size === 'sm' ? 'h-12 w-12 rounded-xl p-2' : 'h-16 w-16 rounded-2xl p-2.5';
  return (
    <div
      aria-label={label}
      className={`flex items-center justify-center border-2 border-amber-400/50 bg-[#182135] shadow-inner ${dim} ${
        rolling ? 'animate-dice-tumble' : ''
      }`}
    >
      {pips ? (
        <div className="grid h-full w-full grid-cols-3 grid-rows-3 place-items-center gap-0.5">
          {Array.from({ length: 9 }).map((_, idx) => (
            <span
              key={idx}
              className={`rounded-full ${
                pips.includes(idx)
                  ? size === 'sm'
                    ? 'h-2 w-2 bg-amber-300'
                    : 'h-2.5 w-2.5 bg-amber-300'
                  : 'h-0 w-0'
              }`}
            />
          ))}
        </div>
      ) : (
        <Dices className={size === 'sm' ? 'h-5 w-5 text-amber-300/80' : 'h-7 w-7 text-amber-300/80'} />
      )}
    </div>
  );
}

export function LudoView({ userId, wallet, onWalletSync, onNotify }: LudoViewProps) {
  const { t } = useI18n();
  const [lobby, setLobby] = useState<LobbyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [socketConnected, setSocketConnected] = useState(true);
  const [matchState, setMatchState] = useState<LudoGameState | null>(null);
  const [activeRoom, setActiveRoom] = useState<LudoRoomDetails | null>(null);
  const [searching, setSearching] = useState(false);

  const [maxPlayers, setMaxPlayers] = useState<2 | 4>(2);
  const [entryFeeCents, setEntryFeeCents] = useState<number>(1000);
  const [joinCode, setJoinCode] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [diceRolling, setDiceRolling] = useState(false);
  const [showResignConfirm, setShowResignConfirm] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [socketRef, setSocketRef] = useState<ReturnType<typeof connectNamespace>>(null);

  const colorLabel = (color: LudoColor): string => {
    switch (color) {
      case 'red':
        return t('ludo.colorRed');
      case 'green':
        return t('ludo.colorGreen');
      case 'yellow':
        return t('ludo.colorYellow');
      case 'blue':
        return t('ludo.colorBlue');
    }
  };

  const refreshWallet = useCallback(async () => {
    try {
      const res = await apiRequest<{ wallet: WalletData }>('/api/wallet');
      onWalletSync({ availableCents: res.wallet.availableCents, reservedCents: res.wallet.reservedCents });
    } catch {
      // ignore background refresh error
    }
  }, [onWalletSync]);

  const loadLobby = useCallback(
    async (isManual = false) => {
      if (isManual) setSyncing(true);
      try {
        const res = await apiRequest<LobbyResponse>('/api/ludo/lobby');
        setLobby(res);
        setMatchState(res.activeMatch);
        setActiveRoom(res.activeRoom);
        setSearching(Boolean(res.matchmaking));
        if (res.settings.entryTiersJson.length > 0) {
          setEntryFeeCents((prev) =>
            res.settings.entryTiersJson.includes(prev) ? prev : res.settings.entryTiersJson[0]
          );
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : t('ludo.errLoad'), 'error');
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [onNotify, t]
  );

  useEffect(() => {
    loadLobby();
  }, [loadLobby]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const sock = connectNamespace('/ludo');
    if (!sock) return;
    setSocketRef(sock);

    sock.on('connect', () => setSocketConnected(true));
    sock.on('disconnect', () => setSocketConnected(false));

    sock.on('room:update', ({ room }: { room: LudoRoomDetails | null }) => {
      setActiveRoom(room);
    });

    sock.on('room:match_started', ({ state }: { state: LudoGameState }) => {
      setActiveRoom(null);
      setMatchState(state);
      sock.emit('match:join', state.matchId);
      refreshWallet();
    });

    sock.on('matchmaking:matched', ({ state }: { state: LudoGameState }) => {
      setSearching(false);
      setMatchState(state);
      sock.emit('match:join', state.matchId);
      soundFx.win();
      onNotify(t('ludo.matchFound', { code: state.matchCode }), 'success');
      refreshWallet();
    });

    sock.on('matchmaking:timeout', ({ message }: { message: string }) => {
      setSearching(false);
      onNotify(message, 'info');
    });

    sock.on('match:state', (state: LudoGameState) => {
      setMatchState(state);
    });

    sock.on('match:dice', ({ dice }: { dice: number }) => {
      soundFx.diceRoll();
      setDiceRolling(true);
      setTimeout(() => setDiceRolling(false), 400);
      if (dice === 6) triggerHaptic('medium');
    });

    sock.on(
      'match:completed',
      ({ winnerUserId, prizePoolCents }: { winnerUserId: number; prizePoolCents: number }) => {
        refreshWallet();
        soundFx.win();
        if (winnerUserId === userId) {
          confetti({ particleCount: 95, spread: 75, origin: { y: 0.65 } });
          onNotify(t('ludo.victoryNotice', { amount: formatEtb(prizePoolCents) }), 'success');
        } else {
          onNotify(t('ludo.matchCompleted'), 'info');
        }
      }
    );

    sock.on('match:cancelled', ({ reason }: { reason: string }) => {
      refreshWallet();
      onNotify(t('ludo.matchCancelled', { reason }), 'info');
      setMatchState(null);
      loadLobby();
    });

    sock.on('match:error', ({ message }: { message: string }) => {
      onNotify(message, 'error');
    });

    return () => {
      sock.disconnect();
      setSocketRef(null);
    };
  }, [loadLobby, onNotify, refreshWallet, t, userId]);

  useEffect(() => {
    if (socketRef && activeRoom?.roomCode) {
      socketRef.emit('room:subscribe', activeRoom.roomCode);
    }
  }, [socketRef, activeRoom?.roomCode]);

  useEffect(() => {
    if (socketRef && matchState?.matchId) {
      socketRef.emit('match:join', matchState.matchId);
    }
  }, [socketRef, matchState?.matchId]);

  useEffect(() => {
    if (!showResignConfirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowResignConfirm(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showResignConfirm]);

  const handleJoinMatchmaking = async () => {
    if (busyAction) return;
    if (wallet.availableCents < entryFeeCents) {
      onNotify(t('ludo.errLowBalanceTier'), 'error');
      return;
    }
    setBusyAction(true);
    try {
      const res = await apiRequest<{ matched: boolean; state?: LudoGameState }>('/api/ludo/matchmaking/join', {
        method: 'POST',
        body: JSON.stringify({ maxPlayers, entryFeeCents }),
      });
      if (res.matched && res.state) {
        setMatchState(res.state);
        setSearching(false);
        refreshWallet();
      } else {
        setSearching(true);
        onNotify(t('ludo.searching'), 'info');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('ludo.errMatchmaking'), 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancelMatchmaking = async () => {
    if (busyAction) return;
    setBusyAction(true);
    try {
      await apiRequest('/api/ludo/matchmaking/cancel', { method: 'POST' });
      setSearching(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('ludo.errCancel'), 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateRoom = async () => {
    if (busyAction) return;
    if (wallet.availableCents < entryFeeCents) {
      onNotify(t('ludo.errLowBalanceStake'), 'error');
      return;
    }
    setBusyAction(true);
    try {
      const res = await apiRequest<{ room: LudoRoomDetails }>('/api/ludo/rooms', {
        method: 'POST',
        body: JSON.stringify({ maxPlayers, entryFeeCents }),
      });
      setActiveRoom(res.room);
      onNotify(t('ludo.roomCreated', { code: res.room.roomCode }), 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('ludo.errCreateRoom'), 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleJoinRoom = async () => {
    if (busyAction) return;
    const code = joinCode.trim().toUpperCase();
    if (!code) {
      onNotify(t('ludo.errEnterCode'), 'error');
      return;
    }
    setBusyAction(true);
    try {
      const res = await apiRequest<{ room: LudoRoomDetails }>(`/api/ludo/rooms/${code}/join`, {
        method: 'POST',
      });
      setActiveRoom(res.room);
      setJoinCode('');
      onNotify(t('ludo.roomJoined', { code: res.room.roomCode }), 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('ludo.errJoinRoom'), 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleReady = async () => {
    if (!activeRoom || busyAction) return;
    setBusyAction(true);
    try {
      const res = await apiRequest<{ room: LudoRoomDetails }>(`/api/ludo/rooms/${activeRoom.roomCode}/ready`, {
        method: 'POST',
      });
      setActiveRoom(res.room);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('ludo.errToggleReady'), 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleLeaveRoom = async () => {
    if (!activeRoom || busyAction) return;
    setBusyAction(true);
    try {
      await apiRequest(`/api/ludo/rooms/${activeRoom.roomCode}/leave`, { method: 'POST' });
      setActiveRoom(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('ludo.errLeaveRoom'), 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleStartRoom = async () => {
    if (!activeRoom || busyAction) return;
    setBusyAction(true);
    try {
      const res = await apiRequest<{ state: LudoGameState }>(`/api/ludo/rooms/${activeRoom.roomCode}/start`, {
        method: 'POST',
      });
      setActiveRoom(null);
      setMatchState(res.state);
      refreshWallet();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('ludo.errStartMatch'), 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRollDice = () => {
    if (!socketRef || !matchState) return;
    triggerHaptic('light');
    socketRef.emit('match:roll', { matchId: matchState.matchId });
  };

  const handleMoveToken = (tokenIndex: number) => {
    if (!socketRef || !matchState) return;
    triggerHaptic('medium');
    soundFx.tokenMove();
    socketRef.emit('match:move', { matchId: matchState.matchId, tokenIndex });
  };

  const handleResign = () => {
    if (!socketRef || !matchState) return;
    socketRef.emit('match:resign', { matchId: matchState.matchId });
    setShowResignConfirm(false);
  };

  const turnSecsLeft = useMemo(() => {
    if (!matchState?.turnDeadlineAt || matchState.phase === 'completed') return null;
    return Math.max(0, Math.ceil((new Date(matchState.turnDeadlineAt).getTime() - nowMs) / 1000));
  }, [matchState?.phase, matchState?.turnDeadlineAt, nowMs]);

  if (loading || !lobby) {
    return <LoadingPanel label={t('ludo.connecting')} />;
  }

  // ACTIVE MATCH VIEW
  if (matchState) {
    const isMyTurn = matchState.currentTurnUserId === userId && matchState.phase !== 'completed';
    const currentTurnPlayer = matchState.players.find((p) => p.userId === matchState.currentTurnUserId);
    const winnerPlayer = matchState.winnerUserId
      ? matchState.players.find((p) => p.userId === matchState.winnerUserId)
      : null;
    const canRoll = isMyTurn && matchState.phase === 'waiting_roll' && socketConnected;
    const diceAria = matchState.lastDice
      ? t('ludo.diceValueAria', { val: matchState.lastDice })
      : t('ludo.diceReadyAria');

    const actionLabel =
      matchState.phase === 'completed'
        ? winnerPlayer?.userId === userId
          ? t('ludo.youWon')
          : t('ludo.winnerName', { name: winnerPlayer?.firstName ?? '' })
        : isMyTurn
        ? matchState.phase === 'waiting_roll'
          ? t('ludo.yourTurnRoll')
          : t('ludo.yourTurnMove')
        : t('ludo.waitingForPlayer', { name: currentTurnPlayer?.firstName ?? '' });

    return (
      <div className="space-y-3 sm:space-y-4">
        <ConnectionBanner connected={socketConnected} label={t('ludo.matchLost')} />

        <div
          className={`panel p-3 sm:p-4 ${
            matchState.phase === 'completed'
              ? 'border-emerald-400/50 bg-emerald-950/20'
              : isMyTurn
              ? 'border-amber-400/45'
              : ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <span className="font-mono-num font-bold text-amber-400">{matchState.matchCode}</span>
                <span className="text-slate-600">·</span>
                <span className="text-slate-300">
                  {matchState.maxPlayers} {t('common.players')}
                </span>
                <span className="text-slate-600">·</span>
                <span className="font-mono-num font-semibold text-emerald-400">
                  {t('ludo.prize', { amount: formatEtb(matchState.prizePoolCents) })}
                </span>
              </div>
              <p className="mt-0.5 flex items-center gap-1.5 text-sm font-bold text-white">
                {matchState.phase === 'completed' && <Trophy className="h-4 w-4 shrink-0 text-amber-400" />}
                <span className="truncate">{actionLabel}</span>
              </p>
              {matchState.lastActionSummary && (
                <p className="mt-0.5 text-xs text-slate-400">{matchState.lastActionSummary}</p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {turnSecsLeft !== null && (
                <span
                  className={`inline-flex min-h-[38px] items-center rounded-xl px-3 font-mono-num text-xs font-bold ${
                    turnSecsLeft <= 7 ? 'bg-rose-500/20 text-rose-300' : 'bg-white/8 text-slate-200'
                  }`}
                >
                  {turnSecsLeft}s
                </span>
              )}
              <SoundToggleButton compact />
              {matchState.phase === 'completed' ? (
                <button
                  type="button"
                  onClick={() => {
                    setMatchState(null);
                    loadLobby();
                  }}
                  className="min-h-[44px] shrink-0 whitespace-nowrap rounded-xl bg-amber-400 px-3.5 text-xs font-bold text-slate-950 transition hover:bg-amber-300"
                >
                  {t('ludo.backToLobby')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowResignConfirm(true)}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20"
                >
                  <Flag className="h-3.5 w-3.5" />
                  <span>{t('ludo.resign')}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="grid items-start gap-3.5 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-4">
          <div className="space-y-3">
            <LudoBoard state={matchState} currentUserId={userId} onSelectToken={handleMoveToken} />

            {/* Mobile Inline Dice Bar */}
            <div className="panel flex items-center justify-between gap-3 p-3 lg:hidden">
              <div className="flex items-center gap-3">
                <DieFace value={matchState.lastDice} rolling={diceRolling} size="sm" label={diceAria} />
                <div>
                  <p className="text-[11px] font-medium text-slate-400">
                    {matchState.lastDice
                      ? t('ludo.rolledValue', { val: matchState.lastDice })
                      : t('ludo.dice')}
                  </p>
                  <p className="text-xs font-bold text-white">
                    {isMyTurn
                      ? matchState.phase === 'waiting_roll'
                        ? t('ludo.tapToRoll')
                        : t('ludo.tapToken')
                      : t('ludo.opponentsTurn', { name: currentTurnPlayer?.firstName ?? '' })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={!canRoll}
                onClick={handleRollDice}
                className="inline-flex min-h-[46px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-amber-400 px-5 text-sm font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-45"
              >
                <Dices className="h-4 w-4" />
                {canRoll
                  ? t('ludo.roll')
                  : isMyTurn && matchState.phase === 'waiting_move'
                  ? t('ludo.move')
                  : t('ludo.wait')}
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <div className="panel hidden p-4 text-center lg:block">
              <p className="text-xs font-medium text-slate-400">{t('ludo.diceControl')}</p>
              <div className="my-3 flex justify-center">
                <DieFace value={matchState.lastDice} rolling={diceRolling} size="lg" label={diceAria} />
              </div>
              <button
                type="button"
                disabled={!canRoll}
                onClick={handleRollDice}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-45"
              >
                <Dices className="h-4 w-4" />
                {canRoll
                  ? t('ludo.rollDice')
                  : isMyTurn && matchState.phase === 'waiting_move'
                  ? t('ludo.selectToken')
                  : matchState.phase === 'completed'
                  ? t('ludo.matchFinished')
                  : t('ludo.opponentTurn')}
              </button>
            </div>

            <div className="panel p-3.5 sm:p-4">
              <h3 className="text-xs font-semibold text-slate-400">{t('ludo.playersLabel')}</h3>
              <div className="mt-2.5 space-y-2">
                {matchState.players.map((p) => {
                  const finishedCount = p.tokens.filter((tk) => tk === 56).length;
                  const activeTurn =
                    p.userId === matchState.currentTurnUserId && matchState.phase !== 'completed';
                  return (
                    <div
                      key={p.userId}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs ${
                        activeTurn
                          ? 'border-amber-400/50 bg-amber-400/10'
                          : 'border-white/8 bg-[#141c2d]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={`h-3 w-3 shrink-0 rounded-full ${
                            p.color === 'red'
                              ? 'bg-rose-500'
                              : p.color === 'green'
                              ? 'bg-emerald-500'
                              : p.color === 'yellow'
                              ? 'bg-amber-400'
                              : 'bg-sky-500'
                          }`}
                        />
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-white">
                            {p.firstName} {p.userId === userId ? `(${t('common.you')})` : ''}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {colorLabel(p.color)}
                            {activeTurn ? ` · ${t('ludo.playing')}` : ''}
                            {!p.isConnected ? ` · ${t('common.offline')}` : ''}
                            {p.forfeited ? ` · ${t('common.resigned')}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono-num font-semibold text-slate-200">
                        {t('ludo.homeProgress', { count: finishedCount })}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Resign Modal */}
        {showResignConfirm && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
            onClick={() => setShowResignConfirm(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('ludo.resignTitle')}
              className="panel w-full max-w-sm border-white/15 p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-white">{t('ludo.resignTitle')}</h3>
                <button
                  type="button"
                  onClick={() => setShowResignConfirm(false)}
                  aria-label={t('common.close')}
                  className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-300">{t('ludo.resignDesc')}</p>
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowResignConfirm(false)}
                  className="min-h-[44px] flex-1 rounded-xl border border-white/10 bg-white/5 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
                >
                  {t('ludo.keepPlaying')}
                </button>
                <button
                  type="button"
                  onClick={handleResign}
                  className="min-h-[44px] flex-1 rounded-xl bg-rose-500 text-xs font-bold text-white transition hover:bg-rose-400"
                >
                  {t('ludo.confirmResign')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // PRIVATE ROOM WAITING LOBBY
  if (activeRoom) {
    const isHost = activeRoom.ownerUserId === userId;
    const allOthersReady =
      activeRoom.members.length >= 2 &&
      activeRoom.members.every((m) => m.userId === activeRoom.ownerUserId || m.isReady);

    return (
      <div className="space-y-3.5">
        <ConnectionBanner connected={socketConnected} label={t('ludo.roomLost')} />
        <div className="panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-amber-400">{t('ludo.privateRoomHeader')}</p>
              <div className="mt-1 flex items-center gap-2">
                <h2 className="font-mono-num text-2xl font-extrabold text-white">{activeRoom.roomCode}</h2>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(activeRoom.roomCode);
                    setCopiedCode(true);
                    onNotify(t('ludo.roomCopied'), 'success');
                    setTimeout(() => setCopiedCode(false), 1800);
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 text-xs font-medium text-slate-200 transition hover:bg-white/10"
                  aria-label={t('ludo.copyRoomCode')}
                >
                  {copiedCode ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                  <span>{copiedCode ? t('common.copied') : t('common.copy')}</span>
                </button>
              </div>
              <p className="mt-1 text-xs text-slate-400 tabular-nums">
                {t('ludo.roomStats', {
                  count: activeRoom.members.length,
                  max: activeRoom.maxPlayers,
                  entry: formatEtb(activeRoom.entryFeeCents),
                })}
              </p>
            </div>
            <button
              type="button"
              disabled={busyAction}
              onClick={handleLeaveRoom}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20"
            >
              <LogOut className="h-3.5 w-3.5" />
              {t('ludo.leaveRoom')}
            </button>
          </div>

          <div className="mt-4 space-y-2">
            {activeRoom.members.map((m) => (
              <div
                key={m.userId}
                className="flex items-center justify-between rounded-xl border border-white/8 bg-[#141c2d] px-3.5 py-2.5 text-sm"
              >
                <div className="flex items-center gap-2">
                  {m.userId === activeRoom.ownerUserId && <Crown className="h-4 w-4 text-amber-400" />}
                  <span className="font-semibold text-white">
                    {m.firstName} {m.userId === userId ? `(${t('common.you')})` : ''}
                  </span>
                </div>
                <span
                  className={`text-xs font-semibold ${
                    m.userId === activeRoom.ownerUserId
                      ? 'text-amber-300'
                      : m.isReady
                      ? 'text-emerald-400'
                      : 'text-slate-400'
                  }`}
                >
                  {m.userId === activeRoom.ownerUserId
                    ? t('ludo.host')
                    : m.isReady
                    ? t('ludo.ready')
                    : t('ludo.waiting')}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-5 flex flex-wrap gap-2.5">
            {!isHost && (
              <button
                type="button"
                disabled={busyAction}
                onClick={handleToggleReady}
                className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-bold text-slate-950 transition hover:bg-emerald-400"
              >
                <Check className="h-4 w-4" />
                {t('ludo.toggleReady')}
              </button>
            )}
            {isHost && (
              <button
                type="button"
                disabled={busyAction || !allOthersReady}
                onClick={handleStartRoom}
                className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-45"
              >
                <Play className="h-4 w-4" />
                {allOthersReady ? t('ludo.startMatch') : t('ludo.waitingReady')}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const insufficientBalance = wallet.availableCents < entryFeeCents;

  // DEFAULT LOBBY VIEW
  return (
    <div className="space-y-3.5 sm:space-y-4">
      <ConnectionBanner connected={socketConnected} label={t('ludo.lobbyLost')} />

      <div className="panel p-3.5 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-white">{t('ludo.title')}</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {t('ludo.subtitle', {
                comm: lobby.settings.commissionPercent,
                secs: lobby.settings.turnTimeoutSeconds,
              })}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <SoundToggleButton compact />
            <button
              type="button"
              disabled={syncing}
              onClick={() => loadLobby(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {t('common.refresh')}
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <label className="text-xs font-medium text-slate-400">{t('ludo.playersLabel')}</label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {lobby.settings.twoPlayerEnabled && (
                <button
                  type="button"
                  onClick={() => setMaxPlayers(2)}
                  className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl text-xs font-bold transition ${
                    maxPlayers === 2
                      ? 'bg-amber-400 text-slate-950'
                      : 'border border-white/10 bg-[#172034] text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <Users className="h-4 w-4" />
                  {t('ludo.twoPlayers')}
                </button>
              )}
              {lobby.settings.fourPlayerEnabled && (
                <button
                  type="button"
                  onClick={() => setMaxPlayers(4)}
                  className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl text-xs font-bold transition ${
                    maxPlayers === 4
                      ? 'bg-amber-400 text-slate-950'
                      : 'border border-white/10 bg-[#172034] text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <Users className="h-4 w-4" />
                  {t('ludo.fourPlayers')}
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-400">{t('ludo.entryStake')}</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {lobby.settings.entryTiersJson.map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => setEntryFeeCents(tier)}
                  className={`min-h-[44px] rounded-xl px-3.5 font-mono-num text-xs font-bold transition ${
                    entryFeeCents === tier
                      ? 'bg-amber-400 text-slate-950'
                      : 'border border-white/10 bg-[#172034] text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {formatEtb(tier)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {insufficientBalance && (
          <p className="mt-3 text-xs text-rose-300">
            {t('ludo.lowBalanceHint', {
              avail: formatEtb(wallet.availableCents),
              entry: formatEtb(entryFeeCents),
            })}
          </p>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="panel p-4 sm:p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Search className="h-4 w-4 text-amber-400" />
            <span>{t('ludo.matchmakingTitle')}</span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            {t('ludo.matchmakingDesc', {
              others: maxPlayers - 1,
              entry: formatEtb(entryFeeCents),
            })}
          </p>
          {searching ? (
            <button
              type="button"
              disabled={busyAction}
              onClick={handleCancelMatchmaking}
              className="mt-4 min-h-[46px] w-full rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 text-sm font-bold text-rose-200 transition hover:bg-rose-500/25"
            >
              {t('ludo.searchingCancel')}
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction || insufficientBalance}
              onClick={handleJoinMatchmaking}
              className="mt-4 min-h-[46px] w-full rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-45"
            >
              {t('ludo.findMatch', { entry: formatEtb(entryFeeCents) })}
            </button>
          )}
        </div>

        <div className="panel p-4 sm:p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <KeyRound className="h-4 w-4 text-emerald-400" />
            <span>{t('ludo.privateRoomTitle')}</span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            {t('ludo.privateRoomDesc')}
          </p>
          <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              disabled={busyAction || insufficientBalance}
              onClick={handleCreateRoom}
              className="min-h-[44px] flex-1 rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-45"
            >
              {t('ludo.createRoom')}
            </button>
            <div className="flex flex-1 gap-1.5">
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && joinCode.trim()) handleJoinRoom();
                }}
                placeholder={t('ludo.roomCodePlaceholder')}
                maxLength={8}
                aria-label={t('ludo.roomCodeAria')}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0c121e] px-3 font-mono-num text-xs text-white placeholder:text-slate-500 focus:border-amber-400"
              />
              <button
                type="button"
                disabled={busyAction || !joinCode.trim()}
                onClick={handleJoinRoom}
                className="min-h-[44px] shrink-0 rounded-xl border border-white/15 bg-white/10 px-4 text-xs font-bold text-white transition hover:bg-white/15 disabled:opacity-45"
              >
                {t('common.join')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
