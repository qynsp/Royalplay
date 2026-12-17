import crypto from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '../../db/index.ts';
import {
  ludoMatchmakingQueue,
  ludoRoomMembers,
  ludoRooms,
  users,
} from '../../db/schema.ts';
import { getSeatColors } from '../../shared/ludo.ts';
import { getWalletByUserId } from '../core/walletService.ts';
import {
  createLudoMatchFromParticipants,
  getActiveLudoMatchForUser,
  getLudoSettings,
} from './ludoEngine.ts';

function generateRoomCode(): string {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

export async function getLudoRoomDetails(roomCode: string) {
  const db = getDb();
  const code = roomCode.trim().toUpperCase();
  const [room] = await db.select().from(ludoRooms).where(eq(ludoRooms.roomCode, code)).limit(1);
  if (!room) return null;

  const members = await db
    .select({
      userId: ludoRoomMembers.userId,
      seatIndex: ludoRoomMembers.seatIndex,
      isReady: ludoRoomMembers.isReady,
      username: users.username,
      firstName: users.firstName,
      photoUrl: users.photoUrl,
    })
    .from(ludoRoomMembers)
    .innerJoin(users, eq(users.id, ludoRoomMembers.userId))
    .where(eq(ludoRoomMembers.roomId, room.id))
    .orderBy(asc(ludoRoomMembers.seatIndex));

  const colors = getSeatColors(room.maxPlayers === 4 ? 4 : 2);
  return {
    id: room.id,
    roomCode: room.roomCode,
    ownerUserId: room.ownerUserId,
    mode: room.mode,
    maxPlayers: room.maxPlayers,
    entryFeeCents: room.entryFeeCents,
    status: room.status,
    members: members.map((m) => ({
      ...m,
      color: colors[m.seatIndex] ?? 'red',
    })),
  };
}

export async function joinLudoMatchmaking(params: {
  userId: number;
  maxPlayers: 2 | 4;
  entryFeeCents: number;
}) {
  const settings = await getLudoSettings();
  if (params.maxPlayers === 2 && !settings.twoPlayerEnabled) {
    return { ok: false as const, status: 400, error: '2-player mode is currently disabled.' };
  }
  if (params.maxPlayers === 4 && !settings.fourPlayerEnabled) {
    return { ok: false as const, status: 400, error: '4-player mode is currently disabled.' };
  }
  if (params.entryFeeCents < settings.minEntryCents || params.entryFeeCents > settings.maxEntryCents) {
    return { ok: false as const, status: 400, error: 'Entry fee outside allowed range.' };
  }

  const active = await getActiveLudoMatchForUser(params.userId);
  if (active) {
    return { ok: false as const, status: 409, error: 'Finish your active Ludo match first.' };
  }

  const wallet = await getWalletByUserId(params.userId);
  if (wallet.availableCents < params.entryFeeCents) {
    return { ok: false as const, status: 400, error: 'Insufficient available wallet balance.' };
  }

  const db = getDb();
  await db.delete(ludoMatchmakingQueue).where(eq(ludoMatchmakingQueue.userId, params.userId));
  await db.insert(ludoMatchmakingQueue).values({
    userId: params.userId,
    maxPlayers: params.maxPlayers,
    entryFeeCents: params.entryFeeCents,
    status: 'searching',
  });

  const candidates = await db
    .select()
    .from(ludoMatchmakingQueue)
    .where(
      and(
        eq(ludoMatchmakingQueue.status, 'searching'),
        eq(ludoMatchmakingQueue.maxPlayers, params.maxPlayers),
        eq(ludoMatchmakingQueue.entryFeeCents, params.entryFeeCents)
      )
    )
    .orderBy(asc(ludoMatchmakingQueue.createdAt));

  if (candidates.length >= params.maxPlayers) {
    const selected = candidates.slice(0, params.maxPlayers);
    const selectedIds = selected.map((c) => c.userId);

    for (const uid of selectedIds) {
      await db.delete(ludoMatchmakingQueue).where(eq(ludoMatchmakingQueue.userId, uid));
    }

    const created = await createLudoMatchFromParticipants({
      mode: 'quick',
      roomId: null,
      maxPlayers: params.maxPlayers,
      entryFeeCents: params.entryFeeCents,
      userIds: selectedIds,
    });

    return {
      ok: true as const,
      matched: true as const,
      match: created.match,
      state: created.state,
      userIds: selectedIds,
    };
  }

  return {
    ok: true as const,
    matched: false as const,
    queueCount: candidates.length,
    needed: params.maxPlayers,
  };
}

export async function cancelLudoMatchmaking(userId: number) {
  await getDb().delete(ludoMatchmakingQueue).where(eq(ludoMatchmakingQueue.userId, userId));
  return { ok: true as const };
}

export async function createPrivateLudoRoom(params: {
  userId: number;
  maxPlayers: 2 | 4;
  entryFeeCents: number;
}) {
  const settings = await getLudoSettings();
  if (params.entryFeeCents < settings.minEntryCents || params.entryFeeCents > settings.maxEntryCents) {
    return { ok: false as const, status: 400, error: 'Entry fee outside allowed range.' };
  }

  const active = await getActiveLudoMatchForUser(params.userId);
  if (active) {
    return { ok: false as const, status: 409, error: 'You already have an active Ludo match.' };
  }

  const wallet = await getWalletByUserId(params.userId);
  if (wallet.availableCents < params.entryFeeCents) {
    return { ok: false as const, status: 400, error: 'Insufficient available balance.' };
  }

  const db = getDb();
  let roomCode = generateRoomCode();
  for (let i = 0; i < 5; i++) {
    const existing = await db
      .select({ id: ludoRooms.id })
      .from(ludoRooms)
      .where(eq(ludoRooms.roomCode, roomCode))
      .limit(1);
    if (!existing[0]) break;
    roomCode = generateRoomCode();
  }

  await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(ludoRooms)
      .values({
        roomCode,
        ownerUserId: params.userId,
        mode: 'private',
        maxPlayers: params.maxPlayers,
        entryFeeCents: params.entryFeeCents,
        status: 'waiting',
        settingsJson: { turnTimeoutSeconds: settings.turnTimeoutSeconds },
      })
      .returning();

    await tx.insert(ludoRoomMembers).values({
      roomId: inserted.id,
      userId: params.userId,
      seatIndex: 0,
      isReady: true,
    });
  });

  const room = await getLudoRoomDetails(roomCode);
  return { ok: true as const, room: room! };
}

