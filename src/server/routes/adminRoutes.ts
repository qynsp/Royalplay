import { Router } from 'express';
import { z } from 'zod';
import { desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { getDb } from '../../db/index.ts';
import {
  adminAuditLogs,
  adminUsers,
  announcements,
  bingoGames,
  bingoSettings,
  bingoTickets,
  deposits,
  gamesRegistry,
  kenoRounds,
  kenoSettings,
  kenoTickets,
  ludoMatches,
  ludoMatchPlayers,
  ludoRooms,
  ludoSettings,
  paymentSettings,
  supportTickets,
  users,
  vouchers,
  wallets,
  walletTransactions,
  withdrawals,
} from '../../db/schema.ts';
import {
  hashPassword,
  isEnvManagedAdmin,
  requireAdminAuth,
  safeEqualStrings,
  signAdminJwt,
  verifyPassword,
  type AuthenticatedAdminRequest,
} from '../core/auth.ts';
import { logAdminAction } from '../core/audit.ts';
import { getPaymentSettings, reviewDeposit, reviewWithdrawal } from '../core/paymentService.ts';
import {
  adminAdjustWallet,
  getUserLedger,
  getWalletByUserId,
  refundReservedFunds,
} from '../core/walletService.ts';
import { bingoEngine, getBingoSettings } from '../games/bingoEngine.ts';
import { getKenoSettings, kenoEngine } from '../games/kenoEngine.ts';
import {
  adminForceWinnerLudoMatch,
  cancelAndRefundLudoMatch,
  getLudoSettings,
} from '../games/ludoEngine.ts';
import { emitWalletUpdate, getSocketIO } from '../socket.ts';

export const adminRouter = Router();

// ============================================================================
// ADMIN AUTHENTICATION & FIRST-RUN BOOTSTRAP
// ============================================================================

adminRouter.get('/auth/status', async (_req, res) => {
  const db = getDb();
  const rows = await db.select({ id: adminUsers.id }).from(adminUsers).limit(1);
  const envConfigured = Boolean(process.env.ADMIN_INITIAL_PASSWORD?.trim());
  res.json({
    needsBootstrap: rows.length === 0 && !envConfigured,
    envConfigured,
  });
});

adminRouter.post('/auth/bootstrap', async (req, res) => {
  const db = getDb();
  if (process.env.ADMIN_INITIAL_PASSWORD?.trim()) {
    res.status(403).json({ error: 'Bootstrap disabled when ADMIN_INITIAL_PASSWORD is set.' });
    return;
  }
  const existing = await db.select({ id: adminUsers.id }).from(adminUsers).limit(1);
  if (existing.length > 0) {
    res.status(409).json({ error: 'Admin account already claimed.' });
    return;
  }

  const schema = z.object({
    username: z.string().min(3).max(40),
    password: z.string().min(6).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials.' });
    return;
  }

  const uname = parsed.data.username.trim().toLowerCase();
  const [created] = await db
    .insert(adminUsers)
    .values({
      username: uname,
      passwordHash: hashPassword(parsed.data.password),
      role: 'super_admin',
      status: 'active',
      lastLoginAt: new Date(),
    })
    .returning();

  await logAdminAction({
    adminId: created.id,
    action: 'admin.bootstrap',
    targetType: 'admin_user',
    targetId: String(created.id),
    details: { username: uname },
    ipAddress: req.ip,
  });

  const token = signAdminJwt(created.id, created.username, created.role);
  res.status(201).json({
    token,
    admin: { id: created.id, username: created.username, role: created.role },
  });
});

adminRouter.post('/auth/login', async (req, res) => {
  const schema = z.object({
    username: z.string().min(1),
    password: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Username and password required.' });
    return;
  }

  const db = getDb();
  const uname = parsed.data.username.trim().toLowerCase();
  const envPass = process.env.ADMIN_INITIAL_PASSWORD?.trim();
  const envUser = (process.env.ADMIN_INITIAL_USERNAME?.trim() || 'admin').toLowerCase();

  let [admin] = await db.select().from(adminUsers).where(eq(adminUsers.username, uname)).limit(1);

  if (envPass && uname === envUser) {
    if (!safeEqualStrings(parsed.data.password, envPass)) {
      res.status(401).json({ error: 'Invalid admin credentials.' });
      return;
    }
    if (!admin) {
      [admin] = await db
        .insert(adminUsers)
        .values({
          username: uname,
          passwordHash: hashPassword(envPass),
          role: 'super_admin',
          status: 'active',
        })
        .returning();
    } else if (!verifyPassword(envPass, admin.passwordHash)) {
      [admin] = await db
        .update(adminUsers)
        .set({ passwordHash: hashPassword(envPass) })
        .where(eq(adminUsers.id, admin.id))
        .returning();
    }
  } else {
    if (!admin || !verifyPassword(parsed.data.password, admin.passwordHash)) {
      res.status(401).json({ error: 'Invalid admin credentials.' });
      return;
    }
  }

  if (admin.status !== 'active') {
    res.status(403).json({ error: 'Admin account disabled.' });
    return;
  }

  await db
    .update(adminUsers)
    .set({ lastLoginAt: new Date() })
    .where(eq(adminUsers.id, admin.id));

  const token = signAdminJwt(admin.id, admin.username, admin.role);
  res.json({
    token,
    admin: {
      id: admin.id,
      username: admin.username,
      role: admin.role,
      passwordManagedByEnv: isEnvManagedAdmin(admin.username),
    },
  });
});

adminRouter.use(requireAdminAuth);

adminRouter.get('/me', (req: AuthenticatedAdminRequest, res) => {
  res.json({
    admin: req.admin
      ? {
          ...req.admin,
          passwordManagedByEnv: isEnvManagedAdmin(req.admin.username),
        }
      : undefined,
  });
});

adminRouter.post('/auth/change-password', async (req: AuthenticatedAdminRequest, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1, 'Current password is required.'),
    newPassword: z.string().min(6, 'New password must be at least 6 characters.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password payload.' });
    return;
  }

  const adminId = req.admin!.id;
  if (isEnvManagedAdmin(req.admin!.username)) {
    res.status(409).json({
      error:
        'This account password is managed by ADMIN_INITIAL_PASSWORD in your environment variables. Update it there and restart the server.',
    });
    return;
  }

  const db = getDb();
  const [admin] = await db.select().from(adminUsers).where(eq(adminUsers.id, adminId)).limit(1);
  if (!admin || !verifyPassword(parsed.data.currentPassword, admin.passwordHash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  await db
    .update(adminUsers)
    .set({ passwordHash: hashPassword(parsed.data.newPassword) })
    .where(eq(adminUsers.id, admin.id));

  await logAdminAction({
    adminId: admin.id,
    action: 'admin.password_change',
    targetType: 'admin_user',
    targetId: String(admin.id),
    details: { username: admin.username },
    ipAddress: req.ip,
  });

  res.json({ ok: true });
});

// ============================================================================
// PLATFORM OVERVIEW & SHARED LEDGER
// ============================================================================

adminRouter.get('/overview', async (_req, res) => {
  const db = getDb();
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [
    userCounts,
    activeUserCounts,
    walletSums,
    depositStats,
    pendingDeposits,
    pendingWithdrawals,
    bingoStats,
    kenoStats,
    ludoStats,
    payment,
    registry,
  ] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(users),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(gte(users.lastActiveAt, dayAgo)),
    db
      .select({
        availableCents: sql<number>`coalesce(sum(${wallets.availableCents}), 0)::bigint`,
        reservedCents: sql<number>`coalesce(sum(${wallets.reservedCents}), 0)::bigint`,
      })
      .from(wallets),
    db
      .select({
        totalApprovedCents: sql<number>`coalesce(sum(${deposits.amountCents}), 0)::bigint`,
        count: sql<number>`count(*)::int`,
      })
      .from(deposits)
      .where(eq(deposits.status, 'approved')),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(deposits)
      .where(eq(deposits.status, 'pending')),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(withdrawals)
      .where(eq(withdrawals.status, 'pending')),
    db
      .select({
        totalRounds: sql<number>`count(*)::int`,
        houseEarningsCents: sql<number>`coalesce(sum(${bingoGames.houseEarningsCents}), 0)::bigint`,
      })
      .from(bingoGames)
      .where(eq(bingoGames.status, 'finished')),
    db
      .select({
        totalRounds: sql<number>`count(*)::int`,
        totalStakesCents: sql<number>`coalesce(sum(${kenoRounds.totalStakesCents}), 0)::bigint`,
        totalPayoutsCents: sql<number>`coalesce(sum(${kenoRounds.totalPayoutsCents}), 0)::bigint`,
      })
      .from(kenoRounds),
    db
      .select({
        totalMatches: sql<number>`count(*)::int`,
        commissionCents: sql<number>`coalesce(sum(${ludoMatches.commissionCents}), 0)::bigint`,
      })
      .from(ludoMatches)
      .where(eq(ludoMatches.status, 'completed')),
    getPaymentSettings(),
    db.select().from(gamesRegistry),
  ]);

  res.json({
    totalUsers: Number(userCounts[0]?.count ?? 0),
    activePlayers24h: Number(activeUserCounts[0]?.count ?? 0),
    totalAvailableCents: Number(walletSums[0]?.availableCents ?? 0),
    totalReservedCents: Number(walletSums[0]?.reservedCents ?? 0),
    totalDepositsCents: Number(depositStats[0]?.totalApprovedCents ?? 0),
    approvedDepositCount: Number(depositStats[0]?.count ?? 0),
    pendingDeposits: Number(pendingDeposits[0]?.count ?? 0),
    pendingWithdrawals: Number(pendingWithdrawals[0]?.count ?? 0),
    bingo: {
      finishedRounds: Number(bingoStats[0]?.totalRounds ?? 0),
      houseEarningsCents: Number(bingoStats[0]?.houseEarningsCents ?? 0),
    },
    keno: {
      totalRounds: Number(kenoStats[0]?.totalRounds ?? 0),
      totalStakesCents: Number(kenoStats[0]?.totalStakesCents ?? 0),
      totalPayoutsCents: Number(kenoStats[0]?.totalPayoutsCents ?? 0),
    },
    ludo: {
      completedMatches: Number(ludoStats[0]?.totalMatches ?? 0),
      commissionCents: Number(ludoStats[0]?.commissionCents ?? 0),
    },
    paymentSettings: payment,
    gamesRegistry: registry,
  });
});

