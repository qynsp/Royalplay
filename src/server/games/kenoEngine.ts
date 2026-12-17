import crypto from 'node:crypto';
import type { Namespace } from 'socket.io';
import { desc, eq, sql } from 'drizzle-orm';
import { getDb } from '../../db/index.ts';
import {
  DEFAULT_KENO_PAYOUT_TIERS,
  kenoRounds,
  kenoSettings,
  kenoTickets,
  users,
  type KenoPayoutTier,
} from '../../db/schema.ts';
import {
  commitReservedFunds,
  creditAvailableFunds,
  refundReservedFunds,
  reserveFunds,
} from '../core/walletService.ts';

export async function getKenoSettings() {
  const db = getDb();
  const rows = await db.select().from(kenoSettings).where(eq(kenoSettings.id, 1)).limit(1);
  if (rows[0]) return rows[0];
  const [created] = await db
    .insert(kenoSettings)
    .values({ id: 1, payoutTiersJson: DEFAULT_KENO_PAYOUT_TIERS })
    .onConflictDoNothing()
    .returning();
  return created ?? (await db.select().from(kenoSettings).where(eq(kenoSettings.id, 1)).limit(1))[0]!;
}

export class KenoEngine {
  private ns: Namespace | null = null;
  private emitBalance:
    | ((userId: number, wallet: { availableCents: number; reservedCents: number }) => void)
    | null = null;
  private currentRound: typeof kenoRounds.$inferSelect | null = null;
  private remainingSeconds = 45;
  private drawnSoFar: number[] = [];
  private timerInterval: NodeJS.Timeout | null = null;

  public attachNamespace(
    ns: Namespace,
    emitBalance: (userId: number, wallet: { availableCents: number; reservedCents: number }) => void
  ) {
    this.ns = ns;
    this.emitBalance = emitBalance;
  }

  public async initialize() {
    await this.startNewRound();
  }

  public getStateSnapshot() {
    return {
      round: this.currentRound,
      remainingSeconds: Math.max(0, this.remainingSeconds),
      drawnSoFar: [...this.drawnSoFar],
    };
  }

  private async startNewRound() {
    const settings = await getKenoSettings();
    if (settings.maintenanceMode) {
      setTimeout(() => {
        this.startNewRound().catch((err) => console.error('Keno maintenance retry error:', err));
      }, 5000);
      return;
    }

    const db = getDb();
    const roundNumber = Date.now();
    const roundCode = `KN-${roundNumber}`;
    const duration = Math.max(15, settings.roundDurationSeconds || 45);
    const now = new Date();
    const endTime = new Date(now.getTime() + duration * 1000);

    const [created] = await db
      .insert(kenoRounds)
      .values({
        roundCode,
        roundNumber,
        status: 'WAITING',
        startTime: now,
        endTime,
        drawnNumbersJson: [],
        totalStakesCents: 0,
        totalPayoutsCents: 0,
      })
      .returning();

    this.currentRound = created;
    this.remainingSeconds = duration;
    this.drawnSoFar = [];

    this.ns?.emit('round_started', created);

    if (this.timerInterval) clearInterval(this.timerInterval);
    this.timerInterval = setInterval(() => {
      this.remainingSeconds -= 1;
      if (this.currentRound) {
        this.ns?.emit('timer_update', {
          roundId: this.currentRound.id,
          roundCode: this.currentRound.roundCode,
          remainingSeconds: Math.max(0, this.remainingSeconds),
          status: 'WAITING',
        });
      }
      if (this.remainingSeconds <= 0) {
        if (this.timerInterval) clearInterval(this.timerInterval);
        this.startDrawPhase().catch((err) => console.error('Keno draw error:', err));
      }
    }, 1000);
  }