export async function joinPrivateLudoRoom(params: { userId: number; roomCode: string }) {
  const active = await getActiveLudoMatchForUser(params.userId);
  if (active) {
    return { ok: false as const, status: 409, error: 'Finish your active match first.' };
  }

  const db = getDb();
  const code = params.roomCode.trim().toUpperCase();
  const [room] = await db.select().from(ludoRooms).where(eq(ludoRooms.roomCode, code)).limit(1);
  if (!room) {
    return { ok: false as const, status: 404, error: 'Private room not found.' };
  }
  if (room.status !== 'waiting') {
    return { ok: false as const, status: 409, error: 'This room is no longer accepting players.' };
  }

  const members = await db
    .select()
    .from(ludoRoomMembers)
    .where(eq(ludoRoomMembers.roomId, room.id))
    .orderBy(asc(ludoRoomMembers.seatIndex));

  if (members.some((m) => m.userId === params.userId)) {
    return { ok: true as const, room: (await getLudoRoomDetails(code))! };
  }
  if (members.length >= room.maxPlayers) {
    return { ok: false as const, status: 409, error: 'Room is full.' };
  }

  const wallet = await getWalletByUserId(params.userId);
  if (wallet.availableCents < room.entryFeeCents) {
    return { ok: false as const, status: 400, error: 'Insufficient balance for room entry fee.' };
  }

  const usedSeats = new Set(members.map((m) => m.seatIndex));
  let seat = 0;
  while (usedSeats.has(seat)) seat++;

  await db.insert(ludoRoomMembers).values({
    roomId: room.id,
    userId: params.userId,
    seatIndex: seat,
    isReady: false,
  });

  return { ok: true as const, room: (await getLudoRoomDetails(code))! };
}

