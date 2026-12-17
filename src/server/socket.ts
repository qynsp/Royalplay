import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { and, eq, lt } from 'drizzle-orm';
import { getDb } from '../db/index.ts';
import { ludoMatches, ludoMatchmakingQueue, ludoMatchPlayers } from '../db/schema.ts';
import { verifyPlayerJwt } from './core/auth.ts';
import { bingoEngine } from './games/bingoEngine.ts';
import { kenoEngine } from './games/kenoEngine.ts';
import {
  getLudoSettings,
  handleLudoForfeitOrTimeout,
  loadLudoMatchState,
  moveTokenForPlayer,
  processLudoExpiredTurn,
  rollDiceForPlayer,
  saveLudoMatchState,
  setLudoWalletEmitter,
} from './games/ludoEngine.ts';

let ioInstance: SocketIOServer | null = null;
let sweeperTimer: NodeJS.Timeout | null = null;
const userSocketCounts = new Map<number, number>();

export function getSocketIO(): SocketIOServer | null {
  return ioInstance;
}

export function emitWalletUpdate(
  userId: number,
  wallet: { availableCents: number; reservedCents: number }
) {
  ioInstance?.of('/core').to(`user:${userId}`).emit('wallet:update', wallet);
}

export function emitLudoRoomUpdate(roomCode: string, room: unknown) {
  ioInstance?.of('/ludo').to(`room:${roomCode.toUpperCase()}`).emit('room:update', { room });
}

export function emitLudoMatchFound(userIds: number[], state: unknown) {
  const ludoNs = ioInstance?.of('/ludo');
  if (!ludoNs) return;
  for (const uid of userIds) {
    ludoNs.to(`user:${uid}`).emit('matchmaking:matched', { state });
  }
}

function authenticateSocket(socket: Socket, next: (err?: Error) => void) {
  const token = String(socket.handshake.auth?.token || '').trim();
  if (!token) {
    next(new Error('Unauthorized: missing token'));
    return;
  }
  const payload = verifyPlayerJwt(token);
  if (!payload) {
    next(new Error('Unauthorized: invalid token'));
    return;
  }
  socket.data.userId = payload.sub;
  socket.data.telegramId = payload.telegramId;
  next();
}

