export const BOOTSTRAP_SQL = `
CREATE TABLE IF NOT EXISTS _schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  telegram_id TEXT NOT NULL UNIQUE,
  username TEXT,
  first_name TEXT NOT NULL,
  last_name TEXT,
  photo_url TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  referral_code TEXT NOT NULL UNIQUE,
  referred_by INTEGER,
  legacy_bingo_id INTEGER,
  legacy_keno_id TEXT,
  legacy_ludo_id INTEGER,
  total_games_played INTEGER NOT NULL DEFAULT 0,
  total_games_won INTEGER NOT NULL DEFAULT 0,
  total_wagered_cents BIGINT NOT NULL DEFAULT 0,
  total_won_cents BIGINT NOT NULL DEFAULT 0,
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
CREATE INDEX IF NOT EXISTS idx_users_games_won ON users(total_games_won);
CREATE INDEX IF NOT EXISTS idx_users_last_active ON users(last_active_at);

CREATE TABLE IF NOT EXISTS admin_users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  status TEXT NOT NULL DEFAULT 'active',
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wallets (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  available_cents BIGINT NOT NULL DEFAULT 0 CHECK (available_cents >= 0),
  reserved_cents BIGINT NOT NULL DEFAULT 0 CHECK (reserved_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'ETB',
  total_deposited_cents BIGINT NOT NULL DEFAULT 0,
  total_withdrawn_cents BIGINT NOT NULL DEFAULT 0,
  total_wagered_cents BIGINT NOT NULL DEFAULT 0,
  total_won_cents BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  wallet_id INTEGER NOT NULL REFERENCES wallets(id),
  game_code TEXT NOT NULL DEFAULT 'platform',
  reference TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,
  amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0),
  balance_type TEXT NOT NULL,
  direction TEXT NOT NULL,
  available_after_cents BIGINT NOT NULL,
  reserved_after_cents BIGINT NOT NULL,
  game_round_id TEXT,
  related_type TEXT,
  related_id TEXT,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_user_created ON wallet_transactions(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_game_created ON wallet_transactions(game_code, created_at);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_type ON wallet_transactions(type);

CREATE TABLE IF NOT EXISTS payment_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  telebirr_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  telebirr_number TEXT NOT NULL DEFAULT '0911000000',
  telebirr_name TEXT NOT NULL DEFAULT 'Axum Games Treasury',
  cbe_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  cbe_birr_number TEXT NOT NULL DEFAULT '1000000000000',
  cbe_birr_name TEXT NOT NULL DEFAULT 'Axum Games Treasury',
  voucher_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  deposits_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  withdrawals_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  real_money_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  require_screenshot BOOLEAN NOT NULL DEFAULT TRUE,
  min_deposit_cents BIGINT NOT NULL DEFAULT 5000,
  max_deposit_cents BIGINT NOT NULL DEFAULT 1000000,
  min_withdrawal_cents BIGINT NOT NULL DEFAULT 10000,
  max_withdrawal_cents BIGINT NOT NULL DEFAULT 500000,
  payment_instructions TEXT NOT NULL DEFAULT 'Transfer the exact amount via Telebirr or CBE Birr to the listed treasury account, then submit your transaction reference and transfer screenshot for verification.',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by_admin_id INTEGER REFERENCES admin_users(id)
);

CREATE TABLE IF NOT EXISTS deposits (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  reference TEXT NOT NULL UNIQUE,
  method TEXT NOT NULL,
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  transaction_ref TEXT,
  voucher_code TEXT,
  sender_phone TEXT,
  recipient_snapshot TEXT,
  screenshot_data TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  admin_id INTEGER REFERENCES admin_users(id),
  admin_note TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_deposits_status_created ON deposits(status, created_at);
CREATE INDEX IF NOT EXISTS idx_deposits_user ON deposits(user_id);

CREATE TABLE IF NOT EXISTS withdrawals (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  reference TEXT NOT NULL UNIQUE,
  method TEXT NOT NULL,
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  account_number TEXT NOT NULL,
  account_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  payout_reference TEXT,
  admin_id INTEGER REFERENCES admin_users(id),
  admin_note TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status_created ON withdrawals(status, created_at);
CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals(user_id);

CREATE TABLE IF NOT EXISTS vouchers (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  usage_limit INTEGER,
  times_used INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_admin_id INTEGER REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS voucher_claims (
  id SERIAL PRIMARY KEY,
  voucher_id INTEGER NOT NULL REFERENCES vouchers(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount_cents BIGINT NOT NULL,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(voucher_id, user_id)
);

CREATE TABLE IF NOT EXISTS games_registry (
  code TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS announcements (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'platform',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  admin_reply TEXT,
  replied_by_admin_id INTEGER REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_support_user_created ON support_tickets(user_id, created_at);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id SERIAL PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admin_users(id),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON admin_audit_logs(created_at);

CREATE TABLE IF NOT EXISTS bingo_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  ticket_price_cents BIGINT NOT NULL DEFAULT 1000,
  house_fee_pct NUMERIC(5, 2) NOT NULL DEFAULT 20.00,
  draw_interval_ms INTEGER NOT NULL DEFAULT 4000,
  countdown_secs INTEGER NOT NULL DEFAULT 45,
  min_players INTEGER NOT NULL DEFAULT 2,
  max_players INTEGER NOT NULL DEFAULT 100,
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bingo_games (
  id SERIAL PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'waiting',
  ticket_price_cents BIGINT NOT NULL,
  total_pot_cents BIGINT NOT NULL DEFAULT 0,
  house_fee_pct NUMERIC(5, 2) NOT NULL DEFAULT 20.00,
  prize_pool_cents BIGINT NOT NULL DEFAULT 0,
  house_earnings_cents BIGINT NOT NULL DEFAULT 0,
  drawn_numbers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  player_count INTEGER NOT NULL DEFAULT 0,
  winner_user_id INTEGER REFERENCES users(id),
  win_pattern TEXT,
  starting_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bingo_games_status ON bingo_games(status);

CREATE TABLE IF NOT EXISTS bingo_tickets (
  id SERIAL PRIMARY KEY,
  game_id INTEGER NOT NULL REFERENCES bingo_games(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  cartela_number INTEGER NOT NULL,
  card_json JSONB NOT NULL,
  marked_numbers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  stake_cents BIGINT NOT NULL,
  is_winner BOOLEAN NOT NULL DEFAULT FALSE,
  prize_cents BIGINT NOT NULL DEFAULT 0,
  settled BOOLEAN NOT NULL DEFAULT FALSE,
  purchased_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(game_id, cartela_number)
);
CREATE INDEX IF NOT EXISTS idx_bingo_tickets_user ON bingo_tickets(user_id);

CREATE TABLE IF NOT EXISTS keno_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  min_stake_cents BIGINT NOT NULL DEFAULT 500,
  max_stake_cents BIGINT NOT NULL DEFAULT 100000,
  round_duration_seconds INTEGER NOT NULL DEFAULT 45,
  draw_speed_ms INTEGER NOT NULL DEFAULT 700,
  house_edge_percent NUMERIC(5, 2) NOT NULL DEFAULT 10.00,
  maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE,
  payout_tiers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS keno_rounds (
  id SERIAL PRIMARY KEY,
  round_code TEXT NOT NULL UNIQUE,
  round_number BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'WAITING',
  start_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  end_time TIMESTAMPTZ NOT NULL,
  drawn_numbers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_stakes_cents BIGINT NOT NULL DEFAULT 0,
  total_payouts_cents BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_keno_rounds_status ON keno_rounds(status);

CREATE TABLE IF NOT EXISTS keno_tickets (
  id SERIAL PRIMARY KEY,
  ticket_code TEXT NOT NULL UNIQUE,
  round_id INTEGER NOT NULL REFERENCES keno_rounds(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  selected_numbers_json JSONB NOT NULL,
  stake_cents BIGINT NOT NULL CHECK (stake_cents > 0),
  status TEXT NOT NULL DEFAULT 'PENDING',
  win_amount_cents BIGINT NOT NULL DEFAULT 0,
  matched_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ludo_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  entry_tiers_json JSONB NOT NULL DEFAULT '[1000,2500,5000,10000,25000]'::jsonb,
  two_player_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  four_player_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  commission_percent INTEGER NOT NULL DEFAULT 10,
  winner_payout_mode TEXT NOT NULL DEFAULT 'winner_takes_all',
  min_entry_cents BIGINT NOT NULL DEFAULT 500,
  max_entry_cents BIGINT NOT NULL DEFAULT 50000,
  turn_timeout_seconds INTEGER NOT NULL DEFAULT 30,
  reconnect_grace_seconds INTEGER NOT NULL DEFAULT 60,
  matchmaking_timeout_seconds INTEGER NOT NULL DEFAULT 90,
  max_concurrent_players INTEGER NOT NULL DEFAULT 500,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by_admin_id INTEGER REFERENCES admin_users(id)
);

CREATE TABLE IF NOT EXISTS ludo_rooms (
  id SERIAL PRIMARY KEY,
  room_code TEXT NOT NULL UNIQUE,
  owner_user_id INTEGER NOT NULL REFERENCES users(id),
  mode TEXT NOT NULL DEFAULT 'private',
  max_players INTEGER NOT NULL DEFAULT 2,
  entry_fee_cents BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting',
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ludo_rooms_status ON ludo_rooms(status);

CREATE TABLE IF NOT EXISTS ludo_room_members (
  id SERIAL PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES ludo_rooms(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seat_index INTEGER NOT NULL,
  is_ready BOOLEAN NOT NULL DEFAULT FALSE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(room_id, user_id),
  UNIQUE(room_id, seat_index)
);

CREATE TABLE IF NOT EXISTS ludo_matchmaking_queue (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  max_players INTEGER NOT NULL,
  entry_fee_cents BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'searching',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ludo_mm_bucket ON ludo_matchmaking_queue(status, max_players, entry_fee_cents);

CREATE TABLE IF NOT EXISTS ludo_matches (
  id SERIAL PRIMARY KEY,
  match_code TEXT NOT NULL UNIQUE,
  room_id INTEGER REFERENCES ludo_rooms(id),
  mode TEXT NOT NULL,
  max_players INTEGER NOT NULL,
  entry_fee_cents BIGINT NOT NULL,
  prize_pool_cents BIGINT NOT NULL,
  commission_cents BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  current_turn_user_id INTEGER REFERENCES users(id),
  winner_user_id INTEGER REFERENCES users(id),
  turn_deadline_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ludo_matches_status ON ludo_matches(status);
CREATE INDEX IF NOT EXISTS idx_ludo_matches_created ON ludo_matches(created_at);

CREATE TABLE IF NOT EXISTS ludo_match_players (
  id SERIAL PRIMARY KEY,
  match_id INTEGER NOT NULL REFERENCES ludo_matches(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  seat_index INTEGER NOT NULL,
  color TEXT NOT NULL,
  entry_locked_cents BIGINT NOT NULL DEFAULT 0,
  entry_settled BOOLEAN NOT NULL DEFAULT FALSE,
  is_connected BOOLEAN NOT NULL DEFAULT TRUE,
  disconnected_at TIMESTAMPTZ,
  consecutive_timeouts INTEGER NOT NULL DEFAULT 0,
  finished_rank INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(match_id, user_id),
  UNIQUE(match_id, seat_index)
);
CREATE INDEX IF NOT EXISTS idx_ludo_mp_user ON ludo_match_players(user_id);

CREATE TABLE IF NOT EXISTS ludo_game_states (
  match_id INTEGER PRIMARY KEY REFERENCES ludo_matches(id) ON DELETE CASCADE,
  state_json JSONB NOT NULL,
  turn_number INTEGER NOT NULL DEFAULT 1,
  phase TEXT NOT NULL DEFAULT 'waiting_roll',
  last_dice INTEGER,
  consecutive_sixes INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ludo_game_events (
  id SERIAL PRIMARY KEY,
  match_id INTEGER NOT NULL REFERENCES ludo_matches(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  user_id INTEGER REFERENCES users(id),
  event_type TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ludo_events_match_seq ON ludo_game_events(match_id, seq);

CREATE TABLE IF NOT EXISTS ludo_match_results (
  id SERIAL PRIMARY KEY,
  match_id INTEGER NOT NULL UNIQUE REFERENCES ludo_matches(id) ON DELETE CASCADE,
  winner_user_id INTEGER REFERENCES users(id),
  prize_pool_cents BIGINT NOT NULL,
  commission_cents BIGINT NOT NULL,
  payout_cents BIGINT NOT NULL,
  settlement_status TEXT NOT NULL DEFAULT 'paid',
  finalized_by TEXT NOT NULL DEFAULT 'engine',
  finalized_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes TEXT
);
`;