adminRouter.get('/ledger', async (req, res) => {
  const game = req.query.game ? String(req.query.game) : undefined;
  const db = getDb();
  const rows = await db
    .select({
      id: walletTransactions.id,
      userId: walletTransactions.userId,
      username: users.username,
      firstName: users.firstName,
      telegramId: users.telegramId,
      gameCode: walletTransactions.gameCode,
      reference: walletTransactions.reference,
      type: walletTransactions.type,
      amountCents: walletTransactions.amountCents,
      balanceType: walletTransactions.balanceType,
      direction: walletTransactions.direction,
      availableAfterCents: walletTransactions.availableAfterCents,
      reservedAfterCents: walletTransactions.reservedAfterCents,
      description: walletTransactions.description,
      createdAt: walletTransactions.createdAt,
    })
    .from(walletTransactions)
    .innerJoin(users, eq(users.id, walletTransactions.userId))
    .where(game && game !== 'all' ? eq(walletTransactions.gameCode, game) : undefined)
    .orderBy(desc(walletTransactions.id))
    .limit(100);

  res.json({ transactions: rows });
});

// ============================================================================
// PAYMENTS: DEPOSITS, WITHDRAWALS, VOUCHERS, SETTINGS
// ============================================================================

adminRouter.get('/deposits', async (_req, res) => {
  const rows = await getDb()
    .select({
      id: deposits.id,
      userId: deposits.userId,
      telegramId: users.telegramId,
      username: users.username,
      firstName: users.firstName,
      reference: deposits.reference,
      method: deposits.method,
      amountCents: deposits.amountCents,
      transactionRef: deposits.transactionRef,
      voucherCode: deposits.voucherCode,
      senderPhone: deposits.senderPhone,
      recipientSnapshot: deposits.recipientSnapshot,
      screenshotData: deposits.screenshotData,
      status: deposits.status,
      adminNote: deposits.adminNote,
      reviewedAt: deposits.reviewedAt,
      createdAt: deposits.createdAt,
    })
    .from(deposits)
    .innerJoin(users, eq(users.id, deposits.userId))
    .orderBy(desc(deposits.id))
    .limit(100);

  res.json({ deposits: rows });
});

