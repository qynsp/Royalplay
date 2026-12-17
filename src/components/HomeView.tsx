import { ArrowRight, Bell, Crown, Lock, Sparkles, Trophy, Wallet } from 'lucide-react';
import { formatEtb } from '../lib/api';
import type {
  AnnouncementItem,
  GameRegistryItem,
  LeaderboardEntry,
  MiniAppTab,
  PaymentSettingsData,
  PlayerUser,
  WalletData,
} from '../types/royalplay';

interface HomeViewProps {
  user: PlayerUser;
  wallet: WalletData;
  paymentSettings: PaymentSettingsData;
  games: GameRegistryItem[];
  announcements: AnnouncementItem[];
  leaderboard: LeaderboardEntry[];
  onNavigate: (tab: MiniAppTab) => void;
}

const GAME_COVERS: Record<'bingo' | 'keno' | 'ludo', { img: string; accent: string; tag: string }> = {
  bingo: {
    img: '/src/assets/images/bingo_game_cover_1797323188394.jpg',
    accent: 'from-amber-500/20 to-amber-900/10',
    tag: '75-Ball · 400 Cartelas',
  },
  keno: {
    img: '/src/assets/images/keno_game_cover_1797323186788.jpg',
    accent: 'from-emerald-500/20 to-emerald-900/10',
    tag: '20/80 · Rapid Draw',
  },
  ludo: {
    img: '/src/assets/images/ludo_game_cover_1797323188839.jpg',
    accent: 'from-sky-500/20 to-sky-900/10',
    tag: '2P & 4P · Private & Quick',
  },
};

export function HomeView({
  user,
  wallet,
  paymentSettings,
  games,
  announcements,
  leaderboard,
  onNavigate,
}: HomeViewProps) {
  return (
    <div className="space-y-5">
      {/* Hero Wallet & Status Card */}
      <div className="relative overflow-hidden rounded-2xl border border-amber-400/25 bg-gradient-to-br from-[#171f33] via-[#121826] to-[#0f1420] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-amber-400/35 bg-amber-400/15">
              <img
                src="/src/assets/images/royalplay_emblem_1797323187735.jpg"
                alt="Axum Games Emblem"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = 'none';
                }}
              />
              <Crown className="h-6 w-6 text-amber-400" />
            </div>
            <div>
              <p className="text-xs font-medium text-amber-300">
                Welcome back, {user.firstName}
              </p>
              <h2 className="font-mono-num text-2xl font-extrabold text-white sm:text-3xl">
                {formatEtb(wallet.availableCents)}{' '}
                <span className="text-sm font-semibold text-amber-300">ETB</span>
              </h2>
              <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                Reserved in active games: {formatEtb(wallet.reservedCents)} ETB
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('wallet')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-400 px-4 text-xs font-bold text-slate-950 hover:bg-amber-300"
            >
              <Wallet className="h-4 w-4" />
              Deposit / Withdraw
            </button>
          </div>
        </div>

        {!paymentSettings.realMoneyEnabled && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3.5 py-2.5 text-xs text-amber-200">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              Sandbox & Compliance Hold Mode: Real-money payout settlement awaits regulatory clearance. All wallet operations remain persisted and auditable.
            </span>
          </div>
        )}
      </div>

      {/* Unified Game Cards */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold tracking-wide text-white uppercase">
            Axum Games Arena
          </h3>
          <span className="text-xs text-slate-400">One account · One shared wallet</span>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {games.map((g) => {
            const meta = GAME_COVERS[g.code] ?? GAME_COVERS.bingo;
            const disabled = !g.enabled || g.maintenanceMode;
            return (
              <div
                key={g.code}
                className="group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#121826] transition hover:border-amber-400/40"
              >
                <div className={`relative aspect-[16/9] w-full overflow-hidden bg-gradient-to-br ${meta.accent}`}>
                  <img
                    src={meta.img}
                    alt={g.displayName}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#121826] via-transparent to-transparent" />
                  <div className="absolute right-3 bottom-2 left-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-amber-300">{meta.tag}</span>
                    {disabled && (
                      <span className="rounded-md bg-rose-500/80 px-2 py-0.5 text-[10px] font-bold text-white">
                        {g.maintenanceMode ? 'Maintenance' : 'Disabled'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <h4 className="text-base font-bold text-white">{g.displayName}</h4>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-400">{g.description}</p>
                  </div>

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onNavigate(g.code)}
                    className="mt-4 inline-flex min-h-[44px] w-full items-center justify-between rounded-xl bg-white/8 px-3.5 text-xs font-bold text-white transition hover:bg-amber-400 hover:text-slate-950 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <span>{disabled ? 'Unavailable' : `Play ${g.displayName.replace(/^(Royal|Axum) /, '')}`}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Announcements & Top Winners */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Bell className="h-4 w-4 text-amber-400" />
            <span>Platform Notices</span>
          </div>
          <div className="mt-3 space-y-2.5">
            {announcements.length === 0 ? (
              <p className="text-xs text-slate-400">No active announcements.</p>
            ) : (
              announcements.slice(0, 4).map((a) => (
                <div
                  key={a.id}
                  className="rounded-xl border border-white/8 bg-[#171e2e] px-3.5 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">{a.title}</span>
                    <span className="text-[10px] font-semibold text-amber-300 uppercase">
                      {a.category}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-300">{a.message}</p>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Trophy className="h-4 w-4 text-amber-400" />
            <span>Top Players</span>
          </div>
          <div className="mt-3 space-y-2">
            {leaderboard.length === 0 ? (
              <p className="text-xs text-slate-400">Be the first winner on the leaderboard.</p>
            ) : (
              leaderboard.slice(0, 5).map((entry, idx) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between rounded-xl border border-white/8 bg-[#171e2e] px-3.5 py-2 text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-amber-400/15 font-mono-num text-[11px] font-bold text-amber-300">
                      {idx + 1}
                    </span>
                    <span className="font-semibold text-white">
                      {entry.firstName}
                      {entry.username ? ` · @${entry.username}` : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 font-mono-num">
                    <span className="text-slate-400">{entry.totalGamesWon} wins</span>
                    <span className="font-bold text-emerald-400">
                      {formatEtb(entry.totalWonCents)} ETB
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Quick Stats Footer */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: 'Games Played', value: String(user.totalGamesPlayed) },
          { label: 'Games Won', value: String(user.totalGamesWon) },
          { label: 'Total Deposited', value: `${formatEtb(wallet.totalDepositedCents)} ETB` },
          { label: 'Total Won', value: `${formatEtb(wallet.totalWonCents)} ETB` },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-xl border border-white/8 bg-[#121826] px-3.5 py-3"
          >
            <p className="text-[11px] text-slate-400">{stat.label}</p>
            <p className="mt-1 font-mono-num text-sm font-bold text-white flex items-center gap-1">
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              {stat.value}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
