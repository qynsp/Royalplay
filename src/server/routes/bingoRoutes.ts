import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq } from 'drizzle-orm';
import { getDb } from '../../db/index.ts';
import { bingoGames, bingoTickets } from '../../db/schema.ts';
import { requirePlayerAuth, type AuthenticatedPlayerRequest } from '../core/auth.ts';
import { bingoEngine, getBingoSettings, TOTAL_CARTELAS } from '../games/bingoEngine.ts';

export const bingoRouter = Router();

bingoRouter.get('/current', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const [game, settings, recentGames] = await Promise.all([
    bingoEngine.getCurrentGame(),
    getBingoSettings(),
    getDb().select().from(bingoGames).orderBy(desc(bingoGames.id)).limit(10),
  ]);

  const [myTickets, takenRows] = await Promise.all([
    getDb()
      .select()
      .from(bingoTickets)
      .where(and(eq(bingoTickets.gameId, game.id), eq(bingoTickets.userId, req.player!.id))),
    getDb()
      .select({ cartelaNumber: bingoTickets.cartelaNumber })
      .from(bingoTickets)
      .where(eq(bingoTickets.gameId, game.id)),
  ]);

  res.json({
    game,
    settings,
    myTickets,
    takenCartelas: takenRows.map((r) => r.cartelaNumber),
    totalCartelas: TOTAL_CARTELAS,
    recentGames: recentGames.map((g) => ({
      ...g,
      winPattern: g.winPattern === 'admin_forced' ? 'horizontal' : g.winPattern,
    })),
  });
});

bingoRouter.get('/games/:id/cartelas', requirePlayerAuth, async (req, res) => {
  const gameId = Number(req.params.id);
  if (!Number.isInteger(gameId)) {
    res.status(400).json({ error: 'Invalid game ID.' });
    return;
  }
  const takenRows = await getDb()
    .select({ cartelaNumber: bingoTickets.cartelaNumber })
    .from(bingoTickets)
    .where(eq(bingoTickets.gameId, gameId));
  res.json({ takenCartelas: takenRows.map((r) => r.cartelaNumber), total: TOTAL_CARTELAS });
});

bingoRouter.post('/games/:id/tickets', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const gameId = Number(req.params.id);
  const schema = z.object({ cartelaNumber: z.number().int().min(1).max(TOTAL_CARTELAS) });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(gameId) || !parsed.success) {
    res.status(400).json({ error: 'Valid game ID and cartelaNumber (1-400) required.' });
    return;
  }

  const result = await bingoEngine.buyCartela(req.player!.id, gameId, parsed.data.cartelaNumber);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  res.status(201).json({ ticket: result.ticket, game: result.game, wallet: result.wallet });
});

bingoRouter.post('/games/:id/claim', requirePlayerAuth, async (req: AuthenticatedPlayerRequest, res) => {
  const gameId = Number(req.params.id);
  const schema = z.object({ ticketId: z.number().int().positive() });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(gameId) || !parsed.success) {
    res.status(400).json({ error: 'Valid gameId and ticketId required.' });
    return;
  }

  const result = await bingoEngine.claimBingo(req.player!.id, gameId, parsed.data.ticketId, false);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result);
});
