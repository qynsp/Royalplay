import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { eq } from 'drizzle-orm';
import { getDb } from '../../db/index.ts';
import { adminUsers, users, wallets } from '../../db/schema.ts';

const RUNTIME_JWT_FALLBACK = crypto.randomBytes(32).toString('hex');
const RUNTIME_S2S_FALLBACK = crypto.randomBytes(32).toString('hex');

export function getJwtSecret(): string {
  return process.env.JWT_SECRET?.trim() || RUNTIME_JWT_FALLBACK;
}

export function getS2SSecret(): string {
  return process.env.S2S_SIGNING_SECRET?.trim() || RUNTIME_S2S_FALLBACK;
}

export function isPreviewAuthAllowed(): boolean {
  if (process.env.NODE_ENV === 'production') return false;
  return process.env.ALLOW_PREVIEW_AUTH === 'true' || !process.env.TELEGRAM_BOT_TOKEN?.trim();
}

export interface TelegramWebAppUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
}

export interface PlayerJwtPayload {
  sub: number;
  telegramId: string;
  tokenType: 'player';
}

export interface AdminJwtPayload {
  sub: number;
  username: string;
  adminRole: string;
  tokenType: 'admin';
}

export interface AuthenticatedPlayerRequest extends Request {
  player?: {
    id: number;
    telegramId: string;
    username: string | null;
    firstName: string;
    lastName: string | null;
    photoUrl: string | null;
    status: string;
    referralCode: string;
  };
}

export interface AuthenticatedAdminRequest extends Request {
  admin?: {
    id: number;
    username: string;
    role: string;
    status: string;
  };
}

export function verifyTelegramInitData(
  initData: string,
  botToken: string
): { valid: true; user: TelegramWebAppUser; authDate: number } | { valid: false; error: string } {
  if (!initData || typeof initData !== 'string') {
    return { valid: false, error: 'Missing Telegram initData.' };
  }
  if (!botToken) {
    return { valid: false, error: 'TELEGRAM_BOT_TOKEN is not configured on the server.' };
  }

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) {
    return { valid: false, error: 'Missing initData signature hash.' };
  }

  const authDateStr = params.get('auth_date');
  const authDate = authDateStr ? Number(authDateStr) : 0;
  if (!Number.isFinite(authDate) || authDate <= 0) {
    return { valid: false, error: 'Invalid auth_date in initData.' };
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (nowSeconds - authDate > 86400) {
    return { valid: false, error: 'Telegram session expired. Please reopen the Mini App.' };
  }

  const pairs: string[] = [];
  params.forEach((value, key) => {
    if (key !== 'hash') {
      pairs.push(`${key}=${value}`);
    }
  });
  pairs.sort((a, b) => a.localeCompare(b));
  const dataCheckString = pairs.join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computedHashHex = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  const providedBuf = Buffer.from(hash, 'hex');
  const computedBuf = Buffer.from(computedHashHex, 'hex');
  if (providedBuf.length !== computedBuf.length || !crypto.timingSafeEqual(providedBuf, computedBuf)) {
    return { valid: false, error: 'Telegram initData signature verification failed.' };
  }

  const rawUser = params.get('user');
  if (!rawUser) {
    return { valid: false, error: 'Missing user payload in Telegram initData.' };
  }

  try {
    const parsed = JSON.parse(rawUser) as TelegramWebAppUser;
    if (!parsed || typeof parsed.id !== 'number' || !parsed.first_name) {
      return { valid: false, error: 'Malformed Telegram user object.' };
    }
    return { valid: true, user: parsed, authDate };
  } catch {
    return { valid: false, error: 'Unable to parse Telegram user JSON.' };
  }
}

export function signPlayerJwt(userId: number, telegramId: string): string {
  const payload: PlayerJwtPayload = {
    sub: userId,
    telegramId,
    tokenType: 'player',
  };
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '24h' });
}