adminRouter.post('/deposits/:id/review', async (req: AuthenticatedAdminRequest, res) => {
  const depositId = Number(req.params.id);
  const schema = z.object({
    decision: z.enum(['approve', 'reject']),
    adminNote: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(depositId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid deposit review payload.' });
    return;
  }

  const result = await reviewDeposit({
    depositId,
    adminId: req.admin!.id,
    decision: parsed.data.decision,
    adminNote: parsed.data.adminNote,
    ipAddress: req.ip,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  if (result.wallet) {
    emitWalletUpdate(result.deposit.userId, {
      availableCents: result.wallet.availableCents,
      reservedCents: result.wallet.reservedCents,
    });
  }
  res.json(result);
});

adminRouter.get('/withdrawals', async (_req, res) => {
  const rows = await getDb()
    .select({
      id: withdrawals.id,
      userId: withdrawals.userId,
      telegramId: users.telegramId,
      username: users.username,
      firstName: users.firstName,
      reference: withdrawals.reference,
      method: withdrawals.method,
      amountCents: withdrawals.amountCents,
      accountNumber: withdrawals.accountNumber,
      accountName: withdrawals.accountName,
      status: withdrawals.status,
      payoutReference: withdrawals.payoutReference,
      adminNote: withdrawals.adminNote,
      reviewedAt: withdrawals.reviewedAt,
      createdAt: withdrawals.createdAt,
    })
    .from(withdrawals)
    .innerJoin(users, eq(users.id, withdrawals.userId))
    .orderBy(desc(withdrawals.id))
    .limit(100);

  res.json({ withdrawals: rows });
});

adminRouter.post('/withdrawals/:id/review', async (req: AuthenticatedAdminRequest, res) => {
  const withdrawalId = Number(req.params.id);
  const schema = z.object({
    decision: z.enum(['approve', 'complete', 'reject']),
    payoutReference: z.string().max(120).optional(),
    adminNote: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(withdrawalId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid withdrawal review payload.' });
    return;
  }

  const result = await reviewWithdrawal({
    withdrawalId,
    adminId: req.admin!.id,
    decision: parsed.data.decision,
    payoutReference: parsed.data.payoutReference,
    adminNote: parsed.data.adminNote,
    ipAddress: req.ip,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  if (result.wallet) {
    emitWalletUpdate(result.withdrawal.userId, {
      availableCents: result.wallet.availableCents,
      reservedCents: result.wallet.reservedCents,
    });
  }
  res.json(result);
});

adminRouter.get('/vouchers', async (_req, res) => {
  const rows = await getDb().select().from(vouchers).orderBy(desc(vouchers.id)).limit(100);
  res.json({ vouchers: rows });
});

adminRouter.post('/vouchers', async (req: AuthenticatedAdminRequest, res) => {
  const schema = z.object({
    code: z.string().min(3).max(40),
    amountEtb: z.coerce.number().positive(),
    usageLimit: z.coerce.number().int().positive().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid voucher payload.' });
    return;
  }

  const code = parsed.data.code.trim().toUpperCase();
  const amountCents = Math.round(parsed.data.amountEtb * 100);

  const [created] = await getDb()
    .insert(vouchers)
    .values({
      code,
      amountCents,
      usageLimit: parsed.data.usageLimit ?? null,
      active: true,
      createdByAdminId: req.admin!.id,
    })
    .returning();

  await logAdminAction({
    adminId: req.admin!.id,
    action: 'voucher.create',
    targetType: 'voucher',
    targetId: String(created.id),
    details: { code, amountCents, usageLimit: created.usageLimit },
    ipAddress: req.ip,
  });

  res.status(201).json({ voucher: created });
});

adminRouter.post('/vouchers/:id/toggle', async (req: AuthenticatedAdminRequest, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const [existing] = await db.select().from(vouchers).where(eq(vouchers.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Voucher not found.' });
    return;
  }
  const [updated] = await db
    .update(vouchers)
    .set({ active: !existing.active })
    .where(eq(vouchers.id, id))
    .returning();
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'voucher.toggle',
    targetType: 'voucher',
    targetId: String(id),
    details: { active: updated.active },
    ipAddress: req.ip,
  });
  res.json({ voucher: updated });
});

adminRouter.get('/settings/payment', async (_req, res) => {
  res.json({ settings: await getPaymentSettings() });
});

adminRouter.put('/settings/payment', async (req: AuthenticatedAdminRequest, res) => {
  const schema = z.object({
    telebirrEnabled: z.boolean().optional(),
    telebirrNumber: z.string().min(4).max(40).optional(),
    telebirrName: z.string().min(2).max(100).optional(),
    cbeEnabled: z.boolean().optional(),
    cbeBirrNumber: z.string().min(4).max(40).optional(),
    cbeBirrName: z.string().min(2).max(100).optional(),
    voucherEnabled: z.boolean().optional(),
    depositsEnabled: z.boolean().optional(),
    withdrawalsEnabled: z.boolean().optional(),
    realMoneyEnabled: z.boolean().optional(),
    requireScreenshot: z.boolean().optional(),
    minDepositCents: z.number().int().positive().optional(),
    maxDepositCents: z.number().int().positive().optional(),
    minWithdrawalCents: z.number().int().positive().optional(),
    maxWithdrawalCents: z.number().int().positive().optional(),
    paymentInstructions: z.string().min(5).max(800).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment settings.' });
    return;
  }

  const [updated] = await getDb()
    .update(paymentSettings)
    .set({
      ...parsed.data,
      updatedAt: new Date(),
      updatedByAdminId: req.admin!.id,
    })
    .where(eq(paymentSettings.id, 1))
    .returning();

  await logAdminAction({
    adminId: req.admin!.id,
    action: 'payment_settings.update',
    targetType: 'payment_settings',
    targetId: '1',
    details: parsed.data,
    ipAddress: req.ip,
  });

  res.json({ settings: updated });
});

// ============================================================================
// GAME MONITORING & CONFIGURATION (BINGO, KENO, LUDO)
// ============================================================================

adminRouter.put('/games-registry/:code', async (req: AuthenticatedAdminRequest, res) => {
  const code = String(req.params.code);
  const schema = z.object({
    enabled: z.boolean().optional(),
    maintenanceMode: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid registry update.' });
    return;
  }
  const [updated] = await getDb()
    .update(gamesRegistry)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(gamesRegistry.code, code))
    .returning();
  if (!updated) {
    res.status(404).json({ error: 'Game not found.' });
    return;
  }
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'game_registry.update',
    targetType: 'game',
    targetId: code,
    details: parsed.data,
    ipAddress: req.ip,
  });
  res.json({ game: updated });
});

adminRouter.get('/bingo/monitor', async (_req, res) => {
  const db = getDb();
  const [settings, current, games] = await Promise.all([
    getBingoSettings(),
    bingoEngine.getCurrentGame(),
    db.select().from(bingoGames).orderBy(desc(bingoGames.id)).limit(20),
  ]);
  const tickets = await db
    .select({
      id: bingoTickets.id,
      userId: bingoTickets.userId,
      username: users.username,
      firstName: users.firstName,
      cartelaNumber: bingoTickets.cartelaNumber,
      isWinner: bingoTickets.isWinner,
      prizeCents: bingoTickets.prizeCents,
    })
    .from(bingoTickets)
    .innerJoin(users, eq(users.id, bingoTickets.userId))
    .where(eq(bingoTickets.gameId, current.id));

  res.json({ settings, current, currentTickets: tickets, recentGames: games });
});

adminRouter.put('/bingo/settings', async (req: AuthenticatedAdminRequest, res) => {
  const schema = z.object({
    ticketPriceCents: z.number().int().positive().optional(),
    houseFeePct: z.coerce.number().min(0).max(50).optional(),
    drawIntervalMs: z.number().int().min(1200).max(20000).optional(),
    countdownSecs: z.number().int().min(10).max(300).optional(),
    minPlayers: z.number().int().min(1).max(20).optional(),
    maxPlayers: z.number().int().min(2).max(400).optional(),
    paused: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Bingo settings.' });
    return;
  }
  const updatePayload: Record<string, unknown> = {
    ...parsed.data,
    updatedAt: new Date(),
  };
  if (parsed.data.houseFeePct !== undefined) {
    updatePayload.houseFeePct = parsed.data.houseFeePct.toFixed(2);
  }
  const [updated] = await getDb()
    .update(bingoSettings)
    .set(updatePayload)
    .where(eq(bingoSettings.id, 1))
    .returning();

  await logAdminAction({
    adminId: req.admin!.id,
    action: 'bingo_settings.update',
    targetType: 'bingo_settings',
    targetId: '1',
    details: parsed.data,
    ipAddress: req.ip,
  });
  res.json({ settings: updated });
});

adminRouter.post('/bingo/games/:id/force-start', async (req: AuthenticatedAdminRequest, res) => {
  const gameId = Number(req.params.id);
  if (!Number.isInteger(gameId)) {
    res.status(400).json({ error: 'Invalid game ID.' });
    return;
  }
  const result = await bingoEngine.forceStartRound(gameId);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'bingo.force_start',
    targetType: 'bingo_game',
    targetId: String(gameId),
    ipAddress: req.ip,
  });
  res.json(result);
});

adminRouter.post('/bingo/games/:id/draw-ball', async (req: AuthenticatedAdminRequest, res) => {
  const gameId = Number(req.params.id);
  const schema = z.object({ ball: z.number().int().min(1).max(75).optional() });
  const parsed = schema.safeParse(req.body ?? {});
  if (!Number.isInteger(gameId) || !parsed.success) {
    res.status(400).json({ error: 'Valid gameId and optional ball (1-75) required.' });
    return;
  }
  const result = await bingoEngine.forceDrawNextBall(gameId, parsed.data.ball);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'bingo.force_draw_ball',
    targetType: 'bingo_game',
    targetId: String(gameId),
    details: { ball: result.number },
    ipAddress: req.ip,
  });
  res.json(result);
});

adminRouter.post('/bingo/games/:id/force-winner', async (req: AuthenticatedAdminRequest, res) => {
  const gameId = Number(req.params.id);
  const schema = z.object({ ticketId: z.number().int().positive() });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(gameId) || !parsed.success) {
    res.status(400).json({ error: 'Valid gameId and ticketId required.' });
    return;
  }
  const result = await bingoEngine.claimBingo(0, gameId, parsed.data.ticketId, true);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'bingo.force_winner',
    targetType: 'bingo_game',
    targetId: String(gameId),
    details: { ticketId: parsed.data.ticketId },
    ipAddress: req.ip,
  });
  res.json(result);
});

adminRouter.post('/bingo/games/:id/cancel', async (req: AuthenticatedAdminRequest, res) => {
  const gameId = Number(req.params.id);
  if (!Number.isInteger(gameId)) {
    res.status(400).json({ error: 'Invalid game ID.' });
    return;
  }
  await bingoEngine.cancelAndRefundRound(gameId, 'Cancelled by admin');
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'bingo.cancel_refund',
    targetType: 'bingo_game',
    targetId: String(gameId),
    ipAddress: req.ip,
  });
  res.json({ ok: true });
});

