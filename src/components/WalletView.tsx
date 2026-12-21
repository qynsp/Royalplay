import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  CheckCircle2,
  Copy,
  ImagePlus,
  Lock,
  RefreshCw,
  Ticket,
  Trash2,
} from 'lucide-react';
import { apiRequest, formatEtb, formatShortDate } from '../lib/api';
import { useI18n } from '../i18n/I18nContext';
import type {
  DepositRecord,
  PaymentSettingsData,
  WalletData,
  WithdrawalRecord,
} from '../types/royalplay';
import { LoadingPanel } from './ui/StateViews';

interface WalletViewProps {
  onWalletSync: (w: { availableCents: number; reservedCents: number }) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface WalletResponse {
  wallet: WalletData;
  deposits: DepositRecord[];
  withdrawals: WithdrawalRecord[];
  paymentSettings: PaymentSettingsData;
}

function getStatusClass(status: string): string {
  if (status === 'approved' || status === 'completed') return 'text-emerald-400';
  if (status === 'rejected') return 'text-rose-300';
  return 'text-amber-300';
}

export function WalletView({ onWalletSync, onNotify }: WalletViewProps) {
  const { t } = useI18n();
  const [data, setData] = useState<WalletResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [actionTab, setActionTab] = useState<'deposit' | 'withdraw' | 'voucher'>('deposit');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Deposit Form
  const [depMethod, setDepMethod] = useState<'telebirr' | 'cbe_birr'>('telebirr');
  const [depAmount, setDepAmount] = useState('100');
  const [depTxRef, setDepTxRef] = useState('');
  const [depPhone, setDepPhone] = useState('');
  const [depScreenshot, setDepScreenshot] = useState<string>('');
  const [submittingDep, setSubmittingDep] = useState(false);

  // Withdraw Form
  const [wdMethod, setWdMethod] = useState<'telebirr' | 'cbe_birr'>('telebirr');
  const [wdAmount, setWdAmount] = useState('100');
  const [wdAccountNumber, setWdAccountNumber] = useState('');
  const [wdAccountName, setWdAccountName] = useState('');
  const [submittingWd, setSubmittingWd] = useState(false);

  // Voucher Form
  const [voucherCode, setVoucherCode] = useState('');
  const [claimingVoucher, setClaimingVoucher] = useState(false);

  const translateStatus = (status: string): string => {
    switch (status) {
      case 'approved':
        return t('wallet.statusApproved');
      case 'completed':
        return t('wallet.statusCompleted');
      case 'rejected':
        return t('wallet.statusRejected');
      case 'pending':
        return t('wallet.statusPending');
      default:
        return status;
    }
  };

  const loadWallet = useCallback(
    async (isManual = false) => {
      if (isManual) setSyncing(true);
      try {
        const res = await apiRequest<WalletResponse>('/api/wallet');
        setData(res);
        onWalletSync({
          availableCents: res.wallet.availableCents,
          reservedCents: res.wallet.reservedCents,
        });
      } catch (err) {
        onNotify(err instanceof Error ? err.message : t('wallet.errLoad'), 'error');
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [onNotify, onWalletSync, t]
  );

  useEffect(() => {
    loadWallet();
  }, [loadWallet]);

  const copyValue = (key: string, value: string, message: string) => {
    navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    onNotify(message, 'success');
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
  };

  const handleScreenshotChange = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1_800_000) {
      onNotify(t('wallet.errScreenshotSize'), 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setDepScreenshot(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingDep) return;
    setSubmittingDep(true);
    try {
      await apiRequest('/api/wallet/deposit', {
        method: 'POST',
        body: JSON.stringify({
          method: depMethod,
          amountEtb: Number(depAmount),
          transactionRef: depTxRef.trim(),
          senderPhone: depPhone.trim() || undefined,
          screenshotData: depScreenshot || undefined,
        }),
      });
      onNotify(t('wallet.depositSubmitted'), 'success');
      setDepTxRef('');
      setDepScreenshot('');
      await loadWallet();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('wallet.errDeposit'), 'error');
    } finally {
      setSubmittingDep(false);
    }
  };

  const handleSubmitWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingWd) return;
    setSubmittingWd(true);
    try {
      const res = await apiRequest<{ wallet: WalletData }>('/api/wallet/withdraw', {
        method: 'POST',
        body: JSON.stringify({
          method: wdMethod,
          amountEtb: Number(wdAmount),
          accountNumber: wdAccountNumber.trim(),
          accountName: wdAccountName.trim(),
        }),
      });
      onWalletSync({
        availableCents: res.wallet.availableCents,
        reservedCents: res.wallet.reservedCents,
      });
      onNotify(t('wallet.withdrawSubmitted'), 'success');
      setWdAccountNumber('');
      await loadWallet();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('wallet.errWithdraw'), 'error');
    } finally {
      setSubmittingWd(false);
    }
  };

  const handleClaimVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (claimingVoucher || !voucherCode.trim()) return;
    setClaimingVoucher(true);
    try {
      const res = await apiRequest<{ amountCents: number; wallet: WalletData }>(
        '/api/wallet/claim-voucher',
        {
          method: 'POST',
          body: JSON.stringify({ code: voucherCode.trim() }),
        }
      );
      onWalletSync({
        availableCents: res.wallet.availableCents,
        reservedCents: res.wallet.reservedCents,
      });
      onNotify(t('wallet.voucherCredited', { amount: formatEtb(res.amountCents) }), 'success');
      setVoucherCode('');
      await loadWallet();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t('wallet.errVoucher'), 'error');
    } finally {
      setClaimingVoucher(false);
    }
  };

  if (loading || !data) {
    return <LoadingPanel label={t('wallet.loading')} />;
  }

  const { wallet, deposits, withdrawals, paymentSettings } = data;
  const quickDepositAmounts = [50, 100, 250, 500].filter(
    (a) => a * 100 >= paymentSettings.minDepositCents && a * 100 <= paymentSettings.maxDepositCents
  );
  const wdAmountCents = Math.round(Number(wdAmount || 0) * 100);
  const wdExceedsBalance = wdAmountCents > wallet.availableCents;

  return (
    <div className="space-y-4">
      {/* Balance Summary */}
      <div className="panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="grid grid-cols-2 gap-6 sm:gap-10">
            <div>
              <p className="text-xs text-slate-400">{t('wallet.available')}</p>
              <p className="mt-1 font-mono-num text-xl font-extrabold text-white sm:text-2xl">
                {formatEtb(wallet.availableCents)}{' '}
                <span className="text-xs font-semibold text-amber-400">{t('common.etb')}</span>
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">{t('wallet.reserved')}</p>
              <p className="mt-1 font-mono-num text-xl font-bold text-amber-300 sm:text-2xl">
                {formatEtb(wallet.reservedCents)}{' '}
                <span className="text-xs font-semibold text-slate-400">{t('common.etb')}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={syncing}
            onClick={() => loadWallet(true)}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {t('common.refresh')}
          </button>
        </div>

        {!paymentSettings.realMoneyEnabled && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{t('wallet.sandboxNotice')}</span>
          </div>
        )}
      </div>

      {/* Action Switcher */}
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-white/8 bg-[#0f1522] p-1.5">
        {[
          { id: 'deposit' as const, label: t('wallet.tabDeposit'), icon: ArrowDownToLine },
          { id: 'withdraw' as const, label: t('wallet.tabWithdraw'), icon: ArrowUpFromLine },
          { id: 'voucher' as const, label: t('wallet.tabVoucher'), icon: Ticket },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = actionTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActionTab(tab.id)}
              className={`inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2 text-xs font-bold transition ${
                active ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:bg-white/5'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* DEPOSIT FORM */}
      {actionTab === 'deposit' && (
        <div className="panel p-4 sm:p-5">
          <h3 className="text-base font-bold text-white">{t('wallet.manualDepositTitle')}</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            {paymentSettings.paymentInstructions}
          </p>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {paymentSettings.telebirrEnabled && (
              <div
                className={`rounded-xl border p-3.5 transition ${
                  depMethod === 'telebirr'
                    ? 'border-amber-400 bg-amber-400/10'
                    : 'border-white/10 bg-[#141c2d]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setDepMethod('telebirr')}
                    className="flex-1 text-left"
                  >
                    <span className="text-xs font-bold text-amber-300">
                      {t('wallet.telebirrTreasury')}
                    </span>
                    <p className="mt-1 font-mono-num text-base font-bold text-white">
                      {paymentSettings.telebirrNumber}
                    </p>
                    <p className="text-xs text-slate-400">{paymentSettings.telebirrName}</p>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      copyValue('telebirr', paymentSettings.telebirrNumber, t('wallet.telebirrCopied'))
                    }
                    className="inline-flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-lg bg-white/8 text-slate-200 transition hover:bg-white/15"
                    aria-label={t('wallet.copyTelebirr')}
                  >
                    {copiedKey === 'telebirr' ? (
                      <Check className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            )}

            {paymentSettings.cbeEnabled && (
              <div
                className={`rounded-xl border p-3.5 transition ${
                  depMethod === 'cbe_birr'
                    ? 'border-amber-400 bg-amber-400/10'
                    : 'border-white/10 bg-[#141c2d]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setDepMethod('cbe_birr')}
                    className="flex-1 text-left"
                  >
                    <span className="text-xs font-bold text-emerald-300">
                      {t('wallet.cbeTreasury')}
                    </span>
                    <p className="mt-1 font-mono-num text-base font-bold text-white">
                      {paymentSettings.cbeBirrNumber}
                    </p>
                    <p className="text-xs text-slate-400">{paymentSettings.cbeBirrName}</p>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      copyValue('cbe', paymentSettings.cbeBirrNumber, t('wallet.cbeCopied'))
                    }
                    className="inline-flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-lg bg-white/8 text-slate-200 transition hover:bg-white/15"
                    aria-label={t('wallet.copyCbe')}
                  >
                    {copiedKey === 'cbe' ? (
                      <Check className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>

          <form onSubmit={handleSubmitDeposit} className="mt-4 space-y-3.5">
            {quickDepositAmounts.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {quickDepositAmounts.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setDepAmount(String(amt))}
                    className={`min-h-[36px] rounded-lg px-3 font-mono-num text-xs font-semibold transition ${
                      depAmount === String(amt)
                        ? 'bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/50'
                        : 'border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {amt} {t('common.etb')}
                  </button>
                ))}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-slate-400">
                  {t('wallet.amountRange', {
                    min: formatEtb(paymentSettings.minDepositCents),
                    max: formatEtb(paymentSettings.maxDepositCents),
                  })}
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={depAmount}
                  onChange={(e) => setDepAmount(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0c121e] px-3 font-mono-num text-sm text-white focus:border-amber-400"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400">{t('wallet.txRef')}</label>
                <input
                  type="text"
                  required
                  value={depTxRef}
                  onChange={(e) => setDepTxRef(e.target.value)}
                  placeholder={t('wallet.txRefPlaceholder')}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0c121e] px-3 font-mono-num text-sm text-white placeholder:text-slate-500 focus:border-amber-400"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-slate-400">{t('wallet.senderPhone')}</label>
                <input
                  type="text"
                  value={depPhone}
                  onChange={(e) => setDepPhone(e.target.value)}
                  placeholder="09..."
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0c121e] px-3 font-mono-num text-sm text-white placeholder:text-slate-500 focus:border-amber-400"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400">
                  {t('wallet.receiptScreenshot')}{' '}
                  {paymentSettings.requireScreenshot ? '*' : t('wallet.optional')}
                </label>
                <label className="mt-1 flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 bg-[#0c121e] px-3 text-xs font-medium text-slate-300 transition hover:border-amber-400">
                  <ImagePlus className="h-4 w-4 shrink-0 text-amber-400" />
                  <span className="truncate">
                    {depScreenshot ? t('wallet.replaceReceipt') : t('wallet.uploadReceipt')}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleScreenshotChange(e.target.files?.[0])}
                  />
                </label>
              </div>
            </div>

            {depScreenshot && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#141c2d] p-2.5">
                <div className="flex items-center gap-3">
                  <img
                    src={depScreenshot}
                    alt={t('wallet.receiptScreenshot')}
                    className="h-12 w-12 rounded-lg object-cover"
                  />
                  <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                    <CheckCircle2 className="h-4 w-4 shrink-0" /> {t('wallet.receiptReady')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setDepScreenshot('')}
                  aria-label={t('wallet.removeScreenshot')}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/15"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t('common.remove')}
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={submittingDep || !paymentSettings.depositsEnabled}
              className="min-h-[46px] w-full rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-45"
            >
              {submittingDep
                ? t('wallet.submitting')
                : !paymentSettings.depositsEnabled
                ? t('wallet.depositsDisabled')
                : t('wallet.submitDeposit')}
            </button>
          </form>
        </div>
      )}

      {/* WITHDRAW FORM */}
      {actionTab === 'withdraw' && (
        <div className="panel p-4 sm:p-5">
          <h3 className="text-base font-bold text-white">{t('wallet.withdrawTitle')}</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            {t('wallet.withdrawDesc', { min: formatEtb(paymentSettings.minWithdrawalCents) })}
          </p>

          <form onSubmit={handleSubmitWithdraw} className="mt-4 space-y-3.5">
            <div className="grid grid-cols-2 gap-2">
              {(['telebirr', 'cbe_birr'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setWdMethod(m)}
                  className={`min-h-[44px] rounded-xl text-xs font-bold transition ${
                    wdMethod === m
                      ? 'bg-amber-400 text-slate-950'
                      : 'border border-white/10 bg-[#141c2d] text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {m === 'telebirr' ? 'Telebirr' : 'CBE Birr'}
                </button>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="text-xs font-medium text-slate-400">{t('wallet.amountEtb')}</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={wdAmount}
                  onChange={(e) => setWdAmount(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0c121e] px-3 font-mono-num text-sm text-white focus:border-amber-400"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400">{t('wallet.accountPhone')}</label>
                <input
                  type="text"
                  required
                  value={wdAccountNumber}
                  onChange={(e) => setWdAccountNumber(e.target.value)}
                  placeholder="09... / 1000..."
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0c121e] px-3 font-mono-num text-sm text-white focus:border-amber-400"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400">{t('wallet.accountName')}</label>
                <input
                  type="text"
                  required
                  value={wdAccountName}
                  onChange={(e) => setWdAccountName(e.target.value)}
                  placeholder={t('wallet.fullNamePlaceholder')}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0c121e] px-3 text-sm text-white focus:border-amber-400"
                />
              </div>
            </div>

            {wdExceedsBalance && (
              <p className="text-xs text-rose-300">
                {t('wallet.exceedsBalance', { avail: formatEtb(wallet.availableCents) })}
              </p>
            )}

            <button
              type="submit"
              disabled={submittingWd || !paymentSettings.withdrawalsEnabled || wdExceedsBalance}
              className="min-h-[46px] w-full rounded-xl bg-emerald-500 px-4 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-45"
            >
              {submittingWd
                ? t('wallet.submittingWd')
                : !paymentSettings.withdrawalsEnabled
                ? t('wallet.withdrawDisabled')
                : t('wallet.submitWithdraw')}
            </button>
          </form>
        </div>
      )}

      {/* VOUCHER FORM */}
      {actionTab === 'voucher' && (
        <div className="panel p-4 sm:p-5">
          <h3 className="text-base font-bold text-white">{t('wallet.voucherTitle')}</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">{t('wallet.voucherDesc')}</p>
          <form onSubmit={handleClaimVoucher} className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              required
              value={voucherCode}
              onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
              placeholder={t('wallet.voucherPlaceholder')}
              aria-label={t('wallet.voucherAria')}
              className="min-h-[46px] flex-1 rounded-xl border border-white/15 bg-[#0c121e] px-4 font-mono-num text-sm text-white uppercase placeholder:text-slate-500 focus:border-amber-400"
            />
            <button
              type="submit"
              disabled={claimingVoucher || !paymentSettings.voucherEnabled || !voucherCode.trim()}
              className="min-h-[46px] rounded-xl bg-amber-400 px-6 text-sm font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-45"
            >
              {claimingVoucher ? t('wallet.redeeming') : t('wallet.redeemCode')}
            </button>
          </form>
        </div>
      )}

      {/* Payment Requests Activity */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <h3 className="text-sm font-bold text-white">{t('wallet.recentDeposits')}</h3>
          {deposits.length === 0 ? (
            <p className="mt-3 text-xs text-slate-400">{t('wallet.noDeposits')}</p>
          ) : (
            <div className="mt-2.5 divide-y divide-white/6">
              {deposits.slice(0, 8).map((d) => (
                <div key={d.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-white">
                      <span className="capitalize">{d.method.replace('_', ' ')}</span> ·{' '}
                      <span className="font-mono-num text-amber-300">
                        {formatEtb(d.amountCents)} {t('common.etb')}
                      </span>
                    </p>
                    <p className="mt-0.5 truncate text-slate-400">
                      {t('wallet.refLabel', { ref: d.transactionRef || d.voucherCode || d.reference })} ·{' '}
                      {formatShortDate(d.createdAt)}
                    </p>
                    {d.adminNote && (
                      <p className="mt-0.5 text-slate-300">
                        {t('wallet.noteLabel', { note: d.adminNote })}
                      </p>
                    )}
                  </div>
                  <span className={`shrink-0 font-bold ${getStatusClass(d.status)}`}>
                    {translateStatus(d.status)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel p-4">
          <h3 className="text-sm font-bold text-white">{t('wallet.recentWithdrawals')}</h3>
          {withdrawals.length === 0 ? (
            <p className="mt-3 text-xs text-slate-400">{t('wallet.noWithdrawals')}</p>
          ) : (
            <div className="mt-2.5 divide-y divide-white/6">
              {withdrawals.slice(0, 8).map((w) => (
                <div key={w.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-white">
                      <span className="capitalize">{w.method.replace('_', ' ')}</span> ·{' '}
                      <span className="font-mono-num text-amber-300">
                        {formatEtb(w.amountCents)} {t('common.etb')}
                      </span>
                    </p>
                    <p className="mt-0.5 truncate text-slate-400">
                      {w.accountNumber} · {formatShortDate(w.createdAt)}
                    </p>
                    {w.payoutReference && (
                      <p className="mt-0.5 text-emerald-300">
                        {t('wallet.payoutRef', { ref: w.payoutReference })}
                      </p>
                    )}
                    {w.adminNote && (
                      <p className="mt-0.5 text-slate-300">
                        {t('wallet.noteLabel', { note: w.adminNote })}
                      </p>
                    )}
                  </div>
                  <span className={`shrink-0 font-bold ${getStatusClass(w.status)}`}>
                    {translateStatus(w.status)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
