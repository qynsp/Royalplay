import crypto from 'node:crypto';
import type { Namespace } from 'socket.io';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { getDb } from '../../db/index.ts';
import { bingoGames, bingoSettings, bingoTickets, users } from '../../db/schema.ts';
import {
  commitReservedFunds,
  creditAvailableFunds,
  refundReservedFunds,
  reserveFunds,
} from '../core/walletService.ts';

// Preserved 75-ball Bingo mechanics from House-Fee-Manager
const COLUMN_RANGES: [number, number][] = [
  [1, 15],
  [16, 30],
  [31, 45],
  [46, 60],
  [61, 75],
];

export const TOTAL_CARTELAS = 400;

function createRng(seed: number) {
  let s = seed >>> 0;
  return function () {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(arr: T[], rng: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function generateCardForCartela(cartelaNumber: number): number[][] {
  const rng = createRng(cartelaNumber * 2654435761);
  const cols: number[][] = [];
  for (let col = 0; col < 5; col++) {
    const [min, max] = COLUMN_RANGES[col];
    const pool = Array.from({ length: max - min + 1 }, (_, i) => min + i);
    cols.push(seededShuffle(pool, rng).slice(0, 5));
  }
  const grid: number[][] = [];
  for (let row = 0; row < 5; row++) {
    grid.push(cols.map((col) => col[row]));
  }
  grid[2][2] = 0; // FREE center
  return grid;
}

export type BingoWinPattern =
  | 'horizontal'
  | 'vertical'
  | 'diagonal'
  | 'four_corners'
  | 'x_pattern'
  | 'full_house';

export function validateBingoCard(
  card: number[][],
  drawnNumbers: number[]
): { valid: boolean; pattern: BingoWinPattern | null } {
  const drawn = new Set(drawnNumbers);
  const isMarked = (row: number, col: number) =>
    (row === 2 && col === 2) || drawn.has(card[row][col]);

  for (let row = 0; row < 5; row++) {
    if ([0, 1, 2, 3, 4].every((col) => isMarked(row, col))) {
      return { valid: true, pattern: 'horizontal' };
    }
  }
  for (let col = 0; col < 5; col++) {
    if ([0, 1, 2, 3, 4].every((row) => isMarked(row, col))) {
      return { valid: true, pattern: 'vertical' };
    }
  }
  const diag1 = [0, 1, 2, 3, 4].every((i) => isMarked(i, i));
  const diag2 = [0, 1, 2, 3, 4].every((i) => isMarked(i, 4 - i));
  if (diag1 && diag2) return { valid: true, pattern: 'x_pattern' };
  if (diag1 || diag2) return { valid: true, pattern: 'diagonal' };

  if (isMarked(0, 0) && isMarked(0, 4) && isMarked(4, 0) && isMarked(4, 4)) {
    return { valid: true, pattern: 'four_corners' };
  }

  let allMarked = true;
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      if (!isMarked(r, c)) {
        allMarked = false;
        break;
      }
    }
  }
  if (allMarked) return { valid: true, pattern: 'full_house' };
  return { valid: false, pattern: null };
}

function drawNextBall(drawnNumbers: number[]): number | null {
  const drawnSet = new Set(drawnNumbers);
  const available: number[] = [];
  for (let i = 1; i <= 75; i++) {
    if (!drawnSet.has(i)) available.push(i);
  }
  if (available.length === 0) return null;
  const idx = crypto.randomInt(0, available.length);
  return available[idx];
}

export async function getBingoSettings() {
  const db = getDb();
  const rows = await db.select().from(bingoSettings).where(eq(bingoSettings.id, 1)).limit(1);
  if (rows[0]) return rows[0];
  const [created] = await db.insert(bingoSettings).values({ id: 1 }).onConflictDoNothing().returning();
  return created ?? (await db.select().from(bingoSettings).where(eq(bingoSettings.id, 1)).limit(1))[0]!;
}

export function formatBingoGame(
  game: typeof bingoGames.$inferSelect,
  winnerUsername: string | null = null
) {
  return {
    id: game.id,
    status: game.status,
    ticketPriceCents: game.ticketPriceCents,
    totalPotCents: game.totalPotCents,
    houseFeePct: Number(game.houseFeePct),
    prizePoolCents: game.prizePoolCents,
    houseEarningsCents: game.houseEarningsCents,
    drawnNumbers: game.drawnNumbersJson ?? [],
    playerCount: game.playerCount,
    winnerUserId: game.winnerUserId,
    winnerUsername,
    winPattern: game.winPattern === 'admin_forced' ? 'horizontal' : game.winPattern,
    startingAt: game.startingAt?.toISOString() ?? null,
    startedAt: game.startedAt?.toISOString() ?? null,
    endedAt: game.endedAt?.toISOString() ?? null,
    createdAt: game.createdAt.toISOString(),
  };
}

export class BingoEngine {
  private ns: Namespace | null = null;
  private coreEmitBalance: ((userId: number, wallet: { availableCents: number; reservedCents: number }) => void) | null = null;
  private drawTimers = new Map<number, NodeJS.Timeout>();
  private tickInterval: NodeJS.Timeout | null = null;

  public attachNamespace(
    ns: Namespace,
    emitBalance: (userId: number, wallet: { availableCents: number; reservedCents: number }) => void
  ) {
    this.ns = ns;
    this.coreEmitBalance = emitBalance;
  }

  public async initialize() {
    const active = await this.ensureCurrentGame();
    if (active.status === 'active') {
      this.startDrawingLoop(active.id);
    }

    if (this.tickInterval) clearInterval(this.tickInterval);
    this.tickInterval = setInterval(() => {
      this.tickCountdowns().catch((err) => console.error('Bingo tick error:', err));
    }, 2000);
  }

  public async ensureCurrentGame() {
    const db = getDb();
    const existing = await db
      .select()
      .from(bingoGames)
      .where(and(ne(bingoGames.status, 'finished'), ne(bingoGames.status, 'cancelled')))
      .orderBy(desc(bingoGames.id))
      .limit(1);

    if (existing[0]) return existing[0];

    const settings = await getBingoSettings();
    const [created] = await db
      .insert(bingoGames)
      .values({
        status: 'waiting',
        ticketPriceCents: settings.ticketPriceCents,
        houseFeePct: settings.houseFeePct,
        totalPotCents: 0,
        prizePoolCents: 0,
        houseEarningsCents: 0,
        drawnNumbersJson: [],
        playerCount: 0,
      })
      .returning();

    this.ns?.emit('newGame', { game: formatBingoGame(created) });
    return created;
  }

  public async getCurrentGame() {
    const game = await this.ensureCurrentGame();
    let winnerUsername: string | null = null;
    if (game.winnerUserId) {
      const [u] = await getDb()
        .select({ username: users.username, firstName: users.firstName })
        .from(users)
        .where(eq(users.id, game.winnerUserId))
        .limit(1);
      winnerUsername = u?.username ?? u?.firstName ?? null;
    }
    return formatBingoGame(game, winnerUsername);
  }

  public async buyCartela(userId: number, gameId: number, cartelaNumber: number) {
    if (!Number.isInteger(cartelaNumber) || cartelaNumber < 1 || cartelaNumber > TOTAL_CARTELAS) {
      return { ok: false as const, status: 400, error: `Cartela must be 1-${TOTAL_CARTELAS}.` };
    }

    const db = getDb();
    const settings = await getBingoSettings();
    if (settings.paused) {
      return { ok: false as const, status: 400, error: 'Bingo is temporarily paused by admin.' };
    }

    try {
      const result = await db.transaction(async (tx) => {
        const [game] = await tx.select().from(bingoGames).where(eq(bingoGames.id, gameId)).limit(1);
        if (!game) {
          return { ok: false as const, status: 404, error: 'Bingo round not found.' };
        }
        if (game.status !== 'waiting' && game.status !== 'starting') {
          return { ok: false as const, status: 400, error: 'Ticket sales closed for this round.' };
        }

        const userTickets = await tx
          .select()
          .from(bingoTickets)
          .where(and(eq(bingoTickets.gameId, gameId), eq(bingoTickets.userId, userId)));
        if (userTickets.length >= 2) {
          return { ok: false as const, status: 400, error: 'Maximum 2 cartelas per round.' };
        }

        const [taken] = await tx
          .select({ id: bingoTickets.id })
          .from(bingoTickets)
          .where(and(eq(bingoTickets.gameId, gameId), eq(bingoTickets.cartelaNumber, cartelaNumber)))
          .limit(1);
        if (taken) {
          return { ok: false as const, status: 409, error: 'This cartela is already taken.' };
        }

        const reserveRes = await reserveFunds(
          {
            userId,
            gameCode: 'bingo',
            amountCents: game.ticketPriceCents,
            idempotencyKey: `bingo:buy:${gameId}:${userId}:${cartelaNumber}`,
            gameRoundId: String(gameId),
            relatedType: 'bingo_game',
            relatedId: String(gameId),
            description: `Bingo cartela #${cartelaNumber} (Round #${gameId})`,
          },
          tx
        );

        if (!reserveRes.ok) {
          return { ok: false as const, status: 400, error: reserveRes.error };
        }

        const card = generateCardForCartela(cartelaNumber);
        const [ticket] = await tx
          .insert(bingoTickets)
          .values({
            gameId,
            userId,
            cartelaNumber,
            cardJson: card,
            markedNumbersJson: [],
            stakeCents: game.ticketPriceCents,
            isWinner: false,
            prizeCents: 0,
            settled: false,
          })
          .returning();

        const isFirstTicket = userTickets.length === 0;
        const feePct = Number(game.houseFeePct);
        const newPot = game.totalPotCents + game.ticketPriceCents;
        const newHouse = Math.round(newPot * (feePct / 100));
        const newPrize = newPot - newHouse;

        const [updatedGame] = await tx
          .update(bingoGames)
          .set({
            totalPotCents: newPot,
            houseEarningsCents: newHouse,
            prizePoolCents: newPrize,
            ...(isFirstTicket ? { playerCount: game.playerCount + 1 } : {}),
          })
          .where(eq(bingoGames.id, gameId))
          .returning();

        if (isFirstTicket) {
          await tx
            .update(users)
            .set({ totalGamesPlayed: sql`${users.totalGamesPlayed} + 1`, updatedAt: new Date() })
            .where(eq(users.id, userId));
        }

        return {
          ok: true as const,
          ticket,
          game: updatedGame,
          wallet: reserveRes.wallet,
          isFirstTicket,
        };
      });

      if (!result.ok) return result;

      this.coreEmitBalance?.(userId, {
        availableCents: result.wallet.availableCents,
        reservedCents: result.wallet.reservedCents,
      });

      const formatted = formatBingoGame(result.game);
      this.ns?.emit('gameUpdate', { game: formatted });

      if (result.game.status === 'waiting' && result.game.playerCount >= settings.minPlayers) {
        await this.transitionToStarting(result.game.id, settings.countdownSecs);
      }

      return { ok: true as const, ticket: result.ticket, game: formatted, wallet: result.wallet };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to purchase cartela';
      return { ok: false as const, status: 500, error: msg };
    }
  }

  private async transitionToStarting(gameId: number, countdownSecs: number) {
    const db = getDb();
    const startingAt = new Date(Date.now() + countdownSecs * 1000);
    const [updated] = await db
      .update(bingoGames)
      .set({ status: 'starting', startingAt })
      .where(and(eq(bingoGames.id, gameId), eq(bingoGames.status, 'waiting')))
      .returning();

    if (updated) {
      const formatted = formatBingoGame(updated);
      this.ns?.emit('gameStarting', { game: formatted, startsInMs: countdownSecs * 1000 });
      this.ns?.emit('gameUpdate', { game: formatted });
    }
  }

  private async tickCountdowns() {
    const db = getDb();
    const [startingGame] = await db
      .select()
      .from(bingoGames)
      .where(eq(bingoGames.status, 'starting'))
      .limit(1);

    if (!startingGame?.startingAt || new Date() < startingGame.startingAt) return;

    const [activeGame] = await db
      .update(bingoGames)
      .set({ status: 'active', startedAt: new Date() })
      .where(and(eq(bingoGames.id, startingGame.id), eq(bingoGames.status, 'starting')))
      .returning();

    if (!activeGame) return;

    const formatted = formatBingoGame(activeGame);
    this.ns?.emit('gameStarted', { game: formatted });
    this.ns?.emit('gameUpdate', { game: formatted });
    this.startDrawingLoop(activeGame.id);
  }

  private startDrawingLoop(gameId: number) {
    if (this.drawTimers.has(gameId)) {
      clearInterval(this.drawTimers.get(gameId)!);
    }

    getBingoSettings().then((settings) => {
      const timer = setInterval(async () => {
        try {
          const db = getDb();
          const [game] = await db
            .select()
            .from(bingoGames)
            .where(eq(bingoGames.id, gameId))
            .limit(1);

          if (!game || game.status !== 'active') {
            clearInterval(timer);
            this.drawTimers.delete(gameId);
            return;
          }

          const drawn = game.drawnNumbersJson ?? [];
          const nextBall = drawNextBall(drawn);
          if (nextBall === null) {
            clearInterval(timer);
            this.drawTimers.delete(gameId);
            await this.cancelAndRefundRound(gameId, 'All 75 numbers drawn with no winner');
            return;
          }

          const updatedDrawn = [...drawn, nextBall];
          const [updated] = await db
            .update(bingoGames)
            .set({ drawnNumbersJson: updatedDrawn })
            .where(and(eq(bingoGames.id, gameId), eq(bingoGames.status, 'active')))
            .returning();

          if (updated) {
            this.ns?.emit('numberDrawn', { number: nextBall, game: formatBingoGame(updated) });
          }
        } catch (err) {
          console.error('Bingo draw loop error:', err);
        }
      }, Math.max(1200, settings.drawIntervalMs));

      this.drawTimers.set(gameId, timer);
    });
  }

  public async forceStartRound(gameId: number) {
    const db = getDb();
    const [activeGame] = await db
      .update(bingoGames)
      .set({ status: 'active', startedAt: new Date() })
      .where(
        and(
          eq(bingoGames.id, gameId),
          ne(bingoGames.status, 'active'),
          ne(bingoGames.status, 'finished'),
          ne(bingoGames.status, 'cancelled')
        )
      )
      .returning();

    if (!activeGame) {
      return { ok: false as const, status: 400, error: 'Round cannot be force-started.' };
    }
    const formatted = formatBingoGame(activeGame);
    this.ns?.emit('gameStarted', { game: formatted });
    this.ns?.emit('gameUpdate', { game: formatted });
    this.startDrawingLoop(activeGame.id);
    return { ok: true as const, game: formatted };
  }

  public async forceDrawNextBall(gameId: number, specificBall?: number) {
    const db = getDb();
    const [game] = await db.select().from(bingoGames).where(eq(bingoGames.id, gameId)).limit(1);
    if (!game || game.status !== 'active') {
      return { ok: false as const, status: 400, error: 'Round must be active to draw a ball.' };
    }
    const drawn = game.drawnNumbersJson ?? [];
    let nextBall: number | null = null;
    if (specificBall !== undefined) {
      if (!Number.isInteger(specificBall) || specificBall < 1 || specificBall > 75) {
        return { ok: false as const, status: 400, error: 'Ball must be between 1 and 75.' };
      }
      if (drawn.includes(specificBall)) {
        return { ok: false as const, status: 409, error: `Ball ${specificBall} was already drawn.` };
      }
      nextBall = specificBall;
    } else {
      nextBall = drawNextBall(drawn);
    }
    if (nextBall === null) {
      return { ok: false as const, status: 400, error: 'All 75 balls already drawn.' };
    }

    const updatedDrawn = [...drawn, nextBall];
    const [updated] = await db
      .update(bingoGames)
      .set({ drawnNumbersJson: updatedDrawn })
      .where(and(eq(bingoGames.id, gameId), eq(bingoGames.status, 'active')))
      .returning();
    if (!updated) {
      return { ok: false as const, status: 409, error: 'Round is no longer active.' };
    }
    const formatted = formatBingoGame(updated);
    this.ns?.emit('numberDrawn', { number: nextBall, game: formatted });
    return { ok: true as const, number: nextBall, game: formatted };
  }

  public async claimBingo(userId: number, gameId: number, ticketId: number, forceAdmin = false) {
    const db = getDb();

    const result = await db.transaction(async (tx) => {
      const [game] = await tx.select().from(bingoGames).where(eq(bingoGames.id, gameId)).limit(1);
      if (!game) {
        return { ok: false as const, status: 404, error: 'Bingo round not found.' };
      }
      if (!forceAdmin && game.status !== 'active') {
        return { ok: false as const, status: 400, error: 'Bingo round is not active.' };
      }
      if (game.status === 'finished' || game.status === 'cancelled' || game.winnerUserId) {
        return { ok: false as const, status: 409, error: 'Round already finished or has a winner.' };
      }

      const [ticket] = await tx
        .select()
        .from(bingoTickets)
        .where(
          forceAdmin
            ? and(eq(bingoTickets.id, ticketId), eq(bingoTickets.gameId, gameId))
            : and(
                eq(bingoTickets.id, ticketId),
                eq(bingoTickets.gameId, gameId),
                eq(bingoTickets.userId, userId)
              )
        )
        .limit(1);

      if (!ticket) {
        return { ok: false as const, status: 404, error: 'Ticket not found.' };
      }

      const drawn = game.drawnNumbersJson ?? [];
      const naturalCheck = validateBingoCard(ticket.cardJson, drawn);
      const validation = forceAdmin
        ? { valid: true, pattern: (naturalCheck.pattern ?? 'horizontal') as BingoWinPattern }
        : naturalCheck;

      if (!validation.valid) {
        return {
          ok: true as const,
          valid: false,
          pattern: null,
          prizeCents: 0,
          message: 'Not a valid Bingo pattern yet.',
        };
      }

      // Atomically claim the round win
      const [finishedGame] = await tx
        .update(bingoGames)
        .set({
          status: 'finished',
          winnerUserId: ticket.userId,
          winPattern: validation.pattern,
          startedAt: game.startedAt ?? new Date(),
          endedAt: new Date(),
        })
        .where(
          and(
            eq(bingoGames.id, gameId),
            ne(bingoGames.status, 'finished'),
            ne(bingoGames.status, 'cancelled')
          )
        )
        .returning();

      if (!finishedGame) {
        return { ok: false as const, status: 409, error: 'Another player claimed Bingo first.' };
      }

      // Commit all unsettled ticket stakes from reserved -> committed
      const allTickets = await tx
        .select()
        .from(bingoTickets)
        .where(eq(bingoTickets.gameId, gameId));

      for (const t of allTickets) {
        if (!t.settled) {
          const commitRes = await commitReservedFunds(
            {
              userId: t.userId,
              gameCode: 'bingo',
              amountCents: t.stakeCents,
              idempotencyKey: `bingo:commit:${gameId}:${t.id}`,
              gameRoundId: String(gameId),
              relatedType: 'bingo_ticket',
              relatedId: String(t.id),
              description: `Bingo Round #${gameId} stake settled`,
            },
            tx
          );
          if (commitRes.ok) {
            this.coreEmitBalance?.(t.userId, {
              availableCents: commitRes.wallet.availableCents,
              reservedCents: commitRes.wallet.reservedCents,
            });
          }
          await tx
            .update(bingoTickets)
            .set({
              settled: true,
              isWinner: t.id === ticket.id,
              prizeCents: t.id === ticket.id ? finishedGame.prizePoolCents : 0,
            })
            .where(eq(bingoTickets.id, t.id));
        }
      }

      // Credit prize pool to winner
      let winnerWallet = null;
      if (finishedGame.prizePoolCents > 0) {
        const winRes = await creditAvailableFunds(
          {
            userId: ticket.userId,
            gameCode: 'bingo',
            amountCents: finishedGame.prizePoolCents,
            idempotencyKey: `bingo:win:${gameId}:${ticket.id}`,
            gameRoundId: String(gameId),
            relatedType: 'bingo_game',
            relatedId: String(gameId),
            txType: 'win_payout',
            description: `Bingo win Round #${gameId} (${validation.pattern})`,
          },
          tx
        );
        if (winRes.ok) winnerWallet = winRes.wallet;
      }

      await tx
        .update(users)
        .set({ totalGamesWon: sql`${users.totalGamesWon} + 1`, updatedAt: new Date() })
        .where(eq(users.id, ticket.userId));

      const [winnerUser] = await tx
        .select({ username: users.username, firstName: users.firstName })
        .from(users)
        .where(eq(users.id, ticket.userId))
        .limit(1);

      return {
        ok: true as const,
        valid: true,
        pattern: validation.pattern,
        prizeCents: finishedGame.prizePoolCents,
        winnerUserId: ticket.userId,
        winnerUsername: winnerUser?.username ?? winnerUser?.firstName ?? 'Player',
        winnerWallet,
        game: finishedGame,
      };
    });

    if (!result.ok) return result;
    if (!result.valid || !result.game) return result;

    if (this.drawTimers.has(gameId)) {
      clearInterval(this.drawTimers.get(gameId)!);
      this.drawTimers.delete(gameId);
    }

    if (result.winnerWallet) {
      this.coreEmitBalance?.(result.winnerUserId, {
        availableCents: result.winnerWallet.availableCents,
        reservedCents: result.winnerWallet.reservedCents,
      });
    }

    const formatted = formatBingoGame(result.game, result.winnerUsername);
    this.ns?.emit('bingoWinner', {
      winner: {
        userId: result.winnerUserId,
        username: result.winnerUsername,
        prizeCents: result.prizeCents,
        pattern: result.pattern,
      },
      game: formatted,
    });
    this.ns?.emit('gameFinished', { game: formatted });

    setTimeout(() => {
      this.ensureCurrentGame().catch((e) => console.error('Bingo next round error:', e));
    }, 8000);

    return result;
  }

  public async cancelAndRefundRound(gameId: number, reason: string) {
    const db = getDb();
    if (this.drawTimers.has(gameId)) {
      clearInterval(this.drawTimers.get(gameId)!);
      this.drawTimers.delete(gameId);
    }

    await db.transaction(async (tx) => {
      const [game] = await tx.select().from(bingoGames).where(eq(bingoGames.id, gameId)).limit(1);
      if (!game || game.status === 'finished' || game.status === 'cancelled') return;

      await tx
        .update(bingoGames)
        .set({ status: 'cancelled', winPattern: reason, endedAt: new Date() })
        .where(eq(bingoGames.id, gameId));

      const tickets = await tx
        .select()
        .from(bingoTickets)
        .where(eq(bingoTickets.gameId, gameId));

      for (const t of tickets) {
        if (!t.settled) {
          const refRes = await refundReservedFunds(
            {
              userId: t.userId,
              gameCode: 'bingo',
              amountCents: t.stakeCents,
              idempotencyKey: `bingo:refund:${gameId}:${t.id}`,
              gameRoundId: String(gameId),
              relatedType: 'bingo_ticket',
              relatedId: String(t.id),
              description: `Bingo Round #${gameId} cancelled: ${reason}`,
            },
            tx
          );
          if (refRes.ok) {
            this.coreEmitBalance?.(t.userId, {
              availableCents: refRes.wallet.availableCents,
              reservedCents: refRes.wallet.reservedCents,
            });
          }
          await tx.update(bingoTickets).set({ settled: true }).where(eq(bingoTickets.id, t.id));
        }
      }
    });

    this.ns?.emit('gameCancelled', { gameId, reason });
    await this.ensureCurrentGame();
  }
}

export const bingoEngine = new BingoEngine();
