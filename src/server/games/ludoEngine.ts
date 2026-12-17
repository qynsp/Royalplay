import crypto from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { getDb } from '../../db/index.ts';
import {
  ludoGameEvents,
  ludoGameStates,
  ludoMatches,
  ludoMatchPlayers,
  ludoMatchResults,
  ludoRooms,
  ludoSettings,
  users,
} from '../../db/schema.ts';
import {
  getGlobalTrackIndex,
  getSeatColors,
  getValidTokenIndices,
  SAFE_TRACK_INDICES,
  type LudoGameState,
  type PlayerTokensState,
} from '../../shared/ludo.ts';
import {
  commitReservedFunds,
  creditAvailableFunds,
  refundReservedFunds,
  reserveFunds,
} from '../core/walletService.ts';

let onWalletBalanceChanged:
  | ((userId: number, wallet: { availableCents: number; reservedCents: number }) => void)
  | null = null;

export function setLudoWalletEmitter(
  emitter: (userId: number, wallet: { availableCents: number; reservedCents: number }) => void
) {
  onWalletBalanceChanged = emitter;
}

export async function getLudoSettings() {
  const db = getDb();
  const rows = await db.select().from(ludoSettings).where(eq(ludoSettings.id, 1)).limit(1);
  if (rows[0]) return rows[0];
  const [created] = await db.insert(ludoSettings).values({ id: 1 }).onConflictDoNothing().returning();
  return created ?? (await db.select().from(ludoSettings).where(eq(ludoSettings.id, 1)).limit(1))[0]!;
}

