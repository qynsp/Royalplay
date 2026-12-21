import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Check,
  Coins,
  Eye,
  FileText,
  Gamepad2,
  Image as ImageIcon,
  KeyRound,
  LifeBuoy,
  LogOut,
  Play,
  RefreshCw,
  Settings,
  Shield,
  Trophy,
  Unlock,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  apiRequest,
  formatEtb,
  formatShortDate,
  getAdminToken,
  setAdminToken,
} from '../../lib/api';
import type {
  AnnouncementItem,
  BingoGameData,
  BingoSettingsData,
  DepositRecord,
  GameRegistryItem,
  KenoPayoutTier,
  KenoRoundData,
  KenoSettingsData,
  LudoSettingsData,
  PaymentSettingsData,
  PlayerUser,
  SupportTicketItem,
  WalletData,
  WalletTransactionItem,
  WithdrawalRecord,
} from '../../types/royalplay';

interface AdminDashboardProps {
  onBackToApp: () => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type AdminSection =
  | 'overview'
  | 'finance'
  | 'ledger'
  | 'bingo'
  | 'keno'
  | 'ludo'
  | 'players'
  | 'operators'
  | 'support'
  | 'audit';

interface OverviewResponse {
  totalUsers: number;
  activePlayers24h: number;
  totalAvailableCents: number;
  totalReservedCents: number;
  totalDepositsCents: number;
  approvedDepositCount: number;
  pendingDeposits: number;
  pendingWithdrawals: number;
  bingo: { finishedRounds: number; houseEarningsCents: number };
  keno: { totalRounds: number; totalStakesCents: number; totalPayoutsCents: number };
  ludo: { completedMatches: number; commissionCents: number };
  paymentSettings: PaymentSettingsData;
  gamesRegistry: GameRegistryItem[];
}

interface AdminKenoTicketRow {
  id: number;
  ticketCode: string;
  roundId: number;
  userId: number;
  username: string | null;
  firstName: string;
  selectedNumbersJson: number[];
  stakeCents: number;
  status: string;
  winAmountCents: number;
  matchedCount: number;
  createdAt: string;
}

interface AdminLudoMatchRow {
  id: number;
  matchCode: string;
  mode: string;
  maxPlayers: number;
  entryFeeCents: number;
  prizePoolCents: number;
  status: string;
  winnerUserId: number | null;
  players: Array<{
    matchId: number;
    userId: number;
    seatIndex: number;
    color: string;
    firstName: string;
    username: string | null;
  }>;
}

interface AdminLudoWaitingRoom {
  id: number;
  roomCode: string;
  mode: string;
  maxPlayers: number;
  entryFeeCents: number;
  status: string;
  createdAt: string;
}

interface AdminPlayerDetailsResponse {
  player: PlayerUser;
  wallet: WalletData;
  ledger: WalletTransactionItem[];
  deposits: DepositRecord[];
  withdrawals: WithdrawalRecord[];
}

interface AdminOperatorRow {
  id: number;
  username: string;
  role: string;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
  passwordManagedByEnv?: boolean;
}

export function AdminDashboard({ onBackToApp, onNotify }: AdminDashboardProps) {
  const [adminUser, setAdminUser] = useState<{
    id: number;
    username: string;
    role: string;
    passwordManagedByEnv?: boolean;
  } | null>(null);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [submittingAuth, setSubmittingAuth] = useState(false);

  const [section, setSection] = useState<AdminSection>('overview');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [deposits, setDeposits] = useState<DepositRecord[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRecord[]>([]);
  const [vouchers, setVouchers] = useState<
    Array<{ id: number; code: string; amountCents: number; usageLimit: number | null; timesUsed: number; active: boolean }>
  >([]);
  const [paySettings, setPaySettings] = useState<PaymentSettingsData | null>(null);
  const [ledger, setLedger] = useState<WalletTransactionItem[]>([]);
  const [ledgerGame, setLedgerGame] = useState('all');

  const [bingoMonitor, setBingoMonitor] = useState<{
    settings: BingoSettingsData;
    current: BingoGameData;
    currentTickets: Array<{
      id: number;
      userId: number;
      username: string | null;
      firstName: string;
      cartelaNumber: number;
      isWinner?: boolean;
      prizeCents?: number;
    }>;
    recentGames: Array<{
      id: number;
      status: string;
      prizePoolCents: number;
      totalPotCents: number;
      playerCount: number;
      winPattern: string | null;
      winnerUsername: string | null;
    }>;
  } | null>(null);

  const [kenoMonitor, setKenoMonitor] = useState<{
    settings: KenoSettingsData;
    snapshot: { round: KenoRoundData | null; remainingSeconds: number; drawnSoFar: number[] };
    currentTickets: AdminKenoTicketRow[];
    recentRounds: KenoRoundData[];
  } | null>(null);

  const [ludoMonitor, setLudoMonitor] = useState<{
    settings: LudoSettingsData;
    recentMatches: AdminLudoMatchRow[];
    waitingRooms: AdminLudoWaitingRoom[];
  } | null>(null);

  const [players, setPlayers] = useState<
    Array<{
      id: number;
      telegramId: string;
      username: string | null;
      firstName: string;
      status: string;
      totalGamesPlayed: number;
      totalGamesWon: number;
      availableCents: number | null;
      reservedCents: number | null;
    }>
  >([]);
  const [operators, setOperators] = useState<AdminOperatorRow[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicketItem[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<
    Array<{
      id: number;
      adminUsername: string;
      action: string;
      targetType: string;
      targetId: string;
      detailsJson: Record<string, unknown>;
      createdAt: string;
    }>
  >([]);

  // Helper states
  const [previewScreenshot, setPreviewScreenshot] = useState<string | null>(null);
  const [newVoucherCode, setNewVoucherCode] = useState('');
  const [newVoucherEtb, setNewVoucherEtb] = useState('100');
  const [newVoucherLimit, setNewVoucherLimit] = useState('10');
  const [payoutTiersDraft, setPayoutTiersDraft] = useState<string>('');
  const [bingoBallDraft, setBingoBallDraft] = useState<string>('');
  const [kenoForcedNumsDraft, setKenoForcedNumsDraft] = useState<string>('');
  const [ludoTiersDraft, setLudoTiersDraft] = useState<string>('');
  const [playerSearch, setPlayerSearch] = useState<string>('');
  const [inspectedPlayer, setInspectedPlayer] = useState<AdminPlayerDetailsResponse | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<{ id: number; name: string } | null>(null);
  const [adjustDir, setAdjustDir] = useState<'credit' | 'debit'>('credit');
  const [adjustAmount, setAdjustAmount] = useState('50');
  const [adjustReason, setAdjustReason] = useState('');
  const [newOpUsername, setNewOpUsername] = useState('');
  const [newOpPassword, setNewOpPassword] = useState('');
  const [newOpRole, setNewOpRole] = useState<'admin' | 'finance' | 'moderator' | 'super_admin'>('admin');
  const [replyText, setReplyText] = useState<Record<number, string>>({});
  const [annTitle, setAnnTitle] = useState('');
  const [annMsg, setAnnMsg] = useState('');
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPasswordDraft, setCurrentPasswordDraft] = useState('');
  const [newPasswordDraft, setNewPasswordDraft] = useState('');
  const [confirmPasswordDraft, setConfirmPasswordDraft] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [resetOpTarget, setResetOpTarget] = useState<{ id: number; username: string } | null>(null);
  const [resetOpPassword, setResetOpPassword] = useState('');

  useEffect(() => {
    const checkAuth = async () => {
      try {
        if (getAdminToken()) {
          const me = await apiRequest<{
            admin: { id: number; username: string; role: string; passwordManagedByEnv?: boolean };
          }>('/api/admin/me', { authMode: 'admin' });
          setAdminUser(me.admin);
        } else {
          const status = await apiRequest<{ needsBootstrap: boolean }>('/api/admin/auth/status', {
            authMode: 'none',
          });
          setNeedsBootstrap(status.needsBootstrap);
        }
      } catch {
        setAdminToken(null);
      } finally {
        setAuthLoading(false);
      }
    };
    checkAuth();
  }, []);

  const loadSectionData = useCallback(async () => {
    if (!adminUser) return;
    try {
      if (section === 'overview') {
        const res = await apiRequest<OverviewResponse>('/api/admin/overview', { authMode: 'admin' });
        setOverview(res);
      } else if (section === 'finance') {
        const [d, w, v, ps] = await Promise.all([
          apiRequest<{ deposits: DepositRecord[] }>('/api/admin/deposits', { authMode: 'admin' }),
          apiRequest<{ withdrawals: WithdrawalRecord[] }>('/api/admin/withdrawals', { authMode: 'admin' }),
          apiRequest<{ vouchers: typeof vouchers }>('/api/admin/vouchers', { authMode: 'admin' }),
          apiRequest<{ settings: PaymentSettingsData }>('/api/admin/settings/payment', { authMode: 'admin' }),
        ]);
        setDeposits(d.deposits);
        setWithdrawals(w.withdrawals);
        setVouchers(v.vouchers);
        setPaySettings(ps.settings);
      } else if (section === 'ledger') {
        const res = await apiRequest<{ transactions: WalletTransactionItem[] }>(
          `/api/admin/ledger?game=${ledgerGame}`,
          { authMode: 'admin' }
        );
        setLedger(res.transactions);
      } else if (section === 'bingo') {
        const res = await apiRequest<NonNullable<typeof bingoMonitor>>('/api/admin/bingo/monitor', {
          authMode: 'admin',
        });
        setBingoMonitor(res);
      } else if (section === 'keno') {
        const res = await apiRequest<NonNullable<typeof kenoMonitor>>('/api/admin/keno/monitor', {
          authMode: 'admin',
        });
        setKenoMonitor(res);
        setPayoutTiersDraft(JSON.stringify(res.settings.payoutTiersJson, null, 2));
      } else if (section === 'ludo') {
        const res = await apiRequest<NonNullable<typeof ludoMonitor>>('/api/admin/ludo/monitor', {
          authMode: 'admin',
        });
        setLudoMonitor(res);
        setLudoTiersDraft(
          (res.settings.entryTiersJson || []).map((cents) => String(Math.round(cents / 100))).join(', ')
        );
      } else if (section === 'players') {
        const res = await apiRequest<{ players: typeof players }>('/api/admin/players', {
          authMode: 'admin',
        });
        setPlayers(res.players);
      } else if (section === 'operators') {
        const res = await apiRequest<{ operators: AdminOperatorRow[] }>('/api/admin/operators', {
          authMode: 'admin',
        });
        setOperators(res.operators);
      } else if (section === 'support') {
        const [t, a] = await Promise.all([
          apiRequest<{ tickets: SupportTicketItem[] }>('/api/admin/support', { authMode: 'admin' }),
          apiRequest<{ announcements: AnnouncementItem[] }>('/api/admin/announcements', { authMode: 'admin' }),
        ]);
        setSupportTickets(t.tickets);
        setAnnouncements(a.announcements);
      } else if (section === 'audit') {
        const res = await apiRequest<{ logs: typeof auditLogs }>('/api/admin/audit-logs', {
          authMode: 'admin',
        });
        setAuditLogs(res.logs);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Admin fetch error', 'error');
    }
  }, [adminUser, ledgerGame, onNotify, section]);

  useEffect(() => {
    loadSectionData();
  }, [loadSectionData]);

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingAuth(true);
    try {
      const endpoint = needsBootstrap ? '/api/admin/auth/bootstrap' : '/api/admin/auth/login';
      const res = await apiRequest<{
        token: string;
        admin: { id: number; username: string; role: string; passwordManagedByEnv?: boolean };
      }>(endpoint, {
        method: 'POST',
        authMode: 'none',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      setAdminToken(res.token);
      setAdminUser(res.admin);
      setNeedsBootstrap(false);
      setPassword('');
      onNotify(`Signed in as ${res.admin.username}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Authentication failed', 'error');
    } finally {
      setSubmittingAuth(false);
    }
  };

  if (authLoading) {
    return (
      <div className="mx-auto max-w-md py-16 text-center text-sm text-slate-400">
        Verifying Axum Games Admin Console...
      </div>
    );
  }

  if (!adminUser) {
    return (
      <div className="mx-auto max-w-md py-8">
        <button
          type="button"
          onClick={onBackToApp}
          className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Axum Games Mini App
        </button>

        <div className="rounded-2xl border border-white/10 bg-[#121826] p-6">
          <div className="flex items-center gap-2.5">
            <Shield className="h-6 w-6 text-amber-400" />
            <div>
              <h2 className="text-lg font-bold text-white">
                {needsBootstrap ? 'Claim Super Admin Account' : 'Axum Games Admin Sign In'}
              </h2>
              <p className="text-xs text-slate-400">
                {needsBootstrap
                  ? 'First-run setup: create your initial super_admin credentials.'
                  : 'Authorized treasury and operations staff only.'}
              </p>
            </div>
          </div>

          <form onSubmit={handleAdminSubmit} className="mt-5 space-y-3.5">
            <div>
              <label className="text-xs font-medium text-slate-400">Username</label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 text-sm text-white focus:border-amber-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-400">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 text-sm text-white focus:border-amber-400 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={submittingAuth}
              className="min-h-[46px] w-full rounded-xl bg-amber-400 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
            >
              {submittingAuth
                ? 'Authenticating...'
                : needsBootstrap
                ? 'Create Super Admin'
                : 'Sign In to Console'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: AdminSection; label: string; icon: typeof Activity }> = [
    { id: 'overview', label: 'Overview', icon: Activity },
    { id: 'finance', label: 'Finance', icon: Coins },
    { id: 'ledger', label: 'Ledger', icon: FileText },
    { id: 'bingo', label: 'Bingo', icon: Gamepad2 },
    { id: 'keno', label: 'Keno', icon: Gamepad2 },
    { id: 'ludo', label: 'Ludo', icon: Gamepad2 },
    { id: 'players', label: 'Players', icon: Users },
    ...(adminUser.role === 'super_admin'
      ? [{ id: 'operators' as AdminSection, label: 'Operators', icon: Shield }]
      : []),
    { id: 'support', label: 'Support', icon: LifeBuoy },
    { id: 'audit', label: 'Audit Logs', icon: Settings },
  ];

  return (
    <div className="space-y-4">
      {/* Admin Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#121826] px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackToApp}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Mini App
          </button>
          <div>
            <h1 className="text-base font-bold text-white">Axum Games Admin Operations</h1>
            <p className="text-[11px] text-amber-300">
              {adminUser.username} · {adminUser.role}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setCurrentPasswordDraft('');
              setNewPasswordDraft('');
              setConfirmPasswordDraft('');
              setShowChangePassword(true);
            }}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 text-xs font-semibold text-amber-200 hover:bg-amber-400/20"
          >
            <KeyRound className="h-3.5 w-3.5" />
            Password
          </button>
          <button
            type="button"
            onClick={loadSectionData}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-xs text-slate-200 hover:bg-white/10"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              setAdminToken(null);
              setAdminUser(null);
            }}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-semibold text-rose-300"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {/* Horizontal Scrollable Section Tabs */}
      <div className="flex gap-1.5 overflow-x-auto rounded-2xl border border-white/10 bg-[#121826] p-1.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition ${
                active ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:bg-white/5'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* 1. OVERVIEW */}
      {section === 'overview' && overview && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Total Users', val: String(overview.totalUsers), sub: `${overview.activePlayers24h} active (24h)` },
              {
                label: 'Total Deposits',
                val: `${formatEtb(overview.totalDepositsCents)} ETB`,
                sub: `${overview.pendingDeposits} pending review`,
              },
              {
                label: 'Wallet Liquidity',
                val: `${formatEtb(overview.totalAvailableCents)} ETB`,
                sub: `Reserved: ${formatEtb(overview.totalReservedCents)} ETB`,
              },
              {
                label: 'Pending Withdrawals',
                val: String(overview.pendingWithdrawals),
                sub: overview.paymentSettings.realMoneyEnabled ? 'Live Payouts' : 'Compliance Hold',
              },
            ].map((kpi) => (
              <div key={kpi.label} className="rounded-2xl border border-white/10 bg-[#121826] p-4">
                <p className="text-xs text-slate-400">{kpi.label}</p>
                <p className="mt-1 font-mono-num text-xl font-extrabold text-white">{kpi.val}</p>
                <p className="mt-1 text-[11px] text-amber-300">{kpi.sub}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
              <p className="text-xs text-slate-400">Bingo House Fees</p>
              <p className="mt-1 font-mono-num text-lg font-bold text-emerald-400">
                {formatEtb(overview.bingo.houseEarningsCents)} ETB
              </p>
              <p className="mt-0.5 text-xs text-slate-400">{overview.bingo.finishedRounds} finished rounds</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
              <p className="text-xs text-slate-400">Keno Stakes vs Payouts</p>
              <p className="mt-1 font-mono-num text-lg font-bold text-emerald-400">
                {formatEtb(overview.keno.totalStakesCents - overview.keno.totalPayoutsCents)} ETB net
              </p>
              <p className="mt-0.5 text-xs text-slate-400">{overview.keno.totalRounds} rounds</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
              <p className="text-xs text-slate-400">Ludo Commissions</p>
              <p className="mt-1 font-mono-num text-lg font-bold text-emerald-400">
                {formatEtb(overview.ludo.commissionCents)} ETB
              </p>
              <p className="mt-0.5 text-xs text-slate-400">{overview.ludo.completedMatches} completed matches</p>
            </div>
          </div>

          {/* Games Registry Toggles */}
          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <h3 className="text-sm font-bold text-white">Game Modules Registry</h3>
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              {overview.gamesRegistry.map((g) => (
                <div
                  key={g.code}
                  className="rounded-xl border border-white/8 bg-[#171e2e] p-3.5 text-xs"
                >
                  <p className="text-sm font-bold text-white">{g.displayName}</p>
                  <p className="mt-1 text-slate-400">{g.description}</p>
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/admin/games-registry/${g.code}`, {
                          method: 'PUT',
                          authMode: 'admin',
                          body: JSON.stringify({ enabled: !g.enabled }),
                        });
                        loadSectionData();
                      }}
                      className={`min-h-[34px] flex-1 rounded-lg font-bold ${
                        g.enabled ? 'bg-emerald-500 text-slate-950' : 'bg-white/10 text-slate-300'
                      }`}
                    >
                      {g.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/admin/games-registry/${g.code}`, {
                          method: 'PUT',
                          authMode: 'admin',
                          body: JSON.stringify({ maintenanceMode: !g.maintenanceMode }),
                        });
                        loadSectionData();
                      }}
                      className={`min-h-[34px] flex-1 rounded-lg font-bold ${
                        g.maintenanceMode
                          ? 'bg-amber-400 text-slate-950'
                          : 'border border-white/10 bg-white/5 text-slate-300'
                      }`}
                    >
                      {g.maintenanceMode ? 'Maint: ON' : 'Maint: OFF'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 2. FINANCE & PAYMENTS */}
      {section === 'finance' && (
        <div className="space-y-4">
          {/* Payment Configuration */}
          {paySettings && (
            <div className="rounded-2xl border border-white/10 bg-[#121826] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-white">Central Payment Configuration</h3>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-amber-300">
                  <input
                    type="checkbox"
                    checked={paySettings.realMoneyEnabled}
                    onChange={(e) =>
                      setPaySettings({ ...paySettings, realMoneyEnabled: e.target.checked })
                    }
                  />
                  Real-Money Settlement Enabled
                </label>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-xs text-slate-400">Telebirr Number</label>
                  <input
                    type="text"
                    value={paySettings.telebirrNumber}
                    onChange={(e) => setPaySettings({ ...paySettings, telebirrNumber: e.target.value })}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Telebirr Recipient Name</label>
                  <input
                    type="text"
                    value={paySettings.telebirrName}
                    onChange={(e) => setPaySettings({ ...paySettings, telebirrName: e.target.value })}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">CBE Birr Account Number</label>
                  <input
                    type="text"
                    value={paySettings.cbeBirrNumber}
                    onChange={(e) => setPaySettings({ ...paySettings, cbeBirrNumber: e.target.value })}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">CBE Birr Recipient Name</label>
                  <input
                    type="text"
                    value={paySettings.cbeBirrName}
                    onChange={(e) => setPaySettings({ ...paySettings, cbeBirrName: e.target.value })}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 text-xs text-white"
                  />
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-300">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={paySettings.telebirrEnabled}
                    onChange={(e) =>
                      setPaySettings({ ...paySettings, telebirrEnabled: e.target.checked })
                    }
                  />
                  Telebirr Active
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={paySettings.cbeEnabled}
                    onChange={(e) => setPaySettings({ ...paySettings, cbeEnabled: e.target.checked })}
                  />
                  CBE Birr Active
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={paySettings.voucherEnabled}
                    onChange={(e) =>
                      setPaySettings({ ...paySettings, voucherEnabled: e.target.checked })
                    }
                  />
                  Vouchers Enabled
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={paySettings.requireScreenshot}
                    onChange={(e) =>
                      setPaySettings({ ...paySettings, requireScreenshot: e.target.checked })
                    }
                  />
                  Require Screenshot
                </label>
              </div>

              <button
                type="button"
                onClick={async () => {
                  await apiRequest('/api/admin/settings/payment', {
                    method: 'PUT',
                    authMode: 'admin',
                    body: JSON.stringify({
                      telebirrEnabled: paySettings.telebirrEnabled,
                      telebirrNumber: paySettings.telebirrNumber,
                      telebirrName: paySettings.telebirrName,
                      cbeEnabled: paySettings.cbeEnabled,
                      cbeBirrNumber: paySettings.cbeBirrNumber,
                      cbeBirrName: paySettings.cbeBirrName,
                      voucherEnabled: paySettings.voucherEnabled,
                      realMoneyEnabled: paySettings.realMoneyEnabled,
                      requireScreenshot: paySettings.requireScreenshot,
                    }),
                  });
                  onNotify('Payment configuration updated.', 'success');
                }}
                className="mt-4 min-h-[40px] rounded-xl bg-amber-400 px-4 text-xs font-bold text-slate-950 hover:bg-amber-300"
              >
                Save Payment Settings
              </button>
            </div>
          )}

          {/* Deposits Queue */}
          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <h3 className="text-sm font-bold text-white">Manual Deposits Queue</h3>
            <div className="mt-3 space-y-2.5">
              {deposits.map((d) => (
                <div
                  key={d.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#171e2e] p-3 text-xs"
                >
                  <div>
                    <p className="font-bold text-white">
                      {d.firstName} (@{d.username || d.telegramId}) ·{' '}
                      <span className="font-mono-num text-amber-300">
                        {formatEtb(d.amountCents)} ETB
                      </span>
                    </p>
                    <p className="mt-0.5 text-slate-400">
                      {d.method.toUpperCase()} · TxRef: {d.transactionRef || d.reference} ·{' '}
                      {formatShortDate(d.createdAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {d.screenshotData && (
                      <button
                        type="button"
                        onClick={() => setPreviewScreenshot(d.screenshotData)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs text-slate-200"
                      >
                        <ImageIcon className="h-3.5 w-3.5" /> Receipt
                      </button>
                    )}
                    {d.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/admin/deposits/${d.id}/review`, {
                              method: 'POST',
                              authMode: 'admin',
                              body: JSON.stringify({ decision: 'approve' }),
                            });
                            onNotify('Deposit approved & wallet credited.', 'success');
                            loadSectionData();
                          }}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-500 px-3 font-bold text-slate-950"
                        >
                          <Check className="h-3.5 w-3.5" /> Approve
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/admin/deposits/${d.id}/review`, {
                              method: 'POST',
                              authMode: 'admin',
                              body: JSON.stringify({ decision: 'reject', adminNote: 'Rejected by treasury' }),
                            });
                            onNotify('Deposit rejected.', 'info');
                            loadSectionData();
                          }}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-rose-500/20 px-3 font-bold text-rose-300"
                        >
                          <X className="h-3.5 w-3.5" /> Reject
                        </button>
                      </>
                    ) : (
                      <span className="font-bold uppercase text-slate-300">{d.status}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Withdrawals Queue */}
          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <h3 className="text-sm font-bold text-white">Withdrawal Requests</h3>
            <div className="mt-3 space-y-2.5">
              {withdrawals.map((w) => (
                <div
                  key={w.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#171e2e] p-3 text-xs"
                >
                  <div>
                    <p className="font-bold text-white">
                      {w.firstName} · {w.accountName} ({w.accountNumber}) ·{' '}
                      <span className="font-mono-num text-amber-300">
                        {formatEtb(w.amountCents)} ETB
                      </span>
                    </p>
                    <p className="mt-0.5 text-slate-400">
                      {w.method.toUpperCase()} · {w.reference} · {formatShortDate(w.createdAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {(w.status === 'pending' || w.status === 'approved') ? (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/admin/withdrawals/${w.id}/review`, {
                              method: 'POST',
                              authMode: 'admin',
                              body: JSON.stringify({
                                decision: 'complete',
                                payoutReference: `PAY-${Date.now()}`,
                              }),
                            });
                            onNotify('Withdrawal marked completed.', 'success');
                            loadSectionData();
                          }}
                          className="min-h-[34px] rounded-lg bg-emerald-500 px-3 font-bold text-slate-950"
                        >
                          Mark Paid
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/admin/withdrawals/${w.id}/review`, {
                              method: 'POST',
                              authMode: 'admin',
                              body: JSON.stringify({
                                decision: 'reject',
                                adminNote: 'Returned to available balance',
                              }),
                            });
                            onNotify('Withdrawal rejected & refunded.', 'info');
                            loadSectionData();
                          }}
                          className="min-h-[34px] rounded-lg bg-rose-500/20 px-3 font-bold text-rose-300"
                        >
                          Reject
                        </button>
                      </>
                    ) : (
                      <span className="font-bold uppercase text-slate-300">{w.status}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Vouchers */}
          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <h3 className="text-sm font-bold text-white">Vouchers</h3>
            <div className="mt-3 flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="CODE (e.g. AXUM100)"
                value={newVoucherCode}
                onChange={(e) => setNewVoucherCode(e.target.value.toUpperCase())}
                className="min-h-[40px] rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
              />
              <input
                type="number"
                placeholder="ETB"
                value={newVoucherEtb}
                onChange={(e) => setNewVoucherEtb(e.target.value)}
                className="min-h-[40px] w-28 rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
              />
              <input
                type="number"
                placeholder="Limit"
                value={newVoucherLimit}
                onChange={(e) => setNewVoucherLimit(e.target.value)}
                className="min-h-[40px] w-24 rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
              />
              <button
                type="button"
                onClick={async () => {
                  await apiRequest('/api/admin/vouchers', {
                    method: 'POST',
                    authMode: 'admin',
                    body: JSON.stringify({
                      code: newVoucherCode,
                      amountEtb: Number(newVoucherEtb),
                      usageLimit: Number(newVoucherLimit) || null,
                    }),
                  });
                  setNewVoucherCode('');
                  onNotify('Voucher created.', 'success');
                  loadSectionData();
                }}
                className="min-h-[40px] rounded-xl bg-amber-400 px-4 text-xs font-bold text-slate-950"
              >
                Create Voucher
              </button>
            </div>
            <div className="mt-3 space-y-1.5">
              {vouchers.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center justify-between rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2 text-xs"
                >
                  <span className="font-mono-num font-bold text-white">
                    {v.code} · {formatEtb(v.amountCents)} ETB ({v.timesUsed}/{v.usageLimit ?? '∞'})
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/api/admin/vouchers/${v.id}/toggle`, {
                        method: 'POST',
                        authMode: 'admin',
                      });
                      loadSectionData();
                    }}
                    className={`rounded-lg px-2.5 py-1 font-bold ${
                      v.active ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/10 text-slate-400'
                    }`}
                  >
                    {v.active ? 'Active' : 'Inactive'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 3. LEDGER */}
      {section === 'ledger' && (
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white">Platform Wallet Ledger</h3>
            <div className="flex gap-1.5">
              {['all', 'platform', 'bingo', 'keno', 'ludo'].map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setLedgerGame(g)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-bold uppercase ${
                    ledgerGame === g ? 'bg-amber-400 text-slate-950' : 'bg-white/5 text-slate-300'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            {ledger.map((tx) => (
              <div
                key={tx.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2 text-xs"
              >
                <div>
                  <p className="font-semibold text-white">
                    {tx.firstName} · {tx.description}
                  </p>
                  <p className="font-mono-num text-[11px] text-slate-400">
                    {tx.gameCode.toUpperCase()} · {tx.reference} · {formatShortDate(tx.createdAt)}
                  </p>
                </div>
                <span
                  className={`font-mono-num font-bold ${
                    tx.direction === 'credit' ? 'text-emerald-400' : 'text-rose-300'
                  }`}
                >
                  {tx.direction === 'credit' ? '+' : '-'}
                  {formatEtb(tx.amountCents)} ETB
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. BINGO MONITOR & POWER CONTROLS */}
      {section === 'bingo' && bingoMonitor && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Current Bingo Round #{bingoMonitor.current.id}{' '}
                  <span className="ml-1 rounded-md bg-amber-400/20 px-2 py-0.5 text-[11px] uppercase text-amber-300">
                    {bingoMonitor.current.status}
                  </span>
                </h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  Pot {formatEtb(bingoMonitor.current.totalPotCents)} ETB · Prize{' '}
                  {formatEtb(bingoMonitor.current.prizePoolCents)} ETB ·{' '}
                  {bingoMonitor.current.playerCount} players · {bingoMonitor.current.drawnNumbers.length}/75 balls
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(bingoMonitor.current.status === 'waiting' ||
                  bingoMonitor.current.status === 'starting') && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiRequest(`/api/admin/bingo/games/${bingoMonitor.current.id}/force-start`, {
                          method: 'POST',
                          authMode: 'admin',
                        });
                        onNotify('Bingo round force-started!', 'success');
                        loadSectionData();
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Force start failed', 'error');
                      }
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-500 px-3 text-xs font-bold text-slate-950"
                  >
                    <Play className="h-3.5 w-3.5" /> Force Start Now
                  </button>
                )}

                {bingoMonitor.current.status === 'active' && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={75}
                      placeholder="Ball (1-75)"
                      value={bingoBallDraft}
                      onChange={(e) => setBingoBallDraft(e.target.value)}
                      className="min-h-[36px] w-28 rounded-xl border border-white/15 bg-[#0e1422] px-2.5 font-mono-num text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const ballNum = bingoBallDraft.trim() ? Number(bingoBallDraft.trim()) : undefined;
                          const res = await apiRequest<{ number: number }>(
                            `/api/admin/bingo/games/${bingoMonitor.current.id}/draw-ball`,
                            {
                              method: 'POST',
                              authMode: 'admin',
                              body: JSON.stringify(ballNum ? { ball: ballNum } : {}),
                            }
                          );
                          setBingoBallDraft('');
                          onNotify(`Called Bingo ball #${res.number}`, 'success');
                          loadSectionData();
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Draw ball failed', 'error');
                        }
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-amber-400 px-3 text-xs font-bold text-slate-950"
                    >
                      <Zap className="h-3.5 w-3.5" /> Draw Ball
                    </button>
                  </div>
                )}

                {bingoMonitor.current.status !== 'finished' &&
                  bingoMonitor.current.status !== 'cancelled' && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiRequest(`/api/admin/bingo/games/${bingoMonitor.current.id}/cancel`, {
                            method: 'POST',
                            authMode: 'admin',
                          });
                          onNotify('Bingo round cancelled & refunded.', 'info');
                          loadSectionData();
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Cancel failed', 'error');
                        }
                      }}
                      className="min-h-[36px] rounded-xl bg-rose-500/20 px-3 text-xs font-bold text-rose-300"
                    >
                      Cancel & Refund
                    </button>
                  )}
              </div>
            </div>

            {bingoMonitor.current.drawnNumbers.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5 rounded-xl border border-white/8 bg-[#0e1422] p-2.5">
                {bingoMonitor.current.drawnNumbers.map((n) => (
                  <span
                    key={n}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-400/15 font-mono-num text-xs font-bold text-amber-300"
                  >
                    {n}
                  </span>
                ))}
              </div>
            )}

            {/* Live Bingo Tickets + Force Winner */}
            <div className="mt-4">
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Live Cartelas in Round ({bingoMonitor.currentTickets.length})
                </h4>
                <span className="text-[11px] text-slate-400">
                  Force Winner settles prize pool immediately to the selected cartela
                </span>
              </div>
              {bingoMonitor.currentTickets.length === 0 ? (
                <p className="rounded-xl border border-white/8 bg-[#171e2e] px-3 py-3 text-xs text-slate-400">
                  No cartelas purchased in this round yet.
                </p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {bingoMonitor.currentTickets.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2 text-xs"
                    >
                      <div>
                        <p className="font-bold text-white">
                          Cartela #{t.cartelaNumber} · {t.firstName}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {t.username ? `@${t.username}` : `User #${t.userId}`} · Ticket #{t.id}
                        </p>
                      </div>
                      {t.isWinner ? (
                        <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 font-bold text-emerald-300">
                          <Trophy className="h-3.5 w-3.5" /> Winner
                        </span>
                      ) : (
                        bingoMonitor.current.status !== 'finished' &&
                        bingoMonitor.current.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiRequest(
                                  `/api/admin/bingo/games/${bingoMonitor.current.id}/force-winner`,
                                  {
                                    method: 'POST',
                                    authMode: 'admin',
                                    body: JSON.stringify({ ticketId: t.id }),
                                  }
                                );
                                onNotify(
                                  `Forced Bingo winner: ${t.firstName} (Cartela #${t.cartelaNumber})`,
                                  'success'
                                );
                                loadSectionData();
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Force winner failed', 'error');
                              }
                            }}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-amber-400 px-2.5 text-xs font-bold text-slate-950 hover:bg-amber-300"
                          >
                            <Trophy className="h-3.5 w-3.5" /> Force Winner
                          </button>
                        )
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Full Bingo Settings */}
            <div className="mt-5 border-t border-white/10 pt-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Bingo Engine Settings
                </h4>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-amber-300">
                  <input
                    type="checkbox"
                    checked={bingoMonitor.settings.paused}
                    onChange={(e) =>
                      setBingoMonitor({
                        ...bingoMonitor,
                        settings: { ...bingoMonitor.settings, paused: e.target.checked },
                      })
                    }
                  />
                  Pause New Bingo Rounds
                </label>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                <div>
                  <label className="text-xs text-slate-400">Ticket Price (cents)</label>
                  <input
                    type="number"
                    value={bingoMonitor.settings.ticketPriceCents}
                    onChange={(e) =>
                      setBingoMonitor({
                        ...bingoMonitor,
                        settings: { ...bingoMonitor.settings, ticketPriceCents: Number(e.target.value) },
                      })
                    }
                    className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">House Fee (%)</label>
                  <input
                    type="number"
                    value={bingoMonitor.settings.houseFeePct}
                    onChange={(e) =>
                      setBingoMonitor({
                        ...bingoMonitor,
                        settings: { ...bingoMonitor.settings, houseFeePct: e.target.value },
                      })
                    }
                    className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Draw Interval (ms)</label>
                  <input
                    type="number"
                    value={bingoMonitor.settings.drawIntervalMs}
                    onChange={(e) =>
                      setBingoMonitor({
                        ...bingoMonitor,
                        settings: { ...bingoMonitor.settings, drawIntervalMs: Number(e.target.value) },
                      })
                    }
                    className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Countdown (s)</label>
                  <input
                    type="number"
                    value={bingoMonitor.settings.countdownSecs}
                    onChange={(e) =>
                      setBingoMonitor({
                        ...bingoMonitor,
                        settings: { ...bingoMonitor.settings, countdownSecs: Number(e.target.value) },
                      })
                    }
                    className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Min Players</label>
                  <input
                    type="number"
                    value={bingoMonitor.settings.minPlayers}
                    onChange={(e) =>
                      setBingoMonitor({
                        ...bingoMonitor,
                        settings: { ...bingoMonitor.settings, minPlayers: Number(e.target.value) },
                      })
                    }
                    className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Max Players</label>
                  <input
                    type="number"
                    value={bingoMonitor.settings.maxPlayers}
                    onChange={(e) =>
                      setBingoMonitor({
                        ...bingoMonitor,
                        settings: { ...bingoMonitor.settings, maxPlayers: Number(e.target.value) },
                      })
                    }
                    className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiRequest('/api/admin/bingo/settings', {
                      method: 'PUT',
                      authMode: 'admin',
                      body: JSON.stringify({
                        ticketPriceCents: bingoMonitor.settings.ticketPriceCents,
                        houseFeePct: Number(bingoMonitor.settings.houseFeePct),
                        drawIntervalMs: bingoMonitor.settings.drawIntervalMs,
                        countdownSecs: bingoMonitor.settings.countdownSecs,
                        minPlayers: bingoMonitor.settings.minPlayers,
                        maxPlayers: bingoMonitor.settings.maxPlayers,
                        paused: bingoMonitor.settings.paused,
                      }),
                    });
                    onNotify('Bingo settings saved.', 'success');
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Save failed', 'error');
                  }
                }}
                className="mt-3 min-h-[38px] rounded-xl bg-amber-400 px-4 text-xs font-bold text-slate-950"
              >
                Save Bingo Settings
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <h3 className="text-sm font-bold text-white">Recent Bingo Rounds</h3>
            <div className="mt-3 space-y-2">
              {bingoMonitor.recentGames.map((g) => (
                <div
                  key={g.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2 text-xs"
                >
                  <span className="font-mono-num font-bold text-white">
                    Round #{g.id} · {g.playerCount} players · Prize {formatEtb(g.prizePoolCents)} ETB
                  </span>
                  <div className="flex items-center gap-2">
                    {g.winnerUsername && (
                      <span className="text-emerald-300">
                        Winner: {g.winnerUsername} ({g.winPattern || 'win'})
                      </span>
                    )}
                    <span className="uppercase text-amber-300">{g.status}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 5. KENO MONITOR & POWER CONTROLS */}
      {section === 'keno' && kenoMonitor && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Keno Round {kenoMonitor.snapshot.round?.roundCode ?? '—'} (
                  {kenoMonitor.snapshot.round?.status ?? 'IDLE'})
                </h3>
                <p className="text-xs text-slate-400">
                  {kenoMonitor.snapshot.remainingSeconds}s remaining ·{' '}
                  {kenoMonitor.currentTickets.length} tickets placed
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Forced nums e.g. 7,14,21"
                  value={kenoForcedNumsDraft}
                  onChange={(e) => setKenoForcedNumsDraft(e.target.value)}
                  className="min-h-[36px] w-44 rounded-xl border border-white/15 bg-[#0e1422] px-2.5 font-mono-num text-xs text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const forcedNumbers = kenoForcedNumsDraft
                        .split(',')
                        .map((s) => Number(s.trim()))
                        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 80)
                        .slice(0, 20);
                      await apiRequest('/api/admin/keno/force-draw', {
                        method: 'POST',
                        authMode: 'admin',
                        body: JSON.stringify(forcedNumbers.length ? { forcedNumbers } : {}),
                      });
                      setKenoForcedNumsDraft('');
                      onNotify('Keno draw executed immediately!', 'success');
                      loadSectionData();
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Force draw failed', 'error');
                    }
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-emerald-500 px-3 text-xs font-bold text-slate-950"
                >
                  <Zap className="h-3.5 w-3.5" /> Force Draw Now
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await apiRequest('/api/admin/keno/force-next-round', {
                        method: 'POST',
                        authMode: 'admin',
                      });
                      onNotify('Forced new Keno round.', 'info');
                      loadSectionData();
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Force next round failed', 'error');
                    }
                  }}
                  className="min-h-[36px] rounded-xl bg-amber-400 px-3 text-xs font-bold text-slate-950"
                >
                  Force Next Round
                </button>
                {kenoMonitor.snapshot.round && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiRequest(
                          `/api/admin/keno/rounds/${kenoMonitor.snapshot.round!.id}/cancel`,
                          {
                            method: 'POST',
                            authMode: 'admin',
                            body: JSON.stringify({ reason: 'Cancelled & refunded by admin' }),
                          }
                        );
                        onNotify('Keno round cancelled & pending tickets refunded.', 'info');
                        loadSectionData();
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Cancel round failed', 'error');
                      }
                    }}
                    className="min-h-[36px] rounded-xl bg-rose-500/20 px-3 text-xs font-bold text-rose-300"
                  >
                    Cancel & Refund
                  </button>
                )}
              </div>
            </div>

            {/* Live Keno Tickets + Force Winner */}
            <div className="mt-4">
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Current Round Tickets ({kenoMonitor.currentTickets.length})
                </h4>
                <span className="text-[11px] text-slate-400">
                  Force Winner guarantees top payout for that ticket
                </span>
              </div>
              {kenoMonitor.currentTickets.length === 0 ? (
                <p className="rounded-xl border border-white/8 bg-[#171e2e] px-3 py-3 text-xs text-slate-400">
                  No Keno tickets placed in the current round yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {kenoMonitor.currentTickets.map((t) => (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2 text-xs"
                    >
                      <div>
                        <p className="font-bold text-white">
                          {t.ticketCode} · {t.firstName} ({t.username ? `@${t.username}` : `#${t.userId}`})
                        </p>
                        <p className="mt-0.5 font-mono-num text-[11px] text-slate-400">
                          Picks: [{t.selectedNumbersJson.join(', ')}] · Stake {formatEtb(t.stakeCents)} ETB ·{' '}
                          <span className="text-amber-300">{t.status}</span>
                          {t.winAmountCents > 0 && ` · Won ${formatEtb(t.winAmountCents)} ETB`}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {t.status === 'WON' ? (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 font-bold text-emerald-300">
                            <Trophy className="h-3.5 w-3.5" /> Winner
                          </span>
                        ) : t.status !== 'REFUNDED' ? (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await apiRequest<{ winAmountCents: number }>(
                                  `/api/admin/keno/tickets/${t.id}/force-win`,
                                  {
                                    method: 'POST',
                                    authMode: 'admin',
                                  }
                                );
                                onNotify(
                                  `Forced Keno winner on ${t.ticketCode} (+${formatEtb(res.winAmountCents)} ETB)`,
                                  'success'
                                );
                                loadSectionData();
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Force winner failed', 'error');
                              }
                            }}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-amber-400 px-2.5 text-xs font-bold text-slate-950 hover:bg-amber-300"
                          >
                            <Trophy className="h-3.5 w-3.5" /> Force Winner
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Full Keno Settings */}
            <div className="mt-5 border-t border-white/10 pt-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Keno Engine Settings
                </h4>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-amber-300">
                  <input
                    type="checkbox"
                    checked={kenoMonitor.settings.maintenanceMode}
                    onChange={(e) =>
                      setKenoMonitor({
                        ...kenoMonitor,
                        settings: { ...kenoMonitor.settings, maintenanceMode: e.target.checked },
                      })
                    }
                  />
                  Maintenance Mode
                </label>
              </div>
              <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
                <div>
                  <label className="text-xs text-slate-400">Min Stake (cents)</label>
                  <input
                    type="number"
                    value={kenoMonitor.settings.minStakeCents}
                    onChange={(e) =>
                      setKenoMonitor({
                        ...kenoMonitor,
                        settings: { ...kenoMonitor.settings, minStakeCents: Number(e.target.value) },
                      })
                    }
                    className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Max Stake (cents)</label>
                  <input
                    type="number"
                    value={kenoMonitor.settings.maxStakeCents}
                    onChange={(e) =>
                      setKenoMonitor({
                        ...kenoMonitor,
                        settings: { ...kenoMonitor.settings, maxStakeCents: Number(e.target.value) },
                      })
                    }
                    className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Round Duration (s)</label>
                  <input
                    type="number"
                    value={kenoMonitor.settings.roundDurationSeconds}
                    onChange={(e) =>
                      setKenoMonitor({
                        ...kenoMonitor,
                        settings: {
                          ...kenoMonitor.settings,
                          roundDurationSeconds: Number(e.target.value),
                        },
                      })
                    }
                    className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Draw Speed (ms)</label>
                  <input
                    type="number"
                    value={kenoMonitor.settings.drawSpeedMs}
                    onChange={(e) =>
                      setKenoMonitor({
                        ...kenoMonitor,
                        settings: { ...kenoMonitor.settings, drawSpeedMs: Number(e.target.value) },
                      })
                    }
                    className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">House Edge (%)</label>
                  <input
                    type="number"
                    value={kenoMonitor.settings.houseEdgePercent}
                    onChange={(e) =>
                      setKenoMonitor({
                        ...kenoMonitor,
                        settings: { ...kenoMonitor.settings, houseEdgePercent: e.target.value },
                      })
                    }
                    className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiRequest('/api/admin/keno/settings', {
                      method: 'PUT',
                      authMode: 'admin',
                      body: JSON.stringify({
                        minStakeCents: kenoMonitor.settings.minStakeCents,
                        maxStakeCents: kenoMonitor.settings.maxStakeCents,
                        roundDurationSeconds: kenoMonitor.settings.roundDurationSeconds,
                        drawSpeedMs: kenoMonitor.settings.drawSpeedMs,
                        houseEdgePercent: Number(kenoMonitor.settings.houseEdgePercent),
                        maintenanceMode: kenoMonitor.settings.maintenanceMode,
                      }),
                    });
                    onNotify('Keno settings saved.', 'success');
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Save failed', 'error');
                  }
                }}
                className="mt-3 min-h-[38px] rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950"
              >
                Save Keno Settings
              </button>
            </div>

            <div className="mt-4">
              <label className="text-xs font-semibold text-slate-300">Payout Tiers JSON</label>
              <textarea
                rows={5}
                value={payoutTiersDraft}
                onChange={(e) => setPayoutTiersDraft(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/15 bg-[#0e1422] p-3 font-mono-num text-xs text-slate-200"
              />
              <button
                type="button"
                onClick={async () => {
                  try {
                    const parsed = JSON.parse(payoutTiersDraft) as KenoPayoutTier[];
                    await apiRequest('/api/admin/keno/payouts', {
                      method: 'PUT',
                      authMode: 'admin',
                      body: JSON.stringify({ tiers: parsed }),
                    });
                    onNotify('Keno payout tiers updated.', 'success');
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Invalid payout JSON', 'error');
                  }
                }}
                className="mt-2 min-h-[36px] rounded-xl border border-amber-400/40 bg-amber-400/15 px-3 text-xs font-bold text-amber-300"
              >
                Update Keno Payout Table
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <h3 className="text-sm font-bold text-white">Recent Keno Rounds</h3>
            <div className="mt-3 space-y-2">
              {kenoMonitor.recentRounds.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2 text-xs"
                >
                  <span className="font-mono-num font-bold text-white">
                    {r.roundCode} · Stakes {formatEtb(r.totalStakesCents)} ETB · Payouts{' '}
                    {formatEtb(r.totalPayoutsCents)} ETB
                  </span>
                  <span className="uppercase text-amber-300">{r.status}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 6. LUDO MONITOR & POWER CONTROLS */}
      {section === 'ludo' && ludoMonitor && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white">Ludo Settings</h3>
              <div className="flex gap-4 text-xs text-slate-300">
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={ludoMonitor.settings.twoPlayerEnabled}
                    onChange={(e) =>
                      setLudoMonitor({
                        ...ludoMonitor,
                        settings: { ...ludoMonitor.settings, twoPlayerEnabled: e.target.checked },
                      })
                    }
                  />
                  2P Enabled
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={ludoMonitor.settings.fourPlayerEnabled}
                    onChange={(e) =>
                      setLudoMonitor({
                        ...ludoMonitor,
                        settings: { ...ludoMonitor.settings, fourPlayerEnabled: e.target.checked },
                      })
                    }
                  />
                  4P Enabled
                </label>
              </div>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label className="text-xs text-slate-400">Commission (%)</label>
                <input
                  type="number"
                  value={ludoMonitor.settings.commissionPercent}
                  onChange={(e) =>
                    setLudoMonitor({
                      ...ludoMonitor,
                      settings: { ...ludoMonitor.settings, commissionPercent: Number(e.target.value) },
                    })
                  }
                  className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">Turn Timeout (s)</label>
                <input
                  type="number"
                  value={ludoMonitor.settings.turnTimeoutSeconds}
                  onChange={(e) =>
                    setLudoMonitor({
                      ...ludoMonitor,
                      settings: { ...ludoMonitor.settings, turnTimeoutSeconds: Number(e.target.value) },
                    })
                  }
                  className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">Reconnect Grace (s)</label>
                <input
                  type="number"
                  value={ludoMonitor.settings.reconnectGraceSeconds}
                  onChange={(e) =>
                    setLudoMonitor({
                      ...ludoMonitor,
                      settings: { ...ludoMonitor.settings, reconnectGraceSeconds: Number(e.target.value) },
                    })
                  }
                  className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">Queue Timeout (s)</label>
                <input
                  type="number"
                  value={ludoMonitor.settings.matchmakingTimeoutSeconds}
                  onChange={(e) =>
                    setLudoMonitor({
                      ...ludoMonitor,
                      settings: {
                        ...ludoMonitor.settings,
                        matchmakingTimeoutSeconds: Number(e.target.value),
                      },
                    })
                  }
                  className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400">Entry Tiers (ETB)</label>
                <input
                  type="text"
                  value={ludoTiersDraft}
                  onChange={(e) => setLudoTiersDraft(e.target.value)}
                  placeholder="0, 10, 25, 50, 100"
                  className="mt-1 min-h-[38px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-xs text-white"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  const tiersCents = ludoTiersDraft
                    .split(',')
                    .map((s) => Math.round(Number(s.trim()) * 100))
                    .filter((n) => Number.isFinite(n) && n >= 0);
                  await apiRequest('/api/admin/ludo/settings', {
                    method: 'PUT',
                    authMode: 'admin',
                    body: JSON.stringify({
                      commissionPercent: ludoMonitor.settings.commissionPercent,
                      turnTimeoutSeconds: ludoMonitor.settings.turnTimeoutSeconds,
                      reconnectGraceSeconds: ludoMonitor.settings.reconnectGraceSeconds,
                      matchmakingTimeoutSeconds: ludoMonitor.settings.matchmakingTimeoutSeconds,
                      twoPlayerEnabled: ludoMonitor.settings.twoPlayerEnabled,
                      fourPlayerEnabled: ludoMonitor.settings.fourPlayerEnabled,
                      ...(tiersCents.length ? { entryTiersJson: tiersCents } : {}),
                    }),
                  });
                  onNotify('Ludo settings saved.', 'success');
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Save failed', 'error');
                }
              }}
              className="mt-3 min-h-[38px] rounded-xl bg-amber-400 px-4 text-xs font-bold text-slate-950"
            >
              Save Ludo Settings
            </button>
          </div>

          {ludoMonitor.waitingRooms.length > 0 && (
            <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
              <h3 className="text-sm font-bold text-white">Open Waiting Rooms</h3>
              <div className="mt-3 space-y-2">
                {ludoMonitor.waitingRooms.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2 text-xs"
                  >
                    <span className="font-mono-num font-bold text-white">
                      Room {r.roomCode} · {r.maxPlayers}P · Entry {formatEtb(r.entryFeeCents)} ETB
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiRequest(`/api/admin/ludo/rooms/${r.roomCode}/close`, {
                            method: 'POST',
                            authMode: 'admin',
                          });
                          onNotify(`Room ${r.roomCode} closed.`, 'info');
                          loadSectionData();
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Close failed', 'error');
                        }
                      }}
                      className="rounded-lg bg-rose-500/20 px-2.5 py-1 font-bold text-rose-300"
                    >
                      Close Room
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <h3 className="text-sm font-bold text-white">Recent & Active Ludo Matches</h3>
            <div className="mt-3 space-y-2.5">
              {ludoMonitor.recentMatches.map((m) => (
                <div
                  key={m.id}
                  className="rounded-xl border border-white/8 bg-[#171e2e] p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono-num font-bold text-white">{m.matchCode}</span> ·{' '}
                      <span className="text-slate-300">
                        {m.maxPlayers}P {m.mode} · Entry {formatEtb(m.entryFeeCents)} ETB · Pool{' '}
                        {formatEtb(m.prizePoolCents)} ETB
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="uppercase text-amber-300">{m.status}</span>
                      {(m.status === 'active' || m.status === 'disputed') && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await apiRequest(`/api/admin/ludo/matches/${m.id}/cancel`, {
                                method: 'POST',
                                authMode: 'admin',
                                body: JSON.stringify({ reason: 'Admin cancelled & refunded' }),
                              });
                              onNotify(`Match ${m.matchCode} cancelled & refunded.`, 'info');
                              loadSectionData();
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : 'Cancel failed', 'error');
                            }
                          }}
                          className="rounded-lg bg-rose-500/20 px-2.5 py-1 font-bold text-rose-300"
                        >
                          Cancel/Refund
                        </button>
                      )}
                    </div>
                  </div>
                  {m.players.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {m.players.map((pl) => (
                        <div
                          key={pl.userId}
                          className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#0e1422] px-2.5 py-1.5"
                        >
                          <span className="font-bold uppercase text-slate-400">{pl.color}</span>
                          <span className="font-semibold text-white">{pl.firstName}</span>
                          {m.winnerUserId === pl.userId ? (
                            <span className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[11px] font-bold text-emerald-300">
                              <Trophy className="h-3 w-3" /> Winner
                            </span>
                          ) : (
                            (m.status === 'active' || m.status === 'disputed') && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await apiRequest(`/api/admin/ludo/matches/${m.id}/resolve`, {
                                      method: 'POST',
                                      authMode: 'admin',
                                      body: JSON.stringify({
                                        winnerUserId: pl.userId,
                                        notes: `Admin forced ${pl.firstName} as winner`,
                                      }),
                                    });
                                    onNotify(
                                      `Forced winner in ${m.matchCode}: ${pl.firstName}`,
                                      'success'
                                    );
                                    loadSectionData();
                                  } catch (err) {
                                    onNotify(
                                      err instanceof Error ? err.message : 'Force winner failed',
                                      'error'
                                    );
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded bg-amber-400 px-2 py-0.5 text-[11px] font-bold text-slate-950 hover:bg-amber-300"
                              >
                                <Trophy className="h-3 w-3" /> Force Win
                              </button>
                            )
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 7. PLAYERS */}
      {section === 'players' && (
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white">Player Directory & Shared Wallets</h3>
            <input
              type="text"
              placeholder="Search name, @username, TG ID..."
              value={playerSearch}
              onChange={(e) => setPlayerSearch(e.target.value)}
              className="min-h-[36px] w-64 rounded-xl border border-white/15 bg-[#0e1422] px-3 text-xs text-white"
            />
          </div>
          <div className="mt-3 space-y-2">
            {players
              .filter((p) => {
                const q = playerSearch.trim().toLowerCase();
                if (!q) return true;
                return (
                  p.firstName.toLowerCase().includes(q) ||
                  (p.username ?? '').toLowerCase().includes(q) ||
                  p.telegramId.toLowerCase().includes(q)
                );
              })
              .map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#171e2e] px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-bold text-white">
                      {p.firstName} {p.username ? `(@${p.username})` : ''} · TG {p.telegramId}
                    </p>
                    <p className="mt-0.5 font-mono-num text-slate-400">
                      Avail {formatEtb(p.availableCents ?? 0)} ETB · Res{' '}
                      {formatEtb(p.reservedCents ?? 0)} ETB · {p.totalGamesPlayed} played /{' '}
                      {p.totalGamesWon} won
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await apiRequest<AdminPlayerDetailsResponse>(
                            `/api/admin/players/${p.id}/details`,
                            { authMode: 'admin' }
                          );
                          setInspectedPlayer(res);
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Failed to load player', 'error');
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 font-bold text-slate-200 hover:bg-white/10"
                    >
                      <Eye className="h-3.5 w-3.5" /> Inspect
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdjustTarget({ id: p.id, name: p.firstName })}
                      className="rounded-lg border border-amber-400/40 bg-amber-400/15 px-2.5 py-1.5 font-bold text-amber-300"
                    >
                      Adjust Wallet
                    </button>
                    <select
                      value={p.status}
                      onChange={async (e) => {
                        await apiRequest(`/api/admin/players/${p.id}/status`, {
                          method: 'POST',
                          authMode: 'admin',
                          body: JSON.stringify({ status: e.target.value }),
                        });
                        loadSectionData();
                      }}
                      className="rounded-lg border border-white/15 bg-[#0e1422] px-2 py-1.5 text-xs text-white"
                    >
                      <option value="active">active</option>
                      <option value="suspended">suspended</option>
                      <option value="banned">banned</option>
                    </select>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* 7B. OPERATORS (SUPER ADMIN ONLY) */}
      {section === 'operators' && adminUser.role === 'super_admin' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <h3 className="text-sm font-bold text-white">Create Staff Operator</h3>
            <div className="mt-3 grid gap-2 sm:grid-cols-4">
              <input
                type="text"
                placeholder="Username"
                value={newOpUsername}
                onChange={(e) => setNewOpUsername(e.target.value)}
                className="min-h-[38px] rounded-xl border border-white/15 bg-[#0e1422] px-3 text-xs text-white"
              />
              <input
                type="password"
                placeholder="Password (min 6 chars)"
                value={newOpPassword}
                onChange={(e) => setNewOpPassword(e.target.value)}
                className="min-h-[38px] rounded-xl border border-white/15 bg-[#0e1422] px-3 text-xs text-white"
              />
              <select
                value={newOpRole}
                onChange={(e) => setNewOpRole(e.target.value as typeof newOpRole)}
                className="min-h-[38px] rounded-xl border border-white/15 bg-[#0e1422] px-3 text-xs text-white"
              >
                <option value="admin">admin</option>
                <option value="finance">finance</option>
                <option value="moderator">moderator</option>
                <option value="super_admin">super_admin</option>
              </select>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiRequest('/api/admin/operators', {
                      method: 'POST',
                      authMode: 'admin',
                      body: JSON.stringify({
                        username: newOpUsername,
                        password: newOpPassword,
                        role: newOpRole,
                      }),
                    });
                    setNewOpUsername('');
                    setNewOpPassword('');
                    onNotify('Operator created.', 'success');
                    loadSectionData();
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Create operator failed', 'error');
                  }
                }}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3 text-xs font-bold text-slate-950"
              >
                <UserPlus className="h-3.5 w-3.5" /> Add Operator
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <h3 className="text-sm font-bold text-white">Admin & Staff Operators</h3>
            <div className="mt-3 space-y-2">
              {operators.map((op) => (
                <div
                  key={op.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-bold text-white">{op.username}</span> ·{' '}
                    <span className="uppercase text-amber-300">{op.role}</span> ·{' '}
                    <span className="text-slate-400">{op.status}</span>
                    {op.passwordManagedByEnv && (
                      <span className="ml-2 rounded-md border border-sky-400/30 bg-sky-400/10 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                        ENV-MANAGED
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {!op.passwordManagedByEnv && (
                      <button
                        type="button"
                        onClick={() => {
                          setResetOpTarget({ id: op.id, username: op.username });
                          setResetOpPassword('');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 font-bold text-amber-200 hover:bg-amber-400/20"
                      >
                        <KeyRound className="h-3 w-3" /> Reset Password
                      </button>
                    )}
                    {op.id !== adminUser.id && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiRequest(`/api/admin/operators/${op.id}/toggle`, {
                              method: 'POST',
                              authMode: 'admin',
                            });
                            loadSectionData();
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : 'Toggle failed', 'error');
                          }
                        }}
                        className={`rounded-lg px-2.5 py-1 font-bold ${
                          op.status === 'active'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {op.status === 'active' ? 'Disable' : 'Enable'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 8. SUPPORT & ANNOUNCEMENTS */}
      {section === 'support' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <h3 className="text-sm font-bold text-white">Publish Announcement</h3>
            <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
              <input
                type="text"
                placeholder="Title"
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                className="min-h-[40px] rounded-xl border border-white/15 bg-[#0e1422] px-3 text-xs text-white"
              />
              <input
                type="text"
                placeholder="Announcement message"
                value={annMsg}
                onChange={(e) => setAnnMsg(e.target.value)}
                className="min-h-[40px] rounded-xl border border-white/15 bg-[#0e1422] px-3 text-xs text-white sm:col-span-2"
              />
            </div>
            <button
              type="button"
              onClick={async () => {
                await apiRequest('/api/admin/announcements', {
                  method: 'POST',
                  authMode: 'admin',
                  body: JSON.stringify({ title: annTitle, message: annMsg, category: 'platform' }),
                });
                setAnnTitle('');
                setAnnMsg('');
                onNotify('Announcement published.', 'success');
                loadSectionData();
              }}
              className="mt-2.5 min-h-[38px] rounded-xl bg-amber-400 px-4 text-xs font-bold text-slate-950"
            >
              Post Announcement
            </button>
            <div className="mt-3 space-y-1.5">
              {announcements.map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2 text-xs"
                >
                  <span className="text-white">
                    <strong>{a.title}:</strong> {a.message}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/api/admin/announcements/${a.id}/toggle`, {
                        method: 'POST',
                        authMode: 'admin',
                      });
                      loadSectionData();
                    }}
                    className="rounded-lg bg-white/10 px-2 py-1 font-bold text-slate-200"
                  >
                    {a.active ? 'Hide' : 'Show'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
            <h3 className="text-sm font-bold text-white">Support Inbox</h3>
            <div className="mt-3 space-y-2.5">
              {supportTickets.map((t) => (
                <div
                  key={t.id}
                  className="rounded-xl border border-white/8 bg-[#171e2e] p-3 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-white">
                      {t.subject} — {t.firstName} (@{t.username || t.telegramId})
                    </span>
                    <span className="uppercase text-amber-300">{t.status}</span>
                  </div>
                  <p className="mt-1 text-slate-300">{t.message}</p>
                  <div className="mt-2 flex gap-2">
                    <input
                      type="text"
                      placeholder="Write admin reply..."
                      value={replyText[t.id] ?? t.adminReply ?? ''}
                      onChange={(e) => setReplyText({ ...replyText, [t.id]: e.target.value })}
                      className="min-h-[36px] flex-1 rounded-lg border border-white/15 bg-[#0e1422] px-2.5 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/admin/support/${t.id}/reply`, {
                          method: 'POST',
                          authMode: 'admin',
                          body: JSON.stringify({ reply: replyText[t.id] || '', status: 'replied' }),
                        });
                        onNotify('Support reply sent.', 'success');
                        loadSectionData();
                      }}
                      className="min-h-[36px] rounded-lg bg-emerald-500 px-3 font-bold text-slate-950"
                    >
                      Reply
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 9. AUDIT LOGS */}
      {section === 'audit' && (
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
          <h3 className="text-sm font-bold text-white">Admin Audit Logs</h3>
          <div className="mt-3 space-y-2">
            {auditLogs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-bold text-amber-300">{log.action}</span>{' '}
                  <span className="text-white">
                    by {log.adminUsername} on {log.targetType}#{log.targetId}
                  </span>
                </div>
                <span className="text-slate-400">{formatShortDate(log.createdAt)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Screenshot Preview Modal */}
      {previewScreenshot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="max-w-lg rounded-2xl border border-white/15 bg-[#121826] p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-bold text-white">Transfer Receipt</span>
              <button
                type="button"
                onClick={() => setPreviewScreenshot(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={previewScreenshot}
              alt="Deposit Proof"
              className="max-h-[70vh] rounded-xl object-contain"
            />
          </div>
        </div>
      )}

      {/* Wallet Adjust Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-[#121826] p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Adjust Wallet · {adjustTarget.name}</h3>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="rounded-lg p-1 text-slate-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 space-y-2.5 text-xs">
              <div className="grid grid-cols-2 gap-2">
                {(['credit', 'debit'] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setAdjustDir(d)}
                    className={`min-h-[38px] rounded-lg font-bold uppercase ${
                      adjustDir === d ? 'bg-amber-400 text-slate-950' : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
              <input
                type="number"
                step="0.01"
                value={adjustAmount}
                onChange={(e) => setAdjustAmount(e.target.value)}
                placeholder="Amount ETB"
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-white"
              />
              <input
                type="text"
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="Audit reason (required)"
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 text-white"
              />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await apiRequest(`/api/admin/players/${adjustTarget.id}/adjust-balance`, {
                        method: 'POST',
                        authMode: 'admin',
                        body: JSON.stringify({
                          direction: adjustDir,
                          amountEtb: Number(adjustAmount),
                          reason: adjustReason,
                        }),
                      });
                      onNotify('Wallet adjusted & logged.', 'success');
                      setAdjustTarget(null);
                      setAdjustReason('');
                      loadSectionData();
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Adjustment failed', 'error');
                    }
                  }}
                  className="min-h-[42px] w-full rounded-xl bg-emerald-500 font-bold text-slate-950"
                >
                  Apply Audited Adjustment
                </button>
              </div>
            </div>
          </div>
        )}

      {/* Player Inspector Modal */}
      {inspectedPlayer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/15 bg-[#121826] p-5 text-xs">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Player Inspector · {inspectedPlayer.player.firstName} (TG{' '}
                  {inspectedPlayer.player.telegramId})
                </h3>
                <p className="text-[11px] text-slate-400">
                  Status: {inspectedPlayer.player.status} · Played:{' '}
                  {inspectedPlayer.player.totalGamesPlayed} · Won: {inspectedPlayer.player.totalGamesWon}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedPlayer(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#171e2e] p-3">
              <div className="font-mono-num">
                <p className="text-slate-400">Shared Central Wallet</p>
                <p className="mt-0.5 text-sm font-bold text-white">
                  Available: {formatEtb(inspectedPlayer.wallet.availableCents)} ETB · Reserved:{' '}
                  {formatEtb(inspectedPlayer.wallet.reservedCents)} ETB
                </p>
              </div>
              {inspectedPlayer.wallet.reservedCents > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await apiRequest<{ wallet: WalletData }>(
                        `/api/admin/players/${inspectedPlayer.player.id}/release-reserved`,
                        {
                          method: 'POST',
                          authMode: 'admin',
                          body: JSON.stringify({ reason: 'Admin released stuck reserved funds' }),
                        }
                      );
                      setInspectedPlayer({ ...inspectedPlayer, wallet: res.wallet });
                      onNotify('Reserved balance released to available funds.', 'success');
                      loadSectionData();
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'Release failed', 'error');
                    }
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-amber-400 px-3 font-bold text-slate-950"
                >
                  <Unlock className="h-3.5 w-3.5" /> Release Stuck Reserved
                </button>
              )}
            </div>

            <div className="mt-4">
              <h4 className="mb-2 font-bold text-slate-300">Recent Wallet Ledger</h4>
              <div className="space-y-1.5">
                {inspectedPlayer.ledger.slice(0, 10).map((tx) => (
                  <div
                    key={tx.id}
                    className="flex items-center justify-between rounded-lg border border-white/8 bg-[#0e1422] px-2.5 py-1.5"
                  >
                    <div>
                      <p className="font-semibold text-white">{tx.description}</p>
                      <p className="font-mono-num text-[10px] text-slate-400">
                        {tx.gameCode.toUpperCase()} · {tx.reference}
                      </p>
                    </div>
                    <span
                      className={`font-mono-num font-bold ${
                        tx.direction === 'credit' ? 'text-emerald-400' : 'text-rose-300'
                      }`}
                    >
                      {tx.direction === 'credit' ? '+' : '-'}
                      {formatEtb(tx.amountCents)} ETB
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CHANGE OWN PASSWORD MODAL */}
      {showChangePassword && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#121826] p-5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-amber-400" />
                <h3 className="text-base font-bold text-white">Change Admin Password</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowChangePassword(false)}
                className="rounded-lg bg-white/10 p-1.5 text-white hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {adminUser.passwordManagedByEnv ? (
              <div className="mt-4 space-y-3 rounded-xl border border-sky-400/25 bg-sky-500/10 p-3.5 text-slate-200">
                <p className="font-semibold text-sky-200">
                  Managed by Environment Variable
                </p>
                <p className="leading-relaxed text-slate-300">
                  Your <span className="font-mono font-bold text-white">{adminUser.username}</span>{' '}
                  account password is controlled by{' '}
                  <span className="font-mono text-amber-200">ADMIN_INITIAL_PASSWORD</span>. Update
                  that secret in your hosting/environment settings and restart the server to apply
                  the new password.
                </p>
              </div>
            ) : (
              <form
                className="mt-4 space-y-3"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (newPasswordDraft !== confirmPasswordDraft) {
                    onNotify('New passwords do not match.', 'error');
                    return;
                  }
                  if (newPasswordDraft.length < 6) {
                    onNotify('New password must be at least 6 characters.', 'error');
                    return;
                  }
                  setSavingPassword(true);
                  try {
                    await apiRequest('/api/admin/auth/change-password', {
                      method: 'POST',
                      authMode: 'admin',
                      body: JSON.stringify({
                        currentPassword: currentPasswordDraft,
                        newPassword: newPasswordDraft,
                      }),
                    });
                    setShowChangePassword(false);
                    setCurrentPasswordDraft('');
                    setNewPasswordDraft('');
                    setConfirmPasswordDraft('');
                    onNotify('Admin password updated successfully.', 'success');
                  } catch (err) {
                    onNotify(
                      err instanceof Error ? err.message : 'Password change failed',
                      'error'
                    );
                  } finally {
                    setSavingPassword(false);
                  }
                }}
              >
                <div>
                  <label className="text-slate-400">Current Password</label>
                  <input
                    type="password"
                    required
                    value={currentPasswordDraft}
                    onChange={(e) => setCurrentPasswordDraft(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 text-sm text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-slate-400">New Password (min 6 chars)</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPasswordDraft}
                    onChange={(e) => setNewPasswordDraft(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 text-sm text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-slate-400">Confirm New Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={confirmPasswordDraft}
                    onChange={(e) => setConfirmPasswordDraft(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 text-sm text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingPassword}
                  className="min-h-[42px] w-full rounded-xl bg-amber-400 text-xs font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
                >
                  {savingPassword ? 'Updating...' : 'Save New Password'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* RESET OPERATOR PASSWORD MODAL (SUPER ADMIN) */}
      {resetOpTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#121826] p-5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-amber-400" />
                <h3 className="text-base font-bold text-white">
                  Reset Password: {resetOpTarget.username}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setResetOpTarget(null)}
                className="rounded-lg bg-white/10 p-1.5 text-white hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              className="mt-4 space-y-3"
              onSubmit={async (e) => {
                e.preventDefault();
                if (resetOpPassword.length < 6) {
                  onNotify('New password must be at least 6 characters.', 'error');
                  return;
                }
                setSavingPassword(true);
                try {
                  await apiRequest(`/api/admin/operators/${resetOpTarget.id}/password`, {
                    method: 'POST',
                    authMode: 'admin',
                    body: JSON.stringify({ newPassword: resetOpPassword }),
                  });
                  setResetOpTarget(null);
                  setResetOpPassword('');
                  onNotify(`Password reset for ${resetOpTarget.username}.`, 'success');
                } catch (err) {
                  onNotify(
                    err instanceof Error ? err.message : 'Password reset failed',
                    'error'
                  );
                } finally {
                  setSavingPassword(false);
                }
              }}
            >
              <div>
                <label className="text-slate-400">New Password (min 6 chars)</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={resetOpPassword}
                  onChange={(e) => setResetOpPassword(e.target.value)}
                  className="mt-1 min-h-[40px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 text-sm text-white focus:border-amber-400 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={savingPassword}
                className="min-h-[42px] w-full rounded-xl bg-amber-400 text-xs font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
              >
                {savingPassword ? 'Resetting...' : 'Reset Operator Password'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