adminRouter.get('/keno/monitor', async (_req, res) => {
  const db = getDb();
  const snap = kenoEngine.getStateSnapshot();
  const [settings, recentRounds, currentTickets] = await Promise.all([
    getKenoSettings(),
    kenoEngine.getRecentRounds(20),
    snap.round
      ? db
          .select({
            id: kenoTickets.id,
            ticketCode: kenoTickets.ticketCode,
            roundId: kenoTickets.roundId,
            userId: kenoTickets.userId,
            username: users.username,
            firstName: users.firstName,
            selectedNumbersJson: kenoTickets.selectedNumbersJson,
            stakeCents: kenoTickets.stakeCents,
            status: kenoTickets.status,
            winAmountCents: kenoTickets.winAmountCents,
            matchedCount: kenoTickets.matchedCount,
            createdAt: kenoTickets.createdAt,
          })
          .from(kenoTickets)
          .innerJoin(users, eq(users.id, kenoTickets.userId))
          .where(eq(kenoTickets.roundId, snap.round.id))
          .orderBy(desc(kenoTickets.id))
      : Promise.resolve([]),
  ]);
  res.json({ settings, snapshot: snap, currentTickets, recentRounds });
});

adminRouter.put('/keno/settings', async (req: AuthenticatedAdminRequest, res) => {
  const schema = z.object({
    minStakeCents: z.number().int().positive().optional(),
    maxStakeCents: z.number().int().positive().optional(),
    roundDurationSeconds: z.number().int().min(15).max(300).optional(),
    drawSpeedMs: z.number().int().min(150).max(5000).optional(),
    houseEdgePercent: z.coerce.number().min(0).max(50).optional(),
    maintenanceMode: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Keno settings.' });
    return;
  }
  const updatePayload: Record<string, unknown> = {
    ...parsed.data,
    updatedAt: new Date(),
  };
  if (parsed.data.houseEdgePercent !== undefined) {
    updatePayload.houseEdgePercent = parsed.data.houseEdgePercent.toFixed(2);
  }
  const [updated] = await getDb()
    .update(kenoSettings)
    .set(updatePayload)
    .where(eq(kenoSettings.id, 1))
    .returning();
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'keno_settings.update',
    targetType: 'keno_settings',
    targetId: '1',
    details: parsed.data,
    ipAddress: req.ip,
  });
  res.json({ settings: updated });
});

