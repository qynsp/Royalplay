import crypto from 'node:crypto';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { getDb } from '../../db/index.ts';
import {
  deposits,
  paymentSettings,
  voucherClaims,
  vouchers,
  withdrawals,
} from '../../db/schema.ts';
import {
  commitReservedFunds,
  creditAvailableFunds,
  refundReservedFunds,
  reserveFunds,
} from './walletService.ts';
import { logAdminAction } from './audit.ts';

function makePaymentRef(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export async function getPaymentSettings() {
  const db = getDb();
  const rows = await db.select().from(paymentSettings).where(eq(paymentSettings.id, 1)).limit(1);
  if (rows[0]) return rows[0];
  const [inserted] = await db.insert(paymentSettings).values({ id: 1 }).onConflictDoNothing().returning();
  return inserted ?? (await db.select().from(paymentSettings).where(eq(paymentSettings.id, 1)).limit(1))[0]!;
}

export async function createManualDeposit(params: {
  userId: number;
  method: 'telebirr' | 'cbe_birr';
  amountCents: number;
  transactionRef: string;
  senderPhone?: string;
  screenshotData?: string;
}) {
  const db = getDb();
  const settings = await getPaymentSettings();

  if (!settings.realMoneyEnabled) {
    return {
      ok: false as const,
      status: 403,
      error:
        'Real-money deposits are disabled pending legal and regulatory clearance. Use promotional vouchers or admin test credits in preview mode.',
    };
  }
  if (!settings.depositsEnabled) {
    return { ok: false as const, status: 400, error: 'Deposits are currently paused by admin.' };
  }
  if (params.method === 'telebirr' && !settings.telebirrEnabled) {
    return { ok: false as const, status: 400, error: 'Telebirr deposits are disabled.' };
  }
  if (params.method === 'cbe_birr' && !settings.cbeEnabled) {
    return { ok: false as const, status: 400, error: 'CBE Birr deposits are disabled.' };
  }
  if (
    params.amountCents < settings.minDepositCents ||
    params.amountCents > settings.maxDepositCents
  ) {
    return {
      ok: false as const,
      status: 400,
      error: `Deposit must be between ${(settings.minDepositCents / 100).toFixed(2)} and ${(settings.maxDepositCents / 100).toFixed(2)} ETB.`,
    };
  }

  const trimmedRef = params.transactionRef.trim();
  if (!trimmedRef || trimmedRef.length < 4) {
    return { ok: false as const, status: 400, error: 'Valid payment transaction reference is required.' };
  }
  if (settings.requireScreenshot && !params.screenshotData?.trim()) {
    return { ok: false as const, status: 400, error: 'Transfer screenshot is required.' };
  }

  // Prevent reusing an already approved or pending transaction reference
  const dup = await db
    .select({ id: deposits.id })
    .from(deposits)
    .where(and(eq(deposits.transactionRef, trimmedRef), ne(deposits.status, 'rejected')))
    .limit(1);
  if (dup[0]) {
    return {
      ok: false as const,
      status: 409,
      error: 'This transaction reference has already been submitted.',
    };
  }

  const recipientSnapshot =
    params.method === 'telebirr'
      ? `${settings.telebirrName} (${settings.telebirrNumber})`
      : `${settings.cbeBirrName} (${settings.cbeBirrNumber})`;

  const [created] = await db
    .insert(deposits)
    .values({
      userId: params.userId,
      reference: makePaymentRef('DEP'),
      method: params.method,
      amountCents: params.amountCents,
      transactionRef: trimmedRef,
      senderPhone: params.senderPhone?.trim() || null,
      recipientSnapshot,
      screenshotData: params.screenshotData?.trim() || null,
      status: 'pending',
    })
    .returning();

  return { ok: true as const, deposit: created };
}

export async function reviewDeposit(params: {
  depositId: number;
  adminId: number;
  decision: 'approve' | 'reject';
  adminNote?: string;
  ipAddress?: string | null;
}) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [deposit] = await tx
      .select()
      .from(deposits)
      .where(eq(deposits.id, params.depositId))
      .limit(1);

    if (!deposit) {
      return { ok: false as const, status: 404, error: 'Deposit not found.' };
    }
    if (deposit.status !== 'pending') {
      return { ok: false as const, status: 409, error: `Deposit already ${deposit.status}.` };
    }

    if (params.decision === 'reject') {
      const [updated] = await tx
        .update(deposits)
        .set({
          status: 'rejected',
          adminId: params.adminId,
          adminNote: params.adminNote?.trim() || 'Rejected by admin',
          reviewedAt: new Date(),
        })
        .where(and(eq(deposits.id, deposit.id), eq(deposits.status, 'pending')))
        .returning();

      if (!updated) {
        return { ok: false as const, status: 409, error: 'Deposit already processed.' };
      }

      await logAdminAction(
        {
          adminId: params.adminId,
          action: 'deposit.reject',
          targetType: 'deposit',
          targetId: String(deposit.id),
          details: { reference: deposit.reference, reason: updated.adminNote },
          ipAddress: params.ipAddress,
        },
        tx
      );

      return { ok: true as const, deposit: updated, wallet: null };
    }

    // Approve & credit wallet atomically
    const [updated] = await tx
      .update(deposits)
      .set({
        status: 'approved',
        adminId: params.adminId,
        adminNote: params.adminNote?.trim() || 'Approved',
        reviewedAt: new Date(),
      })
      .where(and(eq(deposits.id, deposit.id), eq(deposits.status, 'pending')))
      .returning();

    if (!updated) {
      return { ok: false as const, status: 409, error: 'Deposit already processed.' };
    }

    const creditRes = await creditAvailableFunds(
      {
        userId: deposit.userId,
        gameCode: 'platform',
        amountCents: deposit.amountCents,
        idempotencyKey: `deposit:approve:${deposit.id}`,
        relatedType: 'deposit',
        relatedId: String(deposit.id),
        txType: 'deposit',
        description: `Approved ${deposit.method} deposit (${deposit.reference})`,
      },
      tx
    );

    if (!creditRes.ok) {
      throw new Error(creditRes.error);
    }

    await logAdminAction(
      {
        adminId: params.adminId,
        action: 'deposit.approve',
        targetType: 'deposit',
        targetId: String(deposit.id),
        details: {
          reference: deposit.reference,
          amountCents: deposit.amountCents,
          method: deposit.method,
        },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return { ok: true as const, deposit: updated, wallet: creditRes.wallet };
  });
}

