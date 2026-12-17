import fs from 'node:fs';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite, type PgliteDatabase } from 'drizzle-orm/pglite';
import * as schema from './schema.ts';
import { BOOTSTRAP_SQL } from './bootstrap.ts';

export type AppDatabase = NodePgDatabase<typeof schema> | PgliteDatabase<typeof schema>;

let dbInstance: AppDatabase | null = null;
let pgPool: Pool | null = null;
let pgliteClient: PGlite | null = null;
let dbDriver: 'neon-postgresql' | 'pglite-disk' = 'pglite-disk';

export function getDbDriver() {
  return dbDriver;
}

export async function initDatabase(): Promise<AppDatabase> {
  if (dbInstance) return dbInstance;

  const databaseUrl = process.env.DATABASE_URL?.trim();
  const isProd = process.env.NODE_ENV === 'production';

  if (!databaseUrl && isProd) {
    throw new Error(
      'DATABASE_URL is required in production. Axum Games never uses in-memory storage for financial state.'
    );
  }

  if (databaseUrl) {
    const useSsl =
      databaseUrl.includes('neon.tech') ||
      databaseUrl.includes('sslmode=require') ||
      process.env.PG_SSL === 'true';

    pgPool = new Pool({
      connectionString: databaseUrl,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
      max: 25,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
    await pgPool.query('SELECT 1');
    dbDriver = 'neon-postgresql';
    dbInstance = drizzlePg(pgPool, { schema });
  } else {
    const dataDir = path.resolve(process.cwd(), '.data', 'royalplay-pg');
    fs.mkdirSync(dataDir, { recursive: true });
    try {
      pgliteClient = new PGlite(dataDir);
      await pgliteClient.waitReady;
    } catch (err) {
      console.warn('Local dev PGlite recovery triggered due to corrupted data dir:', err);
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.mkdirSync(dataDir, { recursive: true });
      pgliteClient = new PGlite(dataDir);
      await pgliteClient.waitReady;
    }
    dbDriver = 'pglite-disk';
    dbInstance = drizzlePglite(pgliteClient, { schema });
  }

  await runBootstrapSql();
  await seedDefaultConfigs(dbInstance);
  return dbInstance;
}

export function getDb(): AppDatabase {
  if (!dbInstance) {
    throw new Error('Database not initialized. Call initDatabase() first.');
  }
  return dbInstance;
}

async function runBootstrapSql(): Promise<void> {
  if (pgPool) {
    await pgPool.query(BOOTSTRAP_SQL);
    await pgPool.query(
      `INSERT INTO _schema_migrations (version) VALUES ('0001_royalplay_core') ON CONFLICT (version) DO NOTHING`
    );
  } else if (pgliteClient) {
    await pgliteClient.exec(BOOTSTRAP_SQL);
    await pgliteClient.query(
      `INSERT INTO _schema_migrations (version) VALUES ('0001_royalplay_core') ON CONFLICT (version) DO NOTHING`
    );
  }
}

async function seedDefaultConfigs(db: AppDatabase): Promise<void> {
  const realMoneyEnv = process.env.REAL_MONEY_ENABLED === 'true';

  await db
    .insert(schema.paymentSettings)
    .values({
      id: 1,
      realMoneyEnabled: realMoneyEnv,
    })
    .onConflictDoNothing();

  await db
    .insert(schema.gamesRegistry)
    .values([
      {
        code: 'bingo',
        displayName: 'Axum Bingo',
        description: '75-ball live Bingo rooms with 400 deterministic cartelas and instant pattern validation.',
        enabled: true,
        maintenanceMode: false,
      },
      {
        code: 'keno',
        displayName: 'Axum Keno',
        description: '20-of-80 rapid draw rounds with 1 to 10 number picks and configurable payout tiers.',
        enabled: true,
        maintenanceMode: false,
      },
      {
        code: 'ludo',
        displayName: 'Axum Ludo',
        description: '2 & 4-player classic Ludo with private friend rooms and automatic stake matchmaking.',
        enabled: true,
        maintenanceMode: false,
      },
    ])
    .onConflictDoNothing();

  await db.insert(schema.bingoSettings).values({ id: 1 }).onConflictDoNothing();
  await db
    .insert(schema.kenoSettings)
    .values({
      id: 1,
      payoutTiersJson: schema.DEFAULT_KENO_PAYOUT_TIERS,
    })
    .onConflictDoNothing();
  await db.insert(schema.ludoSettings).values({ id: 1 }).onConflictDoNothing();

  const existingAnnouncements = await db.select().from(schema.announcements).limit(1);
  if (existingAnnouncements.length === 0) {
    await db.insert(schema.announcements).values({
      title: 'Welcome to Axum Games',
      message:
        'One Telegram account and one shared ETB wallet now power Bingo, Keno, and Ludo across the platform.',
      category: 'platform',
      active: true,
    });
  } else {
    await db
      .update(schema.announcements)
      .set({ title: 'Welcome to Axum Games' })
      .where(eq(schema.announcements.title, 'Welcome to RoyalPlay'));
  }

  // Safely upgrade legacy default branding strings if untouched by admin
  await db
    .update(schema.gamesRegistry)
    .set({ displayName: 'Axum Bingo' })
    .where(and(eq(schema.gamesRegistry.code, 'bingo'), eq(schema.gamesRegistry.displayName, 'Royal Bingo')));
  await db
    .update(schema.gamesRegistry)
    .set({ displayName: 'Axum Keno' })
    .where(and(eq(schema.gamesRegistry.code, 'keno'), eq(schema.gamesRegistry.displayName, 'Royal Keno')));
  await db
    .update(schema.gamesRegistry)
    .set({ displayName: 'Axum Ludo' })
    .where(and(eq(schema.gamesRegistry.code, 'ludo'), eq(schema.gamesRegistry.displayName, 'Royal Ludo')));
  await db
    .update(schema.paymentSettings)
    .set({ telebirrName: 'Axum Games Treasury' })
    .where(and(eq(schema.paymentSettings.id, 1), eq(schema.paymentSettings.telebirrName, 'RoyalPlay Treasury')));
  await db
    .update(schema.paymentSettings)
    .set({ cbeBirrName: 'Axum Games Treasury' })
    .where(and(eq(schema.paymentSettings.id, 1), eq(schema.paymentSettings.cbeBirrName, 'RoyalPlay Treasury')));
}

export async function checkDbHealth(): Promise<{ ok: boolean; driver: string }> {
  try {
    if (pgPool) {
      await pgPool.query('SELECT 1');
      return { ok: true, driver: 'neon-postgresql' };
    }
    if (pgliteClient) {
      await pgliteClient.query('SELECT 1');
      return { ok: true, driver: 'pglite-disk' };
    }
    return { ok: false, driver: 'uninitialized' };
  } catch {
    return { ok: false, driver: dbDriver };
  }
}

export async function closeDatabase(): Promise<void> {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
  if (pgliteClient) {
    await pgliteClient.close();
    pgliteClient = null;
  }
  dbInstance = null;
}