adminRouter.post('/keno/force-next-round', async (req: AuthenticatedAdminRequest, res) => {
  await kenoEngine.forceNextRound();
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'keno.force_next_round',
    targetType: 'keno_round',
    targetId: 'current',
    ipAddress: req.ip,
  });
  res.json({ ok: true });
});

adminRouter.post('/keno/force-draw', async (req: AuthenticatedAdminRequest, res) => {
  const schema = z.object({
    forcedNumbers: z.array(z.number().int().min(1).max(80)).max(20).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid forced numbers.' });
    return;
  }
  const result = await kenoEngine.forceDrawNow(parsed.data.forcedNumbers);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'keno.force_draw',
    targetType: 'keno_round',
    targetId: String(result.roundId),
    details: { forcedNumbers: parsed.data.forcedNumbers ?? [] },
    ipAddress: req.ip,
  });
  res.json(result);
});

adminRouter.post('/keno/tickets/:id/force-win', async (req: AuthenticatedAdminRequest, res) => {
  const ticketId = Number(req.params.id);
  if (!Number.isInteger(ticketId) || ticketId <= 0) {
    res.status(400).json({ error: 'Invalid Keno ticket ID.' });
    return;
  }
  const result = await kenoEngine.forceTicketWin(ticketId);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'keno.force_winner',
    targetType: 'keno_ticket',
    targetId: String(ticketId),
    details: result,
    ipAddress: req.ip,
  });
  res.json(result);
});

adminRouter.post('/keno/rounds/:id/cancel', async (req: AuthenticatedAdminRequest, res) => {
  const roundId = Number(req.params.id);
  const schema = z.object({ reason: z.string().min(2).max(200).default('Cancelled by admin') });
  const parsed = schema.safeParse(req.body ?? {});
  if (!Number.isInteger(roundId) || !parsed.success) {
    res.status(400).json({ error: 'Valid roundId required.' });
    return;
  }
  const result = await kenoEngine.cancelAndRefundRound(roundId, parsed.data.reason);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'keno.cancel_refund',
    targetType: 'keno_round',
    targetId: String(roundId),
    details: { reason: parsed.data.reason },
    ipAddress: req.ip,
  });
  res.json(result);
});

adminRouter.put('/keno/payouts', async (req: AuthenticatedAdminRequest, res) => {
  const schema = z.object({
    tiers: z
      .array(
        z.object({
          picks: z.number().int().min(1).max(10),
          hits: z.number().int().min(0).max(10),
          multiplier: z.number().nonnegative().max(1000000),
        })
      )
      .min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Keno payout tiers.' });
    return;
  }
  const [updated] = await getDb()
    .update(kenoSettings)
    .set({ payoutTiersJson: parsed.data.tiers, updatedAt: new Date() })
    .where(eq(kenoSettings.id, 1))
    .returning();
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'keno_payouts.update',
    targetType: 'keno_settings',
    targetId: '1',
    details: { count: parsed.data.tiers.length },
    ipAddress: req.ip,
  });
  res.json({ settings: updated });
});

