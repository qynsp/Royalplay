import crypto from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { getDb, type AppDatabase } from '../../db/index.ts';
import { users, walletTransactions, wallets } from '../../db/schema.ts';

export type GameCode = 'platform' | 'bingo' | 'keno' | 'ludo';

type TxOrDb = AppDatabase;

function makeRef(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export async function getWalletByUserId(userId: number) {
  const db = getDb();
  const rows = await db.select().from(wallets).where(eq(wallets.userId, userId)).limit(1);
  if (rows[0]) return rows[0];
  const created = await db
    .insert(wallets)
    .values({ userId, availableCents: 0, reservedCents: 0, currency: 'ETB' })
    .onConflictDoNothing()
    .returning();
  if (created[0]) return created[0];
  const retry = await db.select().from(wallets).where(eq(wallets.userId, userId)).limit(1);
  return retry[0]!;
}

export async function getUserLedger(userId: number, limit = 50, gameCode?: GameCode) {
  const db = getDb();
  const where = gameCode
    ? and(eq(walletTransactions.userId, userId), eq(walletTransactions.gameCode, gameCode))
    : eq(walletTransactions.userId, userId);
  return db
    .select()
    .from(walletTransactions)
    .where(where)
    .orderBy(desc(walletTransactions.createdAt), desc(walletTransactions.id))
    .limit(limit);
}

export interface WalletOperationParams {
  userId: number;
  gameCode: GameCode;
  amountCents: number;
  idempotencyKey: string;
  gameRoundId?: string;
  relatedType?: string;
  relatedId?: string;
  description: string;
  txType?: string;
}

/**
 * Atomically moves funds from available_cents -> reserved_cents.
 * Idempotent on idempotencyKey.
 */
export async function reserveFunds(
  params: WalletOperationParams,
  externalTx?: TxOrDb
) {
  if (!Number.isInteger(params.amountCents) || params.amountCents < 0) {
    return { ok: false as const, error: 'Invalid reserve amount.' };
  }

  const run = async (tx: TxOrDb) => {
    const existing = await tx
      .select()
      .from(walletTransactions)
      .where(eq(walletTransactions.idempotencyKey, params.idempotencyKey))
      .limit(1);

    if (existing[0]) {
      const wallet = await tx
        .select()
        .from(wallets)
        .where(eq(wallets.userId, params.userId))
        .limit(1);
      return { ok: true as const, idempotentReplay: true, wallet: wallet[0]!, transaction: existing[0] };
    }

    if (params.amountCents === 0) {
      const wallet = await getWalletByUserId(params.userId);
      return { ok: true as const, idempotentReplay: false, wallet, transaction: null };
    }

    const updated = await tx
      .update(wallets)
      .set({
        availableCents: sql`${wallets.availableCents} - ${params.amountCents}`,
        reservedCents: sql`${wallets.reservedCents} + ${params.amountCents}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(wallets.userId, params.userId),
          sql`${wallets.availableCents} >= ${params.amountCents}`
        )
      )
      .returning();

    if (!updated[0]) {
      return { ok: false as const, error: 'Insufficient available balance.' };
    }

    const wallet = updated[0];
    const [txRow] = await tx
      .insert(walletTransactions)
      .values({
        userId: params.userId,
        walletId: wallet.id,
        gameCode: params.gameCode,
        reference: makeRef('RSV'),
        idempotencyKey: params.idempotencyKey,
        type: params.txType ?? 'bet_reserve',
        amountCents: params.amountCents,
        balanceType: 'reserved',
        direction: 'credit',
        availableAfterCents: wallet.availableCents,
        reservedAfterCents: wallet.reservedCents,
        gameRoundId: params.gameRoundId ?? null,
        relatedType: params.relatedType ?? null,
        relatedId: params.relatedId ?? null,
        description: params.description,
      })
      .returning();

    return { ok: true as const, idempotentReplay: false, wallet, transaction: txRow };
  };

  if (externalTx) return run(externalTx);
  return getDb().transaction(async (tx) => run(tx));
}

/**
 * Atomically consumes funds from reserved_cents (e.g., settled bet or completed withdrawal).
 */
export async function commitReservedFunds(
  params: WalletOperationParams,
  externalTx?: TxOrDb
) {
  if (!Number.isInteger(params.amountCents) || params.amountCents < 0) {
    return { ok: false as const, error: 'Invalid commit amount.' };
  }

  const run = async (tx: TxOrDb) => {
    const existing = await tx
      .select()
      .from(walletTransactions)
      .where(eq(walletTransactions.idempotencyKey, params.idempotencyKey))
      .limit(1);

    if (existing[0]) {
      const wallet = await tx
        .select()
        .from(wallets)
        .where(eq(wallets.userId, params.userId))
        .limit(1);
      return { ok: true as const, idempotentReplay: true, wallet: wallet[0]!, transaction: existing[0] };
    }

    if (params.amountCents === 0) {
      const wallet = await getWalletByUserId(params.userId);
      return { ok: true as const, idempotentReplay: false, wallet, transaction: null };
    }

    const isWager = params.gameCode !== 'platform';
    const isWithdrawal = params.txType === 'withdrawal_complete';

    const updated = await tx
      .update(wallets)
      .set({
        reservedCents: sql`${wallets.reservedCents} - ${params.amountCents}`,
        ...(isWager ? { totalWageredCents: sql`${wallets.totalWageredCents} + ${params.amountCents}` } : {}),
        ...(isWithdrawal ? { totalWithdrawnCents: sql`${wallets.totalWithdrawnCents} + ${params.amountCents}` } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(wallets.userId, params.userId),
          sql`${wallets.reservedCents} >= ${params.amountCents}`
        )
      )
      .returning();

    if (!updated[0]) {
      return { ok: false as const, error: 'Insufficient reserved funds to commit.' };
    }

    if (isWager) {
      await tx
        .update(users)
        .set({
          totalWageredCents: sql`${users.totalWageredCents} + ${params.amountCents}`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, params.userId));
    }

    const wallet = updated[0];
    const [txRow] = await tx
      .insert(walletTransactions)
      .values({
        userId: params.userId,
        walletId: wallet.id,
        gameCode: params.gameCode,
        reference: makeRef('CMT'),
        idempotencyKey: params.idempotencyKey,
        type: params.txType ?? 'bet_commit',
        amountCents: params.amountCents,
        balanceType: 'reserved',
        direction: 'debit',
        availableAfterCents: wallet.availableCents,
        reservedAfterCents: wallet.reservedCents,
        gameRoundId: params.gameRoundId ?? null,
        relatedType: params.relatedType ?? null,
        relatedId: params.relatedId ?? null,
        description: params.description,
      })
      .returning();

    return { ok: true as const, idempotentReplay: false, wallet, transaction: txRow };
  };

  if (externalTx) return run(externalTx);
  return getDb().transaction(async (tx) => run(tx));
}

/**
 * Atomically releases reserved_cents back to available_cents (cancelled match / rejected withdrawal).
 */
export async function refundReservedFunds(
  params: WalletOperationParams,
  externalTx?: TxOrDb
) {
  if (!Number.isInteger(params.amountCents) || params.amountCents < 0) {
    return { ok: false as const, error: 'Invalid refund amount.' };
  }

  const run = async (tx: TxOrDb) => {
    const existing = await tx
      .select()
      .from(walletTransactions)
      .where(eq(walletTransactions.idempotencyKey, params.idempotencyKey))
      .limit(1);

    if (existing[0]) {
      const wallet = await tx
        .select()
        .from(wallets)
        .where(eq(wallets.userId, params.userId))
        .limit(1);
      return { ok: true as const, idempotentReplay: true, wallet: wallet[0]!, transaction: existing[0] };
    }

    if (params.amountCents === 0) {
      const wallet = await getWalletByUserId(params.userId);
      return { ok: true as const, idempotentReplay: false, wallet, transaction: null };
    }

    const updated = await tx
      .update(wallets)
      .set({
        reservedCents: sql`${wallets.reservedCents} - ${params.amountCents}`,
        availableCents: sql`${wallets.availableCents} + ${params.amountCents}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(wallets.userId, params.userId),
          sql`${wallets.reservedCents} >= ${params.amountCents}`
        )
      )
      .returning();

    if (!updated[0]) {
      return { ok: false as const, error: 'Reserved balance not found for refund.' };
    }

    const wallet = updated[0];
    const [txRow] = await tx
      .insert(walletTransactions)
      .values({
        userId: params.userId,
        walletId: wallet.id,
        gameCode: params.gameCode,
        reference: makeRef('RFD'),
        idempotencyKey: params.idempotencyKey,
        type: params.txType ?? 'bet_refund',
        amountCents: params.amountCents,
        balanceType: 'available',
        direction: 'credit',
        availableAfterCents: wallet.availableCents,
        reservedAfterCents: wallet.reservedCents,
        gameRoundId: params.gameRoundId ?? null,
        relatedType: params.relatedType ?? null,
        relatedId: params.relatedId ?? null,
        description: params.description,
      })
      .returning();

    return { ok: true as const, idempotentReplay: false, wallet, transaction: txRow };
  };

  if (externalTx) return run(externalTx);
  return getDb().transaction(async (tx) => run(tx));
}

/**
 * Atomically credits available_cents for verified game winnings, approved deposits, or vouchers.
 */
export async function creditAvailableFunds(
  params: WalletOperationParams,
  externalTx?: TxOrDb
) {
  if (!Number.isInteger(params.amountCents) || params.amountCents <= 0) {
    return { ok: false as const, error: 'Credit amount must be positive.' };
  }

  const run = async (tx: TxOrDb) => {
    const existing = await tx
      .select()
      .from(walletTransactions)
      .where(eq(walletTransactions.idempotencyKey, params.idempotencyKey))
      .limit(1);

    if (existing[0]) {
      const wallet = await tx
        .select()
        .from(wallets)
        .where(eq(wallets.userId, params.userId))
        .limit(1);
      return { ok: true as const, idempotentReplay: true, wallet: wallet[0]!, transaction: existing[0] };
    }

    const isWin = (params.txType ?? 'win_payout') === 'win_payout';
    const isDeposit = params.txType === 'deposit';

    const updated = await tx
      .update(wallets)
      .set({
        availableCents: sql`${wallets.availableCents} + ${params.amountCents}`,
        ...(isWin ? { totalWonCents: sql`${wallets.totalWonCents} + ${params.amountCents}` } : {}),
        ...(isDeposit ? { totalDepositedCents: sql`${wallets.totalDepositedCents} + ${params.amountCents}` } : {}),
        updatedAt: new Date(),
      })
      .where(eq(wallets.userId, params.userId))
      .returning();

    if (!updated[0]) {
      return { ok: false as const, error: 'Wallet not found for user.' };
    }

    if (isWin) {
      await tx
        .update(users)
        .set({
          totalWonCents: sql`${users.totalWonCents} + ${params.amountCents}`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, params.userId));
    }

    const wallet = updated[0];
    const [txRow] = await tx
      .insert(walletTransactions)
      .values({
        userId: params.userId,
        walletId: wallet.id,
        gameCode: params.gameCode,
        reference: makeRef(isWin ? 'WIN' : isDeposit ? 'DEP' : 'CRD'),
        idempotencyKey: params.idempotencyKey,
        type: params.txType ?? 'win_payout',
        amountCents: params.amountCents,
        balanceType: 'available',
        direction: 'credit',
        availableAfterCents: wallet.availableCents,
        reservedAfterCents: wallet.reservedCents,
        gameRoundId: params.gameRoundId ?? null,
        relatedType: params.relatedType ?? null,
        relatedId: params.relatedId ?? null,
        description: params.description,
      })
      .returning();

    return { ok: true as const, idempotentReplay: false, wallet, transaction: txRow };
  };

  if (externalTx) return run(externalTx);
  return getDb().transaction(async (tx) => run(tx));
}

export async function adminAdjustWallet(params: {
  userId: number;
  adminId: number;
  amountCents: number;
  direction: 'credit' | 'debit';
  reason: string;
  idempotencyKey: string;
}) {
  if (!Number.isInteger(params.amountCents) || params.amountCents <= 0) {
    return { ok: false as const, error: 'Adjustment amount must be positive.' };
  }

  return getDb().transaction(async (tx) => {
    const existing = await tx
      .select()
      .from(walletTransactions)
      .where(eq(walletTransactions.idempotencyKey, params.idempotencyKey))
      .limit(1);

    if (existing[0]) {
      const wallet = await tx
        .select()
        .from(wallets)
        .where(eq(wallets.userId, params.userId))
        .limit(1);
      return { ok: true as const, wallet: wallet[0]!, transaction: existing[0] };
    }

    const updated =
      params.direction === 'credit'
        ? await tx
            .update(wallets)
            .set({
              availableCents: sql`${wallets.availableCents} + ${params.amountCents}`,
              updatedAt: new Date(),
            })
            .where(eq(wallets.userId, params.userId))
            .returning()
        : await tx
            .update(wallets)
            .set({
              availableCents: sql`${wallets.availableCents} - ${params.amountCents}`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(wallets.userId, params.userId),
                sql`${wallets.availableCents} >= ${params.amountCents}`
              )
            )
            .returning();

    if (!updated[0]) {
      return {
        ok: false as const,
        error:
          params.direction === 'debit'
            ? 'Insufficient available balance for debit adjustment.'
            : 'Wallet not found.',
      };
    }

    const wallet = updated[0];
    const [txRow] = await tx
      .insert(walletTransactions)
      .values({
        userId: params.userId,
        walletId: wallet.id,
        gameCode: 'platform',
        reference: makeRef('ADJ'),
        idempotencyKey: params.idempotencyKey,
        type: 'admin_adjustment',
        amountCents: params.amountCents,
        balanceType: 'available',
        direction: params.direction,
        availableAfterCents: wallet.availableCents,
        reservedAfterCents: wallet.reservedCents,
        relatedType: 'admin_user',
        relatedId: String(params.adminId),
        description: `Admin adjustment: ${params.reason}`,
      })
      .returning();

    return { ok: true as const, wallet, transaction: txRow };
  });
}