export async function createWithdrawalRequest(params: {
  userId: number;
  method: 'telebirr' | 'cbe_birr';
  amountCents: number;
  accountNumber: string;
  accountName: string;
}) {
  const db = getDb();
  const settings = await getPaymentSettings();

  if (!settings.realMoneyEnabled) {
    return {
      ok: false as const,
      status: 403,
      error: 'Real-money withdrawals are disabled pending legal and regulatory clearance.',
    };
  }
  if (!settings.withdrawalsEnabled) {
    return { ok: false as const, status: 400, error: 'Withdrawals are currently paused by admin.' };
  }
  if (
    params.amountCents < settings.minWithdrawalCents ||
    params.amountCents > settings.maxWithdrawalCents
  ) {
    return {
      ok: false as const,
      status: 400,
      error: `Withdrawal must be between ${(settings.minWithdrawalCents / 100).toFixed(2)} and ${(settings.maxWithdrawalCents / 100).toFixed(2)} ETB.`,
    };
  }

  return db.transaction(async (tx) => {
    const reference = makePaymentRef('WDR');
    const [created] = await tx
      .insert(withdrawals)
      .values({
        userId: params.userId,
        reference,
        method: params.method,
        amountCents: params.amountCents,
        accountNumber: params.accountNumber.trim(),
        accountName: params.accountName.trim(),
        status: 'pending',
      })
      .returning();

    const reserveRes = await reserveFunds(
      {
        userId: params.userId,
        gameCode: 'platform',
        amountCents: params.amountCents,
        idempotencyKey: `withdrawal:hold:${created.id}`,
        relatedType: 'withdrawal',
        relatedId: String(created.id),
        txType: 'withdrawal_hold',
        description: `Withdrawal hold (${reference})`,
      },
      tx
    );

    if (!reserveRes.ok) {
      throw new Error(reserveRes.error);
    }

    return { ok: true as const, withdrawal: created, wallet: reserveRes.wallet };
  }).catch((err: Error) => ({
    ok: false as const,
    status: 400,
    error: err.message || 'Withdrawal failed.',
  }));
}