export function verifyPlayerJwt(token: string): PlayerJwtPayload | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as unknown as PlayerJwtPayload;
    if (!decoded || decoded.tokenType !== 'player' || typeof decoded.sub !== 'number') {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function signAdminJwt(adminId: number, username: string, adminRole: string): string {
  const payload: AdminJwtPayload = {
    sub: adminId,
    username,
    adminRole,
    tokenType: 'admin',
  };
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '12h' });
}

export function verifyAdminJwt(token: string): AdminJwtPayload | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as unknown as AdminJwtPayload;
    if (!decoded || decoded.tokenType !== 'admin' || typeof decoded.sub !== 'number') {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, originalHex] = storedHash.split(':');
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function safeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function isEnvManagedAdmin(username: string): boolean {
  const envPass = process.env.ADMIN_INITIAL_PASSWORD?.trim();
  if (!envPass) return false;
  const envUser = (process.env.ADMIN_INITIAL_USERNAME?.trim() || 'admin').toLowerCase();
  return username.trim().toLowerCase() === envUser;
}

function generateReferralCode(telegramId: string): string {
  const suffix = crypto.createHash('sha256').update(telegramId).digest('hex').slice(0, 6).toUpperCase();
  return `RP${suffix}`;
}

export async function upsertPlayerFromTelegram(
  tgUser: TelegramWebAppUser,
  referralCodeUsed?: string
) {
  const db = getDb();
  const telegramId = String(tgUser.id);

  return db.transaction(async (tx) => {
    const existing = await tx
      .select()
      .from(users)
      .where(eq(users.telegramId, telegramId))
      .limit(1);

    let userRecord = existing[0];
    if (userRecord) {
      const updated = await tx
        .update(users)
        .set({
          username: tgUser.username ?? userRecord.username,
          firstName: tgUser.first_name,
          lastName: tgUser.last_name ?? null,
          photoUrl: tgUser.photo_url ?? userRecord.photoUrl,
          lastActiveAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userRecord.id))
        .returning();
      userRecord = updated[0];
    } else {
      let referredById: number | null = null;
      if (referralCodeUsed?.trim()) {
        const refOwner = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.referralCode, referralCodeUsed.trim().toUpperCase()))
          .limit(1);
        if (refOwner[0]) {
          referredById = refOwner[0].id;
        }
      }

      let code = generateReferralCode(telegramId);
      const codeCollision = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.referralCode, code))
        .limit(1);
      if (codeCollision[0]) {
        code = `RP${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      }

      const inserted = await tx
        .insert(users)
        .values({
          telegramId,
          username: tgUser.username ?? null,
          firstName: tgUser.first_name,
          lastName: tgUser.last_name ?? null,
          photoUrl: tgUser.photo_url ?? null,
          status: 'active',
          referralCode: code,
          referredBy: referredById,
        })
        .returning();
      userRecord = inserted[0];

      await tx.insert(wallets).values({
        userId: userRecord.id,
        availableCents: 0,
        reservedCents: 0,
        currency: 'ETB',
      });
    }

    return userRecord;
  });
}

export async function ensureEnvAdminSeeded(): Promise<void> {
  const initialPassword = process.env.ADMIN_INITIAL_PASSWORD?.trim();
  const initialUsername = (process.env.ADMIN_INITIAL_USERNAME?.trim() || 'admin').toLowerCase();
  if (!initialPassword) return;

  const db = getDb();
  const existing = await db
    .select()
    .from(adminUsers)
    .where(eq(adminUsers.username, initialUsername))
    .limit(1);

  if (existing.length === 0) {
    await db.insert(adminUsers).values({
      username: initialUsername,
      passwordHash: hashPassword(initialPassword),
      role: 'super_admin',
      status: 'active',
    });
  } else if (!verifyPassword(initialPassword, existing[0].passwordHash)) {
    await db
      .update(adminUsers)
      .set({ passwordHash: hashPassword(initialPassword) })
      .where(eq(adminUsers.id, existing[0].id));
  }
}

export async function requirePlayerAuth(
  req: AuthenticatedPlayerRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifyPlayerJwt(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired player session.' });
    return;
  }

  try {
    const db = getDb();
    const rows = await db.select().from(users).where(eq(users.id, payload.sub)).limit(1);
    const user = rows[0];
    if (!user) {
      res.status(401).json({ error: 'Account not found.' });
      return;
    }
    if (user.status !== 'active') {
      res.status(403).json({ error: 'Account is suspended or banned. Contact support.' });
      return;
    }
    req.player = {
      id: user.id,
      telegramId: user.telegramId,
      username: user.username,
      firstName: user.firstName,
      lastName: user.lastName,
      photoUrl: user.photoUrl,
      status: user.status,
      referralCode: user.referralCode,
    };
    next();
  } catch (err) {
    console.error('Player auth lookup failed:', err);
    res.status(500).json({ error: 'Authentication verification failed.' });
  }
}

export async function requireAdminAuth(
  req: AuthenticatedAdminRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Admin authentication required.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifyAdminJwt(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired admin session.' });
    return;
  }

  try {
    const db = getDb();
    const rows = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.id, payload.sub))
      .limit(1);
    const admin = rows[0];
    if (!admin || admin.status !== 'active') {
      res.status(403).json({ error: 'Admin access denied.' });
      return;
    }
    req.admin = {
      id: admin.id,
      username: admin.username,
      role: admin.role,
      status: admin.status,
    };
    next();
  } catch (err) {
    console.error('Admin auth lookup failed:', err);
    res.status(500).json({ error: 'Admin verification failed.' });
  }
}

// ============================================================================
// SERVICE-TO-SERVICE (S2S) HMAC AUTHENTICATION FOR INTERNAL WALLET API
// ============================================================================

const ALLOWED_SERVICES = new Set(['bingo-engine', 'keno-engine', 'ludo-engine', 'royalplay-core']);

export function signS2SHeaders(serviceId: string, method: string, path: string, bodyString: string) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const bodyHash = crypto.createHash('sha256').update(bodyString).digest('hex');
  const signingPayload = `${serviceId}:${timestamp}:${method.toUpperCase()}:${path}:${bodyHash}`;
  const signature = crypto
    .createHmac('sha256', getS2SSecret())
    .update(signingPayload)
    .digest('hex');

  return {
    'x-service-id': serviceId,
    'x-timestamp': timestamp,
    'x-service-signature': signature,
  };
}

export function requireInternalServiceAuth(req: Request, res: Response, next: NextFunction): void {
  const serviceId = String(req.headers['x-service-id'] || '').trim();
  const timestampStr = String(req.headers['x-timestamp'] || '').trim();
  const signature = String(req.headers['x-service-signature'] || '').trim();

  if (!ALLOWED_SERVICES.has(serviceId)) {
    res.status(401).json({ error: 'Unknown internal service ID.' });
    return;
  }

  const ts = Number(timestampStr);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > 300) {
    res.status(401).json({ error: 'Expired or invalid S2S timestamp.' });
    return;
  }

  const bodyString = req.body && Object.keys(req.body).length > 0 ? JSON.stringify(req.body) : '';
  const bodyHash = crypto.createHash('sha256').update(bodyString).digest('hex');
  const signingPayload = `${serviceId}:${timestampStr}:${req.method.toUpperCase()}:${req.originalUrl}:${bodyHash}`;
  const expectedSig = crypto
    .createHmac('sha256', getS2SSecret())
    .update(signingPayload)
    .digest('hex');

  const sigBuf = Buffer.from(signature, 'hex');
  const expBuf = Buffer.from(expectedSig, 'hex');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    res.status(401).json({ error: 'Invalid S2S HMAC signature.' });
    return;
  }

  next();
}
