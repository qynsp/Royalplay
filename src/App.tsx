import { useCallback, useEffect, useState } from 'react';
import {
  Crown,
  Dices,
  Grid3X3,
  History,
  Home,
  LayoutDashboard,
  LifeBuoy,
  Shield,
  Sparkles,
  User,
  Wallet,
} from 'lucide-react';
import { apiRequest, formatEtb, getTelegramWebApp, setPlayerToken } from './lib/api';
import { connectNamespace } from './lib/socket';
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

interface HomeResponse {
  user: PlayerUser;
  wallet: WalletData;
  paymentSettings: PaymentSettingsData;
  games: GameRegistryItem[];
  announcements: AnnouncementItem[];
  leaderboard: LeaderboardEntry[];
}

export default function App() {
  const [isAdminRoute, setIsAdminRoute] = useState(() =>
    typeof window !== 'undefined' ? window.location.pathname.startsWith('/admin') : false
  );
  const [activeTab, setActiveTab] = useState<MiniAppTab>('home');

  const [booting, setBooting] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState(false);

  const [user, setUser] = useState<PlayerUser | null>(null);
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettingsData | null>(null);
  const [games, setGames] = useState<GameRegistryItem[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);

  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);

  const notify = useCallback((msg: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setToast({ msg, tone });
    setTimeout(() => {
      setToast((curr) => (curr?.msg === msg ? null : curr));
    }, 3600);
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

  useEffect(() => {
    const onPopState = () => {
      setIsAdminRoute(window.location.pathname.startsWith('/admin'));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const tg = getTelegramWebApp();
    if (tg) {
      tg.ready?.();
      tg.expand?.();
      tg.setHeaderColor?.('#0A0D14');
      tg.setBackgroundColor?.('#0A0D14');
    }

    const bootstrapSession = async () => {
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
            setAuthError('Open Axum Games inside the official Telegram Mini App to continue.');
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
        setAuthError(err instanceof Error ? err.message : 'Unable to authenticate Axum Games session.');
      } finally {
        setBooting(false);
      }
    };

    bootstrapSession();
  }, [fetchHome]);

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

  const navigateRoute = (admin: boolean) => {
    const targetPath = admin ? '/admin' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setIsAdminRoute(admin);
  };

  const navTabs: Array<{ id: MiniAppTab; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'bingo', label: 'Bingo', icon: Grid3X3 },
    { id: 'keno', label: 'Keno', icon: Sparkles },
    { id: 'ludo', label: 'Ludo', icon: Dices },
    { id: 'wallet', label: 'Wallet', icon: Wallet },
    { id: 'history', label: 'History', icon: History },
    { id: 'profile', label: 'Profile', icon: User },
    { id: 'support', label: 'Support', icon: LifeBuoy },
  ];

  const primaryBottomTabs: MiniAppTab[] = ['home', 'bingo', 'keno', 'ludo', 'wallet'];

  return (
    <div className="min-h-screen bg-[#0a0d14] text-slate-100">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed top-4 right-4 z-50 max-w-sm rounded-xl border px-4 py-3 text-xs font-semibold shadow-xl ${
            toast.tone === 'success'
              ? 'border-emerald-400/40 bg-emerald-950/95 text-emerald-200'
              : toast.tone === 'error'
              ? 'border-rose-400/40 bg-rose-950/95 text-rose-200'
              : 'border-amber-400/40 bg-[#151c2c]/95 text-amber-200'
          }`}
        >
          {toast.msg}
        </div>
      )}

      {isAdminRoute ? (
        <main className="mx-auto max-w-6xl px-4 py-5">
          <AdminDashboard onBackToApp={() => navigateRoute(false)} onNotify={notify} />
        </main>
      ) : booting ? (
        <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/35 bg-amber-400/15">
            <Crown className="h-7 w-7 text-amber-400" />
          </div>
          <h1 className="text-xl font-bold text-white">Axum Games</h1>
          <p className="text-xs text-slate-400">Initializing unified account & shared wallet...</p>
        </div>
      ) : authError || !user || !wallet || !paymentSettings ? (
        <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center p-6 text-center">
          <div className="rounded-2xl border border-rose-500/30 bg-[#121826] p-6">
            <Shield className="mx-auto h-8 w-8 text-amber-400" />
            <h1 className="mt-3 text-lg font-bold text-white">Axum Games Access Notice</h1>
            <p className="mt-1.5 text-xs text-slate-300">
              {authError || 'Unable to load your player account.'}
            </p>
            <button
              type="button"
              onClick={() => navigateRoute(true)}
              className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-semibold text-white hover:bg-white/10"
            >
              <LayoutDashboard className="h-4 w-4 text-amber-400" />
              Open Admin Console
            </button>
          </div>
        </div>
      ) : (
        <div className="mx-auto flex min-h-screen max-w-7xl flex-col md:flex-row">
          {/* Desktop Sidebar */}
          <aside className="hidden w-64 shrink-0 flex-col justify-between border-r border-white/8 bg-[#0e131e] p-4 md:flex">
            <div>
              <div className="flex items-center gap-2.5 px-2 py-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/15">
                  <Crown className="h-5 w-5 text-amber-400" />
                </div>
                <div>
                  <h1 className="text-base font-extrabold text-white">Axum Games</h1>
                  <p className="text-[11px] text-amber-300">
                    {previewMode ? 'Preview Session' : 'Telegram Mini App'}
                  </p>
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-white/10 bg-[#141b2b] p-3">
                <p className="text-[11px] text-slate-400">Shared Balance</p>
                <p className="font-mono-num text-lg font-extrabold text-white">
                  {formatEtb(wallet.availableCents)}{' '}
                  <span className="text-xs text-amber-400">ETB</span>
                </p>
                <p className="font-mono-num text-[11px] text-slate-400">
                  Reserved: {formatEtb(wallet.reservedCents)} ETB
                </p>
              </div>

              <nav className="mt-4 space-y-1">
                {navTabs.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      className={`flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-xs font-bold transition ${
                        active
                          ? 'bg-amber-400 text-slate-950'
                          : 'text-slate-300 hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      {item.label}
                    </button>
                  );
                })}
              </nav>
            </div>

            <button
              type="button"
              onClick={() => navigateRoute(true)}
              className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 text-xs font-semibold text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <LayoutDashboard className="h-4 w-4 text-amber-400" />
              Admin Console
            </button>
          </aside>

          {/* Main Workspace */}
          <div className="flex flex-1 flex-col pb-20 md:pb-6">
            {/* Mobile Compact Header */}
            <header className="sticky top-0 z-30 flex items-center justify-between border-b border-white/8 bg-[#0a0d14]/95 px-4 py-2.5 backdrop-blur md:hidden">
              <div className="flex items-center gap-2">
                <Crown className="h-5 w-5 text-amber-400" />
                <span className="text-sm font-extrabold text-white">Axum Games</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('wallet')}
                  className="rounded-xl border border-amber-400/35 bg-amber-400/15 px-2.5 py-1.5 font-mono-num text-xs font-bold text-amber-300"
                >
                  {formatEtb(wallet.availableCents)} ETB
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('history')}
                  className="rounded-xl border border-white/10 bg-white/5 p-2 text-slate-300"
                  aria-label="History"
                >
                  <History className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('profile')}
                  className="rounded-xl border border-white/10 bg-white/5 p-2 text-slate-300"
                  aria-label="Profile"
                >
                  <User className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('support')}
                  className="rounded-xl border border-white/10 bg-white/5 p-2 text-slate-300"
                  aria-label="Support"
                >
                  <LifeBuoy className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => navigateRoute(true)}
                  className="rounded-xl border border-white/10 bg-white/5 p-2 text-amber-300"
                  aria-label="Admin Console"
                >
                  <LayoutDashboard className="h-4 w-4" />
                </button>
              </div>
            </header>

            <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6">
              {activeTab === 'home' && (
                <HomeView
                  user={user}
                  wallet={wallet}
                  paymentSettings={paymentSettings}
                  games={games}
                  announcements={announcements}
                  leaderboard={leaderboard}
                  onNavigate={setActiveTab}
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

          {/* Mobile Sticky Bottom Bar (< 15% viewport height) */}
          <nav className="safe-pb fixed right-0 bottom-0 left-0 z-40 grid grid-cols-5 border-t border-white/10 bg-[#0e131e]/95 px-1 pt-1.5 backdrop-blur md:hidden">
            {primaryBottomTabs.map((tabId) => {
              const item = navTabs.find((t) => t.id === tabId)!;
              const Icon = item.icon;
              const active = activeTab === tabId;
              return (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setActiveTab(tabId)}
                  className={`flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold ${
                    active ? 'text-amber-400' : 'text-slate-400'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      )}
    </div>
  );
}