export async function initSocketServer(httpServer: HttpServer) {
  const allowedOrigin = process.env.APP_URL?.trim() || true;
  ioInstance = new SocketIOServer(httpServer, {
    path: '/socket.io',
    cors: {
      origin: allowedOrigin,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  // 1. /core namespace (wallet balance updates + announcements)
  const coreNs = ioInstance.of('/core');
  coreNs.use(authenticateSocket);
  coreNs.on('connection', async (socket) => {
    const userId = socket.data.userId as number;
    await socket.join(`user:${userId}`);
  });

  // 2. /bingo namespace
  const bingoNs = ioInstance.of('/bingo');
  bingoNs.use(authenticateSocket);
  bingoEngine.attachNamespace(bingoNs, emitWalletUpdate);
  bingoNs.on('connection', async (socket) => {
    await socket.join('bingo:lobby');
    const game = await bingoEngine.getCurrentGame().catch(() => null);
    if (game) {
      socket.emit('gameUpdate', { game });
    }
  });
  await bingoEngine.initialize();

  // 3. /keno namespace
  const kenoNs = ioInstance.of('/keno');
  kenoNs.use(authenticateSocket);
  kenoEngine.attachNamespace(kenoNs, emitWalletUpdate);
  kenoNs.on('connection', (socket) => {
    const snap = kenoEngine.getStateSnapshot();
    socket.emit('keno:state', snap);
  });
  await kenoEngine.initialize();

  // 4. /ludo namespace
  const ludoNs = ioInstance.of('/ludo');
  ludoNs.use(authenticateSocket);
  setLudoWalletEmitter(emitWalletUpdate);

  ludoNs.on('connection', async (socket) => {
    const userId = socket.data.userId as number;
    userSocketCounts.set(userId, (userSocketCounts.get(userId) ?? 0) + 1);
    await socket.join(`user:${userId}`);

    try {
      const db = getDb();
      const activeRows = await db
        .select({ matchId: ludoMatches.id })
        .from(ludoMatchPlayers)
        .innerJoin(ludoMatches, eq(ludoMatches.id, ludoMatchPlayers.matchId))
        .where(and(eq(ludoMatchPlayers.userId, userId), eq(ludoMatches.status, 'active')))
        .limit(1);

      if (activeRows[0]) {
        const matchId = activeRows[0].matchId;
        await socket.join(`match:${matchId}`);
        await markLudoPlayerConnectivity(matchId, userId, true);
        const state = await loadLudoMatchState(matchId);
        if (state) {
          socket.emit('match:state', state);
          ludoNs.to(`match:${matchId}`).emit('match:state', state);
        }
      }
    } catch (err) {
      console.error('Ludo reconnect sync failed:', err);
    }

    socket.on('room:subscribe', async (roomCode: string) => {
      if (typeof roomCode === 'string' && roomCode.trim()) {
        await socket.join(`room:${roomCode.trim().toUpperCase()}`);
      }
    });

    socket.on('room:unsubscribe', async (roomCode: string) => {
      if (typeof roomCode === 'string' && roomCode.trim()) {
        await socket.leave(`room:${roomCode.trim().toUpperCase()}`);
      }
    });

    socket.on('match:join', async (matchId: number) => {
      if (!Number.isInteger(matchId)) return;
      const state = await loadLudoMatchState(matchId);
      if (!state || !state.players.some((p) => p.userId === userId)) return;
      await socket.join(`match:${matchId}`);
      await markLudoPlayerConnectivity(matchId, userId, true);
      const refreshed = await loadLudoMatchState(matchId);
      if (refreshed) ludoNs.to(`match:${matchId}`).emit('match:state', refreshed);
    });

    socket.on('match:roll', async (payload: { matchId: number }) => {
      if (!payload || !Number.isInteger(payload.matchId)) return;
      const res = await rollDiceForPlayer(payload.matchId, userId);
      if (!res.ok) {
        socket.emit('match:error', { message: res.error });
        return;
      }
      ludoNs.to(`match:${payload.matchId}`).emit('match:dice', {
        matchId: payload.matchId,
        userId,
        dice: res.dice,
        noValidMoves: res.noValidMoves,
        threeSixesPenalty: res.threeSixesPenalty,
      });
      ludoNs.to(`match:${payload.matchId}`).emit('match:state', res.state);
    });

    socket.on('match:move', async (payload: { matchId: number; tokenIndex: number }) => {
      if (!payload || !Number.isInteger(payload.matchId) || !Number.isInteger(payload.tokenIndex)) return;
      const res = await moveTokenForPlayer(payload.matchId, userId, payload.tokenIndex);
      if (!res.ok) {
        socket.emit('match:error', { message: res.error });
        return;
      }
      ludoNs.to(`match:${payload.matchId}`).emit('match:state', res.state);
      if (res.winnerUserId) {
        ludoNs.to(`match:${payload.matchId}`).emit('match:completed', {
          matchId: payload.matchId,
          winnerUserId: res.winnerUserId,
          prizePoolCents: res.state.prizePoolCents,
        });
      }
    });

    socket.on('match:resign', async (payload: { matchId: number }) => {
      if (!payload || !Number.isInteger(payload.matchId)) return;
      const res = await handleLudoForfeitOrTimeout(payload.matchId, userId, 'player_resigned');
      if (!res) return;
      ludoNs.to(`match:${payload.matchId}`).emit('match:state', res.state);
      if (res.settled && res.winnerUserId) {
        ludoNs.to(`match:${payload.matchId}`).emit('match:completed', {
          matchId: payload.matchId,
          winnerUserId: res.winnerUserId,
          prizePoolCents: res.state.prizePoolCents,
        });
      }
    });

    socket.on('disconnect', async () => {
      const remaining = Math.max(0, (userSocketCounts.get(userId) ?? 1) - 1);
      if (remaining === 0) {
        userSocketCounts.delete(userId);
        try {
          const db = getDb();
          const activeRows = await db
            .select({ matchId: ludoMatches.id })
            .from(ludoMatchPlayers)
            .innerJoin(ludoMatches, eq(ludoMatches.id, ludoMatchPlayers.matchId))
            .where(and(eq(ludoMatchPlayers.userId, userId), eq(ludoMatches.status, 'active')))
            .limit(1);
          if (activeRows[0]) {
            const matchId = activeRows[0].matchId;
            await markLudoPlayerConnectivity(matchId, userId, false);
            const state = await loadLudoMatchState(matchId);
            if (state) ludoNs.to(`match:${matchId}`).emit('match:state', state);
          }
        } catch (err) {
          console.error('Ludo disconnect cleanup failed:', err);
        }
      } else {
        userSocketCounts.set(userId, remaining);
      }
    });
  });

  startLudoSweeper();
  return ioInstance;
}

async function markLudoPlayerConnectivity(matchId: number, userId: number, connected: boolean) {
  const db = getDb();
  await db
    .update(ludoMatchPlayers)
    .set({ isConnected: connected, disconnectedAt: connected ? null : new Date() })
    .where(and(eq(ludoMatchPlayers.matchId, matchId), eq(ludoMatchPlayers.userId, userId)));

  const state = await loadLudoMatchState(matchId);
  if (!state) return;
  const target = state.players.find((p) => p.userId === userId);
  if (target) {
    target.isConnected = connected;
    await saveLudoMatchState(state);
  }
}

function startLudoSweeper() {
  if (sweeperTimer) clearInterval(sweeperTimer);
  sweeperTimer = setInterval(async () => {
    const ludoNs = ioInstance?.of('/ludo');
    if (!ludoNs) return;
    try {
      const db = getDb();
      const settings = await getLudoSettings();

      const expiredMatches = await db
        .select({ id: ludoMatches.id })
        .from(ludoMatches)
        .where(and(eq(ludoMatches.status, 'active'), lt(ludoMatches.turnDeadlineAt, new Date())));

      for (const m of expiredMatches) {
        const res = await processLudoExpiredTurn(m.id);
        if (res) {
          ludoNs.to(`match:${m.id}`).emit('match:state', res.state);
          if (res.settled && res.winnerUserId) {
            ludoNs.to(`match:${m.id}`).emit('match:completed', {
              matchId: m.id,
              winnerUserId: res.winnerUserId,
              prizePoolCents: res.state.prizePoolCents,
            });
          }
        }
      }

      const graceCutoff = new Date(Date.now() - settings.reconnectGraceSeconds * 1000);
      const staleDisconnects = await db
        .select({ matchId: ludoMatchPlayers.matchId, userId: ludoMatchPlayers.userId })
        .from(ludoMatchPlayers)
        .innerJoin(ludoMatches, eq(ludoMatches.id, ludoMatchPlayers.matchId))
        .where(
          and(
            eq(ludoMatches.status, 'active'),
            eq(ludoMatchPlayers.isConnected, false),
            lt(ludoMatchPlayers.disconnectedAt, graceCutoff)
          )
        );

      for (const row of staleDisconnects) {
        const res = await handleLudoForfeitOrTimeout(row.matchId, row.userId, 'disconnect_grace');
        if (res) {
          ludoNs.to(`match:${row.matchId}`).emit('match:state', res.state);
          if (res.settled && res.winnerUserId) {
            ludoNs.to(`match:${row.matchId}`).emit('match:completed', {
              matchId: row.matchId,
              winnerUserId: res.winnerUserId,
              prizePoolCents: res.state.prizePoolCents,
            });
          }
        }
      }

      const mmCutoff = new Date(Date.now() - settings.matchmakingTimeoutSeconds * 1000);
      const expiredQueue = await db
        .select({ userId: ludoMatchmakingQueue.userId })
        .from(ludoMatchmakingQueue)
        .where(lt(ludoMatchmakingQueue.createdAt, mmCutoff));

      if (expiredQueue.length > 0) {
        await db.delete(ludoMatchmakingQueue).where(lt(ludoMatchmakingQueue.createdAt, mmCutoff));
        for (const item of expiredQueue) {
          ludoNs.to(`user:${item.userId}`).emit('matchmaking:timeout', {
            message: 'No opponents found within search window. Try another entry tier.',
          });
        }
      }
    } catch (err) {
      console.error('Ludo sweeper error:', err);
    }
  }, 2500);
}
