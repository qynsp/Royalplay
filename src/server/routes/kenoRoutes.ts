import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq } from 'drizzle-orm';
import { getDb } from '../../db/index.ts';
import { kenoTickets } from '../../db/schema.ts';
import { requirePlayerAuth, type AuthenticatedPlayerRequest } from '../core/auth.ts';
import { getKenoSettings, kenoEngine } from '../games/kenoEngine.ts';

export const kenoRouter = Router();

kenoRouter.get('/current', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const snap = kenoEngine.getStateSnapshot();
  const [settings, recentRounds, myTickets] = await Promise.all([
    getKenoSettings(),
    kenoEngine.getRecentRounds(15),
    snap.round
      ? getDb()
          .select()
          .from(kenoTickets)
          .where(and(eq(kenoTickets.roundId, snap.round.id), eq(kenoTickets.userId, req.player!.id)))
          .orderBy(desc(kenoTickets.id))
      : Promise.resolve([]),
  ]);

  res.json({
    round: snap.round,
    remainingSeconds: snap.remainingSeconds,
    drawnSoFar: snap.drawnSoFar,
    settings,
    payoutTiers: settings.payoutTiersJson,
    myTickets,
    recentRounds,
  });
});

kenoRouter.post('/tickets', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const schema = z.object({
    selectedNumbers: z.array(z.number().int().min(1).max(80)).min(1).max(10),
    stakeCents: z.number().int().positive(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Keno bet.' });
    return;
  }

  const result = await kenoEngine.buyTicket(
    req.player!.id,
    parsed.data.selectedNumbers,
    parsed.data.stakeCents
  );
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  res.status(201).json({ ticket: result.ticket, wallet: result.wallet });
});