  private async startDrawPhase(forcedSeedNumbers?: number[]) {
    if (!this.currentRound) return;
    const roundId = this.currentRound.id;
    const settings = await getKenoSettings();
    const db = getDb();

    const numbersSet = new Set<number>();
    if (Array.isArray(forcedSeedNumbers)) {
      for (const n of forcedSeedNumbers) {
        if (Number.isInteger(n) && n >= 1 && n <= 80 && numbersSet.size < 20) {
          numbersSet.add(n);
        }
      }
    }
    while (numbersSet.size < 20) {
      numbersSet.add(crypto.randomInt(1, 81));
    }
    const drawnNumbers = Array.from(numbersSet);

    const [updated] = await db
      .update(kenoRounds)
      .set({ status: 'DRAWING', drawnNumbersJson: drawnNumbers })
      .where(eq(kenoRounds.id, roundId))
      .returning();

    this.currentRound = updated;
    this.drawnSoFar = [];
    this.ns?.emit('ticket_closed', { roundId });
    this.ns?.emit('draw_started', { roundId, roundCode: updated.roundCode });

    const drawSpeed = Math.max(150, settings.drawSpeedMs || 700);
    for (let i = 0; i < drawnNumbers.length; i++) {
      await new Promise((res) => setTimeout(res, drawSpeed));
      const ball = drawnNumbers[i];
      this.drawnSoFar.push(ball);
      this.ns?.emit('number_drawn', {
        roundId,
        number: ball,
        index: i,
        drawnSoFar: [...this.drawnSoFar],
      });
    }

    await this.processResults(roundId, drawnNumbers);
  }

  private async processResults(roundId: number, drawnNumbers: number[]) {
    const db = getDb();
    const settings = await getKenoSettings();
    const tiers: KenoPayoutTier[] =
      Array.isArray(settings.payoutTiersJson) && settings.payoutTiersJson.length > 0
        ? settings.payoutTiersJson
        : DEFAULT_KENO_PAYOUT_TIERS;

    const drawnSet = new Set(drawnNumbers);
    const tickets = await db.select().from(kenoTickets).where(eq(kenoTickets.roundId, roundId));

    let winnersCount = 0;
    let totalPayoutCents = 0;

    for (const ticket of tickets) {
      if (ticket.status !== 'PENDING') continue;

      const selected = ticket.selectedNumbersJson ?? [];
      const hitCount = selected.filter((n) => drawnSet.has(n)).length;
      const pickCount = selected.length;

      const tier = tiers.find((t) => t.picks === pickCount && t.hits === hitCount);
      const mult = tier ? Number(tier.multiplier) || 0 : 0;
      const winAmountCents = Math.round(ticket.stakeCents * mult);

      await db.transaction(async (tx) => {
        const commitRes = await commitReservedFunds(
          {
            userId: ticket.userId,
            gameCode: 'keno',
            amountCents: ticket.stakeCents,
            idempotencyKey: `keno:commit:${ticket.ticketCode}`,
            gameRoundId: String(roundId),
            relatedType: 'keno_ticket',
            relatedId: ticket.ticketCode,
            description: `Keno ticket ${ticket.ticketCode} settled`,
          },
          tx
        );

        if (commitRes.ok) {
          this.emitBalance?.(ticket.userId, {
            availableCents: commitRes.wallet.availableCents,
            reservedCents: commitRes.wallet.reservedCents,
          });
        }

        if (winAmountCents > 0) {
          winnersCount++;
          totalPayoutCents += winAmountCents;
          const winRes = await creditAvailableFunds(
            {
              userId: ticket.userId,
              gameCode: 'keno',
              amountCents: winAmountCents,
              idempotencyKey: `keno:win:${ticket.ticketCode}`,
              gameRoundId: String(roundId),
              relatedType: 'keno_ticket',
              relatedId: ticket.ticketCode,
              txType: 'win_payout',
              description: `Keno win (${hitCount}/${pickCount} hits, ${mult}x)`,
            },
            tx
          );
          if (winRes.ok) {
            this.emitBalance?.(ticket.userId, {
              availableCents: winRes.wallet.availableCents,
              reservedCents: winRes.wallet.reservedCents,
            });
          }
          await tx
            .update(users)
            .set({ totalGamesWon: sql`${users.totalGamesWon} + 1`, updatedAt: new Date() })
            .where(eq(users.id, ticket.userId));
        }

        await tx
          .update(kenoTickets)
          .set({
            status: winAmountCents > 0 ? 'WON' : 'LOST',
            winAmountCents,
            matchedCount: hitCount,
          })
          .where(eq(kenoTickets.id, ticket.id));
      });
    }

    const [finished] = await db
      .update(kenoRounds)
      .set({ status: 'RESULT', totalPayoutsCents: totalPayoutCents })
      .where(eq(kenoRounds.id, roundId))
      .returning();

    this.currentRound = finished;
    this.ns?.emit('draw_finished', { roundId, drawnNumbers });
    this.ns?.emit('round_finished', {
      roundId,
      winnersCount,
      totalPayoutCents,
    });

    setTimeout(() => {
      this.startNewRound().catch((err) => console.error('Keno next round error:', err));
    }, 8000);
  }

