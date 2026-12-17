import { Router } from 'express';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { getDb } from '../../db/index.ts';
import { ludoMatchmakingQueue, ludoRoomMembers, ludoRooms } from '../../db/schema.ts';
import { requirePlayerAuth, type AuthenticatedPlayerRequest } from '../core/auth.ts';
import {
  getActiveLudoMatchForUser,
  getLudoSettings,
  loadLudoMatchState,
} from '../games/ludoEngine.ts';
import {
  cancelLudoMatchmaking,
  createPrivateLudoRoom,
  getLudoRoomDetails,
  joinLudoMatchmaking,
  joinPrivateLudoRoom,
  leavePrivateLudoRoom,
  startPrivateLudoRoom,
  toggleLudoRoomReady,
} from '../games/ludoMatchmaking.ts';
import { emitLudoMatchFound, emitLudoRoomUpdate, getSocketIO } from '../socket.ts';

export const ludoRouter = Router();

ludoRouter.get('/lobby', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const db = getDb();
  const [settings, activeMatch, mmRows, memberRows] = await Promise.all([
    getLudoSettings(),
    getActiveLudoMatchForUser(req.player!.id),
    db
      .select()
      .from(ludoMatchmakingQueue)
      .where(eq(ludoMatchmakingQueue.userId, req.player!.id))
      .limit(1),
    db
      .select({ roomCode: ludoRooms.roomCode, status: ludoRooms.status })
      .from(ludoRoomMembers)
      .innerJoin(ludoRooms, eq(ludoRooms.id, ludoRoomMembers.roomId))
      .where(eq(ludoRoomMembers.userId, req.player!.id))
      .limit(1),
  ]);

  const activeRoom =
    memberRows[0] && memberRows[0].status === 'waiting'
      ? await getLudoRoomDetails(memberRows[0].roomCode)
      : null;

  res.json({
    settings,
    activeMatch: activeMatch?.state ?? null,
    matchmaking: mmRows[0] ?? null,
    activeRoom,
  });
});

ludoRouter.post('/matchmaking/join', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const schema = z.object({
    maxPlayers: z.union([z.literal(2), z.literal(4)]),
    entryFeeCents: z.number().int().nonnegative(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid matchmaking parameters.' });
    return;
  }

  const result = await joinLudoMatchmaking({
    userId: req.player!.id,
    maxPlayers: parsed.data.maxPlayers,
    entryFeeCents: parsed.data.entryFeeCents,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  if (result.matched) {
    emitLudoMatchFound(result.userIds, result.state);
  }
  res.json(result);
});

ludoRouter.post('/matchmaking/cancel', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  await cancelLudoMatchmaking(req.player!.id);
  res.json({ ok: true });
});

ludoRouter.post('/rooms', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const schema = z.object({
    maxPlayers: z.union([z.literal(2), z.literal(4)]),
    entryFeeCents: z.number().int().nonnegative(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid room parameters.' });
    return;
  }

  const result = await createPrivateLudoRoom({
    userId: req.player!.id,
    maxPlayers: parsed.data.maxPlayers,
    entryFeeCents: parsed.data.entryFeeCents,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.status(201).json({ room: result.room });
});

ludoRouter.get('/rooms/:code', requirePlayerAuth, async (req, res) => {
  const room = await getLudoRoomDetails(String(req.params.code));
  if (!room) {
    res.status(404).json({ error: 'Private room not found.' });
    return;
  }
  res.json({ room });
});

ludoRouter.post('/rooms/:code/join', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const result = await joinPrivateLudoRoom({
    userId: req.player!.id,
    roomCode: String(req.params.code),
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  emitLudoRoomUpdate(result.room.roomCode, result.room);
  res.json({ room: result.room });
});

ludoRouter.post('/rooms/:code/ready', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const result = await toggleLudoRoomReady({
    userId: req.player!.id,
    roomCode: String(req.params.code),
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  emitLudoRoomUpdate(result.room.roomCode, result.room);
  res.json({ room: result.room });
});

ludoRouter.post('/rooms/:code/leave', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const code = String(req.params.code).toUpperCase();
  const result = await leavePrivateLudoRoom({ userId: req.player!.id, roomCode: code });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  emitLudoRoomUpdate(code, result.room);
  res.json(result);
});

ludoRouter.post('/rooms/:code/start', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const code = String(req.params.code).toUpperCase();
  const result = await startPrivateLudoRoom({ userId: req.player!.id, roomCode: code });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  getSocketIO()?.of('/ludo').to(`room:${code}`).emit('room:match_started', { state: result.state });
  emitLudoMatchFound(result.userIds, result.state);
  res.json({ state: result.state });
});

ludoRouter.get('/matches/:id', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const matchId = Number(req.params.id);
  if (!Number.isInteger(matchId)) {
    res.status(400).json({ error: 'Invalid match ID.' });
    return;
  }
  const state = await loadLudoMatchState(matchId);
  if (!state || !state.players.some((p) => p.userId === req.player!.id)) {
    res.status(404).json({ error: 'Match not found.' });
    return;
  }
  res.json({ state });
});