adminRouter.get('/ludo/monitor', async (_req, res) => {
  const db = getDb();
  const [settings, recentMatches, waitingRooms] = await Promise.all([
    getLudoSettings(),
    db.select().from(ludoMatches).orderBy(desc(ludoMatches.id)).limit(25),
    db.select().from(ludoRooms).where(eq(ludoRooms.status, 'waiting')).orderBy(desc(ludoRooms.id)).limit(20),
  ]);

  const matchIds = recentMatches.map((m) => m.id);
  const playerRows =
    matchIds.length > 0
      ? await db
          .select({
            matchId: ludoMatchPlayers.matchId,
            userId: ludoMatchPlayers.userId,
            seatIndex: ludoMatchPlayers.seatIndex,
            color: ludoMatchPlayers.color,
            firstName: users.firstName,
            username: users.username,
          })
          .from(ludoMatchPlayers)
          .innerJoin(users, eq(users.id, ludoMatchPlayers.userId))
          .where(inArray(ludoMatchPlayers.matchId, matchIds))
      : [];

  const playersByMatch: Record<number, typeof playerRows> = {};
  for (const row of playerRows) {
    if (!playersByMatch[row.matchId]) playersByMatch[row.matchId] = [];
    playersByMatch[row.matchId].push(row);
  }

  res.json({
    settings,
    recentMatches: recentMatches.map((m) => ({ ...m, players: playersByMatch[m.id] ?? [] })),
    waitingRooms,
  });
});

adminRouter.put('/ludo/settings', async (req: AuthenticatedAdminRequest, res) => {
  const schema = z.object({
    entryTiersJson: z.array(z.number().int().nonnegative()).optional(),
    twoPlayerEnabled: z.boolean().optional(),
    fourPlayerEnabled: z.boolean().optional(),
    commissionPercent: z.number().int().min(0).max(50).optional(),
    minEntryCents: z.number().int().nonnegative().optional(),
    maxEntryCents: z.number().int().positive().optional(),
    turnTimeoutSeconds: z.number().int().min(10).max(120).optional(),
    reconnectGraceSeconds: z.number().int().min(10).max(300).optional(),
    matchmakingTimeoutSeconds: z.number().int().min(15).max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Ludo settings.' });
    return;
  }
  const [updated] = await getDb()
    .update(ludoSettings)
    .set({ ...parsed.data, updatedAt: new Date(), updatedByAdminId: req.admin!.id })
    .where(eq(ludoSettings.id, 1))
    .returning();
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'ludo_settings.update',
    targetType: 'ludo_settings',
    targetId: '1',
    details: parsed.data,
    ipAddress: req.ip,
  });
  res.json({ settings: updated });
});

adminRouter.post('/ludo/rooms/:code/close', async (req: AuthenticatedAdminRequest, res) => {
  const code = String(req.params.code).toUpperCase();
  const [updated] = await getDb()
    .update(ludoRooms)
    .set({ status: 'closed', updatedAt: new Date() })
    .where(eq(ludoRooms.roomCode, code))
    .returning();
  if (!updated) {
    res.status(404).json({ error: 'Room not found.' });
    return;
  }
  getSocketIO()?.of('/ludo').to(`room:${code}`).emit('room:update', { room: null });
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'ludo.close_room',
    targetType: 'ludo_room',
    targetId: code,
    ipAddress: req.ip,
  });
  res.json({ ok: true });
});

adminRouter.post('/ludo/matches/:id/cancel', async (req: AuthenticatedAdminRequest, res) => {
  const matchId = Number(req.params.id);
  const schema = z.object({ reason: z.string().min(3).max(300) });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(matchId) || !parsed.success) {
    res.status(400).json({ error: 'Valid matchId and reason required.' });
    return;
  }
  const result = await cancelAndRefundLudoMatch({
    matchId,
    finalizedBy: 'admin',
    notes: parsed.data.reason,
  });
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'ludo.cancel_refund',
    targetType: 'ludo_match',
    targetId: String(matchId),
    details: { reason: parsed.data.reason },
    ipAddress: req.ip,
  });
  getSocketIO()?.of('/ludo').to(`match:${matchId}`).emit('match:cancelled', { matchId, reason: parsed.data.reason });
  res.json(result);
});

