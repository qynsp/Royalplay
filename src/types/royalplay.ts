import type { LudoGameState } from '../shared/ludo';

export type MiniAppTab =
  | 'home'
  | 'bingo'
  | 'keno'
  | 'ludo'
  | 'wallet'
  | 'history'
  | 'profile'
  | 'support';

export interface PlayerUser {
  id: number;
  telegramId: string;
  username: string | null;
  firstName: string;
  lastName: string | null;
  photoUrl: string | null;
  status: string;
  referralCode: string;
  totalGamesPlayed: number;
  totalGamesWon: number;
  totalWageredCents: number;
  totalWonCents: number;
  lastActiveAt: string;
  createdAt: string;
}

export interface WalletData {
  id: number;
  userId: number;
  availableCents: number;
  reservedCents: number;
  currency: string;
  totalDepositedCents: number;
  totalWithdrawnCents: number;
  totalWageredCents: number;
  totalWonCents: number;
}

export interface PaymentSettingsData {
  id: number;
  telebirrEnabled: boolean;
  telebirrNumber: string;
  telebirrName: string;
  cbeEnabled: boolean;
  cbeBirrNumber: string;
  cbeBirrName: string;
  voucherEnabled: boolean;
  depositsEnabled: boolean;
  withdrawalsEnabled: boolean;
  realMoneyEnabled: boolean;
  requireScreenshot: boolean;
  minDepositCents: number;
  maxDepositCents: number;
  minWithdrawalCents: number;
  maxWithdrawalCents: number;
  paymentInstructions: string;
}

export interface GameRegistryItem {
  code: 'bingo' | 'keno' | 'ludo';
  displayName: string;
  description: string;
  enabled: boolean;
  maintenanceMode: boolean;
}

export interface AnnouncementItem {
  id: number;
  title: string;
  message: string;
  category: string;
  active: boolean;
  createdAt: string;
}

export interface LeaderboardEntry {
  id: number;
  firstName: string;
  username: string | null;
  totalGamesWon: number;
  totalWonCents: number;
}

export interface WalletTransactionItem {
  id: number;
  userId: number;
  gameCode: 'platform' | 'bingo' | 'keno' | 'ludo';
  reference: string;
  type: string;
  amountCents: number;
  balanceType: 'available' | 'reserved';
  direction: 'credit' | 'debit';
  availableAfterCents: number;
  reservedAfterCents: number;
  description: string;
  createdAt: string;
  username?: string | null;
  firstName?: string;
  telegramId?: string;
}

export interface DepositRecord {
  id: number;
  userId: number;
  reference: string;
  method: string;
  amountCents: number;
  transactionRef: string | null;
  voucherCode: string | null;
  senderPhone: string | null;
  recipientSnapshot: string | null;
  screenshotData: string | null;
  status: 'pending' | 'approved' | 'rejected';
  adminNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  username?: string | null;
  firstName?: string;
  telegramId?: string;
}

export interface WithdrawalRecord {
  id: number;
  userId: number;
  reference: string;
  method: string;
  amountCents: number;
  accountNumber: string;
  accountName: string;
  status: 'pending' | 'approved' | 'completed' | 'rejected';
  payoutReference: string | null;
  adminNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  username?: string | null;
  firstName?: string;
  telegramId?: string;
}

export interface SupportTicketItem {
  id: number;
  userId: number;
  subject: string;
  message: string;
  status: 'open' | 'replied' | 'closed';
  adminReply: string | null;
  createdAt: string;
  updatedAt?: string;
  username?: string | null;
  firstName?: string;
  telegramId?: string;
}

export interface BingoGameData {
  id: number;
  status: 'waiting' | 'starting' | 'active' | 'finished' | 'cancelled';
  ticketPriceCents: number;
  totalPotCents: number;
  houseFeePct: number;
  prizePoolCents: number;
  houseEarningsCents: number;
  drawnNumbers: number[];
  playerCount: number;
  winnerUserId: number | null;
  winnerUsername: string | null;
  winPattern: string | null;
  startingAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
}

export interface BingoTicketData {
  id: number;
  gameId: number;
  userId: number;
  cartelaNumber: number;
  cardJson: number[][];
  stakeCents: number;
  isWinner: boolean;
  prizeCents: number;
  settled: boolean;
  purchasedAt: string;
}

export interface BingoSettingsData {
  id: number;
  ticketPriceCents: number;
  houseFeePct: string;
  drawIntervalMs: number;
  countdownSecs: number;
  minPlayers: number;
  maxPlayers: number;
  paused: boolean;
}

export interface KenoPayoutTier {
  picks: number;
  hits: number;
  multiplier: number;
}

export interface KenoRoundData {
  id: number;
  roundCode: string;
  roundNumber: number;
  status: 'WAITING' | 'DRAWING' | 'RESULT';
  startTime: string;
  endTime: string;
  drawnNumbersJson: number[];
  totalStakesCents: number;
  totalPayoutsCents: number;
  createdAt: string;
}

export interface KenoTicketData {
  id: number;
  ticketCode: string;
  roundId: number;
  userId: number;
  selectedNumbersJson: number[];
  stakeCents: number;
  status: 'PENDING' | 'WON' | 'LOST';
  winAmountCents: number;
  matchedCount: number;
  createdAt: string;
}

export interface KenoSettingsData {
  id: number;
  minStakeCents: number;
  maxStakeCents: number;
  roundDurationSeconds: number;
  drawSpeedMs: number;
  houseEdgePercent: string;
  maintenanceMode: boolean;
  payoutTiersJson: KenoPayoutTier[];
}

export interface LudoSettingsData {
  id: number;
  entryTiersJson: number[];
  twoPlayerEnabled: boolean;
  fourPlayerEnabled: boolean;
  commissionPercent: number;
  minEntryCents: number;
  maxEntryCents: number;
  turnTimeoutSeconds: number;
  reconnectGraceSeconds: number;
  matchmakingTimeoutSeconds: number;
}

export interface LudoRoomDetails {
  id: number;
  roomCode: string;
  ownerUserId: number;
  mode: string;
  maxPlayers: 2 | 4;
  entryFeeCents: number;
  status: string;
  members: Array<{
    userId: number;
    seatIndex: number;
    isReady: boolean;
    firstName: string;
    username: string | null;
    photoUrl: string | null;
  }>;
}

export type ActiveLudoState = LudoGameState;