  public async buyTicket(userId: number, selectedNumbers: number[], stakeCents: number) {
    const settings = await getKenoSettings();
    if (settings.maintenanceMode) {
      return { ok: false as const, status: 503, error: 'Keno is in maintenance mode.' };
    }
    if (!this.currentRound || this.currentRound.status !== 'WAITING') {
      return { ok: false as const, status: 400, error: 'Ticket sales closed for this round.' };
    }
    if (this.remainingSeconds <= 1) {
      return { ok: false as const, status: 400, error: 'Round countdown closing.' };
    }
    if (
      !Number.isInteger(stakeCents) ||
      stakeCents < settings.minStakeCents ||
      stakeCents > settings.maxStakeCents
    ) {
      return {
        ok: false as const,
        status: 400,
        error: `Stake must be between ${(settings.minStakeCents / 100).toFixed(2)} and ${(settings.maxStakeCents / 100).toFixed(2)} ETB.`,
      };
    }

    const uniqueNumbers = Array.from(new Set(selectedNumbers)).filter(
      (n) => Number.isInteger(n) && n >= 1 && n <= 80
    );
    if (uniqueNumbers.length < 1 || uniqueNumbers.length > 10 || uniqueNumbers.length !== selectedNumbers.length) {
      return { ok: false as const, status: 400, error: 'Select 1 to 10 unique numbers (1-80).' };
    }

    const roundId = this.currentRound.id;
    const ticketCode = `KT-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const sortedNumbers = [...uniqueNumbers].sort((a, b) => a - b);

    const db = getDb();
    try {
      const result = await db.transaction(async (tx) => {
        const reserveRes = await reserveFunds(
          {
            userId,
            gameCode: 'keno',
            amountCents: stakeCents,
            idempotencyKey: `keno:buy:${ticketCode}`,
            gameRoundId: String(roundId),
            relatedType: 'keno_ticket',
            relatedId: ticketCode,
            description: `Keno ticket ${ticketCode} (${sortedNumbers.length} picks)`,
          },
          tx
        );

        if (!reserveRes.ok) {
          return { ok: false as const, status: 400, error: reserveRes.error };
        }

        const [ticket] = await tx
          .insert(kenoTickets)
          .values({
            ticketCode,
            roundId,
            userId,
            selectedNumbersJson: sortedNumbers,
            stakeCents,
            status: 'PENDING',
            winAmountCents: 0,
            matchedCount: 0,
          })
          .returning();

        await tx
          .update(kenoRounds)
          .set({ totalStakesCents: sql`${kenoRounds.totalStakesCents} + ${stakeCents}` })
          .where(eq(kenoRounds.id, roundId));

        await tx
          .update(users)
          .set({ totalGamesPlayed: sql`${users.totalGamesPlayed} + 1`, updatedAt: new Date() })
          .where(eq(users.id, userId));

        return { ok: true as const, ticket, wallet: reserveRes.wallet };
      });

      if (!result.ok) return result;

      this.emitBalance?.(userId, {
        availableCents: result.wallet.availableCents,
        reservedCents: result.wallet.reservedCents,
      });
      this.ns?.emit('ticket_created', {
        roundId,
        totalStakesCents: (this.currentRound.totalStakesCents ?? 0) + stakeCents,
      });

      return result;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to place Keno bet';
      return { ok: false as const, status: 500, error: msg };
    }
  }

  public async forceNextRound() {
    if (this.timerInterval) clearInterval(this.timerInterval);
    await this.startNewRound();
  }

  public async forceDrawNow(forcedNumbers?: number[]) {
    if (!this.currentRound || this.currentRound.status !== 'WAITING') {
      return { ok: false as const, status: 400, error: 'Current Keno round is not in WAITING phase.' };
    }
    if (this.timerInterval) clearInterval(this.timerInterval);
    this.remainingSeconds = 0;
    this.startDrawPhase(forcedNumbers).catch((err) => console.error('Keno forced draw error:', err));
    return { ok: true as const, roundId: this.currentRound.id };
  }

  public async forceTicketWin(ticketId: number) {
    const db = getDb();
    const [ticket] = await db.select().from(kenoTickets).where(eq(kenoTickets.id, ticketId)).limit(1);
    if (!ticket) {
      return { ok: false as const, status: 404, error: 'Keno ticket not found.' };
    }
    const [round] = await db.select().from(kenoRounds).where(eq(kenoRounds.id, ticket.roundId)).limit(1);
    if (!round) {
      return { ok: false as const, status: 404, error: 'Keno round not found.' };
    }

    // If round is still WAITING and is current round, force a full winning draw containing all ticket picks!
    if (round.status === 'WAITING' && this.currentRound?.id === round.id) {
      if (this.timerInterval) clearInterval(this.timerInterval);
      this.remainingSeconds = 0;
      const numbersSet = new Set<number>(ticket.selectedNumbersJson ?? []);
      while (numbersSet.size < 20) {
        numbersSet.add(crypto.randomInt(1, 81));
      }
      const drawnNumbers = Array.from(numbersSet);
      const [updated] = await db
        .update(kenoRounds)
        .set({ status: 'DRAWING', drawnNumbersJson: drawnNumbers })
        .where(eq(kenoRounds.id, round.id))
        .returning();
      this.currentRound = updated;
      this.drawnSoFar = drawnNumbers;
      this.ns?.emit('ticket_closed', { roundId: round.id });
      this.ns?.emit('draw_started', { roundId: round.id, roundCode: updated.roundCode });
      await this.processResults(round.id, drawnNumbers);
      const [settledTicket] = await db
        .select({ winAmountCents: kenoTickets.winAmountCents })
        .from(kenoTickets)
        .where(eq(kenoTickets.id, ticket.id))
        .limit(1);
      return {
        ok: true as const,
        mode: 'round_settled' as const,
        roundId: round.id,
        ticketId: ticket.id,
        winAmountCents: settledTicket?.winAmountCents ?? 0,
      };
    }

    // Otherwise settle or upgrade the individual ticket directly with top multiplier for its pick count
    if (ticket.status === 'WON') {
      return { ok: false as const, status: 409, error: 'Ticket is already marked as WON.' };
    }
    const settings = await getKenoSettings();
    const tiers: KenoPayoutTier[] =
      Array.isArray(settings.payoutTiersJson) && settings.payoutTiersJson.length > 0
        ? settings.payoutTiersJson
        : DEFAULT_KENO_PAYOUT_TIERS;
    const picks = (ticket.selectedNumbersJson ?? []).length;
    const bestTier = tiers
      .filter((t) => t.picks === picks)
      .sort((a, b) => Number(b.multiplier) - Number(a.multiplier))[0];
    const mult = bestTier ? Number(bestTier.multiplier) : 3.5;
    const winAmountCents = Math.max(ticket.stakeCents, Math.round(ticket.stakeCents * mult));

    const result = await db.transaction(async (tx) => {
      if (ticket.status === 'PENDING') {
        const commitRes = await commitReservedFunds(
          {
            userId: ticket.userId,
            gameCode: 'keno',
            amountCents: ticket.stakeCents,
            idempotencyKey: `keno:commit:${ticket.ticketCode}`,
            gameRoundId: String(round.id),
            relatedType: 'keno_ticket',
            relatedId: ticket.ticketCode,
            description: `Keno ticket ${ticket.ticketCode} settled (admin force win)`,
          },
          tx
        );
        if (commitRes.ok) {
          this.emitBalance?.(ticket.userId, {
            availableCents: commitRes.wallet.availableCents,
            reservedCents: commitRes.wallet.reservedCents,
          });
        }
      }

      const winRes = await creditAvailableFunds(
        {
          userId: ticket.userId,
          gameCode: 'keno',
          amountCents: winAmountCents,
          idempotencyKey: `keno:adminwin:${ticket.ticketCode}`,
          gameRoundId: String(round.id),
          relatedType: 'keno_ticket',
          relatedId: ticket.ticketCode,
          txType: 'win_payout',
          description: `Keno admin forced win (${ticket.ticketCode}, ${mult}x)`,
        },
        tx
      );
      if (!winRes.ok) throw new Error(winRes.error);

      await tx
        .update(kenoTickets)
        .set({ status: 'WON', winAmountCents, matchedCount: picks })
        .where(eq(kenoTickets.id, ticket.id));

      await tx
        .update(kenoRounds)
        .set({ totalPayoutsCents: sql`${kenoRounds.totalPayoutsCents} + ${winAmountCents}` })
        .where(eq(kenoRounds.id, round.id));

      await tx
        .update(users)
        .set({ totalGamesWon: sql`${users.totalGamesWon} + 1`, updatedAt: new Date() })
        .where(eq(users.id, ticket.userId));

      return winRes.wallet;
    });

    this.emitBalance?.(ticket.userId, {
      availableCents: result.availableCents,
      reservedCents: result.reservedCents,
    });
    return {
      ok: true as const,
      mode: 'ticket_override' as const,
      roundId: round.id,
      ticketId: ticket.id,
      winAmountCents,
    };
  }

  public async cancelAndRefundRound(roundId: number, reason: string) {
    const db = getDb();
    const [round] = await db.select().from(kenoRounds).where(eq(kenoRounds.id, roundId)).limit(1);
    if (!round) {
      return { ok: false as const, status: 404, error: 'Keno round not found.' };
    }
    if (round.status === 'RESULT' || round.status === 'CANCELLED') {
      return { ok: false as const, status: 409, error: `Keno round already ${round.status}.` };
    }

    if (this.currentRound?.id === roundId && this.timerInterval) {
      clearInterval(this.timerInterval);
    }

    await db.transaction(async (tx) => {
      const tickets = await tx.select().from(kenoTickets).where(eq(kenoTickets.roundId, roundId));
      for (const t of tickets) {
        if (t.status === 'PENDING') {
          const refRes = await refundReservedFunds(
            {
              userId: t.userId,
              gameCode: 'keno',
              amountCents: t.stakeCents,
              idempotencyKey: `keno:refund:${roundId}:${t.ticketCode}`,
              gameRoundId: String(roundId),
              relatedType: 'keno_ticket',
              relatedId: t.ticketCode,
              description: `Keno ${round.roundCode} cancelled: ${reason}`,
            },
            tx
          );
          if (refRes.ok) {
            this.emitBalance?.(t.userId, {
              availableCents: refRes.wallet.availableCents,
              reservedCents: refRes.wallet.reservedCents,
            });
          }
          await tx.update(kenoTickets).set({ status: 'REFUNDED' }).where(eq(kenoTickets.id, t.id));
        }
      }
      await tx.update(kenoRounds).set({ status: 'CANCELLED' }).where(eq(kenoRounds.id, roundId));
    });

    if (this.currentRound?.id === roundId) {
      await this.startNewRound();
    }
    return { ok: true as const };
  }

  public async getRecentRounds(limit = 15) {
    return getDb().select().from(kenoRounds).orderBy(desc(kenoRounds.id)).limit(limit);
  }
}

export const kenoEngine = new KenoEngine();
