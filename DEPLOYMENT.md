# Axum Games Deployment & Legacy Migration Guide

## 1. Prerequisites
- **Neon PostgreSQL**: Provision a Neon project (`sslmode=require`) and copy the pooled connection string to `DATABASE_URL`.
- **Single Telegram Bot**: Create or select one bot in `@BotFather`, copy the token into `TELEGRAM_BOT_TOKEN`, and register the Mini App URL pointing to your Render domain (`APP_URL`).
- **GitHub + Render**: Connect your GitHub repository to Render using `/render.yaml`.

## 2. Environment Variables
| Variable | Required in Prod | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes | Neon PostgreSQL connection string (`sslmode=require`) |
| `TELEGRAM_BOT_TOKEN` | Yes | Used strictly on the server for HMAC-SHA256 `initData` verification |
| `TELEGRAM_BOT_USERNAME` | Optional | Bot handle displayed in client config |
| `JWT_SECRET` | Yes | Signs player (24h) and admin (12h) JWTs |
| `S2S_SIGNING_SECRET` | Yes | Signs HMAC-SHA256 `/api/internal/wallet/*` service calls |
| `ADMIN_INITIAL_USERNAME` | Optional | Defaults to `admin` |
| `ADMIN_INITIAL_PASSWORD` | Recommended | Seeds initial `super_admin` on boot (or claim via `/admin` first-run UI) |
| `REAL_MONEY_ENABLED` | Keep `false` | Compliance hold flag until regulatory clearance |
| `ALLOW_PREVIEW_AUTH` | Keep `false` | Never enable browser preview auth in production |
| `APP_URL` | Yes | Deployed HTTPS Render URL (used for CORS & Telegram WebApp) |

## 3. Non-Destructive Legacy Database Migration
Before switching production traffic from the standalone Bingo, Keno, and Ludo databases:

1. **Take database backups** in Neon / Render for all three legacy databases (`House-Fee-Manager`, `Keno`, `telegram-ludo`).
2. **Dry-run migration & balance inspection** (read-only against legacy DBs, writes a local JSON snapshot in `.data/migration-backups/`):
   ```bash
   DATABASE_URL="postgres://..." \
   LEGACY_BINGO_DATABASE_URL="postgres://..." \
   LEGACY_KENO_DATABASE_URL="postgres://..." \
   LEGACY_LUDO_DATABASE_URL="postgres://..." \
   npm run migrate:legacy -- --dry-run
   ```
3. **Execute live consolidation** (deduplicates players by `telegram_id`, records idempotent `migration_opening_balance` ledger entries, and preserves deposit/withdrawal histories):
   ```bash
   npm run migrate:legacy
   ```
4. **Verify reconciliation totals** printed by the migration summary against your legacy snapshots and review `/admin` → Overview & Ledger before enabling the unified bot menu button.

## 4. Health & Operations Verification
- `GET /api/health` returns `{ status: "ok", platform: "Axum Games", database: "neon-postgresql" }`.
- Visit `https://<your-render-domain>/admin` to verify deposits, withdrawals, vouchers, Bingo/Keno/Ludo monitors, and audit logs.
- Keep `realMoneyEnabled` off until legal & regulatory approval is confirmed, then toggle it from `/admin` → Finance or `REAL_MONEY_ENABLED=true`.