export async function createLudoMatchFromParticipants(params: {
  mode: 'quick' | 'private';
  roomId: number | null;
  maxPlayers: 2 | 4;
  entryFeeCents: number;
  userIds: number[];
}) {
  const db = getDb();
  const settings = await getLudoSettings();
  const colors = getSeatColors(params.maxPlayers);
  const matchCode = `LD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const totalPot = params.entryFeeCents * params.userIds.length;
  const commissionCents = Math.floor((totalPot * settings.commissionPercent) / 100);
  const prizePoolCents = totalPot - commissionCents;

  return db.transaction(async (tx) => {
    const playerRecords = await tx
      .select()
      .from(users)
      .where(sql`${users.id} IN (${sql.join(params.userIds.map((id) => sql`${id}`), sql`, `)})`);

    const userMap = new Map(playerRecords.map((u) => [u.id, u]));

    const firstUserId = params.userIds[0];
    const deadline = new Date(Date.now() + settings.turnTimeoutSeconds * 1000);

    const [match] = await tx
      .insert(ludoMatches)
      .values({
        matchCode,
        roomId: params.roomId,
        mode: params.mode,
        maxPlayers: params.maxPlayers,
        entryFeeCents: params.entryFeeCents,
        prizePoolCents,
        commissionCents,
        status: 'active',
        currentTurnUserId: firstUserId,
        turnDeadlineAt: deadline,
      })
      .returning();

    if (params.entryFeeCents > 0) {
      for (const uid of params.userIds) {
        const res = await reserveFunds(
          {
            userId: uid,
            gameCode: 'ludo',
            amountCents: params.entryFeeCents,
            idempotencyKey: `ludo:lock:${match.id}:${uid}`,
            gameRoundId: String(match.id),
            relatedType: 'ludo_match',
            relatedId: matchCode,
            description: `Ludo Match ${matchCode} entry stake locked`,
          },
          tx
        );
        if (!res.ok) {
          throw new Error(`INSUFFICIENT_FUNDS:${uid}`);
        }
        onWalletBalanceChanged?.(uid, {
          availableCents: res.wallet.availableCents,
          reservedCents: res.wallet.reservedCents,
        });
      }
    }

    const playersState: PlayerTokensState[] = [];
    for (let i = 0; i < params.userIds.length; i++) {
      const uid = params.userIds[i];
      const u = userMap.get(uid)!;
      const color = colors[i];

      await tx.insert(ludoMatchPlayers).values({
        matchId: match.id,
        userId: uid,
        seatIndex: i,
        color,
        entryLockedCents: params.entryFeeCents,
        entrySettled: false,
        isConnected: true,
        consecutiveTimeouts: 0,
      });

      playersState.push({
        userId: uid,
        username: u.username,
        firstName: u.firstName,
        photoUrl: u.photoUrl,
        seatIndex: i,
        color,
        tokens: [-1, -1, -1, -1],
        isConnected: true,
        consecutiveTimeouts: 0,
        forfeited: false,
      });
    }

    const initialState: LudoGameState = {
      matchId: match.id,
      matchCode,
      mode: params.mode,
      maxPlayers: params.maxPlayers,
      entryFeeCents: params.entryFeeCents,
      prizePoolCents,
      commissionCents,
      phase: 'waiting_roll',
      turnNumber: 1,
      currentTurnIndex: 0,
      currentTurnUserId: firstUserId,
      lastDice: null,
      consecutiveSixes: 0,
      validTokenIndices: [],
      winnerUserId: null,
      turnDeadlineAt: deadline.toISOString(),
      players: playersState,
      lastActionSummary: 'Match started. Roll the dice!',
    };

    await tx.insert(ludoGameStates).values({
      matchId: match.id,
      stateJson: initialState as unknown as Record<string, unknown>,
      turnNumber: 1,
      phase: 'waiting_roll',
      lastDice: null,
      consecutiveSixes: 0,
    });

    await tx.insert(ludoGameEvents).values({
      matchId: match.id,
      seq: 1,
      userId: firstUserId,
      eventType: 'match_started',
      payloadJson: { mode: params.mode, maxPlayers: params.maxPlayers, entryFeeCents: params.entryFeeCents },
    });

    if (params.roomId) {
      await tx
        .update(ludoRooms)
        .set({ status: 'started', updatedAt: new Date() })
        .where(eq(ludoRooms.id, params.roomId));
    }

    return { match, state: initialState };
  });
}

export async function loadLudoMatchState(matchId: number): Promise<LudoGameState | null> {
  const db = getDb();
  const rows = await db
    .select()
    .from(ludoGameStates)
    .where(eq(ludoGameStates.matchId, matchId))
    .limit(1);
  if (!rows[0]) return null;
  return rows[0].stateJson as unknown as LudoGameState;
}

export async function saveLudoMatchState(state: LudoGameState) {
  const db = getDb();
  await db
    .update(ludoGameStates)
    .set({
      stateJson: state as unknown as Record<string, unknown>,
      turnNumber: state.turnNumber,
      phase: state.phase,
      lastDice: state.lastDice,
      consecutiveSixes: state.consecutiveSixes,
      updatedAt: new Date(),
    })
    .where(eq(ludoGameStates.matchId, state.matchId));
}

async function appendGameEvent(
  matchId: number,
  userId: number | null,
  eventType: string,
  payloadJson: Record<string, unknown>
) {
  const db = getDb();
  const existing = await db
    .select({ seq: ludoGameEvents.seq })
    .from(ludoGameEvents)
    .where(eq(ludoGameEvents.matchId, matchId));
  const seq = existing.length + 1;
  await db.insert(ludoGameEvents).values({ matchId, seq, userId, eventType, payloadJson });
}

function advanceTurn(state: LudoGameState, turnTimeoutSeconds: number): LudoGameState {
  const total = state.players.length;
  let nextIdx = state.currentTurnIndex;
  for (let i = 1; i <= total; i++) {
    const candidate = (state.currentTurnIndex + i) % total;
    if (!state.players[candidate].forfeited) {
      nextIdx = candidate;
      break;
    }
  }
  const deadline = new Date(Date.now() + turnTimeoutSeconds * 1000);
  return {
    ...state,
    phase: 'waiting_roll',
    turnNumber: state.turnNumber + 1,
    currentTurnIndex: nextIdx,
    currentTurnUserId: state.players[nextIdx].userId,
    lastDice: null,
    consecutiveSixes: 0,
    validTokenIndices: [],
    turnDeadlineAt: deadline.toISOString(),
  };
}

export async function settleCompletedLudoMatch(params: {
  matchId: number;
  winnerUserId: number;
  finalizedBy: 'engine' | 'admin';
  notes?: string;
}) {
  const db = getDb();
  return db.transaction(async (tx) => {
    const existingResult = await tx
      .select()
      .from(ludoMatchResults)
      .where(eq(ludoMatchResults.matchId, params.matchId))
      .limit(1);
    if (existingResult[0]) {
      return { alreadySettled: true as const, result: existingResult[0] };
    }

    const [match] = await tx
      .select()
      .from(ludoMatches)
      .where(eq(ludoMatches.id, params.matchId))
      .limit(1);
    if (!match) throw new Error('Match not found.');

    const players = await tx
      .select()
      .from(ludoMatchPlayers)
      .where(eq(ludoMatchPlayers.matchId, params.matchId));

    for (const p of players) {
      if (!p.entrySettled && p.entryLockedCents > 0) {
        const commitRes = await commitReservedFunds(
          {
            userId: p.userId,
            gameCode: 'ludo',
            amountCents: p.entryLockedCents,
            idempotencyKey: `ludo:commit:${match.id}:${p.userId}`,
            gameRoundId: String(match.id),
            relatedType: 'ludo_match',
            relatedId: match.matchCode,
            description: `Ludo Match ${match.matchCode} entry stake settled`,
          },
          tx
        );
        if (commitRes.ok) {
          onWalletBalanceChanged?.(p.userId, {
            availableCents: commitRes.wallet.availableCents,
            reservedCents: commitRes.wallet.reservedCents,
          });
        }
      }

      await tx
        .update(ludoMatchPlayers)
        .set({
          entrySettled: true,
          finishedRank: p.userId === params.winnerUserId ? 1 : p.finishedRank ?? 2,
        })
        .where(eq(ludoMatchPlayers.id, p.id));

      const isWinner = p.userId === params.winnerUserId;
      await tx
        .update(users)
        .set({
          totalGamesPlayed: sql`${users.totalGamesPlayed} + 1`,
          ...(isWinner ? { totalGamesWon: sql`${users.totalGamesWon} + 1` } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, p.userId));
    }

    const payoutCents = match.prizePoolCents;
    if (payoutCents > 0) {
      const winRes = await creditAvailableFunds(
        {
          userId: params.winnerUserId,
          gameCode: 'ludo',
          amountCents: payoutCents,
          idempotencyKey: `ludo:win:${match.id}:${params.winnerUserId}`,
          gameRoundId: String(match.id),
          relatedType: 'ludo_match',
          relatedId: match.matchCode,
          txType: 'win_payout',
          description: `Winner prize for Ludo Match ${match.matchCode}`,
        },
        tx
      );
      if (winRes.ok) {
        onWalletBalanceChanged?.(params.winnerUserId, {
          availableCents: winRes.wallet.availableCents,
          reservedCents: winRes.wallet.reservedCents,
        });
      }
    }

    await tx
      .update(ludoMatches)
      .set({ status: 'completed', winnerUserId: params.winnerUserId, endedAt: new Date() })
      .where(eq(ludoMatches.id, match.id));

    const [inserted] = await tx
      .insert(ludoMatchResults)
      .values({
        matchId: match.id,
        winnerUserId: params.winnerUserId,
        prizePoolCents: match.prizePoolCents,
        commissionCents: match.commissionCents,
        payoutCents,
        settlementStatus: 'paid',
        finalizedBy: params.finalizedBy,
        notes: params.notes ?? null,
      })
      .returning();

    return { alreadySettled: false as const, result: inserted };
  });
}

export async function cancelAndRefundLudoMatch(params: {
  matchId: number;
  finalizedBy: 'engine' | 'admin';
  notes: string;
}) {
  const db = getDb();
  return db.transaction(async (tx) => {
    const existingResult = await tx
      .select()
      .from(ludoMatchResults)
      .where(eq(ludoMatchResults.matchId, params.matchId))
      .limit(1);
    if (existingResult[0]) {
      return { alreadySettled: true as const, result: existingResult[0] };
    }

    const [match] = await tx
      .select()
      .from(ludoMatches)
      .where(eq(ludoMatches.id, params.matchId))
      .limit(1);
    if (!match) throw new Error('Match not found.');

    const players = await tx
      .select()
      .from(ludoMatchPlayers)
      .where(eq(ludoMatchPlayers.matchId, params.matchId));

    for (const p of players) {
      if (!p.entrySettled && p.entryLockedCents > 0) {
        const refRes = await refundReservedFunds(
          {
            userId: p.userId,
            gameCode: 'ludo',
            amountCents: p.entryLockedCents,
            idempotencyKey: `ludo:refund:${match.id}:${p.userId}`,
            gameRoundId: String(match.id),
            relatedType: 'ludo_match',
            relatedId: match.matchCode,
            description: `Refund for cancelled Ludo Match ${match.matchCode}`,
          },
          tx
        );
        if (refRes.ok) {
          onWalletBalanceChanged?.(p.userId, {
            availableCents: refRes.wallet.availableCents,
            reservedCents: refRes.wallet.reservedCents,
          });
        }
      }
      await tx
        .update(ludoMatchPlayers)
        .set({ entrySettled: true })
        .where(eq(ludoMatchPlayers.id, p.id));
    }

    await tx
      .update(ludoMatches)
      .set({ status: 'cancelled', endedAt: new Date() })
      .where(eq(ludoMatches.id, match.id));

    const [inserted] = await tx
      .insert(ludoMatchResults)
      .values({
        matchId: match.id,
        winnerUserId: null,
        prizePoolCents: match.prizePoolCents,
        commissionCents: 0,
        payoutCents: 0,
        settlementStatus: 'refunded',
        finalizedBy: params.finalizedBy,
        notes: params.notes,
      })
      .returning();

    return { alreadySettled: false as const, result: inserted };
  });
}

export async function rollDiceForPlayer(matchId: number, userId: number) {
  const db = getDb();
  const settings = await getLudoSettings();
  const state = await loadLudoMatchState(matchId);

  if (!state || state.phase === 'completed') {
    return { ok: false as const, error: 'Match is not active.' };
  }
  if (state.currentTurnUserId !== userId) {
    return { ok: false as const, error: 'Not your turn.' };
  }
  if (state.phase !== 'waiting_roll') {
    return { ok: false as const, error: 'Select a token to move first.' };
  }

  const dice = crypto.randomInt(1, 7);
  const currentPlayer = state.players[state.currentTurnIndex];
  const nextSixes = dice === 6 ? state.consecutiveSixes + 1 : 0;

  if (nextSixes >= 3) {
    let nextState: LudoGameState = {
      ...state,
      lastDice: dice,
      lastActionSummary: `${currentPlayer.firstName} rolled three 6s — turn forfeited!`,
    };
    nextState = advanceTurn(nextState, settings.turnTimeoutSeconds);
    await saveLudoMatchState(nextState);
    await db
      .update(ludoMatches)
      .set({
        currentTurnUserId: nextState.currentTurnUserId,
        turnDeadlineAt: new Date(nextState.turnDeadlineAt!),
      })
      .where(eq(ludoMatches.id, matchId));
    await appendGameEvent(matchId, userId, 'three_sixes_penalty', { dice });
    return { ok: true as const, dice, state: nextState, noValidMoves: true, threeSixesPenalty: true };
  }

  const validTokenIndices = getValidTokenIndices(currentPlayer.tokens, dice);
  if (validTokenIndices.length === 0) {
    let nextState: LudoGameState = {
      ...state,
      lastDice: dice,
      lastActionSummary: `${currentPlayer.firstName} rolled ${dice} with no legal move.`,
    };
    nextState = advanceTurn(nextState, settings.turnTimeoutSeconds);
    await saveLudoMatchState(nextState);
    await db
      .update(ludoMatches)
      .set({
        currentTurnUserId: nextState.currentTurnUserId,
        turnDeadlineAt: new Date(nextState.turnDeadlineAt!),
      })
      .where(eq(ludoMatches.id, matchId));
    await appendGameEvent(matchId, userId, 'dice_rolled_no_move', { dice });
    return { ok: true as const, dice, state: nextState, noValidMoves: true, threeSixesPenalty: false };
  }

  const deadline = new Date(Date.now() + settings.turnTimeoutSeconds * 1000);
  const nextState: LudoGameState = {
    ...state,
    phase: 'waiting_move',
    lastDice: dice,
    consecutiveSixes: nextSixes,
    validTokenIndices,
    turnDeadlineAt: deadline.toISOString(),
    lastActionSummary: `${currentPlayer.firstName} rolled ${dice}. Choose a token.`,
  };

  await saveLudoMatchState(nextState);
  await db
    .update(ludoMatches)
    .set({ turnDeadlineAt: deadline })
    .where(eq(ludoMatches.id, matchId));
  await appendGameEvent(matchId, userId, 'dice_rolled', { dice, validTokenIndices });
  return { ok: true as const, dice, state: nextState, noValidMoves: false, threeSixesPenalty: false };
}

export async function moveTokenForPlayer(matchId: number, userId: number, tokenIndex: number) {
  const db = getDb();
  const settings = await getLudoSettings();
  const state = await loadLudoMatchState(matchId);

  if (!state || state.phase !== 'waiting_move' || state.lastDice === null) {
    return { ok: false as const, error: 'Roll the dice before moving a token.' };
  }
  if (state.currentTurnUserId !== userId) {
    return { ok: false as const, error: 'Not your turn.' };
  }
  if (!state.validTokenIndices.includes(tokenIndex)) {
    return { ok: false as const, error: 'Invalid token selection.' };
  }

  const dice = state.lastDice;
  const playersCopy = state.players.map((p) => ({
    ...p,
    tokens: [...p.tokens] as [number, number, number, number],
  }));
  const mover = playersCopy[state.currentTurnIndex];
  const oldProgress = mover.tokens[tokenIndex];
  const newProgress = oldProgress === -1 ? 0 : oldProgress + dice;
  mover.tokens[tokenIndex] = newProgress;
  mover.consecutiveTimeouts = 0;

  let captured = false;
  let capturedInfo = '';
  const globalIdx = getGlobalTrackIndex(mover.color, newProgress);
  if (globalIdx !== null && !SAFE_TRACK_INDICES.has(globalIdx)) {
    for (const opp of playersCopy) {
      if (opp.userId === mover.userId || opp.forfeited) continue;
      for (let ti = 0; ti < 4; ti++) {
        const oppGlobal = getGlobalTrackIndex(opp.color, opp.tokens[ti]);
        if (oppGlobal !== null && oppGlobal === globalIdx) {
          opp.tokens[ti] = -1;
          captured = true;
          capturedInfo = ` and captured ${opp.firstName}'s token`;
        }
      }
    }
  }

  const reachedHome = newProgress === 56;
  const wonMatch = mover.tokens.every((t) => t === 56);

  if (wonMatch) {
    const completedState: LudoGameState = {
      ...state,
      players: playersCopy,
      phase: 'completed',
      validTokenIndices: [],
      winnerUserId: mover.userId,
      turnDeadlineAt: null,
      lastActionSummary: `${mover.firstName} got all 4 tokens home and won!`,
    };
    await saveLudoMatchState(completedState);
    await appendGameEvent(matchId, userId, 'match_won', { tokenIndex, dice });
    await settleCompletedLudoMatch({ matchId, winnerUserId: mover.userId, finalizedBy: 'engine' });
    return { ok: true as const, state: completedState, captured, winnerUserId: mover.userId };
  }

  const bonusTurn = dice === 6 || captured || reachedHome;
  const deadline = new Date(Date.now() + settings.turnTimeoutSeconds * 1000);
  let nextState: LudoGameState = {
    ...state,
    players: playersCopy,
    lastActionSummary: `${mover.firstName} moved token #${tokenIndex + 1}${capturedInfo}${
      reachedHome ? ' into Home!' : ''
    }${bonusTurn ? ' (Bonus roll!)' : ''}`,
  };

  if (bonusTurn) {
    nextState = {
      ...nextState,
      phase: 'waiting_roll',
      turnNumber: state.turnNumber + 1,
      lastDice: null,
      validTokenIndices: [],
      turnDeadlineAt: deadline.toISOString(),
    };
  } else {
    nextState = advanceTurn(nextState, settings.turnTimeoutSeconds);
  }

  await saveLudoMatchState(nextState);
  await db
    .update(ludoMatches)
    .set({
      currentTurnUserId: nextState.currentTurnUserId,
      turnDeadlineAt: new Date(nextState.turnDeadlineAt!),
    })
    .where(eq(ludoMatches.id, matchId));
  await appendGameEvent(matchId, userId, 'token_moved', { tokenIndex, dice, newProgress, captured, bonusTurn });

  return { ok: true as const, state: nextState, captured, winnerUserId: null };
}

