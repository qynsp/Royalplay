import { Router } from 'express';
import { z } from 'zod';
import { desc, eq } from 'drizzle-orm';
import { getDb } from '../../db/index.ts';
import {
  announcements,
  bingoGames,
  bingoTickets,
  gamesRegistry,
  kenoRounds,
  kenoTickets,
  ludoMatches,
  ludoMatchPlayers,
  supportTickets,
  users,
} from '../../db/schema.ts';
import {
  isPreviewAuthAllowed,
  requirePlayerAuth,
  signPlayerJwt,
  upsertPlayerFromTelegram,
  verifyTelegramInitData,
  type AuthenticatedPlayerRequest,
} from '../core/auth.ts';
import {
  getUserLedger,
  getWalletByUserId,
  type GameCode,
} from '../core/walletService.ts';
import {
  claimVoucher,
  createManualDeposit,
  createWithdrawalRequest,
  getPaymentSettings,
  listUserPaymentActivity,
} from '../core/paymentService.ts';
import { emitWalletUpdate } from '../socket.ts';

export const coreRouter = Router();

coreRouter.get('/auth/config', async (_req, res) => {
  const payment = await getPaymentSettings();
  res.json({
    previewAuthAllowed: isPreviewAuthAllowed(),
    botUsername: process.env.TELEGRAM_BOT_USERNAME?.trim() || null,
    realMoneyEnabled: payment.realMoneyEnabled,
  });
});

coreRouter.post('/auth/telegram', async (req, res) => {
  const schema = z.object({
    initData: z.string().min(1),
    referralCode: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Missing Telegram initData payload.' });
    return;
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const verification = verifyTelegramInitData(parsed.data.initData, botToken);
  if (!verification.valid) {
    res.status(401).json({ error: verification.error });
    return;
  }

  const user = await upsertPlayerFromTelegram(verification.user, parsed.data.referralCode);
  if (user.status !== 'active') {
    res.status(403).json({ error: 'Account is suspended or banned.' });
    return;
  }

  const wallet = await getWalletByUserId(user.id);
  const token = signPlayerJwt(user.id, user.telegramId);
  res.json({ token, user, wallet });
});

coreRouter.post('/auth/preview-session', async (req, res) => {
  if (!isPreviewAuthAllowed()) {
    res.status(403).json({ error: 'Preview authentication is disabled in production.' });
    return;
  }

  const schema = z.object({
    telegramId: z.string().min(1).max(32).default('9001001'),
    firstName: z.string().min(1).max(60).default('Preview Player'),
    username: z.string().min(1).max(60).default('axum_preview'),
    referralCode: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid preview user payload.' });
    return;
  }

  const numericId = Number(parsed.data.telegramId.replace(/\D/g, '')) || 9001001;
  const user = await upsertPlayerFromTelegram(
    {
      id: numericId,
      first_name: parsed.data.firstName,
      username: parsed.data.username,
    },
    parsed.data.referralCode
  );
  const wallet = await getWalletByUserId(user.id);
  const token = signPlayerJwt(user.id, user.telegramId);
  res.json({ token, user, wallet, previewMode: true });
});

coreRouter.get('/me', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, req.player!.id)).limit(1);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const wallet = await getWalletByUserId(user.id);
  const payment = await getPaymentSettings();
  const games = await db.select().from(gamesRegistry);
  res.json({ user, wallet, paymentSettings: payment, games });
});

coreRouter.get('/home', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, req.player!.id)).limit(1);
  const wallet = await getWalletByUserId(req.player!.id);
  const payment = await getPaymentSettings();
  const [games, activeAnnouncements, leaderboard] = await Promise.all([
    db.select().from(gamesRegistry),
    db.select().from(announcements).where(eq(announcements.active, true)).orderBy(desc(announcements.id)).limit(10),
    db
      .select({
        id: users.id,
        firstName: users.firstName,
        username: users.username,
        totalGamesWon: users.totalGamesWon,
        totalWonCents: users.totalWonCents,
      })
      .from(users)
      .orderBy(desc(users.totalWonCents))
      .limit(10),
  ]);

  res.json({ user, wallet, paymentSettings: payment, games, announcements: activeAnnouncements, leaderboard });
});

// ============================================================================
// SHARED WALLET & PAYMENT ENDPOINTS
// ============================================================================

coreRouter.get('/wallet', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const gameFilter = req.query.game as GameCode | undefined;
  const validGame = ['platform', 'bingo', 'keno', 'ludo'].includes(String(gameFilter))
    ? gameFilter
    : undefined;

  const [wallet, ledger, activity, paymentSettingsData] = await Promise.all([
    getWalletByUserId(req.player!.id),
    getUserLedger(req.player!.id, 60, validGame),
    listUserPaymentActivity(req.player!.id),
    getPaymentSettings(),
  ]);

  res.json({
    wallet,
    ledger: ledger.map((tx) => ({
      ...tx,
      description: cleanPlayerLedgerDescription(tx.description),
    })),
    deposits: activity.deposits,
    withdrawals: activity.withdrawals,
    paymentSettings: paymentSettingsData,
  });
});

function cleanPlayerLedgerDescription(description: string): string {
  return description
    .replace(/\s*\(admin_forced\)/gi, '')
    .replace(/\s*\(admin force win\)/gi, '')
    .replace(/admin forced win/gi, 'win')
    .replace(/admin_forced/gi, 'horizontal');
}

