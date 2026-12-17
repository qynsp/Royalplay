import {
  pgTable,
  serial,
  text,
  integer,
  bigint,
  boolean,
  timestamp,
  jsonb,
  numeric,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// ============================================================================
// ROYALPLAY CORE TABLES
// ============================================================================

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    telegramId: text('telegram_id').notNull().unique(),
    username: text('username'),
    firstName: text('first_name').notNull(),
    lastName: text('last_name'),
    photoUrl: text('photo_url'),
    status: text('status').notNull().default('active'), // active | suspended | banned
    referralCode: text('referral_code').notNull().unique(),
    referredBy: integer('referred_by'),
    legacyBingoId: integer('legacy_bingo_id'),
    legacyKenoId: text('legacy_keno_id'),
    legacyLudoId: integer('legacy_ludo_id'),
    totalGamesPlayed: integer('total_games_played').notNull().default(0),
    totalGamesWon: integer('total_games_won').notNull().default(0),
    totalWageredCents: bigint('total_wagered_cents', { mode: 'number' }).notNull().default(0),
    totalWonCents: bigint('total_won_cents', { mode: 'number' }).notNull().default(0),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_users_status').on(t.status),
    index('idx_users_games_won').on(t.totalGamesWon),
    index('idx_users_last_active').on(t.lastActiveAt),
  ]
);

