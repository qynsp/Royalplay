import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Crown,
  Dices,
  Grid3X3,
  History,
  Home,
  Info,
  LayoutDashboard,
  LifeBuoy,
  Menu,
  RefreshCw,
  Shield,
  Sparkles,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest, formatEtb, getTelegramWebApp, setPlayerToken } from './lib/api';
import { connectNamespace } from './lib/socket';
import { useI18n } from './i18n/I18nContext';
import type {
  AnnouncementItem,
  GameRegistryItem,
  LeaderboardEntry,
  MiniAppTab,
  PaymentSettingsData,
  PlayerUser,
  WalletData,
} from './types/royalplay';
import { HomeView } from './components/HomeView';
import { BingoView } from './components/games/BingoView';
import { KenoView } from './components/games/KenoView';
import { LudoView } from './components/games/LudoView';
import { WalletView } from './components/WalletView';
import { HistoryView } from './components/HistoryView';
import { ProfileSupportView } from './components/ProfileSupportView';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { LanguageSelectScreen } from './components/LanguageSelectScreen';
import { LanguageSwitchButton, SoundToggleButton } from './components/ui/StateViews';

interface HomeResponse {
  user: PlayerUser;
  wallet: WalletData;
  paymentSettings: PaymentSettingsData;
  games: GameRegistryItem[];
  announcements: AnnouncementItem[];
  leaderboard: LeaderboardEntry[];
}

