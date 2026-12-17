import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Copy,
  ImagePlus,
  Lock,
  RefreshCw,
  Ticket,
} from 'lucide-react';
import { apiRequest, formatEtb, formatShortDate } from '../lib/api';
import type {
  DepositRecord,
  PaymentSettingsData,
  WalletData,
  WithdrawalRecord,
} from '../types/royalplay';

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

export function WalletView({ onWalletSync, onNotify }: WalletViewProps) {
  const [data, setData] = useState<WalletResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionTab, setActionTab] = useState<'deposit' | 'withdraw' | 'voucher'>('deposit');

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

  const loadWallet = useCallback(async () => {
    try {
      const res = await apiRequest<WalletResponse>('/api/wallet');
      setData(res);
      onWalletSync({
        availableCents: res.wallet.availableCents,
        reservedCents: res.wallet.reservedCents,
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load wallet', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify, onWalletSync]);

  useEffect(() => {
    loadWallet();
  }, [loadWallet]);

  const handleScreenshotChange = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1_800_000) {
      onNotify('Screenshot image must be under 1.8 MB.', 'error');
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
      onNotify('Manual deposit submitted for treasury verification.', 'success');
      setDepTxRef('');
      setDepScreenshot('');
      await loadWallet();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Deposit submission failed', 'error');
    } finally {
      setSubmittingDep(false);
    }
  };

  const handleSubmitWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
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
      onNotify('Withdrawal request placed. Funds reserved pending payout.', 'success');
      setWdAccountNumber('');
      await loadWallet();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Withdrawal failed', 'error');
    } finally {
      setSubmittingWd(false);
    }
  };

  const handleClaimVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voucherCode.trim()) return;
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
      onNotify(`Voucher credited +${formatEtb(res.amountCents)} ETB`, 'success');
      setVoucherCode('');
      await loadWallet();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Voucher claim failed', 'error');
    } finally {
      setClaimingVoucher(false);
    }
  };

  if (loading || !data) {
    return (
      <div className="rounded-2xl border border-white/10 bg-[#121826] p-8 text-center text-sm text-slate-400">
        Loading shared ETB wallet...
      </div>
    );
  }

  const { wallet, deposits, withdrawals, paymentSettings } = data;

  return (
    <div className="space-y-4">
      {/* Balance Summary */}
      <div className="rounded-2xl border border-white/10 bg-[#121826] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="grid grid-cols-2 gap-6">
            <div>
              <p className="text-xs text-slate-400">Available Balance</p>
              <p className="mt-1 font-mono-num text-2xl font-extrabold text-white">
                {formatEtb(wallet.availableCents)}{' '}
                <span className="text-xs font-semibold text-amber-400">ETB</span>
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Reserved Balance</p>
              <p className="mt-1 font-mono-num text-2xl font-bold text-amber-300">
                {formatEtb(wallet.reservedCents)}{' '}
                <span className="text-xs font-semibold text-slate-400">ETB</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadWallet}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        {!paymentSettings.realMoneyEnabled && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3.5 py-2.5 text-xs text-amber-200">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>
              Real-money settlement is currently held in sandbox mode pending regulatory clearance. Manual deposits, withdrawals, and vouchers are recorded in the central ledger.
            </span>
          </div>
        )}
      </div>

      {/* Action Switcher */}
      <div className="grid grid-cols-3 gap-2 rounded-2xl border border-white/10 bg-[#121826] p-1.5">
        {[
          { id: 'deposit' as const, label: 'Deposit', icon: ArrowDownToLine },
          { id: 'withdraw' as const, label: 'Withdraw', icon: ArrowUpFromLine },
          { id: 'voucher' as const, label: 'Voucher', icon: Ticket },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = actionTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActionTab(tab.id)}
              className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl text-xs font-bold transition ${
                active ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:bg-white/5'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* DEPOSIT FORM */}
      {actionTab === 'deposit' && (
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-5">
          <h3 className="text-base font-bold text-white">Manual Deposit (Telebirr / CBE Birr)</h3>
          <p className="mt-1 text-xs text-slate-400">{paymentSettings.paymentInstructions}</p>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {paymentSettings.telebirrEnabled && (
              <div
                onClick={() => setDepMethod('telebirr')}
                className={`cursor-pointer rounded-xl border p-3.5 transition ${
                  depMethod === 'telebirr'
                    ? 'border-amber-400 bg-amber-400/10'
                    : 'border-white/10 bg-[#171e2e]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-amber-300">Telebirr Treasury</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigator.clipboard?.writeText(paymentSettings.telebirrNumber);
                      onNotify('Telebirr number copied', 'success');
                    }}
                    className="rounded-md bg-white/10 p-1 text-slate-200 hover:bg-white/20"
                    aria-label="Copy Telebirr number"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="mt-1 font-mono-num text-base font-bold text-white">
                  {paymentSettings.telebirrNumber}
                </p>
                <p className="text-xs text-slate-400">{paymentSettings.telebirrName}</p>
              </div>
            )}

            {paymentSettings.cbeEnabled && (
              <div
                onClick={() => setDepMethod('cbe_birr')}
                className={`cursor-pointer rounded-xl border p-3.5 transition ${
                  depMethod === 'cbe_birr'
                    ? 'border-amber-400 bg-amber-400/10'
                    : 'border-white/10 bg-[#171e2e]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-emerald-300">CBE Birr Treasury</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigator.clipboard?.writeText(paymentSettings.cbeBirrNumber);
                      onNotify('CBE Birr account copied', 'success');
                    }}
                    className="rounded-md bg-white/10 p-1 text-slate-200 hover:bg-white/20"
                    aria-label="Copy CBE Birr number"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="mt-1 font-mono-num text-base font-bold text-white">
                  {paymentSettings.cbeBirrNumber}
                </p>
                <p className="text-xs text-slate-400">{paymentSettings.cbeBirrName}</p>
              </div>
            )}
          </div>

          <form onSubmit={handleSubmitDeposit} className="mt-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-slate-400">
                  Amount ETB ({formatEtb(paymentSettings.minDepositCents)}–
                  {formatEtb(paymentSettings.maxDepositCents)})
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={depAmount}
                  onChange={(e) => setDepAmount(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-sm text-white focus:border-amber-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400">
                  Transaction Reference *
                </label>
                <input
                  type="text"
                  required
                  value={depTxRef}
                  onChange={(e) => setDepTxRef(e.target.value)}
                  placeholder="e.g. TXN8839201"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-slate-400">
                  Sender Phone (Optional)
                </label>
                <input
                  type="text"
                  value={depPhone}
                  onChange={(e) => setDepPhone(e.target.value)}
                  placeholder="09..."
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400">
                  Receipt Screenshot {paymentSettings.requireScreenshot ? '*' : '(Optional)'}
                </label>
                <label className="mt-1 flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 bg-[#0e1422] px-3 text-xs font-medium text-slate-300 hover:border-amber-400">
                  <ImagePlus className="h-4 w-4 text-amber-400" />
                  <span>{depScreenshot ? 'Screenshot Attached' : 'Upload Receipt Image'}</span>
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
              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#171e2e] p-2">
                <img
                  src={depScreenshot}
                  alt="Transfer Receipt Preview"
                  className="h-14 w-14 rounded-lg object-cover"
                />
                <span className="text-xs text-emerald-300 flex items-center gap-1">
                  <CheckCircle2 className="h-4 w-4" /> Ready for verification
                </span>
              </div>
            )}

            <button
              type="submit"
              disabled={submittingDep || !paymentSettings.depositsEnabled}
              className="min-h-[46px] w-full rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
            >
              {submittingDep ? 'Submitting...' : 'Submit Deposit for Review'}
            </button>
          </form>
        </div>
      )}

      {/* WITHDRAW FORM */}
      {actionTab === 'withdraw' && (
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-5">
          <h3 className="text-base font-bold text-white">Request Withdrawal</h3>
          <p className="mt-1 text-xs text-slate-400">
            Requested funds move from Available to Reserved until treasury confirms payout. Min{' '}
            {formatEtb(paymentSettings.minWithdrawalCents)} ETB.
          </p>

          <form onSubmit={handleSubmitWithdraw} className="mt-4 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {(['telebirr', 'cbe_birr'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setWdMethod(m)}
                  className={`min-h-[42px] rounded-xl text-xs font-bold ${
                    wdMethod === m
                      ? 'bg-amber-400 text-slate-950'
                      : 'border border-white/10 bg-[#171e2e] text-slate-300'
                  }`}
                >
                  {m === 'telebirr' ? 'Telebirr' : 'CBE Birr'}
                </button>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="text-xs font-medium text-slate-400">Amount (ETB)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={wdAmount}
                  onChange={(e) => setWdAmount(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-sm text-white focus:border-amber-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400">Account / Phone</label>
                <input
                  type="text"
                  required
                  value={wdAccountNumber}
                  onChange={(e) => setWdAccountNumber(e.target.value)}
                  placeholder="09... or 1000..."
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 font-mono-num text-sm text-white focus:border-amber-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400">Account Holder Name</label>
                <input
                  type="text"
                  required
                  value={wdAccountName}
                  onChange={(e) => setWdAccountName(e.target.value)}
                  placeholder="Full name"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0e1422] px-3 text-sm text-white focus:border-amber-400 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submittingWd || !paymentSettings.withdrawalsEnabled}
              className="min-h-[46px] w-full rounded-xl bg-emerald-500 px-4 text-sm font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {submittingWd ? 'Reserving & Submitting...' : 'Request Withdrawal'}
            </button>
          </form>
        </div>
      )}

      {/* VOUCHER FORM */}
      {actionTab === 'voucher' && (
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-5">
          <h3 className="text-base font-bold text-white">Redeem Axum Games Voucher</h3>
          <p className="mt-1 text-xs text-slate-400">
            Enter an active voucher code issued by administration to credit your shared wallet instantly.
          </p>
          <form onSubmit={handleClaimVoucher} className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              required
              value={voucherCode}
              onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
              placeholder="ENTER VOUCHER CODE"
              className="min-h-[46px] flex-1 rounded-xl border border-white/15 bg-[#0e1422] px-4 font-mono-num text-sm text-white uppercase placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={claimingVoucher || !paymentSettings.voucherEnabled}
              className="min-h-[46px] rounded-xl bg-amber-400 px-6 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
            >
              {claimingVoucher ? 'Redeeming...' : 'Redeem Code'}
            </button>
          </form>
        </div>
      )}

      {/* Payment Requests Activity */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
          <h3 className="text-sm font-bold text-white">Recent Deposits</h3>
          <div className="mt-3 space-y-2">
            {deposits.length === 0 ? (
              <p className="text-xs text-slate-400">No deposits recorded yet.</p>
            ) : (
              deposits.slice(0, 8).map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-white uppercase">
                      {d.method.replace('_', ' ')} ·{' '}
                      <span className="font-mono-num text-amber-300">
                        {formatEtb(d.amountCents)} ETB
                      </span>
                    </p>
                    <p className="mt-0.5 text-slate-400">
                      Ref: {d.transactionRef || d.voucherCode || d.reference} ·{' '}
                      {formatShortDate(d.createdAt)}
                    </p>
                    {d.adminNote && <p className="mt-0.5 text-slate-300">Note: {d.adminNote}</p>}
                  </div>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[11px] font-bold uppercase ${
                      d.status === 'approved'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : d.status === 'rejected'
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {d.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#121826] p-4">
          <h3 className="text-sm font-bold text-white">Recent Withdrawals</h3>
          <div className="mt-3 space-y-2">
            {withdrawals.length === 0 ? (
              <p className="text-xs text-slate-400">No withdrawals requested yet.</p>
            ) : (
              withdrawals.slice(0, 8).map((w) => (
                <div
                  key={w.id}
                  className="flex items-center justify-between rounded-xl border border-white/8 bg-[#171e2e] px-3 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-white uppercase">
                      {w.method.replace('_', ' ')} ·{' '}
                      <span className="font-mono-num text-amber-300">
                        {formatEtb(w.amountCents)} ETB
                      </span>
                    </p>
                    <p className="mt-0.5 text-slate-400">
                      {w.accountNumber} · {formatShortDate(w.createdAt)}
                    </p>
                    {w.payoutReference && (
                      <p className="mt-0.5 text-emerald-300">Payout Ref: {w.payoutReference}</p>
                    )}
                    {w.adminNote && <p className="mt-0.5 text-slate-300">Note: {w.adminNote}</p>}
                  </div>
                  <span
                    className={`rounded-md px-2 py-0.5 text-[11px] font-bold uppercase ${
                      w.status === 'completed' || w.status === 'approved'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : w.status === 'rejected'
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {w.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
