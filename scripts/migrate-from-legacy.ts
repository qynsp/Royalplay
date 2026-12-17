import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { eq, sql } from 'drizzle-orm';
import { closeDatabase, getDb, initDatabase } from '../src/db/index.ts';
import {
  bingoGames,
  bingoTickets,
  deposits,
  kenoRounds,
  kenoTickets,
  users,
  wallets,
  walletTransactions,
  withdrawals,
} from '../src/db/schema.ts';

/**
 * RoyalPlay Non-Destructive Legacy Database Migration & Reconciliation Tool
 *
 * Reads (read-only SELECTs) from:
 *  - LEGACY_BINGO_DATABASE_URL (House-Fee-Manager)
 *  - LEGACY_KENO_DATABASE_URL  (Keno)
 *  - LEGACY_LUDO_DATABASE_URL  (telegram-ludo)
 *
 * Usage:
 *   npm run migrate:legacy -- --dry-run
 *   npm run migrate:legacy
 */

interface NormalizedLegacyPlayer {
  telegramId: string;
  username: string | null;
  firstName: string;
  lastName: string | null;
  legacyBingoId?: number;
  legacyKenoId?: string;
  legacyLudoId?: number;
  bingoBalanceCents: number;
  kenoBalanceCents: number;
  ludoAvailableCents: number;
  ludoReservedCents: number;
}

function makePool(url: string) {
  const useSsl = url.includes('neon.tech') || url.includes('sslmode=require');
  return new Pool({
    connectionString: url,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    max: 5,
  });
}

