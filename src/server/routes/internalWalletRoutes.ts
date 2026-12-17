import { Router } from 'express';
import { z } from 'zod';
import { requireInternalServiceAuth } from '../core/auth.ts';
import {
  commitReservedFunds,
  creditAvailableFunds,
  getWalletByUserId,
  refundReservedFunds,
  reserveFunds,
} from '../core/walletService.ts';
import { emitWalletUpdate } from '../socket.ts';

/**
 * Central Wallet API for Service-to-Service calls (Bingo, Keno, Ludo).
 * Protected by HMAC-SHA256 S2S signature + idempotency key enforcement.
 */
export const internalWalletRouter = Router();

internalWalletRouter.use(requireInternalServiceAuth);

internalWalletRouter.get('/:userId', async (req, res) => {
  const userId = Number(req.params.userId);
  if (!Number.isInteger(userId) || userId <= 0) {
    res.status(400).json({ error: 'Invalid userId.' });
    return;
  }
  const wallet = await getWalletByUserId(userId);
  res.json({ wallet });
});

const opSchema = z.object({
  userId: z.number().int().positive(),
  gameCode: z.enum(['bingo', 'keno', 'ludo']),
  amountCents: z.number().int().nonnegative(),
  idempotencyKey: z.string().min(4).max(180),
  gameRoundId: z.string().optional(),
  relatedType: z.string().optional(),
  relatedId: z.string().optional(),
  description: z.string().min(2).max(240),
});

internalWalletRouter.post('/reserve', async (req, res) => {
  const parsed = opSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reserve payload.' });
    return;
  }
  const result = await reserveFunds(parsed.data);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  emitWalletUpdate(parsed.data.userId, {
    availableCents: result.wallet.availableCents,
    reservedCents: result.wallet.reservedCents,
  });
  res.json(result);
});

internalWalletRouter.post('/commit', async (req, res) => {
  const parsed = opSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid commit payload.' });
    return;
  }
  const result = await commitReservedFunds(parsed.data);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  emitWalletUpdate(parsed.data.userId, {
    availableCents: result.wallet.availableCents,
    reservedCents: result.wallet.reservedCents,
  });
  res.json(result);
});

internalWalletRouter.post('/refund', async (req, res) => {
  const parsed = opSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid refund payload.' });
    return;
  }
  const result = await refundReservedFunds(parsed.data);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  emitWalletUpdate(parsed.data.userId, {
    availableCents: result.wallet.availableCents,
    reservedCents: result.wallet.reservedCents,
  });
  res.json(result);
});

internalWalletRouter.post('/payout', async (req, res) => {
  const parsed = opSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payout payload.' });
    return;
  }
  const result = await creditAvailableFunds({ ...parsed.data, txType: 'win_payout' });
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  emitWalletUpdate(parsed.data.userId, {
    availableCents: result.wallet.availableCents,
    reservedCents: result.wallet.reservedCents,
  });
  res.json(result);
});
