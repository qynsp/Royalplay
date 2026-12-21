import { useState } from 'react';
import { ArrowRight, Bell, Crown, Lock, Trophy, Wallet } from 'lucide-react';
import { formatEtb } from '../lib/api';
import { useI18n } from '../i18n/I18nContext';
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

export function HomeView({
  user,
  wallet,
  paymentSettings,
  games,
  announcements,
  leaderboard,
  onNavigate,
}: HomeViewProps) {
  const { locale, t } = useI18n();
  const [emblemFailed, setEmblemFailed] = useState(false);

  const gameMeta: Record<
    'bingo' | 'keno' | 'ludo',
    { img: string; accent: string; tag: string; name: string; desc: string }
  > = {
    bingo: {
      img: '/src/assets/images/bingo_game_cover_1797323188394.jpg',
      accent: 'from-amber-500/20 to-amber-950/20',
      tag: t('home.tagBingo'),
      name: t('nav.bingo'),
      desc: t('home.descBingo'),
    },
    keno: {
      img: '/src/assets/images/keno_game_cover_1797323186788.jpg',
      accent: 'from-emerald-500/20 to-emerald-950/20',
      tag: t('home.tagKeno'),
      name: t('nav.keno'),
      desc: t('home.descKeno'),
    },
    ludo: {
      img: '/src/assets/images/ludo_game_cover_1797323188839.jpg',
      accent: 'from-sky-500/20 to-sky-950/20',
      tag: t('home.tagLudo'),
      name: t('nav.ludo'),
      desc: t('home.descLudo'),
    },
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Hero Wallet & Quick Actions */}
      <div className="panel bg-gradient-to-br from-[#161f33] via-[#101624] to-[#0c111c] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-amber-400/35 bg-amber-400/12">
              {emblemFailed ? (
                <Crown className="h-6 w-6 text-amber-400" />
              ) : (
                <img
                  src="/src/assets/images/royalplay_emblem_1797323187735.jpg"
                  alt="Axum Games"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                  onError={() => setEmblemFailed(true)}
                />
              )}
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-amber-300/90">
                {t('home.welcomeBack', { name: user.firstName })}
              </p>
              <h2 className="font-mono-num text-2xl font-extrabold text-white sm:text-3xl">
                {formatEtb(wallet.availableCents)}{' '}
                <span className="text-sm font-semibold text-amber-300">{t('common.etb')}</span>
              </h2>
              <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                {wallet.reservedCents > 0
                  ? t('home.reservedInGames', { amount: formatEtb(wallet.reservedCents) })
                  : t('home.sharedBalanceHint')}
              </p>
            </div>
          </div>

          <div className="flex w-full items-center gap-2 sm:w-auto">
            <button
              type="button"
              onClick={() => onNavigate('wallet')}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-amber-400 px-4 text-xs font-bold text-slate-950 transition hover:bg-amber-300 sm:flex-initial"
            >
              <Wallet className="h-4 w-4 shrink-0" />
              <span>{t('home.depositWithdraw')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center whitespace-nowrap rounded-xl border border-white/12 bg-white/5 px-3.5 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
            >
              {t('home.ledger')}
            </button>
          </div>
        </div>

        {!paymentSettings.realMoneyEnabled && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{t('home.sandboxNotice')}</span>
          </div>
        )}
      </div>

      {/* Unified Game Lobby */}
      <div>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-base font-bold text-white">{t('home.chooseGame')}</h3>
          <span className="text-xs text-slate-400">{t('home.oneAccountWallet')}</span>
        </div>

        <div className="grid gap-3.5 md:grid-cols-3 md:gap-4">
          {games.map((g) => {
            const meta = gameMeta[g.code] ?? gameMeta.bingo;
            const disabled = !g.enabled || g.maintenanceMode;
            const displayTitle = locale === 'am' ? `Axum ${meta.name}` : g.displayName;
            const displayDesc = locale === 'am' ? meta.desc : g.description;
            return (
              <div
                key={g.code}
                className="panel group flex flex-col overflow-hidden transition hover:border-amber-400/40"
              >
                <div className={`relative aspect-[16/9] w-full overflow-hidden bg-gradient-to-br ${meta.accent}`}>
                  <img
                    src={meta.img}
                    alt={displayTitle}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0f1522] via-[#0f1522]/15 to-transparent" />
                  <div className="absolute right-3 bottom-2 left-3 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-amber-300">{meta.tag}</span>
                    {disabled && (
                      <span className="font-semibold text-rose-300">
                        {g.maintenanceMode ? t('home.maintenance') : t('home.unavailable')}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <h4 className="text-base font-bold text-white">{displayTitle}</h4>
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-400">
                      {displayDesc}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onNavigate(g.code)}
                    className="mt-4 inline-flex min-h-[44px] w-full items-center justify-between rounded-xl bg-white/8 px-3.5 text-xs font-bold text-white transition hover:bg-amber-400 hover:text-slate-950 disabled:opacity-45"
                  >
                    <span>
                      {disabled
                        ? t('home.currentlyUnavailable')
                        : t('home.playGame', { name: meta.name })}
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Account Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: t('home.statPlayed'), value: String(user.totalGamesPlayed) },
          { label: t('home.statWon'), value: String(user.totalGamesWon) },
          {
            label: t('home.statDeposited'),
            value: `${formatEtb(wallet.totalDepositedCents)} ${t('common.etb')}`,
          },
          {
            label: t('home.statTotalWon'),
            value: `${formatEtb(wallet.totalWonCents)} ${t('common.etb')}`,
          },
        ].map((stat) => (
          <div key={stat.label} className="panel px-3.5 py-3">
            <p className="text-[11px] font-medium text-slate-400">{stat.label}</p>
            <p className="mt-1 font-mono-num text-sm font-bold text-white sm:text-base">
              {stat.value}
            </p>
          </div>
        ))}
      </div>

      {/* Notices & Top Players */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Bell className="h-4 w-4 shrink-0 text-amber-400" />
            <span>{t('home.notices')}</span>
          </div>
          {announcements.length === 0 ? (
            <p className="mt-3 text-xs text-slate-400">{t('home.noNotices')}</p>
          ) : (
            <div className="mt-3 divide-y divide-white/6">
              {announcements.slice(0, 4).map((a) => (
                <div key={a.id} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs font-bold text-white">{a.title}</span>
                    <span className="shrink-0 text-[11px] font-medium capitalize text-amber-300/90">
                      {a.category}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-300">{a.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Trophy className="h-4 w-4 shrink-0 text-amber-400" />
            <span>{t('home.topPlayers')}</span>
          </div>
          {leaderboard.length === 0 ? (
            <p className="mt-3 text-xs text-slate-400">{t('home.noLeaderboard')}</p>
          ) : (
            <div className="mt-3 divide-y divide-white/6">
              {leaderboard.slice(0, 5).map((entry, idx) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-3 py-2.5 text-xs first:pt-0 last:pb-0"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="w-5 shrink-0 font-mono-num text-xs font-bold text-amber-400">
                      {idx + 1}.
                    </span>
                    <span className="truncate font-semibold text-white">
                      {entry.firstName}
                      {entry.username ? (
                        <span className="font-normal text-slate-400"> · @{entry.username}</span>
                      ) : null}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5 font-mono-num">
                    <span className="text-slate-400">
                      {t('home.winsCount', { count: entry.totalGamesWon })}
                    </span>
                    <span className="font-bold text-emerald-400">
                      {formatEtb(entry.totalWonCents)} {t('common.etb')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
