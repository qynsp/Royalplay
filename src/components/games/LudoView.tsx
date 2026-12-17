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
  Users,
  X,
} from 'lucide-react';
import { apiRequest, formatEtb, triggerHaptic } from '../../lib/api';
import { connectNamespace } from '../../lib/socket';
import { soundFx } from '../../lib/sound';
import type { LudoGameState } from '../../shared/ludo';
import type { LudoRoomDetails, LudoSettingsData, WalletData } from '../../types/royalplay';
import { LudoBoard } from './LudoBoard';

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

export function LudoView({ userId, wallet, onWalletSync, onNotify }: LudoViewProps) {
  const [lobby, setLobby] = useState<LobbyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [matchState, setMatchState] = useState<LudoGameState | null>(null);
  const [activeRoom, setActiveRoom] = useState<LudoRoomDetails | null>(null);
  const [searching, setSearching] = useState(false);

  const [maxPlayers, setMaxPlayers] = useState<2 | 4>(2);
  const [entryFeeCents, setEntryFeeCents] = useState<number>(1000);
  const [joinCode, setJoinCode] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [diceRolling, setDiceRolling] = useState(false);
  const [showResignConfirm, setShowResignConfirm] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [socketRef, setSocketRef] = useState<ReturnType<typeof connectNamespace>>(null);

  const refreshWallet = useCallback(async () => {
    try {
      const res = await apiRequest<{ wallet: WalletData }>('/api/wallet');
      onWalletSync({ availableCents: res.wallet.availableCents, reservedCents: res.wallet.reservedCents });
    } catch {
      // ignore
    }
  }, [onWalletSync]);

  const loadLobby = useCallback(async () => {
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
      onNotify(err instanceof Error ? err.message : 'Unable to load Ludo lobby', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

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
      onNotify(`Match found (${state.matchCode})!`, 'success');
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
      setTimeout(() => setDiceRolling(false), 450);
      if (dice === 6) triggerHaptic('medium');
    });

    sock.on('match:completed', ({ winnerUserId, prizePoolCents }: { winnerUserId: number; prizePoolCents: number }) => {
      refreshWallet();
      soundFx.win();
      if (winnerUserId === userId) {
        confetti({ particleCount: 95, spread: 75, origin: { y: 0.65 } });
        onNotify(`Victory! Won ${formatEtb(prizePoolCents)} ETB`, 'success');
      } else {
        onNotify('Match completed!', 'info');
      }
    });

    sock.on('match:cancelled', ({ reason }: { reason: string }) => {
      refreshWallet();
      onNotify(`Match cancelled & refunded: ${reason}`, 'info');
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
  }, [loadLobby, onNotify, refreshWallet, userId]);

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

  const handleJoinMatchmaking = async () => {
    if (wallet.availableCents < entryFeeCents) {
      onNotify('Insufficient available ETB balance for this entry tier.', 'error');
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
        onNotify('Searching for opponents...', 'info');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to start matchmaking', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancelMatchmaking = async () => {
    setBusyAction(true);
    try {
      await apiRequest('/api/ludo/matchmaking/cancel', { method: 'POST' });
      setSearching(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Cancel failed', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateRoom = async () => {
    if (wallet.availableCents < entryFeeCents) {
      onNotify('Insufficient available ETB balance for this stake.', 'error');
      return;
    }
    setBusyAction(true);
    try {
      const res = await apiRequest<{ room: LudoRoomDetails }>('/api/ludo/rooms', {
        method: 'POST',
        body: JSON.stringify({ maxPlayers, entryFeeCents }),
      });
      setActiveRoom(res.room);
      onNotify(`Private room ${res.room.roomCode} created`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Room creation failed', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleJoinRoom = async () => {
    const code = joinCode.trim().toUpperCase();
    if (!code) {
      onNotify('Enter a room code first.', 'error');
      return;
    }
    setBusyAction(true);
    try {
      const res = await apiRequest<{ room: LudoRoomDetails }>(`/api/ludo/rooms/${code}/join`, {
        method: 'POST',
      });
      setActiveRoom(res.room);
      setJoinCode('');
      onNotify(`Joined room ${res.room.roomCode}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to join room', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleReady = async () => {
    if (!activeRoom) return;
    setBusyAction(true);
    try {
      const res = await apiRequest<{ room: LudoRoomDetails }>(`/api/ludo/rooms/${activeRoom.roomCode}/ready`, {
        method: 'POST',
      });
      setActiveRoom(res.room);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to toggle ready', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleLeaveRoom = async () => {
    if (!activeRoom) return;
    setBusyAction(true);
    try {
      await apiRequest(`/api/ludo/rooms/${activeRoom.roomCode}/leave`, { method: 'POST' });
      setActiveRoom(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to leave room', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleStartRoom = async () => {
    if (!activeRoom) return;
    setBusyAction(true);
    try {
      const res = await apiRequest<{ state: LudoGameState }>(`/api/ludo/rooms/${activeRoom.roomCode}/start`, {
        method: 'POST',
      });
      setActiveRoom(null);
      setMatchState(res.state);
      refreshWallet();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to start match', 'error');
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
    return (
      <div className="rounded-2xl border border-white/8 bg-[#121826] p-8 text-center text-sm text-slate-400">
        Connecting to Axum Ludo arena...
      </div>
    );
  }

  // ACTIVE MATCH VIEW
  if (matchState) {
    const isMyTurn = matchState.currentTurnUserId === userId && matchState.phase !== 'completed';
    const currentTurnPlayer = matchState.players.find((p) => p.userId === matchState.currentTurnUserId);
    const winnerPlayer = matchState.winnerUserId
      ? matchState.players.find((p) => p.userId === matchState.winnerUserId)
      : null;

    return (
      <div className="space-y-4">
        {/* Match Header */}
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs text-amber-400">
                <span className="font-mono-num font-semibold">{matchState.matchCode}</span>
                <span>·</span>
                <span>{matchState.maxPlayers}P</span>
                <span>·</span>
                <span className="text-emerald-400 tabular-nums">
                  Prize {formatEtb(matchState.prizePoolCents)} ETB
                </span>
              </div>
              <p className="mt-1 text-sm font-semibold text-white">
                {matchState.phase === 'completed'
                  ? `Winner: ${winnerPlayer?.firstName ?? 'Player'}`
                  : isMyTurn
                  ? matchState.phase === 'waiting_roll'
                    ? 'Your turn — Roll the dice'
                    : 'Your turn — Tap a glowing token to move'
                  : `Waiting for ${currentTurnPlayer?.firstName ?? 'opponent'}...`}
              </p>
              {matchState.lastActionSummary && (
                <p className="mt-0.5 text-xs text-slate-400">{matchState.lastActionSummary}</p>
              )}
            </div>

            <div className="flex items-center gap-2">
              {turnSecsLeft !== null && (
                <span
                  className={`rounded-xl px-3 py-1.5 font-mono-num text-xs font-bold ${
                    turnSecsLeft <= 7 ? 'bg-rose-500/20 text-rose-300' : 'bg-white/8 text-slate-200'
                  }`}
                >
                  {turnSecsLeft}s
                </span>
              )}
              {matchState.phase === 'completed' ? (
                <button
                  type="button"
                  onClick={() => {
                    setMatchState(null);
                    loadLobby();
                  }}
                  className="min-h-[40px] rounded-xl bg-amber-400 px-3.5 text-xs font-bold text-slate-950 hover:bg-amber-300"
                >
                  Back to Lobby
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowResignConfirm(true)}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
                >
                  <Flag className="h-3.5 w-3.5" />
                  Resign
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Board + Controls */}
        <div className="grid items-start gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <LudoBoard state={matchState} currentUserId={userId} onSelectToken={handleMoveToken} />
          </div>

          <div className="space-y-3">
            {/* Dice Panel */}
            <div className="rounded-2xl border border-white/10 bg-[#121826] p-4 text-center">
              <p className="text-xs font-medium text-slate-400">Dice Control</p>
              <div
                className={`mx-auto my-3 flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-400/40 bg-amber-400/15 font-mono-num text-3xl font-extrabold text-amber-300 ${
                  diceRolling ? 'animate-dice-tumble' : ''
                }`}
              >
                {matchState.lastDice ?? '?'}
              </div>
              <button
                type="button"
                disabled={!isMyTurn || matchState.phase !== 'waiting_roll'}
                onClick={handleRollDice}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Dices className="h-4 w-4" />
                {isMyTurn && matchState.phase === 'waiting_roll'
                  ? 'Roll Dice'
                  : isMyTurn
                  ? 'Select Token on Board'
                  : 'Opponent Turn'}
              </button>
            </div>

            {/* Players List */}
            <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Players
              </h3>
              <div className="mt-2.5 space-y-2">
                {matchState.players.map((p) => {
                  const finishedCount = p.tokens.filter((t) => t === 56).length;
                  const activeTurn = p.userId === matchState.currentTurnUserId && matchState.phase !== 'completed';
                  return (
                    <div
                      key={p.userId}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${
                        activeTurn
                          ? 'border-amber-400/50 bg-amber-400/10'
                          : 'border-white/8 bg-[#171e2e]'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-3 w-3 rounded-full ${
                            p.color === 'red'
                              ? 'bg-rose-500'
                              : p.color === 'green'
                              ? 'bg-emerald-500'
                              : p.color === 'yellow'
                              ? 'bg-amber-400'
                              : 'bg-sky-500'
                          }`}
                        />
                        <span className="font-semibold text-white">
                          {p.firstName} {p.userId === userId ? '(You)' : ''}
                        </span>
                        {!p.isConnected && <span className="text-rose-400">(offline)</span>}
                      </div>
                      <span className="font-mono-num text-slate-300">{finishedCount}/4 Home</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Resign Modal */}
        {showResignConfirm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-[#121826] p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-white">Resign Match?</h3>
                <button
                  type="button"
                  onClick={() => setShowResignConfirm(false)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-2 text-xs text-slate-300">
                Resigning forfeits your stake in this active match and awards progress to remaining players.
              </p>
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowResignConfirm(false)}
                  className="min-h-[42px] flex-1 rounded-xl border border-white/10 bg-white/5 text-xs font-semibold text-slate-200"
                >
                  Keep Playing
                </button>
                <button
                  type="button"
                  onClick={handleResign}
                  className="min-h-[42px] flex-1 rounded-xl bg-rose-500 text-xs font-bold text-white hover:bg-rose-400"
                >
                  Confirm Resign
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
      <div className="rounded-2xl border border-white/10 bg-[#121826] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-amber-400">Private Ludo Room</p>
            <div className="mt-1 flex items-center gap-2">
              <h2 className="font-mono-num text-2xl font-bold text-white">{activeRoom.roomCode}</h2>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(activeRoom.roomCode);
                  onNotify('Room code copied', 'success');
                }}
                className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-slate-300 hover:bg-white/10"
                aria-label="Copy room code"
              >
                <Copy className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-400 tabular-nums">
              {activeRoom.maxPlayers} Players · Entry {formatEtb(activeRoom.entryFeeCents)} ETB
            </p>
          </div>
          <button
            type="button"
            disabled={busyAction}
            onClick={handleLeaveRoom}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
          >
            <LogOut className="h-3.5 w-3.5" />
            Leave
          </button>
        </div>

        <div className="mt-4 space-y-2">
          {activeRoom.members.map((m) => (
            <div
              key={m.userId}
              className="flex items-center justify-between rounded-xl border border-white/8 bg-[#171e2e] px-3.5 py-2.5 text-sm"
            >
              <div className="flex items-center gap-2">
                {m.userId === activeRoom.ownerUserId && <Crown className="h-4 w-4 text-amber-400" />}
                <span className="font-medium text-white">
                  {m.firstName} {m.userId === userId ? '(You)' : ''}
                </span>
              </div>
              <span
                className={`text-xs font-semibold ${
                  m.isReady ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                {m.isReady ? 'Ready' : 'Waiting'}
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
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-bold text-slate-950 hover:bg-emerald-400"
            >
              <Check className="h-4 w-4" />
              Toggle Ready
            </button>
          )}
          {isHost && (
            <button
              type="button"
              disabled={busyAction || !allOthersReady}
              onClick={handleStartRoom}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Play className="h-4 w-4" />
              {allOthersReady ? 'Start Match' : 'Waiting for Ready Players'}
            </button>
          )}
        </div>
      </div>
    );
  }

  // DEFAULT LOBBY VIEW
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/10 bg-[#121826] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-white">Axum Ludo Arena</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Authoritative 2P & 4P Ludo · Commission {lobby.settings.commissionPercent}% · Turn timer{' '}
              {lobby.settings.turnTimeoutSeconds}s
            </p>
          </div>
          <button
            type="button"
            onClick={loadLobby}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        {/* Mode & Stake Selector */}
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <label className="text-xs font-medium text-slate-400">Players</label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {lobby.settings.twoPlayerEnabled && (
                <button
                  type="button"
                  onClick={() => setMaxPlayers(2)}
                  className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl text-xs font-bold transition ${
                    maxPlayers === 2
                      ? 'bg-amber-400 text-slate-950'
                      : 'border border-white/10 bg-[#182032] text-slate-200'
                  }`}
                >
                  <Users className="h-4 w-4" />2 Players
                </button>
              )}
              {lobby.settings.fourPlayerEnabled && (
                <button
                  type="button"
                  onClick={() => setMaxPlayers(4)}
                  className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl text-xs font-bold transition ${
                    maxPlayers === 4
                      ? 'bg-amber-400 text-slate-950'
                      : 'border border-white/10 bg-[#182032] text-slate-200'
                  }`}
                >
                  <Users className="h-4 w-4" />4 Players
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-400">Entry Stake (ETB)</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {lobby.settings.entryTiersJson.map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => setEntryFeeCents(tier)}
                  className={`min-h-[44px] rounded-xl px-3.5 font-mono-num text-xs font-bold transition ${
                    entryFeeCents === tier
                      ? 'bg-amber-400 text-slate-950'
                      : 'border border-white/10 bg-[#182032] text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {formatEtb(tier)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Matchmaking & Private Room Cards */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Search className="h-4 w-4 text-amber-400" />
            <span>Automatic Matchmaking</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Matches you automatically with {maxPlayers - 1} other player{maxPlayers > 2 ? 's' : ''} at{' '}
            {formatEtb(entryFeeCents)} ETB entry.
          </p>
          {searching ? (
            <button
              type="button"
              disabled={busyAction}
              onClick={handleCancelMatchmaking}
              className="mt-4 min-h-[46px] w-full rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 text-sm font-bold text-rose-200 hover:bg-rose-500/25"
            >
              Searching for Opponents... Tap to Cancel
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction}
              onClick={handleJoinMatchmaking}
              className="mt-4 min-h-[46px] w-full rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
            >
              Find Match · {formatEtb(entryFeeCents)} ETB
            </button>
          )}
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#121826] p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <KeyRound className="h-4 w-4 text-emerald-400" />
            <span>Private Friend Room</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Create an invite-only code or enter a friend&apos;s room code.
          </p>
          <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              disabled={busyAction}
              onClick={handleCreateRoom}
              className="min-h-[44px] flex-1 rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              Create Room
            </button>
            <div className="flex flex-1 gap-1.5">
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="ROOM CODE"
                maxLength={8}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
              <button
                type="button"
                disabled={busyAction}
                onClick={handleJoinRoom}
                className="min-h-[44px] rounded-xl border border-white/15 bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/15"
              >
                Join
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