function toCents(raw: unknown): number {
  const n = Number(raw ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.round(n * 100));
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  console.log(`\n=== RoyalPlay Legacy Migration (${dryRun ? 'DRY-RUN' : 'LIVE'}) ===`);

  await initDatabase();
  const db = getDb();

  const bingoUrl = process.env.LEGACY_BINGO_DATABASE_URL?.trim();
  const kenoUrl = process.env.LEGACY_KENO_DATABASE_URL?.trim();
  const ludoUrl = process.env.LEGACY_LUDO_DATABASE_URL?.trim();

  const backupDir = path.resolve(process.cwd(), '.data', 'migration-backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');

  const mergedPlayers = new Map<string, NormalizedLegacyPlayer>();

  const getOrInit = (telegramId: string, fallbackName: string): NormalizedLegacyPlayer => {
    const existing = mergedPlayers.get(telegramId);
    if (existing) return existing;
    const entry: NormalizedLegacyPlayer = {
      telegramId,
      username: null,
      firstName: fallbackName,
      lastName: null,
      bingoBalanceCents: 0,
      kenoBalanceCents: 0,
      ludoAvailableCents: 0,
      ludoReservedCents: 0,
    };
    mergedPlayers.set(telegramId, entry);
    return entry;
  };

  // --------------------------------------------------------------------------
  // 1. INSPECT LEGACY BINGO (House-Fee-Manager)
  // --------------------------------------------------------------------------
  let bingoBackup: Record<string, unknown> = {};
  if (bingoUrl) {
    console.log('Inspecting Legacy Bingo DB...');
    const pool = makePool(bingoUrl);
    try {
      const uRes = await pool.query('SELECT * FROM users').catch(() => ({ rows: [] }));
      const gRes = await pool.query('SELECT * FROM games ORDER BY id DESC LIMIT 500').catch(() => ({ rows: [] }));
      const dRes = await pool.query('SELECT * FROM deposits ORDER BY id DESC LIMIT 1000').catch(() => ({ rows: [] }));
      const wRes = await pool.query('SELECT * FROM withdrawals ORDER BY id DESC LIMIT 1000').catch(() => ({ rows: [] }));
      bingoBackup = { users: uRes.rows, games: gRes.rows, deposits: dRes.rows, withdrawals: wRes.rows };

      for (const row of uRes.rows as Array<Record<string, unknown>>) {
        const tgId = String(row.telegram_id ?? row.telegramId ?? '').trim();
        if (!tgId) continue;
        const p = getOrInit(tgId, String(row.first_name ?? row.username ?? `Player_${tgId}`));
        p.legacyBingoId = Number(row.id);
        p.username = p.username ?? (row.username ? String(row.username) : null);
        p.bingoBalanceCents += toCents(row.balance);
      }
      console.log(`  Found ${uRes.rows.length} Bingo users.`);
    } finally {
      await pool.end();
    }
  } else {
    console.log('Skipping Legacy Bingo DB (LEGACY_BINGO_DATABASE_URL not set).');
  }

  // --------------------------------------------------------------------------
  // 2. INSPECT LEGACY KENO
  // --------------------------------------------------------------------------
  let kenoBackup: Record<string, unknown> = {};
  if (kenoUrl) {
    console.log('Inspecting Legacy Keno DB...');
    const pool = makePool(kenoUrl);
    try {
      const uRes = await pool.query('SELECT * FROM users').catch(() => ({ rows: [] }));
      const rRes = await pool.query('SELECT * FROM keno_rounds ORDER BY id DESC LIMIT 500').catch(() => ({ rows: [] }));
      const tRes = await pool.query('SELECT * FROM keno_tickets ORDER BY id DESC LIMIT 1000').catch(() => ({ rows: [] }));
      const trRes = await pool.query('SELECT * FROM transactions ORDER BY id DESC LIMIT 1000').catch(() => ({ rows: [] }));
      kenoBackup = { users: uRes.rows, rounds: rRes.rows, tickets: tRes.rows, transactions: trRes.rows };

      for (const row of uRes.rows as Array<Record<string, unknown>>) {
        const tgId = String(row.telegram_id ?? row.telegramId ?? row.id ?? '').trim();
        if (!tgId) continue;
        const p = getOrInit(tgId, String(row.username ?? `Player_${tgId}`));
        p.legacyKenoId = String(row.id);
        p.username = p.username ?? (row.username ? String(row.username) : null);
        p.kenoBalanceCents += toCents(row.balance);
      }
      console.log(`  Found ${uRes.rows.length} Keno users.`);
    } finally {
      await pool.end();
    }
  } else {
    console.log('Skipping Legacy Keno DB (LEGACY_KENO_DATABASE_URL not set).');
  }

  // --------------------------------------------------------------------------
  // 3. INSPECT LEGACY LUDO (telegram-ludo)
  // --------------------------------------------------------------------------
  let ludoBackup: Record<string, unknown> = {};
  if (ludoUrl) {
    console.log('Inspecting Legacy Ludo DB...');
    const pool = makePool(ludoUrl);
    try {
      const uRes = await pool
        .query(
          `SELECT u.*, w.available_cents, w.reserved_cents
           FROM users u
           LEFT JOIN wallets w ON w.user_id = u.id`
        )
        .catch(() => ({ rows: [] }));
      const mRes = await pool.query('SELECT * FROM matches ORDER BY id DESC LIMIT 500').catch(() => ({ rows: [] }));
      ludoBackup = { users: uRes.rows, matches: mRes.rows };

      for (const row of uRes.rows as Array<Record<string, unknown>>) {
        const tgId = String(row.telegram_id ?? '').trim();
        if (!tgId) continue;
        const p = getOrInit(tgId, String(row.first_name ?? `Player_${tgId}`));
        p.legacyLudoId = Number(row.id);
        p.username = row.username ? String(row.username) : p.username;
        p.firstName = row.first_name ? String(row.first_name) : p.firstName;
        p.lastName = row.last_name ? String(row.last_name) : p.lastName;
        p.ludoAvailableCents += Math.max(0, Number(row.available_cents ?? 0));
        p.ludoReservedCents += Math.max(0, Number(row.reserved_cents ?? 0));
      }
      console.log(`  Found ${uRes.rows.length} Ludo users.`);
    } finally {
      await pool.end();
    }
  } else {
    console.log('Skipping Legacy Ludo DB (LEGACY_LUDO_DATABASE_URL not set).');
  }

  const backupFile = path.join(backupDir, `legacy-snapshot-${stamp}.json`);
  fs.writeFileSync(
    backupFile,
    JSON.stringify({ timestamp: new Date().toISOString(), bingoBackup, kenoBackup, ludoBackup }, null, 2)
  );
  console.log(`Saved read-only pre-migration backup snapshot: ${backupFile}`);

  console.log(`Unique players deduplicated by Telegram ID: ${mergedPlayers.size}`);
  let totalOpeningCents = 0;
  for (const p of mergedPlayers.values()) {
    totalOpeningCents += p.bingoBalanceCents + p.kenoBalanceCents + p.ludoAvailableCents + p.ludoReservedCents;
  }
  console.log(`Total legacy player funds to consolidate: ${(totalOpeningCents / 100).toFixed(2)} ETB`);

  if (dryRun) {
    console.log('Dry-run complete. No changes written to RoyalPlay target database.');
    await closeDatabase();
    return;
  }

  // --------------------------------------------------------------------------
  // 4. MERGE PLAYERS & OPENING BALANCES IDEMPOTENTLY BY TELEGRAM ID
  // --------------------------------------------------------------------------
  let createdOrUpdated = 0;
  for (const player of mergedPlayers.values()) {
    await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(users)
        .where(eq(users.telegramId, player.telegramId))
        .limit(1);

      let userId: number;
      if (existing[0]) {
        userId = existing[0].id;
        await tx
          .update(users)
          .set({
            username: existing[0].username ?? player.username,
            legacyBingoId: player.legacyBingoId ?? existing[0].legacyBingoId,
            legacyKenoId: player.legacyKenoId ?? existing[0].legacyKenoId,
            legacyLudoId: player.legacyLudoId ?? existing[0].legacyLudoId,
            updatedAt: new Date(),
          })
          .where(eq(users.id, userId));
      } else {
        const [inserted] = await tx
          .insert(users)
          .values({
            telegramId: player.telegramId,
            username: player.username,
            firstName: player.firstName,
            lastName: player.lastName,
            referralCode: `RPL${player.telegramId.slice(-6)}`,
            legacyBingoId: player.legacyBingoId ?? null,
            legacyKenoId: player.legacyKenoId ?? null,
            legacyLudoId: player.legacyLudoId ?? null,
          })
          .returning();
        userId = inserted.id;
        await tx.insert(wallets).values({
          userId,
          availableCents: 0,
          reservedCents: 0,
          currency: 'ETB',
        });
      }

      const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, userId)).limit(1);
      if (!wallet) return;

      const openingAvailable =
        player.bingoBalanceCents + player.kenoBalanceCents + player.ludoAvailableCents;
      const idempKey = `migration:opening:${player.telegramId}`;

      const existingTx = await tx
        .select({ id: walletTransactions.id })
        .from(walletTransactions)
        .where(eq(walletTransactions.idempotencyKey, idempKey))
        .limit(1);

      if (existingTx.length === 0 && openingAvailable > 0) {
        const [updatedWallet] = await tx
          .update(wallets)
          .set({
            availableCents: sql`${wallets.availableCents} + ${openingAvailable}`,
            updatedAt: new Date(),
          })
          .where(eq(wallets.id, wallet.id))
          .returning();

        await tx.insert(walletTransactions).values({
          userId,
          walletId: wallet.id,
          gameCode: 'platform',
          reference: `MIG-${player.telegramId}`,
          idempotencyKey: idempKey,
          type: 'migration_opening_balance',
          amountCents: openingAvailable,
          balanceType: 'available',
          direction: 'credit',
          availableAfterCents: updatedWallet.availableCents,
          reservedAfterCents: updatedWallet.reservedCents,
          description: `Consolidated legacy balances (Bingo=${player.bingoBalanceCents}, Keno=${player.kenoBalanceCents}, Ludo=${player.ludoAvailableCents})`,
        });
      }
      createdOrUpdated++;
    });
  }

  // --------------------------------------------------------------------------
  // 5. PRESERVE PAYMENT HISTORIES (DEPOSITS & WITHDRAWALS FROM BINGO)
  // --------------------------------------------------------------------------
  const bingoDeposits = (bingoBackup.deposits as Array<Record<string, unknown>> | undefined) ?? [];
  for (const dep of bingoDeposits) {
    const legacyUserId = Number(dep.user_id ?? dep.userId);
    const [matchedUser] = await db
      .select()
      .from(users)
      .where(eq(users.legacyBingoId, legacyUserId))
      .limit(1);
    if (!matchedUser) continue;

    const ref = `MIG-DEP-BINGO-${dep.id}`;
    await db
      .insert(deposits)
      .values({
        userId: matchedUser.id,
        reference: ref,
        method: String(dep.method || 'telebirr').toLowerCase().includes('cbe') ? 'cbe_birr' : 'telebirr',
        amountCents: toCents(dep.amount),
        transactionRef: dep.transaction_ref ? String(dep.transaction_ref) : ref,
        status: String(dep.status || 'approved') === 'pending' ? 'pending' : 'approved',
        adminNote: 'Migrated from legacy Bingo',
      })
      .onConflictDoNothing();
  }

  const bingoWithdrawals = (bingoBackup.withdrawals as Array<Record<string, unknown>> | undefined) ?? [];
  for (const wd of bingoWithdrawals) {
    const legacyUserId = Number(wd.user_id ?? wd.userId);
    const [matchedUser] = await db
      .select()
      .from(users)
      .where(eq(users.legacyBingoId, legacyUserId))
      .limit(1);
    if (!matchedUser) continue;

    const ref = `MIG-WD-BINGO-${wd.id}`;
    await db
      .insert(withdrawals)
      .values({
        userId: matchedUser.id,
        reference: ref,
        method: String(wd.method || 'telebirr').toLowerCase().includes('cbe') ? 'cbe_birr' : 'telebirr',
        amountCents: toCents(wd.amount),
        accountNumber: String(wd.account_number ?? wd.phone ?? 'legacy'),
        accountName: String(wd.account_name ?? matchedUser.firstName),
        status: String(wd.status || 'completed') === 'pending' ? 'pending' : 'completed',
        adminNote: 'Migrated from legacy Bingo',
      })
      .onConflictDoNothing();
  }

  // --------------------------------------------------------------------------
  // 6. RECONCILIATION CHECK
  // --------------------------------------------------------------------------
  const [walletSum] = await db
    .select({
      avail: sql<number>`coalesce(sum(${wallets.availableCents}), 0)::bigint`,
      res: sql<number>`coalesce(sum(${wallets.reservedCents}), 0)::bigint`,
    })
    .from(wallets);

  console.log(`\nMigration Summary:`);
  console.log(`  - Players consolidated: ${createdOrUpdated}`);
  console.log(`  - Target Total Available: ${(Number(walletSum?.avail ?? 0) / 100).toFixed(2)} ETB`);
  console.log(`  - Target Total Reserved:  ${(Number(walletSum?.res ?? 0) / 100).toFixed(2)} ETB`);
  console.log(`  - Bingo/Keno/Ludo tables ready: bingo_games=${(await db.select({ c: sql<number>`count(*)::int` }).from(bingoGames))[0]?.c ?? 0}, bingo_tickets=${(await db.select({ c: sql<number>`count(*)::int` }).from(bingoTickets))[0]?.c ?? 0}, keno_rounds=${(await db.select({ c: sql<number>`count(*)::int` }).from(kenoRounds))[0]?.c ?? 0}, keno_tickets=${(await db.select({ c: sql<number>`count(*)::int` }).from(kenoTickets))[0]?.c ?? 0}`);

  await closeDatabase();
}

main().catch(async (err) => {
  console.error('Migration error:', err);
  await closeDatabase();
  process.exit(1);
});