export async function reviewWithdrawal(params: {
  withdrawalId: number;
  adminId: number;
  decision: 'approve' | 'complete' | 'reject';
  payoutReference?: string;
  adminNote?: string;
  ipAddress?: string | null;
}) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [withdrawal] = await tx
      .select()
      .from(withdrawals)
      .where(eq(withdrawals.id, params.withdrawalId))
      .limit(1);

    if (!withdrawal) {
      return { ok: false as const, status: 404, error: 'Withdrawal not found.' };
    }
    if (withdrawal.status === 'completed' || withdrawal.status === 'rejected') {
      return { ok: false as const, status: 409, error: `Withdrawal already ${withdrawal.status}.` };
    }

    if (params.decision === 'approve') {
      if (withdrawal.status !== 'pending') {
        return { ok: false as const, status: 409, error: 'Only pending withdrawals can be approved.' };
      }
      const [updated] = await tx
        .update(withdrawals)
        .set({
          status: 'approved',
          adminId: params.adminId,
          adminNote: params.adminNote?.trim() || 'Approved for payout',
          reviewedAt: new Date(),
        })
        .where(and(eq(withdrawals.id, withdrawal.id), eq(withdrawals.status, 'pending')))
        .returning();

      await logAdminAction(
        {
          adminId: params.adminId,
          action: 'withdrawal.approve',
          targetType: 'withdrawal',
          targetId: String(withdrawal.id),
          details: { reference: withdrawal.reference },
          ipAddress: params.ipAddress,
        },
        tx
      );
      return { ok: true as const, withdrawal: updated, wallet: null };
    }

    if (params.decision === 'complete') {
      const [updated] = await tx
        .update(withdrawals)
        .set({
          status: 'completed',
          payoutReference: params.payoutReference?.trim() || withdrawal.payoutReference || makePaymentRef('PAY'),
          adminId: params.adminId,
          adminNote: params.adminNote?.trim() || 'Paid out',
          reviewedAt: new Date(),
        })
        .where(eq(withdrawals.id, withdrawal.id))
        .returning();

      const commitRes = await commitReservedFunds(
        {
          userId: withdrawal.userId,
          gameCode: 'platform',
          amountCents: withdrawal.amountCents,
          idempotencyKey: `withdrawal:complete:${withdrawal.id}`,
          relatedType: 'withdrawal',
          relatedId: String(withdrawal.id),
          txType: 'withdrawal_complete',
          description: `Withdrawal completed (${withdrawal.reference})`,
        },
        tx
      );
      if (!commitRes.ok) {
        throw new Error(commitRes.error);
      }

      await logAdminAction(
        {
          adminId: params.adminId,
          action: 'withdrawal.complete',
          targetType: 'withdrawal',
          targetId: String(withdrawal.id),
          details: {
            reference: withdrawal.reference,
            payoutReference: updated.payoutReference,
            amountCents: withdrawal.amountCents,
          },
          ipAddress: params.ipAddress,
        },
        tx
      );

      return { ok: true as const, withdrawal: updated, wallet: commitRes.wallet };
    }

    // Reject -> release reserved funds back to available balance
    const [updated] = await tx
      .update(withdrawals)
      .set({
        status: 'rejected',
        adminId: params.adminId,
        adminNote: params.adminNote?.trim() || 'Rejected by admin',
        reviewedAt: new Date(),
      })
      .where(eq(withdrawals.id, withdrawal.id))
      .returning();

    const refundRes = await refundReservedFunds(
      {
        userId: withdrawal.userId,
        gameCode: 'platform',
        amountCents: withdrawal.amountCents,
        idempotencyKey: `withdrawal:reject:${withdrawal.id}`,
        relatedType: 'withdrawal',
        relatedId: String(withdrawal.id),
        txType: 'withdrawal_release',
        description: `Withdrawal rejected & refunded (${withdrawal.reference})`,
      },
      tx
    );
    if (!refundRes.ok) {
      throw new Error(refundRes.error);
    }

    await logAdminAction(
      {
        adminId: params.adminId,
        action: 'withdrawal.reject',
        targetType: 'withdrawal',
        targetId: String(withdrawal.id),
        details: { reference: withdrawal.reference, reason: updated.adminNote },
        ipAddress: params.ipAddress,
      },
      tx
    );

    return { ok: true as const, withdrawal: updated, wallet: refundRes.wallet };
  });
}