export async function handleLudoForfeitOrTimeout(
  matchId: number,
  userId: number,
  reason: 'disconnect_grace' | 'three_timeouts' | 'player_resigned'
) {
  const db = getDb();
  const settings = await getLudoSettings();
  const state = await loadLudoMatchState(matchId);
  if (!state || state.phase === 'completed') return null;

  const playersCopy = state.players.map((p) => ({
    ...p,
    tokens: [...p.tokens] as [number, number, number, number],
  }));
  const target = playersCopy.find((p) => p.userId === userId);
  if (!target || target.forfeited) return null;

  target.forfeited = true;
  const activeSurvivors = playersCopy.filter((p) => !p.forfeited);

  if (activeSurvivors.length === 1) {
    const winner = activeSurvivors[0];
    const completedState: LudoGameState = {
      ...state,
      players: playersCopy,
      phase: 'completed',
      validTokenIndices: [],
      winnerUserId: winner.userId,
      turnDeadlineAt: null,
      lastActionSummary: `${target.firstName} forfeited (${reason}). ${winner.firstName} wins!`,
    };
    await saveLudoMatchState(completedState);
    await appendGameEvent(matchId, userId, 'match_forfeited', { reason, winnerUserId: winner.userId });
    await settleCompletedLudoMatch({
      matchId,
      winnerUserId: winner.userId,
      finalizedBy: 'engine',
      notes: `Opponent forfeited (${reason})`,
    });
    return { state: completedState, settled: true, winnerUserId: winner.userId };
  }

  let nextState: LudoGameState = {
    ...state,
    players: playersCopy,
    lastActionSummary: `${target.firstName} forfeited (${reason}).`,
  };
  if (state.currentTurnUserId === userId) {
    nextState = advanceTurn(nextState, settings.turnTimeoutSeconds);
  }
  await saveLudoMatchState(nextState);
  await db
    .update(ludoMatches)
    .set({
      currentTurnUserId: nextState.currentTurnUserId,
      turnDeadlineAt: nextState.turnDeadlineAt ? new Date(nextState.turnDeadlineAt) : null,
    })
    .where(eq(ludoMatches.id, matchId));
  return { state: nextState, settled: false, winnerUserId: null };
}