export async function toggleLudoRoomReady(params: { userId: number; roomCode: string }) {
  const db = getDb();
  const code = params.roomCode.trim().toUpperCase();
  const [room] = await db.select().from(ludoRooms).where(eq(ludoRooms.roomCode, code)).limit(1);
  if (!room || room.status !== 'waiting') {
    return { ok: false as const, status: 404, error: 'Waiting room not found.' };
  }

  const [member] = await db
    .select()
    .from(ludoRoomMembers)
    .where(and(eq(ludoRoomMembers.roomId, room.id), eq(ludoRoomMembers.userId, params.userId)))
    .limit(1);

  if (!member) {
    return { ok: false as const, status: 403, error: 'You are not in this room.' };
  }

  await db
    .update(ludoRoomMembers)
    .set({ isReady: !member.isReady })
    .where(eq(ludoRoomMembers.id, member.id));

  return { ok: true as const, room: (await getLudoRoomDetails(code))! };
}

export async function leavePrivateLudoRoom(params: { userId: number; roomCode: string }) {
  const db = getDb();
  const code = params.roomCode.trim().toUpperCase();
  const [room] = await db.select().from(ludoRooms).where(eq(ludoRooms.roomCode, code)).limit(1);
  if (!room) {
    return { ok: false as const, status: 404, error: 'Room not found.' };
  }
  if (room.status !== 'waiting') {
    return { ok: false as const, status: 409, error: 'Match already started.' };
  }

  await db
    .delete(ludoRoomMembers)
    .where(and(eq(ludoRoomMembers.roomId, room.id), eq(ludoRoomMembers.userId, params.userId)));

  const remaining = await db
    .select()
    .from(ludoRoomMembers)
    .where(eq(ludoRoomMembers.roomId, room.id))
    .orderBy(asc(ludoRoomMembers.seatIndex));

  if (remaining.length === 0) {
    await db
      .update(ludoRooms)
      .set({ status: 'closed', updatedAt: new Date() })
      .where(eq(ludoRooms.id, room.id));
    return { ok: true as const, closed: true as const, room: null };
  }

  if (room.ownerUserId === params.userId) {
    await db
      .update(ludoRooms)
      .set({ ownerUserId: remaining[0].userId, updatedAt: new Date() })
      .where(eq(ludoRooms.id, room.id));
    await db
      .update(ludoRoomMembers)
      .set({ isReady: true })
      .where(eq(ludoRoomMembers.id, remaining[0].id));
  }

  return { ok: true as const, closed: false as const, room: (await getLudoRoomDetails(code))! };
}

export async function startPrivateLudoRoom(params: { userId: number; roomCode: string }) {
  const db = getDb();
  const code = params.roomCode.trim().toUpperCase();
  const [room] = await db.select().from(ludoRooms).where(eq(ludoRooms.roomCode, code)).limit(1);
  if (!room || room.status !== 'waiting') {
    return { ok: false as const, status: 404, error: 'Waiting room not found.' };
  }
  if (room.ownerUserId !== params.userId) {
    return { ok: false as const, status: 403, error: 'Only the room host can start.' };
  }

  const members = await db
    .select()
    .from(ludoRoomMembers)
    .where(eq(ludoRoomMembers.roomId, room.id))
    .orderBy(asc(ludoRoomMembers.seatIndex));

  if (members.length < 2) {
    return { ok: false as const, status: 400, error: 'At least 2 players are required.' };
  }
  if (room.maxPlayers === 4 && members.length !== 4 && members.length !== 2) {
    return { ok: false as const, status: 400, error: 'A 4-player room needs 2 or 4 players.' };
  }
  if (members.some((m) => !m.isReady)) {
    return { ok: false as const, status: 400, error: 'All seated players must be ready.' };
  }

  const effectiveMax = (members.length === 2 ? 2 : 4) as 2 | 4;
  const created = await createLudoMatchFromParticipants({
    mode: 'private',
    roomId: room.id,
    maxPlayers: effectiveMax,
    entryFeeCents: room.entryFeeCents,
    userIds: members.map((m) => m.userId),
  });

  return {
    ok: true as const,
    match: created.match,
    state: created.state,
    userIds: members.map((m) => m.userId),
  };
}