adminRouter.post('/ludo/matches/:id/resolve', async (req: AuthenticatedAdminRequest, res) => {
  const matchId = Number(req.params.id);
  const schema = z.object({
    winnerUserId: z.number().int().positive(),
    notes: z.string().min(3).max(300).default('Force-settled by admin'),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(matchId) || !parsed.success) {
    res.status(400).json({ error: 'Valid matchId, winnerUserId, and notes required.' });
    return;
  }
  const result = await adminForceWinnerLudoMatch({
    matchId,
    winnerUserId: parsed.data.winnerUserId,
    notes: parsed.data.notes,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'ludo.force_winner',
    targetType: 'ludo_match',
    targetId: String(matchId),
    details: parsed.data,
    ipAddress: req.ip,
  });
  const ludoNs = getSocketIO()?.of('/ludo');
  ludoNs?.to(`match:${matchId}`).emit('match:state', result.state);
  ludoNs?.to(`match:${matchId}`).emit('match:completed', {
    matchId,
    winnerUserId: parsed.data.winnerUserId,
    prizePoolCents: result.state.prizePoolCents,
  });
  res.json(result);
});

// ============================================================================
// USER MANAGEMENT, SUPPORT, ANNOUNCEMENTS & AUDIT LOGS
// ============================================================================

adminRouter.get('/players', async (_req, res) => {
  const rows = await getDb()
    .select({
      id: users.id,
      telegramId: users.telegramId,
      username: users.username,
      firstName: users.firstName,
      lastName: users.lastName,
      status: users.status,
      totalGamesPlayed: users.totalGamesPlayed,
      totalGamesWon: users.totalGamesWon,
      availableCents: wallets.availableCents,
      reservedCents: wallets.reservedCents,
      lastActiveAt: users.lastActiveAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .leftJoin(wallets, eq(wallets.userId, users.id))
    .orderBy(desc(users.id))
    .limit(150);

  res.json({ players: rows });
});

adminRouter.post('/players/:id/status', async (req: AuthenticatedAdminRequest, res) => {
  const userId = Number(req.params.id);
  const schema = z.object({ status: z.enum(['active', 'suspended', 'banned']) });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(userId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid status payload.' });
    return;
  }
  const [updated] = await getDb()
    .update(users)
    .set({ status: parsed.data.status, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning();
  if (!updated) {
    res.status(404).json({ error: 'Player not found.' });
    return;
  }
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'player.status',
    targetType: 'user',
    targetId: String(userId),
    details: { status: parsed.data.status },
    ipAddress: req.ip,
  });
  res.json({ player: updated });
});

adminRouter.post('/players/:id/adjust-balance', async (req: AuthenticatedAdminRequest, res) => {
  const userId = Number(req.params.id);
  const schema = z.object({
    direction: z.enum(['credit', 'debit']),
    amountEtb: z.coerce.number().positive(),
    reason: z.string().min(3).max(200),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(userId) || !parsed.success) {
    res.status(400).json({
      error: !parsed.success ? parsed.error.issues[0]?.message || 'Invalid adjustment.' : 'Invalid user ID.',
    });
    return;
  }
  const amountCents = Math.round(parsed.data.amountEtb * 100);
  const result = await adminAdjustWallet({
    userId,
    adminId: req.admin!.id,
    amountCents,
    direction: parsed.data.direction,
    reason: parsed.data.reason,
    idempotencyKey: `admin:adj:${req.admin!.id}:${userId}:${Date.now()}`,
  });
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  emitWalletUpdate(userId, {
    availableCents: result.wallet.availableCents,
    reservedCents: result.wallet.reservedCents,
  });
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'wallet.adjust',
    targetType: 'user',
    targetId: String(userId),
    details: { direction: parsed.data.direction, amountCents, reason: parsed.data.reason },
    ipAddress: req.ip,
  });
  res.json({ wallet: result.wallet });
});

adminRouter.get('/players/:id/details', async (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId) || userId <= 0) {
    res.status(400).json({ error: 'Invalid player ID.' });
    return;
  }
  const db = getDb();
  const [playerRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!playerRow) {
    res.status(404).json({ error: 'Player not found.' });
    return;
  }
  const [wallet, ledger, playerDeposits, playerWithdrawals] = await Promise.all([
    getWalletByUserId(userId),
    getUserLedger(userId, 20),
    db.select().from(deposits).where(eq(deposits.userId, userId)).orderBy(desc(deposits.id)).limit(10),
    db.select().from(withdrawals).where(eq(withdrawals.userId, userId)).orderBy(desc(withdrawals.id)).limit(10),
  ]);
  res.json({ player: playerRow, wallet, ledger, deposits: playerDeposits, withdrawals: playerWithdrawals });
});

adminRouter.post('/players/:id/release-reserved', async (req: AuthenticatedAdminRequest, res) => {
  const userId = Number(req.params.id);
  const schema = z.object({ reason: z.string().min(3).max(200).default('Admin released stuck reserved balance') });
  const parsed = schema.safeParse(req.body ?? {});
  if (!Number.isInteger(userId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid user ID or reason.' });
    return;
  }
  const wallet = await getWalletByUserId(userId);
  if (wallet.reservedCents <= 0) {
    res.status(400).json({ error: 'No reserved balance to release.' });
    return;
  }
  const result = await refundReservedFunds({
    userId,
    gameCode: 'platform',
    amountCents: wallet.reservedCents,
    idempotencyKey: `admin:release:${req.admin!.id}:${userId}:${Date.now()}`,
    relatedType: 'admin_user',
    relatedId: String(req.admin!.id),
    txType: 'admin_adjustment',
    description: parsed.data.reason,
  });
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  emitWalletUpdate(userId, {
    availableCents: result.wallet.availableCents,
    reservedCents: result.wallet.reservedCents,
  });
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'wallet.release_reserved',
    targetType: 'user',
    targetId: String(userId),
    details: { amountCents: wallet.reservedCents, reason: parsed.data.reason },
    ipAddress: req.ip,
  });
  res.json({ wallet: result.wallet });
});

// ============================================================================
// SUPER-ADMIN OPERATOR MANAGEMENT
// ============================================================================

adminRouter.get('/operators', async (req: AuthenticatedAdminRequest, res) => {
  if (req.admin?.role !== 'super_admin') {
    res.status(403).json({ error: 'Super admin privileges required.' });
    return;
  }
  const rows = await getDb()
    .select({
      id: adminUsers.id,
      username: adminUsers.username,
      role: adminUsers.role,
      status: adminUsers.status,
      lastLoginAt: adminUsers.lastLoginAt,
      createdAt: adminUsers.createdAt,
    })
    .from(adminUsers)
    .orderBy(desc(adminUsers.id));
  res.json({
    operators: rows.map((op) => ({
      ...op,
      passwordManagedByEnv: isEnvManagedAdmin(op.username),
    })),
  });
});

adminRouter.post('/operators', async (req: AuthenticatedAdminRequest, res) => {
  if (req.admin?.role !== 'super_admin') {
    res.status(403).json({ error: 'Super admin privileges required.' });
    return;
  }
  const schema = z.object({
    username: z.string().min(3).max(40),
    password: z.string().min(6).max(128),
    role: z.enum(['super_admin', 'admin', 'finance', 'moderator']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid operator payload.' });
    return;
  }
  const uname = parsed.data.username.trim().toLowerCase();
  const db = getDb();
  const existing = await db.select({ id: adminUsers.id }).from(adminUsers).where(eq(adminUsers.username, uname)).limit(1);
  if (existing[0]) {
    res.status(409).json({ error: 'Operator username already exists.' });
    return;
  }
  const [createdRow] = await db
    .insert(adminUsers)
    .values({
      username: uname,
      passwordHash: hashPassword(parsed.data.password),
      role: parsed.data.role,
      status: 'active',
    })
    .returning();
  const created = {
    id: createdRow.id,
    username: createdRow.username,
    role: createdRow.role,
    status: createdRow.status,
    createdAt: createdRow.createdAt,
  };
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'operator.create',
    targetType: 'admin_user',
    targetId: String(created.id),
    details: { username: uname, role: parsed.data.role },
    ipAddress: req.ip,
  });
  res.status(201).json({ operator: created });
});