export async function processLudoExpiredTurn(matchId: number) {
  const db = getDb();
  const settings = await getLudoSettings();
  const state = await loadLudoMatchState(matchId);
  if (!state || state.phase === 'completed') return null;

  const currentPlayer = state.players[state.currentTurnIndex];
  if (!currentPlayer || currentPlayer.forfeited) return null;

  const nextTimeouts = currentPlayer.consecutiveTimeouts + 1;
  if (nextTimeouts >= 3) {
    return handleLudoForfeitOrTimeout(matchId, currentPlayer.userId, 'three_timeouts');
  }

  const playersCopy = state.players.map((p, i) =>
    i === state.currentTurnIndex ? { ...p, consecutiveTimeouts: nextTimeouts } : p
  );
  let nextState: LudoGameState = {
    ...state,
    players: playersCopy,
    lastActionSummary: `${currentPlayer.firstName} timed out (${nextTimeouts}/3). Turn passed.`,
  };
  nextState = advanceTurn(nextState, settings.turnTimeoutSeconds);
  await saveLudoMatchState(nextState);
  await db
    .update(ludoMatchPlayers)
    .set({ consecutiveTimeouts: nextTimeouts })
    .where(and(eq(ludoMatchPlayers.matchId, matchId), eq(ludoMatchPlayers.userId, currentPlayer.userId)));
  await db
    .update(ludoMatches)
    .set({
      currentTurnUserId: nextState.currentTurnUserId,
      turnDeadlineAt: new Date(nextState.turnDeadlineAt!),
    })
    .where(eq(ludoMatches.id, matchId));
  return { state: nextState, settled: false, winnerUserId: null };
}