export async function claimVoucher(params: { userId: number; code: string }) {
  const db = getDb();
  const settings = await getPaymentSettings();

  if (!settings.voucherEnabled) {
    return { ok: false as const, status: 400, error: 'Voucher redemptions are currently disabled.' };
  }

  const normalizedCode = params.code.trim().toUpperCase();
  if (!normalizedCode) {
    return { ok: false as const, status: 400, error: 'Voucher code is required.' };
  }

  return db.transaction(async (tx) => {
    const [voucher] = await tx
      .select()
      .from(vouchers)
      .where(eq(vouchers.code, normalizedCode))
      .limit(1);

    if (!voucher || !voucher.active) {
      return { ok: false as const, status: 404, error: 'Voucher code not found or inactive.' };
    }
    if (voucher.usageLimit !== null && voucher.timesUsed >= voucher.usageLimit) {
      return { ok: false as const, status: 400, error: 'Voucher usage limit reached.' };
    }

    const alreadyClaimed = await tx
      .select()
      .from(voucherClaims)
      .where(and(eq(voucherClaims.voucherId, voucher.id), eq(voucherClaims.userId, params.userId)))
      .limit(1);
    if (alreadyClaimed[0]) {
      return { ok: false as const, status: 409, error: 'You have already redeemed this voucher.' };
    }

    const updatedVoucher = await tx
      .update(vouchers)
      .set({ timesUsed: sql`${vouchers.timesUsed} + 1` })
      .where(
        and(
          eq(vouchers.id, voucher.id),
          voucher.usageLimit !== null
            ? sql`${vouchers.timesUsed} < ${voucher.usageLimit}`
            : sql`TRUE`
        )
      )
      .returning();

    if (!updatedVoucher[0]) {
      return { ok: false as const, status: 400, error: 'Voucher usage limit reached.' };
    }

    await tx.insert(voucherClaims).values({
      voucherId: voucher.id,
      userId: params.userId,
      amountCents: voucher.amountCents,
    });

    await tx.insert(deposits).values({
      userId: params.userId,
      reference: makePaymentRef('VCH'),
      method: 'voucher',
      amountCents: voucher.amountCents,
      voucherCode: voucher.code,
      status: 'approved',
      adminNote: 'Instant voucher redemption',
      reviewedAt: new Date(),
    });

    const creditRes = await creditAvailableFunds(
      {
        userId: params.userId,
        gameCode: 'platform',
        amountCents: voucher.amountCents,
        idempotencyKey: `voucher:claim:${voucher.id}:${params.userId}`,
        relatedType: 'voucher',
        relatedId: String(voucher.id),
        txType: 'voucher_claim',
        description: `Redeemed voucher ${voucher.code}`,
      },
      tx
    );

    if (!creditRes.ok) {
      throw new Error(creditRes.error);
    }

    return {
      ok: true as const,
      amountCents: voucher.amountCents,
      wallet: creditRes.wallet,
    };
  });
}

export async function listUserPaymentActivity(userId: number) {
  const db = getDb();
  const [userDeposits, userWithdrawals] = await Promise.all([
    db.select().from(deposits).where(eq(deposits.userId, userId)).orderBy(desc(deposits.createdAt)).limit(30),
    db.select().from(withdrawals).where(eq(withdrawals.userId, userId)).orderBy(desc(withdrawals.createdAt)).limit(30),
  ]);
  return { deposits: userDeposits, withdrawals: userWithdrawals };
}