export const adminUsers = pgTable('admin_users', {
  id: serial('id').primaryKey(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('admin'), // super_admin | admin | finance | moderator
  status: text('status').notNull().default('active'), // active | disabled
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const wallets = pgTable('wallets', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  availableCents: bigint('available_cents', { mode: 'number' }).notNull().default(0),
  reservedCents: bigint('reserved_cents', { mode: 'number' }).notNull().default(0),
  currency: text('currency').notNull().default('ETB'),
  totalDepositedCents: bigint('total_deposited_cents', { mode: 'number' }).notNull().default(0),
  totalWithdrawnCents: bigint('total_withdrawn_cents', { mode: 'number' }).notNull().default(0),
  totalWageredCents: bigint('total_wagered_cents', { mode: 'number' }).notNull().default(0),
  totalWonCents: bigint('total_won_cents', { mode: 'number' }).notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const walletTransactions = pgTable(
  'wallet_transactions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    walletId: integer('wallet_id')
      .notNull()
      .references(() => wallets.id),
    gameCode: text('game_code').notNull().default('platform'), // platform | bingo | keno | ludo
    reference: text('reference').notNull().unique(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    type: text('type').notNull(), // deposit | withdrawal_hold | withdrawal_release | withdrawal_complete | bet_reserve | bet_commit | bet_refund | win_payout | voucher_claim | admin_adjustment | migration_opening_balance
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    balanceType: text('balance_type').notNull(), // available | reserved
    direction: text('direction').notNull(), // credit | debit
    availableAfterCents: bigint('available_after_cents', { mode: 'number' }).notNull(),
    reservedAfterCents: bigint('reserved_after_cents', { mode: 'number' }).notNull(),
    gameRoundId: text('game_round_id'),
    relatedType: text('related_type'),
    relatedId: text('related_id'),
    description: text('description').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_wallet_tx_user_created').on(t.userId, t.createdAt),
    index('idx_wallet_tx_game_created').on(t.gameCode, t.createdAt),
    index('idx_wallet_tx_type').on(t.type),
  ]
);

export const paymentSettings = pgTable('payment_settings', {
  id: integer('id').primaryKey().default(1),
  telebirrEnabled: boolean('telebirr_enabled').notNull().default(true),
  telebirrNumber: text('telebirr_number').notNull().default('0911000000'),
  telebirrName: text('telebirr_name').notNull().default('Axum Games Treasury'),
  cbeEnabled: boolean('cbe_enabled').notNull().default(true),
  cbeBirrNumber: text('cbe_birr_number').notNull().default('1000000000000'),
  cbeBirrName: text('cbe_birr_name').notNull().default('Axum Games Treasury'),
  voucherEnabled: boolean('voucher_enabled').notNull().default(true),
  depositsEnabled: boolean('deposits_enabled').notNull().default(true),
  withdrawalsEnabled: boolean('withdrawals_enabled').notNull().default(true),
  realMoneyEnabled: boolean('real_money_enabled').notNull().default(false),
  requireScreenshot: boolean('require_screenshot').notNull().default(true),
  minDepositCents: bigint('min_deposit_cents', { mode: 'number' }).notNull().default(5000),
  maxDepositCents: bigint('max_deposit_cents', { mode: 'number' }).notNull().default(1000000),
  minWithdrawalCents: bigint('min_withdrawal_cents', { mode: 'number' }).notNull().default(10000),
  maxWithdrawalCents: bigint('max_withdrawal_cents', { mode: 'number' }).notNull().default(500000),
  paymentInstructions: text('payment_instructions')
    .notNull()
    .default(
      'Transfer the exact amount via Telebirr or CBE Birr to the listed treasury account, then submit your transaction reference and transfer screenshot for verification.'
    ),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedByAdminId: integer('updated_by_admin_id').references(() => adminUsers.id),
});

export const deposits = pgTable(
  'deposits',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    reference: text('reference').notNull().unique(),
    method: text('method').notNull(), // telebirr | cbe_birr | voucher
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    transactionRef: text('transaction_ref'),
    voucherCode: text('voucher_code'),
    senderPhone: text('sender_phone'),
    recipientSnapshot: text('recipient_snapshot'),
    screenshotData: text('screenshot_data'),
    status: text('status').notNull().default('pending'), // pending | approved | rejected
    adminId: integer('admin_id').references(() => adminUsers.id),
    adminNote: text('admin_note'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_deposits_status_created').on(t.status, t.createdAt),
    index('idx_deposits_user').on(t.userId),
  ]
);

export const withdrawals = pgTable(
  'withdrawals',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    reference: text('reference').notNull().unique(),
    method: text('method').notNull(), // telebirr | cbe_birr
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    accountNumber: text('account_number').notNull(),
    accountName: text('account_name').notNull(),
    status: text('status').notNull().default('pending'), // pending | approved | completed | rejected
    payoutReference: text('payout_reference'),
    adminId: integer('admin_id').references(() => adminUsers.id),
    adminNote: text('admin_note'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_withdrawals_status_created').on(t.status, t.createdAt),
    index('idx_withdrawals_user').on(t.userId),
  ]
);

export const vouchers = pgTable('vouchers', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
  usageLimit: integer('usage_limit'),
  timesUsed: integer('times_used').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdByAdminId: integer('created_by_admin_id').references(() => adminUsers.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const voucherClaims = pgTable(
  'voucher_claims',
  {
    id: serial('id').primaryKey(),
    voucherId: integer('voucher_id')
      .notNull()
      .references(() => vouchers.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    claimedAt: timestamp('claimed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uq_voucher_claim_user').on(t.voucherId, t.userId)]
);

export const gamesRegistry = pgTable('games_registry', {
  code: text('code').primaryKey(), // bingo | keno | ludo
  displayName: text('display_name').notNull(),
  description: text('description').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  maintenanceMode: boolean('maintenance_mode').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const announcements = pgTable('announcements', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  category: text('category').notNull().default('platform'), // platform | bingo | keno | ludo | promo
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const supportTickets = pgTable(
  'support_tickets',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    subject: text('subject').notNull(),
    message: text('message').notNull(),
    status: text('status').notNull().default('open'), // open | replied | closed
    adminReply: text('admin_reply'),
    repliedByAdminId: integer('replied_by_admin_id').references(() => adminUsers.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_support_user_created').on(t.userId, t.createdAt)]
);

export const adminAuditLogs = pgTable(
  'admin_audit_logs',
  {
    id: serial('id').primaryKey(),
    adminId: integer('admin_id')
      .notNull()
      .references(() => adminUsers.id),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    detailsJson: jsonb('details_json').$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_audit_logs_created').on(t.createdAt)]
);

// ============================================================================
// BINGO MODULE TABLES (Preserved 75-Ball Engine + 400 Cartelas)
// ============================================================================

export const bingoSettings = pgTable('bingo_settings', {
  id: integer('id').primaryKey().default(1),
  ticketPriceCents: bigint('ticket_price_cents', { mode: 'number' }).notNull().default(1000),
  houseFeePct: numeric('house_fee_pct', { precision: 5, scale: 2 }).notNull().default('20.00'),
  drawIntervalMs: integer('draw_interval_ms').notNull().default(4000),
  countdownSecs: integer('countdown_secs').notNull().default(45),
  minPlayers: integer('min_players').notNull().default(2),
  maxPlayers: integer('max_players').notNull().default(100),
  paused: boolean('paused').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const bingoGames = pgTable(
  'bingo_games',
  {
    id: serial('id').primaryKey(),
    status: text('status').notNull().default('waiting'), // waiting | starting | active | finished | cancelled
    ticketPriceCents: bigint('ticket_price_cents', { mode: 'number' }).notNull(),
    totalPotCents: bigint('total_pot_cents', { mode: 'number' }).notNull().default(0),
    houseFeePct: numeric('house_fee_pct', { precision: 5, scale: 2 }).notNull().default('20.00'),
    prizePoolCents: bigint('prize_pool_cents', { mode: 'number' }).notNull().default(0),
    houseEarningsCents: bigint('house_earnings_cents', { mode: 'number' }).notNull().default(0),
    drawnNumbersJson: jsonb('drawn_numbers_json').$type<number[]>().notNull().default([]),
    playerCount: integer('player_count').notNull().default(0),
    winnerUserId: integer('winner_user_id').references(() => users.id),
    winPattern: text('win_pattern'),
    startingAt: timestamp('starting_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_bingo_games_status').on(t.status)]
);

export const bingoTickets = pgTable(
  'bingo_tickets',
  {
    id: serial('id').primaryKey(),
    gameId: integer('game_id')
      .notNull()
      .references(() => bingoGames.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    cartelaNumber: integer('cartela_number').notNull(),
    cardJson: jsonb('card_json').$type<number[][]>().notNull(),
    markedNumbersJson: jsonb('marked_numbers_json').$type<number[]>().notNull().default([]),
    stakeCents: bigint('stake_cents', { mode: 'number' }).notNull(),
    isWinner: boolean('is_winner').notNull().default(false),
    prizeCents: bigint('prize_cents', { mode: 'number' }).notNull().default(0),
    settled: boolean('settled').notNull().default(false),
    purchasedAt: timestamp('purchased_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_bingo_game_cartela').on(t.gameId, t.cartelaNumber),
    index('idx_bingo_tickets_user').on(t.userId),
  ]
);

// ============================================================================
// KENO MODULE TABLES (Preserved 20/80 Engine + Configurable Payout Tiers)
// ============================================================================

export interface KenoPayoutTier {
  picks: number;
  hits: number;
  multiplier: number;
}

export const DEFAULT_KENO_PAYOUT_TIERS: KenoPayoutTier[] = [
  { picks: 1, hits: 1, multiplier: 3.5 },
  { picks: 2, hits: 2, multiplier: 12 },
  { picks: 2, hits: 1, multiplier: 1 },
  { picks: 3, hits: 3, multiplier: 45 },
  { picks: 3, hits: 2, multiplier: 2.5 },
  { picks: 4, hits: 4, multiplier: 140 },
  { picks: 4, hits: 3, multiplier: 5 },
  { picks: 4, hits: 2, multiplier: 1 },
  { picks: 5, hits: 5, multiplier: 500 },
  { picks: 5, hits: 4, multiplier: 18 },
  { picks: 5, hits: 3, multiplier: 3 },
  { picks: 6, hits: 6, multiplier: 1600 },
  { picks: 6, hits: 5, multiplier: 60 },
  { picks: 6, hits: 4, multiplier: 6 },
  { picks: 6, hits: 3, multiplier: 1 },
  { picks: 7, hits: 7, multiplier: 5000 },
  { picks: 7, hits: 6, multiplier: 180 },
  { picks: 7, hits: 5, multiplier: 25 },
  { picks: 7, hits: 4, multiplier: 3 },
  { picks: 7, hits: 3, multiplier: 1 },
  { picks: 8, hits: 8, multiplier: 15000 },
  { picks: 8, hits: 7, multiplier: 500 },
  { picks: 8, hits: 6, multiplier: 60 },
  { picks: 8, hits: 5, multiplier: 12 },
  { picks: 8, hits: 4, multiplier: 2 },
  { picks: 9, hits: 9, multiplier: 35000 },
  { picks: 9, hits: 8, multiplier: 1200 },
  { picks: 9, hits: 7, multiplier: 120 },
  { picks: 9, hits: 6, multiplier: 30 },
  { picks: 9, hits: 5, multiplier: 5 },
  { picks: 9, hits: 4, multiplier: 1 },
  { picks: 10, hits: 10, multiplier: 100000 },
  { picks: 10, hits: 9, multiplier: 4000 },
  { picks: 10, hits: 8, multiplier: 500 },
  { picks: 10, hits: 7, multiplier: 80 },
  { picks: 10, hits: 6, multiplier: 20 },
  { picks: 10, hits: 5, multiplier: 4 },
  { picks: 10, hits: 0, multiplier: 2 },
];

export const kenoSettings = pgTable('keno_settings', {
  id: integer('id').primaryKey().default(1),
  minStakeCents: bigint('min_stake_cents', { mode: 'number' }).notNull().default(500),
  maxStakeCents: bigint('max_stake_cents', { mode: 'number' }).notNull().default(100000),
  roundDurationSeconds: integer('round_duration_seconds').notNull().default(45),
  drawSpeedMs: integer('draw_speed_ms').notNull().default(700),
  houseEdgePercent: numeric('house_edge_percent', { precision: 5, scale: 2 }).notNull().default('10.00'),
  maintenanceMode: boolean('maintenance_mode').notNull().default(false),
  payoutTiersJson: jsonb('payout_tiers_json')
    .$type<KenoPayoutTier[]>()
    .notNull()
    .default(DEFAULT_KENO_PAYOUT_TIERS),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const kenoRounds = pgTable(
  'keno_rounds',
  {
    id: serial('id').primaryKey(),
    roundCode: text('round_code').notNull().unique(),
    roundNumber: bigint('round_number', { mode: 'number' }).notNull(),
    status: text('status').notNull().default('WAITING'), // WAITING | DRAWING | RESULT
    startTime: timestamp('start_time', { withTimezone: true }).notNull().defaultNow(),
    endTime: timestamp('end_time', { withTimezone: true }).notNull(),
    drawnNumbersJson: jsonb('drawn_numbers_json').$type<number[]>().notNull().default([]),
    totalStakesCents: bigint('total_stakes_cents', { mode: 'number' }).notNull().default(0),
    totalPayoutsCents: bigint('total_payouts_cents', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_keno_rounds_status').on(t.status)]
);

export const kenoTickets = pgTable(
  'keno_tickets',
  {
    id: serial('id').primaryKey(),
    ticketCode: text('ticket_code').notNull().unique(),
    roundId: integer('round_id')
      .notNull()
      .references(() => kenoRounds.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    selectedNumbersJson: jsonb('selected_numbers_json').$type<number[]>().notNull(),
    stakeCents: bigint('stake_cents', { mode: 'number' }).notNull(),
    status: text('status').notNull().default('PENDING'), // PENDING | WON | LOST
    winAmountCents: bigint('win_amount_cents', { mode: 'number' }).notNull().default(0),
    matchedCount: integer('matched_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_keno_tickets_round').on(t.roundId),
    index('idx_keno_tickets_user').on(t.userId),
  ]
);

// ============================================================================
// LUDO MODULE TABLES (Preserved Rooms + Matchmaking + Authoritative Engine)
// ============================================================================

export const ludoSettings = pgTable('ludo_settings', {
  id: integer('id').primaryKey().default(1),
  entryTiersJson: jsonb('entry_tiers_json')
    .$type<number[]>()
    .notNull()
    .default([1000, 2500, 5000, 10000, 25000]),
  twoPlayerEnabled: boolean('two_player_enabled').notNull().default(true),
  fourPlayerEnabled: boolean('four_player_enabled').notNull().default(true),
  commissionPercent: integer('commission_percent').notNull().default(10),
  winnerPayoutMode: text('winner_payout_mode').notNull().default('winner_takes_all'),
  minEntryCents: bigint('min_entry_cents', { mode: 'number' }).notNull().default(500),
  maxEntryCents: bigint('max_entry_cents', { mode: 'number' }).notNull().default(50000),
  turnTimeoutSeconds: integer('turn_timeout_seconds').notNull().default(30),
  reconnectGraceSeconds: integer('reconnect_grace_seconds').notNull().default(60),
  matchmakingTimeoutSeconds: integer('matchmaking_timeout_seconds').notNull().default(90),
  maxConcurrentPlayers: integer('max_concurrent_players').notNull().default(500),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedByAdminId: integer('updated_by_admin_id').references(() => adminUsers.id),
});

export const ludoRooms = pgTable(
  'ludo_rooms',
  {
    id: serial('id').primaryKey(),
    roomCode: text('room_code').notNull().unique(),
    ownerUserId: integer('owner_user_id')
      .notNull()
      .references(() => users.id),
    mode: text('mode').notNull().default('private'),
    maxPlayers: integer('max_players').notNull().default(2),
    entryFeeCents: bigint('entry_fee_cents', { mode: 'number' }).notNull(),
    status: text('status').notNull().default('waiting'), // waiting | started | closed
    settingsJson: jsonb('settings_json')
      .$type<{ turnTimeoutSeconds?: number }>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_ludo_rooms_status').on(t.status)]
);

export const ludoRoomMembers = pgTable(
  'ludo_room_members',
  {
    id: serial('id').primaryKey(),
    roomId: integer('room_id')
      .notNull()
      .references(() => ludoRooms.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seatIndex: integer('seat_index').notNull(),
    isReady: boolean('is_ready').notNull().default(false),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_ludo_room_user').on(t.roomId, t.userId),
    uniqueIndex('uq_ludo_room_seat').on(t.roomId, t.seatIndex),
  ]
);

export const ludoMatchmakingQueue = pgTable(
  'ludo_matchmaking_queue',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    maxPlayers: integer('max_players').notNull(),
    entryFeeCents: bigint('entry_fee_cents', { mode: 'number' }).notNull(),
    status: text('status').notNull().default('searching'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_ludo_mm_bucket').on(t.status, t.maxPlayers, t.entryFeeCents)]
);

export const ludoMatches = pgTable(
  'ludo_matches',
  {
    id: serial('id').primaryKey(),
    matchCode: text('match_code').notNull().unique(),
    roomId: integer('room_id').references(() => ludoRooms.id),
    mode: text('mode').notNull(), // quick | private
    maxPlayers: integer('max_players').notNull(),
    entryFeeCents: bigint('entry_fee_cents', { mode: 'number' }).notNull(),
    prizePoolCents: bigint('prize_pool_cents', { mode: 'number' }).notNull(),
    commissionCents: bigint('commission_cents', { mode: 'number' }).notNull(),
    status: text('status').notNull().default('active'), // active | completed | cancelled
    currentTurnUserId: integer('current_turn_user_id').references(() => users.id),
    winnerUserId: integer('winner_user_id').references(() => users.id),
    turnDeadlineAt: timestamp('turn_deadline_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_ludo_matches_status').on(t.status),
    index('idx_ludo_matches_created').on(t.createdAt),
  ]
);

export const ludoMatchPlayers = pgTable(
  'ludo_match_players',
  {
    id: serial('id').primaryKey(),
    matchId: integer('match_id')
      .notNull()
      .references(() => ludoMatches.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    seatIndex: integer('seat_index').notNull(),
    color: text('color').notNull(),
    entryLockedCents: bigint('entry_locked_cents', { mode: 'number' }).notNull().default(0),
    entrySettled: boolean('entry_settled').notNull().default(false),
    isConnected: boolean('is_connected').notNull().default(true),
    disconnectedAt: timestamp('disconnected_at', { withTimezone: true }),
    consecutiveTimeouts: integer('consecutive_timeouts').notNull().default(0),
    finishedRank: integer('finished_rank'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_ludo_mp_match_user').on(t.matchId, t.userId),
    uniqueIndex('uq_ludo_mp_match_seat').on(t.matchId, t.seatIndex),
    index('idx_ludo_mp_user').on(t.userId),
  ]
);

export const ludoGameStates = pgTable('ludo_game_states', {
  matchId: integer('match_id')
    .primaryKey()
    .references(() => ludoMatches.id, { onDelete: 'cascade' }),
  stateJson: jsonb('state_json').$type<Record<string, unknown>>().notNull(),
  turnNumber: integer('turn_number').notNull().default(1),
  phase: text('phase').notNull().default('waiting_roll'),
  lastDice: integer('last_dice'),
  consecutiveSixes: integer('consecutive_sixes').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const ludoGameEvents = pgTable(
  'ludo_game_events',
  {
    id: serial('id').primaryKey(),
    matchId: integer('match_id')
      .notNull()
      .references(() => ludoMatches.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    userId: integer('user_id').references(() => users.id),
    eventType: text('event_type').notNull(),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_ludo_events_match_seq').on(t.matchId, t.seq)]
);

export const ludoMatchResults = pgTable('ludo_match_results', {
  id: serial('id').primaryKey(),
  matchId: integer('match_id')
    .notNull()
    .unique()
    .references(() => ludoMatches.id, { onDelete: 'cascade' }),
  winnerUserId: integer('winner_user_id').references(() => users.id),
  prizePoolCents: bigint('prize_pool_cents', { mode: 'number' }).notNull(),
  commissionCents: bigint('commission_cents', { mode: 'number' }).notNull(),
  payoutCents: bigint('payout_cents', { mode: 'number' }).notNull(),
  settlementStatus: text('settlement_status').notNull().default('paid'),
  finalizedBy: text('finalized_by').notNull().default('engine'),
  finalizedAt: timestamp('finalized_at', { withTimezone: true }).notNull().defaultNow(),
  notes: text('notes'),
});