export async function getActiveLudoMatchForUser(userId: number) {
  const db = getDb();
  const rows = await db
    .select({ match: ludoMatches })
    .from(ludoMatchPlayers)
    .innerJoin(ludoMatches, eq(ludoMatches.id, ludoMatchPlayers.matchId))
    .where(and(eq(ludoMatchPlayers.userId, userId), eq(ludoMatches.status, 'active')))
    .limit(1);

  if (!rows[0]) return null;
  const state = await loadLudoMatchState(rows[0].match.id);
  return { match: rows[0].match, state };
}

export async function adminForceWinnerLudoMatch(params: {
  matchId: number;
  winnerUserId: number;
  notes: string;
}) {
  const db = getDb();
  const state = await loadLudoMatchState(params.matchId);
  if (!state) {
    return { ok: false as const, status: 404, error: 'Ludo match state not found.' };
  }
  const winnerPlayer = state.players.find((p) => p.userId === params.winnerUserId);
  if (!winnerPlayer) {
    return { ok: false as const, status: 400, error: 'Selected user is not a player in this match.' };
  }

  const settled = await settleCompletedLudoMatch({
    matchId: params.matchId,
    winnerUserId: params.winnerUserId,
    finalizedBy: 'admin',
    notes: params.notes,
  });

  if (settled.alreadySettled) {
    return { ok: false as const, status: 409, error: 'Match was already settled.' };
  }

  const completedState: LudoGameState = {
    ...state,
    phase: 'completed',
    validTokenIndices: [],
    winnerUserId: params.winnerUserId,
    turnDeadlineAt: null,
    lastActionSummary: `Admin declared ${winnerPlayer.firstName} winner (${params.notes}).`,
  };
  await saveLudoMatchState(completedState);
  await db
    .update(ludoMatches)
    .set({ status: 'completed', winnerUserId: params.winnerUserId, endedAt: new Date() })
    .where(eq(ludoMatches.id, params.matchId));
  await appendGameEvent(params.matchId, params.winnerUserId, 'match_admin_forced_winner', {
    winnerUserId: params.winnerUserId,
    notes: params.notes,
  });

  return { ok: true as const, state: completedState, result: settled.result };
}