coreRouter.post('/wallet/deposit', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const schema = z.object({
    method: z.enum(['telebirr', 'cbe_birr']),
    amountEtb: z.coerce.number().positive(),
    transactionRef: z.string().min(4).max(120),
    senderPhone: z.string().max(40).optional(),
    screenshotData: z.string().max(2_500_000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid deposit payload.' });
    return;
  }

  const amountCents = Math.round(parsed.data.amountEtb * 100);
  const result = await createManualDeposit({
    userId: req.player!.id,
    method: parsed.data.method,
    amountCents,
    transactionRef: parsed.data.transactionRef,
    senderPhone: parsed.data.senderPhone,
    screenshotData: parsed.data.screenshotData,
  });

  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.status(201).json({ deposit: result.deposit });
});

coreRouter.post('/wallet/withdraw', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const schema = z.object({
    method: z.enum(['telebirr', 'cbe_birr']),
    amountEtb: z.coerce.number().positive(),
    accountNumber: z.string().min(4).max(80),
    accountName: z.string().min(2).max(100),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid withdrawal payload.' });
    return;
  }

  const amountCents = Math.round(parsed.data.amountEtb * 100);
  const result = await createWithdrawalRequest({
    userId: req.player!.id,
    method: parsed.data.method,
    amountCents,
    accountNumber: parsed.data.accountNumber,
    accountName: parsed.data.accountName,
  });

  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  emitWalletUpdate(req.player!.id, {
    availableCents: result.wallet.availableCents,
    reservedCents: result.wallet.reservedCents,
  });

  res.status(201).json({ withdrawal: result.withdrawal, wallet: result.wallet });
});

coreRouter.post('/wallet/claim-voucher', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const schema = z.object({ code: z.string().min(2).max(64) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Voucher code is required.' });
    return;
  }

  const result = await claimVoucher({ userId: req.player!.id, code: parsed.data.code });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  emitWalletUpdate(req.player!.id, {
    availableCents: result.wallet.availableCents,
    reservedCents: result.wallet.reservedCents,
  });

  res.json({ amountCents: result.amountCents, wallet: result.wallet });
});

// ============================================================================
// CROSS-GAME HISTORY & SUPPORT
// ============================================================================

coreRouter.get('/history', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const db = getDb();
  const userId = req.player!.id;

  const [ledger, bingoHist, kenoHist, ludoHist] = await Promise.all([
    getUserLedger(userId, 50),
    db
      .select({
        id: bingoTickets.id,
        gameId: bingoTickets.gameId,
        cartelaNumber: bingoTickets.cartelaNumber,
        stakeCents: bingoTickets.stakeCents,
        isWinner: bingoTickets.isWinner,
        prizeCents: bingoTickets.prizeCents,
        purchasedAt: bingoTickets.purchasedAt,
        gameStatus: bingoGames.status,
        winPattern: bingoGames.winPattern,
      })
      .from(bingoTickets)
      .innerJoin(bingoGames, eq(bingoGames.id, bingoTickets.gameId))
      .where(eq(bingoTickets.userId, userId))
      .orderBy(desc(bingoTickets.purchasedAt))
      .limit(25),
    db
      .select({
        id: kenoTickets.id,
        ticketCode: kenoTickets.ticketCode,
        roundId: kenoTickets.roundId,
        selectedNumbers: kenoTickets.selectedNumbersJson,
        stakeCents: kenoTickets.stakeCents,
        status: kenoTickets.status,
        winAmountCents: kenoTickets.winAmountCents,
        matchedCount: kenoTickets.matchedCount,
        createdAt: kenoTickets.createdAt,
        roundCode: kenoRounds.roundCode,
        drawnNumbers: kenoRounds.drawnNumbersJson,
      })
      .from(kenoTickets)
      .innerJoin(kenoRounds, eq(kenoRounds.id, kenoTickets.roundId))
      .where(eq(kenoTickets.userId, userId))
      .orderBy(desc(kenoTickets.createdAt))
      .limit(25),
    db
      .select({
        matchId: ludoMatches.id,
        matchCode: ludoMatches.matchCode,
        mode: ludoMatches.mode,
        maxPlayers: ludoMatches.maxPlayers,
        entryFeeCents: ludoMatches.entryFeeCents,
        prizePoolCents: ludoMatches.prizePoolCents,
        status: ludoMatches.status,
        winnerUserId: ludoMatches.winnerUserId,
        endedAt: ludoMatches.endedAt,
        createdAt: ludoMatches.createdAt,
        color: ludoMatchPlayers.color,
      })
      .from(ludoMatchPlayers)
      .innerJoin(ludoMatches, eq(ludoMatches.id, ludoMatchPlayers.matchId))
      .where(eq(ludoMatchPlayers.userId, userId))
      .orderBy(desc(ludoMatches.createdAt))
      .limit(25),
  ]);

  const sanitizedBingo = bingoHist.map((row) => ({
    ...row,
    winPattern: row.winPattern === 'admin_forced' ? 'horizontal' : row.winPattern,
  }));

  const sanitizedLedger = ledger.map((tx) => ({
    ...tx,
    description: cleanPlayerLedgerDescription(tx.description),
  }));

  res.json({ ledger: sanitizedLedger, bingo: sanitizedBingo, keno: kenoHist, ludo: ludoHist });
});

coreRouter.get('/support/tickets', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const rows = await getDb()
    .select()
    .from(supportTickets)
    .where(eq(supportTickets.userId, req.player!.id))
    .orderBy(desc(supportTickets.createdAt))
    .limit(25);
  res.json({ tickets: rows });
});

coreRouter.post('/support/tickets', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const schema = z.object({
    subject: z.string().min(3).max(120),
    message: z.string().min(5).max(1500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid support message.' });
    return;
  }

  const [created] = await getDb()
    .insert(supportTickets)
    .values({
      userId: req.player!.id,
      subject: parsed.data.subject.trim(),
      message: parsed.data.message.trim(),
      status: 'open',
    })
    .returning();

  res.status(201).json({ ticket: created });
});