adminRouter.post('/operators/:id/toggle', async (req: AuthenticatedAdminRequest, res) => {
  if (req.admin?.role !== 'super_admin') {
    res.status(403).json({ error: 'Super admin privileges required.' });
    return;
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id === req.admin.id) {
    res.status(400).json({ error: 'Cannot disable your own active admin account.' });
    return;
  }
  const db = getDb();
  const [existing] = await db.select().from(adminUsers).where(eq(adminUsers.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Operator not found.' });
    return;
  }
  const nextStatus = existing.status === 'active' ? 'disabled' : 'active';
  const [updatedRow] = await db
    .update(adminUsers)
    .set({ status: nextStatus })
    .where(eq(adminUsers.id, id))
    .returning();
  const updated = {
    id: updatedRow.id,
    username: updatedRow.username,
    role: updatedRow.role,
    status: updatedRow.status,
  };
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'operator.toggle',
    targetType: 'admin_user',
    targetId: String(id),
    details: { status: nextStatus },
    ipAddress: req.ip,
  });
  res.json({ operator: updated });
});

adminRouter.post('/operators/:id/password', async (req: AuthenticatedAdminRequest, res) => {
  if (req.admin?.role !== 'super_admin') {
    res.status(403).json({ error: 'Super admin privileges required.' });
    return;
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid operator ID.' });
    return;
  }
  const schema = z.object({
    newPassword: z.string().min(6, 'New password must be at least 6 characters.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password payload.' });
    return;
  }
  const db = getDb();
  const [existing] = await db.select().from(adminUsers).where(eq(adminUsers.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Operator not found.' });
    return;
  }
  if (isEnvManagedAdmin(existing.username)) {
    res.status(409).json({
      error:
        'This account password is managed by ADMIN_INITIAL_PASSWORD in your environment variables. Update it there and restart the server.',
    });
    return;
  }
  await db
    .update(adminUsers)
    .set({ passwordHash: hashPassword(parsed.data.newPassword) })
    .where(eq(adminUsers.id, id));
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'operator.password_reset',
    targetType: 'admin_user',
    targetId: String(id),
    details: { username: existing.username },
    ipAddress: req.ip,
  });
  res.json({ ok: true });
});

adminRouter.get('/announcements', async (_req, res) => {
  const rows = await getDb().select().from(announcements).orderBy(desc(announcements.id)).limit(50);
  res.json({ announcements: rows });
});

adminRouter.post('/announcements', async (req: AuthenticatedAdminRequest, res) => {
  const schema = z.object({
    title: z.string().min(2).max(120),
    message: z.string().min(4).max(800),
    category: z.enum(['platform', 'bingo', 'keno', 'ludo', 'promo']).default('platform'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid announcement.' });
    return;
  }
  const [created] = await getDb().insert(announcements).values(parsed.data).returning();
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'announcement.create',
    targetType: 'announcement',
    targetId: String(created.id),
    details: parsed.data,
    ipAddress: req.ip,
  });
  res.status(201).json({ announcement: created });
});

adminRouter.post('/announcements/:id/toggle', async (req: AuthenticatedAdminRequest, res) => {
  const id = Number(req.params.id);
  const [existing] = await getDb().select().from(announcements).where(eq(announcements.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Announcement not found.' });
    return;
  }
  const [updated] = await getDb()
    .update(announcements)
    .set({ active: !existing.active })
    .where(eq(announcements.id, id))
    .returning();
  res.json({ announcement: updated });
});

adminRouter.get('/support', async (_req, res) => {
  const rows = await getDb()
    .select({
      id: supportTickets.id,
      userId: supportTickets.userId,
      username: users.username,
      firstName: users.firstName,
      telegramId: users.telegramId,
      subject: supportTickets.subject,
      message: supportTickets.message,
      status: supportTickets.status,
      adminReply: supportTickets.adminReply,
      createdAt: supportTickets.createdAt,
    })
    .from(supportTickets)
    .innerJoin(users, eq(users.id, supportTickets.userId))
    .orderBy(desc(supportTickets.id))
    .limit(50);
  res.json({ tickets: rows });
});

adminRouter.post('/support/:id/reply', async (req: AuthenticatedAdminRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    reply: z.string().min(2).max(1500),
    status: z.enum(['replied', 'closed']).default('replied'),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) {
    res.status(400).json({ error: 'Invalid support reply.' });
    return;
  }
  const [updated] = await getDb()
    .update(supportTickets)
    .set({
      adminReply: parsed.data.reply,
      status: parsed.data.status,
      repliedByAdminId: req.admin!.id,
      updatedAt: new Date(),
    })
    .where(eq(supportTickets.id, id))
    .returning();
  if (!updated) {
    res.status(404).json({ error: 'Ticket not found.' });
    return;
  }
  await logAdminAction({
    adminId: req.admin!.id,
    action: 'support.reply',
    targetType: 'support_ticket',
    targetId: String(id),
    ipAddress: req.ip,
  });
  res.json({ ticket: updated });
});

adminRouter.get('/audit-logs', async (_req, res) => {
  const rows = await getDb()
    .select({
      id: adminAuditLogs.id,
      adminId: adminAuditLogs.adminId,
      adminUsername: adminUsers.username,
      action: adminAuditLogs.action,
      targetType: adminAuditLogs.targetType,
      targetId: adminAuditLogs.targetId,
      detailsJson: adminAuditLogs.detailsJson,
      ipAddress: adminAuditLogs.ipAddress,
      createdAt: adminAuditLogs.createdAt,
    })
    .from(adminAuditLogs)
    .innerJoin(adminUsers, eq(adminUsers.id, adminAuditLogs.adminId))
    .orderBy(desc(adminAuditLogs.id))
    .limit(100);
  res.json({ logs: rows });
});