export default function App() {
  const { hasChosenLanguage, setLocale, t } = useI18n();
  const [isAdminRoute, setIsAdminRoute] = useState(() =>
    typeof window !== 'undefined' ? window.location.pathname.startsWith('/admin') : false
  );
  const [activeTab, setActiveTab] = useState<MiniAppTab>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [booting, setBooting] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState(false);

  const [user, setUser] = useState<PlayerUser | null>(null);
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettingsData | null>(null);
  const [games, setGames] = useState<GameRegistryItem[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);

  const [toast, setToast] = useState<{ id: number; msg: string; tone: 'info' | 'success' | 'error' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((msg: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now();
    setToast({ id, msg, tone });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 3800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const syncWalletBalances = useCallback((next: { availableCents: number; reservedCents: number }) => {
    setWallet((prev) =>
      prev
        ? {
            ...prev,
            availableCents: next.availableCents,
            reservedCents: next.reservedCents,
          }
        : prev
    );
  }, []);

  const fetchHome = useCallback(async () => {
    const home = await apiRequest<HomeResponse>('/api/home');
    setUser(home.user);
    setWallet(home.wallet);
    setPaymentSettings(home.paymentSettings);
    setGames(home.games);
    setAnnouncements(home.announcements);
    setLeaderboard(home.leaderboard);
  }, []);

  const bootstrapSession = useCallback(async () => {
    setBooting(true);
    setAuthError(null);
    const tg = getTelegramWebApp();
    if (tg) {
      tg.ready?.();
      tg.expand?.();
      tg.setHeaderColor?.('#080B12');
      tg.setBackgroundColor?.('#080B12');
    }
    try {
      const initData = tg?.initData?.trim();
      if (initData) {
        const authRes = await apiRequest<{ token: string }>('/api/auth/telegram', {
          method: 'POST',
          authMode: 'none',
          body: JSON.stringify({ initData }),
        });
        setPlayerToken(authRes.token);
      } else {
        const cfg = await apiRequest<{ previewAuthAllowed: boolean }>('/api/auth/config', {
          authMode: 'none',
        });
        if (!cfg.previewAuthAllowed) {
          setAuthError('OPEN_IN_TELEGRAM');
          setBooting(false);
          return;
        }
        const previewRes = await apiRequest<{ token: string; previewMode?: boolean }>(
          '/api/auth/preview-session',
          {
            method: 'POST',
            authMode: 'none',
            body: JSON.stringify({
              telegramId: '9001001',
              firstName: 'Axum Player',
              username: 'axum_preview',
            }),
          }
        );
        setPlayerToken(previewRes.token);
        setPreviewMode(Boolean(previewRes.previewMode));
      }
      await fetchHome();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'AUTH_FAILED');
    } finally {
      setBooting(false);
    }
  }, [fetchHome]);

  useEffect(() => {
    const onPopState = () => {
      setIsAdminRoute(window.location.pathname.startsWith('/admin'));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    bootstrapSession();
  }, [bootstrapSession]);

  useEffect(() => {
    if (!user) return;
    const coreSock = connectNamespace('/core');
    if (!coreSock) return;
    coreSock.on('wallet:update', (w: { availableCents: number; reservedCents: number }) => {
      syncWalletBalances(w);
    });
    return () => {
      coreSock.disconnect();
    };
  }, [syncWalletBalances, user]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileMenuOpen]);

  const navigateRoute = (admin: boolean) => {
    const targetPath = admin ? '/admin' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setIsAdminRoute(admin);
    setMobileMenuOpen(false);
  };

  const handleTabChange = useCallback((tab: MiniAppTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  const navTabs: Array<{ id: MiniAppTab; label: string; icon: typeof Home; group: 'main' | 'account' }> = [
    { id: 'home', label: t('nav.home'), icon: Home, group: 'main' },
    { id: 'bingo', label: t('nav.bingo'), icon: Grid3X3, group: 'main' },
    { id: 'keno', label: t('nav.keno'), icon: Sparkles, group: 'main' },
    { id: 'ludo', label: t('nav.ludo'), icon: Dices, group: 'main' },
    { id: 'wallet', label: t('nav.wallet'), icon: Wallet, group: 'account' },
    { id: 'history', label: t('nav.history'), icon: History, group: 'account' },
    { id: 'profile', label: t('nav.profile'), icon: User, group: 'account' },
    { id: 'support', label: t('nav.support'), icon: LifeBuoy, group: 'account' },
  ];

  const primaryBottomTabs: MiniAppTab[] = ['home', 'bingo', 'keno', 'ludo', 'wallet'];
  const secondaryAccountTabs = navTabs.filter(
    (item) => item.id === 'history' || item.id === 'profile' || item.id === 'support'
  );

  const isGameTab = activeTab === 'bingo' || activeTab === 'keno' || activeTab === 'ludo';

  const resolvedAuthError =
    authError === 'OPEN_IN_TELEGRAM'
      ? t('app.openInTelegram')
      : authError === 'AUTH_FAILED'
      ? t('app.authFailed')
      : authError || t('app.accountLoadFailed');

  // Show first-time language selection screen before entering the player app
  if (!isAdminRoute && !hasChosenLanguage) {
    return <LanguageSelectScreen onSelect={setLocale} />;
  }

  return (
    <div className="min-h-screen bg-[#080b12] text-slate-100">
      {/* Accessible Toast Notification */}
      {toast && (
        <div
          role={toast.tone === 'error' ? 'alert' : 'status'}
          aria-live={toast.tone === 'error' ? 'assertive' : 'polite'}
          className={`animate-toast-in fixed top-14 right-3 left-3 z-50 flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs font-medium shadow-2xl sm:top-4 sm:right-4 sm:left-auto sm:max-w-sm ${
            toast.tone === 'success'
              ? 'border-emerald-400/40 bg-[#0d221b]/95 text-emerald-100'
              : toast.tone === 'error'
              ? 'border-rose-400/40 bg-[#2a1017]/95 text-rose-100'
              : 'border-amber-400/35 bg-[#161c2c]/95 text-amber-100'
          }`}
        >
          {toast.tone === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          ) : toast.tone === 'error' ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          ) : (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          )}
          <span className="flex-1 leading-relaxed">{toast.msg}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label={t('common.dismissNotification')}
            className="shrink-0 rounded-md p-0.5 text-current/70 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {isAdminRoute ? (
        <main className="mx-auto max-w-6xl px-4 py-5">
          <AdminDashboard onBackToApp={() => navigateRoute(false)} onNotify={notify} />
        </main>
      ) : booting ? (
        <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/35 bg-amber-400/12">
            <Crown className="h-7 w-7 text-amber-400" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">Axum Games</h1>
            <p className="mt-1 text-xs text-slate-400">{t('app.preparing')}</p>
          </div>
          <div className="h-1 w-36 overflow-hidden rounded-full bg-white/10">
            <div className="h-full w-1/2 animate-pulse rounded-full bg-amber-400" />
          </div>
        </div>
      ) : authError || !user || !wallet || !paymentSettings ? (
        <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center p-6 text-center">
          <div className="panel w-full border-rose-500/30 p-6">
            <Shield className="mx-auto h-9 w-9 text-amber-400" />
            <h1 className="mt-3 text-lg font-bold text-white">{t('app.accessNotice')}</h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-300">{resolvedAuthError}</p>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
              <button
                type="button"
                onClick={bootstrapSession}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 text-xs font-bold text-slate-950 transition hover:bg-amber-300"
              >
                <RefreshCw className="h-4 w-4" />
                {t('common.retry')}
              </button>
              <button
                type="button"
                onClick={() => navigateRoute(true)}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-semibold text-white transition hover:bg-white/10"
              >
                <LayoutDashboard className="h-4 w-4 text-amber-400" />
                {t('common.adminConsole')}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="mx-auto flex min-h-screen max-w-[1440px] flex-col md:flex-row">
          {/* Sticky Desktop Sidebar */}
          <aside className="hidden w-60 shrink-0 flex-col justify-between border-r border-white/8 bg-[#0c111c] p-4 md:sticky md:top-0 md:flex md:h-screen md:overflow-y-auto lg:w-64">
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => handleTabChange('home')}
                className="flex w-full items-center gap-2.5 rounded-xl px-1.5 py-1.5 text-left transition hover:bg-white/5"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/12">
                  <Crown className="h-5 w-5 text-amber-400" />
                </div>
                <div className="min-w-0">
                  <h1 className="truncate text-base font-extrabold text-white">Axum Games</h1>
                  <p className="truncate text-[11px] text-amber-300/90">
                    {previewMode ? t('app.previewSession') : user.firstName}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleTabChange('wallet')}
                className="block w-full rounded-xl border border-white/10 bg-[#121928] p-3 text-left transition hover:border-amber-400/35"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[11px] font-medium text-slate-400">
                    {t('app.availableBalance')}
                  </span>
                  <span className="shrink-0 text-[11px] font-semibold text-amber-400">
                    {t('nav.wallet')}
                  </span>
                </div>
                <p className="mt-0.5 font-mono-num text-lg font-extrabold text-white">
                  {formatEtb(wallet.availableCents)}{' '}
                  <span className="text-xs font-semibold text-amber-400">{t('common.etb')}</span>
                </p>
                {wallet.reservedCents > 0 && (
                  <p className="mt-0.5 font-mono-num text-[11px] text-slate-400">
                    {t('app.inPlay')}: {formatEtb(wallet.reservedCents)} {t('common.etb')}
                  </p>
                )}
              </button>

              <nav aria-label={t('app.navGames')} className="space-y-1">
                <p className="px-2.5 pb-1 text-[11px] font-semibold text-slate-500">
                  {t('app.navGames')}
                </p>
                {navTabs
                  .filter((item) => item.group === 'main')
                  .map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleTabChange(item.id)}
                        aria-current={active ? 'page' : undefined}
                        className={`flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-xs font-semibold transition ${
                          active
                            ? 'bg-amber-400 text-slate-950'
                            : 'text-slate-300 hover:bg-white/6 hover:text-white'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
              </nav>

              <nav aria-label={t('app.navAccount')} className="space-y-1">
                <p className="px-2.5 pb-1 text-[11px] font-semibold text-slate-500">
                  {t('app.navAccount')}
                </p>
                {navTabs
                  .filter((item) => item.group === 'account')
                  .map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleTabChange(item.id)}
                        aria-current={active ? 'page' : undefined}
                        className={`flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-xs font-semibold transition ${
                          active
                            ? 'bg-amber-400 text-slate-950'
                            : 'text-slate-300 hover:bg-white/6 hover:text-white'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
              </nav>
            </div>

            <div className="mt-4 space-y-2 border-t border-white/8 pt-3">
              <div className="flex items-center justify-between gap-2">
                <SoundToggleButton compact />
                <LanguageSwitchButton />
              </div>
              <button
                type="button"
                onClick={() => navigateRoute(true)}
                className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 text-xs font-semibold text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                <LayoutDashboard className="h-4 w-4 shrink-0 text-amber-400" />
                <span className="truncate">{t('common.adminConsole')}</span>
              </button>
            </div>
          </aside>

          {/* Main Workspace */}
          <div className="flex min-w-0 flex-1 flex-col pb-[68px] md:pb-6">
            {/* Compact Mobile Header (52px, ≥44px touch targets) */}
            <header className="sticky top-0 z-30 flex h-[52px] items-center justify-between gap-2 border-b border-white/8 bg-[#080b12]/95 px-3 backdrop-blur md:hidden">
              <button
                type="button"
                onClick={() => handleTabChange('home')}
                className="flex min-h-[44px] min-w-0 items-center gap-2 rounded-lg pr-1"
              >
                <Crown className="h-5 w-5 shrink-0 text-amber-400" />
                <span className="truncate text-sm font-extrabold text-white">Axum Games</span>
              </button>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleTabChange('wallet')}
                  className="inline-flex min-h-[40px] items-center whitespace-nowrap rounded-xl border border-amber-400/35 bg-amber-400/12 px-2.5 font-mono-num text-xs font-bold text-amber-300 transition hover:bg-amber-400/20"
                >
                  {formatEtb(wallet.availableCents)} {t('common.etb')}
                </button>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen((v) => !v)}
                  aria-expanded={mobileMenuOpen}
                  aria-label={t('common.openAccountMenu')}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-200 transition hover:bg-white/10"
                >
                  {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
                </button>
              </div>
            </header>

            {/* Mobile Account & Quick Menu Sheet */}
            {mobileMenuOpen && (
              <div
                className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px] md:hidden"
                onClick={() => setMobileMenuOpen(false)}
              >
                <div
                  className="animate-fade-in absolute top-[52px] right-0 left-0 border-b border-white/10 bg-[#0e1421] p-3 shadow-2xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#141c2d] px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-white">{user.firstName}</p>
                      <p className="truncate text-[11px] text-slate-400">
                        {wallet.reservedCents > 0
                          ? `${t('app.inPlay')}: ${formatEtb(wallet.reservedCents)} ${t('common.etb')}`
                          : previewMode
                          ? t('app.previewSession')
                          : t('app.verifiedTelegram')}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <LanguageSwitchButton compact />
                      <SoundToggleButton compact />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {secondaryAccountTabs.map((item) => {
                      const Icon = item.icon;
                      const active = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleTabChange(item.id)}
                          className={`flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3 text-xs font-semibold transition ${
                            active
                              ? 'border-amber-400/40 bg-amber-400/15 text-amber-300'
                              : 'border-white/8 bg-white/[0.03] text-slate-200 hover:bg-white/8'
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => navigateRoute(true)}
                      className="flex min-h-[44px] items-center gap-2.5 rounded-xl border border-white/8 bg-white/[0.03] px-3 text-xs font-semibold text-amber-300 transition hover:bg-white/8"
                    >
                      <LayoutDashboard className="h-4 w-4 shrink-0" />
                      <span className="truncate">{t('common.admin')}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            <main
              className={`mx-auto w-full flex-1 px-3 py-3 sm:px-5 sm:py-5 lg:px-6 ${
                isGameTab ? 'max-w-[1160px]' : 'max-w-5xl'
              }`}
            >
              {activeTab === 'home' && (
                <HomeView
                  user={user}
                  wallet={wallet}
                  paymentSettings={paymentSettings}
                  games={games}
                  announcements={announcements}
                  leaderboard={leaderboard}
                  onNavigate={handleTabChange}
                />
              )}
              {activeTab === 'bingo' && (
                <BingoView
                  userId={user.id}
                  wallet={wallet}
                  onWalletSync={syncWalletBalances}
                  onNotify={notify}
                />
              )}
              {activeTab === 'keno' && (
                <KenoView
                  wallet={wallet}
                  onWalletSync={syncWalletBalances}
                  onNotify={notify}
                />
              )}
              {activeTab === 'ludo' && (
                <LudoView
                  userId={user.id}
                  wallet={wallet}
                  onWalletSync={syncWalletBalances}
                  onNotify={notify}
                />
              )}
              {activeTab === 'wallet' && (
                <WalletView onWalletSync={syncWalletBalances} onNotify={notify} />
              )}
              {activeTab === 'history' && <HistoryView userId={user.id} onNotify={notify} />}
              {(activeTab === 'profile' || activeTab === 'support') && (
                <ProfileSupportView
                  mode={activeTab}
                  user={user}
                  wallet={wallet}
                  onNotify={notify}
                />
              )}
            </main>
          </div>

          {/* Mobile Bottom Navigation Bar */}
          <nav
            aria-label="Primary navigation"
            className="safe-pb fixed right-0 bottom-0 left-0 z-30 grid grid-cols-5 border-t border-white/10 bg-[#0c111c]/95 px-1 pt-1 backdrop-blur md:hidden"
          >
            {primaryBottomTabs.map((tabId) => {
              const item = navTabs.find((x) => x.id === tabId)!;
              const Icon = item.icon;
              const active = activeTab === tabId;
              return (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => handleTabChange(tabId)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 text-[11px] font-semibold transition ${
                    active ? 'text-amber-400' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {active && (
                    <span className="absolute top-0 h-0.5 w-6 rounded-full bg-amber-400" />
                  )}
                  <Icon className="h-[18px] w-[18px]" />
                  <span className="max-w-full truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      )}
    </div>
  );
}
