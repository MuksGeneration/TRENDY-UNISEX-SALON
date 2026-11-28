import React, { useEffect, useState } from 'react';
import {
  Plus,
  Trash2,
  Printer,
  FileDown,
  Search,
  RotateCcw,
  CreditCard,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Eye,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch, downloadReceiptPdf, formatUGX } from '../lib/api';
import { getSalonTodayIso } from '../lib/date';
import { ConfirmModal } from '../components/ConfirmModal';
import type {
  CustomerRecord,
  EmployeeRecord,
  PaymentMethod,
  POSTransactionRecord,
  SalonBranding,
  ServiceItem,
  SessionUser,
  StockItem,
} from '../types';

interface PosPrefill {
  customerId: string;
  customerName: string;
  appointmentId?: string;
  walkInId?: string;
  serviceIds: string[];
  employeeId?: string;
}

interface PosBillingViewProps {
  user: SessionUser;
  branding?: SalonBranding;
  prefill?: PosPrefill | null;
  onClearPrefill?: () => void;
}

interface CartLine {
  key: string;
  itemType: 'service' | 'product';
  refId: string;
  name: string;
  categoryName: string;
  employeeId: string;
  quantity: number;
  unitPrice: number;
  discount: number;
}

interface PaymentSplit {
  method: PaymentMethod;
  amount: number;
  reference: string;
  giftCardCode: string;
}

interface TipSplitInput {
  key: string;
  employeeId: string;
  amount: number;
}

interface AuthorizerUser {
  id: string;
  name: string;
  role: string;
}

export const PosBillingView: React.FC<PosBillingViewProps> = ({
  user,
  branding,
  prefill,
  onClearPrefill,
}) => {
  const [subTab, setSubTab] = useState<'terminal' | 'history'>('terminal');
  const [catalogTab, setCatalogTab] = useState<'services' | 'products'>('services');
  const [catalogSearch, setCatalogSearch] = useState('');

  const [services, setServices] = useState<ServiceItem[]>([]);
  const [products, setProducts] = useState<StockItem[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [transactions, setTransactions] = useState<POSTransactionRecord[]>([]);
  const [authorizers, setAuthorizers] = useState<AuthorizerUser[]>([]);
  const [discountThresholdPercent, setDiscountThresholdPercent] = useState(10);

  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [guestName, setGuestName] = useState('Walk-in Guest');
  const [txDate, setTxDate] = useState(() => getSalonTodayIso());
  const [cart, setCart] = useState<CartLine[]>([]);

  // Discount state (Fixed UGX or Percentage %)
  const [discountType, setDiscountType] = useState<'fixed' | 'percentage'>('fixed');
  const [discountValue, setDiscountValue] = useState(0);
  const [discountReason, setDiscountReason] = useState('');
  const [discountAuthorizerId, setDiscountAuthorizerId] = useState('');
  const [discountAuthorizerPassword, setDiscountAuthorizerPassword] = useState('');

  // Tip state (Supports 1 or multiple employee recipients)
  const [tipSplits, setTipSplits] = useState<TipSplitInput[]>([
    { key: 'tip-initial', employeeId: '', amount: 0 },
  ]);

  const [notes, setNotes] = useState('');
  const [payments, setPayments] = useState<PaymentSplit[]>([
    { method: 'Cash', amount: 0, reference: '', giftCardCode: '' },
  ]);
  const [paymentTouched, setPaymentTouched] = useState(false);

  const [lastReceipt, setLastReceipt] = useState<POSTransactionRecord | null>(null);
  const [detailTx, setDetailTx] = useState<POSTransactionRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [retryingSync, setRetryingSync] = useState(false);
  const [syncWarning, setSyncWarning] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Partial payment follow-up modal
  const [payingTx, setPayingTx] = useState<POSTransactionRecord | null>(null);
  const [followUpMethod, setFollowUpMethod] = useState<PaymentMethod>('Cash');
  const [followUpAmount, setFollowUpAmount] = useState(0);
  const [followUpRef, setFollowUpRef] = useState('');

  // Reversal confirm modal
  const [reverseTarget, setReverseTarget] = useState<POSTransactionRecord | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const loadData = async () => {
    try {
      const [srvRes, invRes, empRes, custRes, txRes] = await Promise.all([
        apiFetch<{ services: ServiceItem[] }>('/api/services'),
        apiFetch<{ items: StockItem[] }>('/api/inventory'),
        apiFetch<{ employees: EmployeeRecord[] }>('/api/employees'),
        apiFetch<{ customers: CustomerRecord[] }>('/api/customers'),
        apiFetch<{
          transactions: POSTransactionRecord[];
          authorizers?: AuthorizerUser[];
          discountApprovalThresholdPercent?: number;
        }>('/api/pos/transactions'),
      ]);
      const activeSrvs = srvRes.services.filter((s) => s.active);
      const activeEmps = empRes.employees.filter((e) => e.active);
      setServices(activeSrvs);
      setProducts(
        invRes.items.filter(
          (i) =>
            i.active !== false &&
            (i.inventoryGroup === 'for_sale' || (i.inventoryGroup !== 'salon_owned' && i.isRetail))
        )
      );
      setEmployees(activeEmps);
      setCustomers(custRes.customers);
      setTransactions(txRes.transactions);
      if (txRes.authorizers) {
        setAuthorizers(txRes.authorizers);
        if (!discountAuthorizerId && txRes.authorizers.length > 0) {
          setDiscountAuthorizerId(txRes.authorizers[0].id);
        }
      }
      if (typeof txRes.discountApprovalThresholdPercent === 'number') {
        setDiscountThresholdPercent(txRes.discountApprovalThresholdPercent);
      }

      if (prefill && activeEmps.length > 0) {
        setSelectedCustomerId(prefill.customerId);
        setGuestName(prefill.customerName);
        const defaultEmp = prefill.employeeId || activeEmps[0].id;
        const lines: CartLine[] = [];
        for (const sid of prefill.serviceIds) {
          const s = activeSrvs.find((x) => x.id === sid);
          if (s) {
            lines.push({
              key: `${s.id}-${Date.now()}-${Math.random()}`,
              itemType: 'service',
              refId: s.id,
              name: s.name,
              categoryName: s.categoryName,
              employeeId: defaultEmp,
              quantity: 1,
              unitPrice: s.price,
              discount: 0,
            });
          }
        }
        if (lines.length > 0) setCart(lines);
        setSubTab('terminal');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load POS catalog.');
    }
  };

  useEffect(() => {
    void loadData();
  }, [prefill]);

  const subtotal = cart.reduce(
    (sum, line) => sum + Math.max(0, line.unitPrice * line.quantity - line.discount),
    0
  );
  const safeDiscountInput = Number.isFinite(discountValue) ? Math.max(0, discountValue) : 0;
  const computedDiscountUgx =
    discountType === 'percentage'
      ? Math.round(subtotal * (Math.min(100, safeDiscountInput) / 100))
      : Math.min(subtotal, Math.round(safeDiscountInput));
  const effectiveDiscountPercent = subtotal > 0 ? (computedDiscountUgx / subtotal) * 100 : 0;
  const requiresOwnerApproval =
    computedDiscountUgx > 0 &&
    user.role !== 'owner' &&
    effectiveDiscountPercent > discountThresholdPercent + 0.0001;

  const totalTips = tipSplits.reduce(
    (sum, t) => sum + (Number.isFinite(Number(t.amount)) ? Math.max(0, Math.round(Number(t.amount))) : 0),
    0
  );
  const hasInvalidTipRecipient = tipSplits.some((t) => Number(t.amount) > 0 && !t.employeeId);
  const netBillBeforeTips = Math.max(0, subtotal - computedDiscountUgx);
  const grandTotal = netBillBeforeTips + totalTips;
  const totalPaidInput = payments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const balanceDue = Math.max(0, grandTotal - totalPaidInput);

  // Auto-sync single Cash payment to grandTotal unless user manually edits splits
  useEffect(() => {
    if (!paymentTouched && payments.length === 1) {
      setPayments([{ ...payments[0], amount: grandTotal }]);
    }
  }, [grandTotal, paymentTouched]);

  const addServiceToCart = (srv: ServiceItem) => {
    const defaultEmp =
      srv.qualifiedEmployeeIds.find((id) => employees.some((e) => e.id === id)) ||
      employees[0]?.id ||
      '';
    setCart((prev) => [
      ...prev,
      {
        key: `${srv.id}-${Date.now()}-${Math.random()}`,
        itemType: 'service',
        refId: srv.id,
        name: srv.name,
        categoryName: srv.categoryName,
        employeeId: defaultEmp,
        quantity: 1,
        unitPrice: srv.price,
        discount: 0,
      },
    ]);
  };

  const addProductToCart = (stk: StockItem) => {
    setCart((prev) => {
      const existing = prev.find((l) => l.itemType === 'product' && l.refId === stk.id);
      if (existing) {
        return prev.map((l) =>
          l.key === existing.key ? { ...l, quantity: l.quantity + 1 } : l
        );
      }
      return [
        ...prev,
        {
          key: `${stk.id}-${Date.now()}-${Math.random()}`,
          itemType: 'product',
          refId: stk.id,
          name: stk.name,
          categoryName: stk.category,
          employeeId: '',
          quantity: 1,
          unitPrice: stk.sellingPrice,
          discount: 0,
        },
      ];
    });
  };

  const handleCloudSyncFeedback = (
    cloudSync?: { synced?: boolean; configured?: boolean; error?: string },
    syncedLabel?: string,
    localOnlyLabel?: string
  ) => {
    if (cloudSync?.configured) {
      if (cloudSync.synced) {
        setSyncWarning('');
        return `${syncedLabel || 'Saved & synced to Google Sheets!'}`;
      }
      setSyncWarning(
        cloudSync.error ||
          'Google Sheets sync did not finish for this sale. Click Retry Sync Now to push it to Google Sheets.'
      );
      return `${localOnlyLabel || 'Saved locally (Google Sheets sync pending).'} `;
    }
    setSyncWarning('');
    return localOnlyLabel || syncedLabel || 'Saved!';
  };

  const handleRetrySync = async () => {
    setRetryingSync(true);
    setError('');
    try {
      await apiFetch('/api/workspace/sheets/sync', { method: 'POST' });
      setSyncWarning('');
      setSuccessMsg('Pending POS transactions synced to Google Sheets successfully.');
      await loadData();
    } catch (err) {
      setSyncWarning(err instanceof Error ? err.message : 'Google Sheets sync retry failed.');
    } finally {
      setRetryingSync(false);
    }
  };

  const handleCompleteSale = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setSyncWarning('');
    if (cart.length === 0) {
      setError('Add at least one service or retail product to checkout.');
      return;
    }

    // Validate tips
    for (const row of tipSplits) {
      const amt = Number(row.amount);
      if (amt < 0 || Number.isNaN(amt)) {
        setError('Tip amounts cannot be negative.');
        return;
      }
      if (amt > 0 && !row.employeeId) {
        setError('Please select the employee who received each tip. Tips cannot be recorded without a recipient.');
        return;
      }
    }

    // Validate discount
    if (discountValue < 0 || Number.isNaN(discountValue)) {
      setError('Discount cannot be negative.');
      return;
    }
    if (discountType === 'percentage' && discountValue > 100) {
      setError('Percentage discount cannot exceed 100%.');
      return;
    }
    if (discountType === 'fixed' && discountValue > subtotal) {
      setError('Fixed discount amount cannot exceed the bill subtotal.');
      return;
    }
    if (computedDiscountUgx > 0 && !discountReason.trim()) {
      setError('Please enter a reason for applying the discount.');
      return;
    }
    if (requiresOwnerApproval && (!discountAuthorizerId || !discountAuthorizerPassword)) {
      setError(`Discounts over ${discountThresholdPercent}% require selecting an Owner administrator and entering their password for approval.`);
      return;
    }

    setSubmitting(true);
    try {
      const activeTipsPayload = tipSplits
        .filter((t) => Number(t.amount) > 0)
        .map((t) => ({
          employeeId: t.employeeId,
          amount: Math.round(Number(t.amount)),
        }));

      const res = await apiFetch<{
        transaction: POSTransactionRecord;
        cloudSync?: { synced?: boolean; configured?: boolean; error?: string };
      }>('/api/pos/transactions', {
        method: 'POST',
        body: JSON.stringify({
          date: txDate,
          customerId: selectedCustomerId || undefined,
          customerName: selectedCustomerId ? undefined : guestName,
          appointmentId: prefill?.appointmentId,
          walkInId: prefill?.walkInId,
          items: cart.map((c) => ({
            itemType: c.itemType,
            refId: c.refId,
            employeeId: c.employeeId || undefined,
            quantity: c.quantity,
            unitPrice: c.unitPrice,
            discount: c.discount,
          })),
          discountType,
          discountValue: safeDiscountInput,
          discountTotal: computedDiscountUgx,
          discountReason: computedDiscountUgx > 0 ? discountReason.trim() : undefined,
          discountAuthorizerId: requiresOwnerApproval ? discountAuthorizerId : undefined,
          discountAuthorizerPassword: requiresOwnerApproval ? discountAuthorizerPassword : undefined,
          tips: activeTipsPayload,
          tipAmount: totalTips,
          tipEmployeeId: activeTipsPayload.length === 1 ? activeTipsPayload[0].employeeId : undefined,
          payments: payments.filter((p) => Number(p.amount) > 0),
          notes,
        }),
      });
      setLastReceipt(res.transaction);
      setCart([]);
      setDiscountType('fixed');
      setDiscountValue(0);
      setDiscountReason('');
      setDiscountAuthorizerPassword('');
      setTipSplits([{ key: `tip-${Date.now()}`, employeeId: '', amount: 0 }]);
      setNotes('');
      setPaymentTouched(false);
      setPayments([{ method: 'Cash', amount: 0, reference: '', giftCardCode: '' }]);
      onClearPrefill?.();
      setSuccessMsg(
        handleCloudSyncFeedback(
          res.cloudSync,
          `Transaction ${res.transaction.reference} saved & synced to Google Sheets! Commissions, lunch deduction, and inventory updated.`,
          `Transaction ${res.transaction.reference} saved! Commissions, lunch deduction, and inventory updated.`
        )
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFollowUpPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingTx) return;
    setError('');
    setSyncWarning('');
    try {
      const res = await apiFetch<{
        cloudSync?: { synced?: boolean; configured?: boolean; error?: string };
      }>(`/api/pos/transactions/${payingTx.id}/payment`, {
        method: 'POST',
        body: JSON.stringify({
          method: followUpMethod,
          amount: followUpAmount,
          reference: followUpRef,
        }),
      });
      setPayingTx(null);
      setSuccessMsg(
        handleCloudSyncFeedback(
          res.cloudSync,
          `Recorded balance payment of ${formatUGX(followUpAmount)} and synced to Google Sheets.`,
          `Recorded balance payment of ${formatUGX(followUpAmount)}.`
        )
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment failed.');
    }
  };

  const handleConfirmReverse = async () => {
    if (!reverseTarget) return;
    setError('');
    setSyncWarning('');
    try {
      const res = await apiFetch<{
        cloudSync?: { synced?: boolean; configured?: boolean; error?: string };
      }>(`/api/pos/transactions/${reverseTarget.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reverseReason || 'Authorized POS Reversal' }),
      });
      setReverseTarget(null);
      setReverseReason('');
      setSuccessMsg(
        handleCloudSyncFeedback(
          res.cloudSync,
          'Transaction reversed, commissions/inventory recalculated, and synced to Google Sheets.',
          'Transaction reversed and commissions/inventory recalculated.'
        )
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reversal failed.');
      setReverseTarget(null);
    }
  };

  const filteredServices = services.filter(
    (s) =>
      s.name.toLowerCase().includes(catalogSearch.toLowerCase()) ||
      s.categoryName.toLowerCase().includes(catalogSearch.toLowerCase())
  );
  const filteredProducts = products.filter(
    (p) =>
      p.name.toLowerCase().includes(catalogSearch.toLowerCase()) ||
      p.brand.toLowerCase().includes(catalogSearch.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 p-1 bg-white border border-[#1D1717]/10 rounded-xl">
          <button
            onClick={() => setSubTab('terminal')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              subTab === 'terminal' ? 'bg-[#E83B84] text-white' : 'text-[#1D1717]/70'
            }`}
          >
            POS Checkout Terminal
          </button>
          <button
            onClick={() => setSubTab('history')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              subTab === 'history' ? 'bg-[#E83B84] text-white' : 'text-[#1D1717]/70'
            }`}
          >
            Sales &amp; Transaction Ledger ({transactions.length})
          </button>
        </div>

        {lastReceipt && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => downloadReceiptPdf(lastReceipt, branding)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1D1717] text-white text-xs font-semibold cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>Download Last Receipt ({lastReceipt.reference})</span>
            </button>
            <button
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#1D1717]/15 bg-white text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-medium">
          {error}
        </div>
      )}
      {syncWarning && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-medium flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="leading-relaxed">
              <strong>Google Sheets Sync Pending:</strong> {syncWarning}
            </span>
          </div>
          <button
            type="button"
            disabled={retryingSync}
            onClick={() => void handleRetrySync()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1D1717] text-white text-xs font-semibold hover:bg-[#1D1717]/85 disabled:opacity-50 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${retryingSync ? 'animate-spin' : ''}`} />
            <span>{retryingSync ? 'Syncing...' : 'Retry Sync Now'}</span>
          </button>
        </div>
      )}
      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {subTab === 'terminal' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Service & Product Catalog */}
          <div className="lg:col-span-7 bg-white border border-[#1D1717]/10 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-[#F8EEEB] rounded-lg w-fit">
                <button
                  onClick={() => setCatalogTab('services')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    catalogTab === 'services' ? 'bg-white text-[#1D1717] shadow-xs' : 'text-[#1D1717]/65'
                  }`}
                >
                  Salon Services ({services.length})
                </button>
                <button
                  onClick={() => setCatalogTab('products')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    catalogTab === 'products' ? 'bg-white text-[#1D1717] shadow-xs' : 'text-[#1D1717]/65'
                  }`}
                >
                  Retail Products ({products.length})
                </button>
              </div>

              <div className="relative flex-1 sm:max-w-xs">
                <Search className="w-3.5 h-3.5 text-[#1D1717]/40 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="Search services or products..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#1D1717]/15 text-xs focus:outline-none focus:border-[#E83B84]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[540px] overflow-y-auto pr-1">
              {catalogTab === 'services'
                ? filteredServices.map((srv) => (
                    <button
                      key={srv.id}
                      type="button"
                      onClick={() => addServiceToCart(srv)}
                      className="text-left p-3.5 rounded-xl border border-[#1D1717]/10 hover:border-[#E83B84] hover:bg-[#F3BFD3]/20 transition-colors cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-bold text-[#1D1717]">{srv.name}</span>
                        <span className="text-xs font-mono font-bold text-[#E83B84] shrink-0">
                          {formatUGX(srv.price)}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#1D1717]/60 mt-1">
                        {srv.categoryName} &middot; {srv.durationMinutes} min
                      </div>
                    </button>
                  ))
                : filteredProducts.map((prd) => (
                    <button
                      key={prd.id}
                      type="button"
                      disabled={prd.currentQuantity <= 0}
                      onClick={() => addProductToCart(prd)}
                      className="text-left p-3.5 rounded-xl border border-[#1D1717]/10 hover:border-[#E83B84] hover:bg-[#F3BFD3]/20 transition-colors disabled:opacity-45 cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-bold text-[#1D1717]">{prd.name}</span>
                        <span className="text-xs font-mono font-bold text-[#E83B84] shrink-0">
                          {formatUGX(prd.sellingPrice)}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#1D1717]/60 mt-1 font-mono">
                        {prd.brand} &middot; Stock: {prd.currentQuantity} {prd.unit}
                      </div>
                    </button>
                  ))}
            </div>
          </div>

          {/* Right: POS Cart, Stylist Assignment & Split Payments */}
          <form
            onSubmit={handleCompleteSale}
            className="lg:col-span-5 bg-white border border-[#1D1717]/10 rounded-2xl p-5 flex flex-col justify-between space-y-4"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-[#1D1717]/10">
                <h3 className="text-base font-bold text-[#1D1717]">Current Bill</h3>
                <input
                  type="date"
                  value={txDate}
                  onChange={(e) => setTxDate(e.target.value)}
                  className="px-2.5 py-1 rounded-lg border border-[#1D1717]/15 text-xs font-mono"
                />
              </div>

              {/* Customer selection */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-[#1D1717]/70 mb-1">
                    Registered Customer
                  </label>
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#1D1717]/15 text-xs bg-white"
                  >
                    <option value="">Walk-In / Unregistered Guest</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName} ({c.phone})
                      </option>
                    ))}
                  </select>
                </div>
                {!selectedCustomerId && (
                  <div>
                    <label className="block text-[11px] font-semibold text-[#1D1717]/70 mb-1">
                      Guest Name
                    </label>
                    <input
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#1D1717]/15 text-xs"
                    />
                  </div>
                )}
              </div>

              {/* Cart Lines */}
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {cart.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#1D1717]/50 border border-dashed border-[#1D1717]/15 rounded-xl">
                    Tap a service or retail product on the left to build the bill.
                  </div>
                ) : (
                  cart.map((line) => (
                    <div
                      key={line.key}
                      className="p-3 rounded-xl bg-[#F8EEEB]/70 border border-[#1D1717]/10 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#1D1717] truncate">
                          {line.name}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs font-mono font-semibold">
                            {formatUGX(line.unitPrice * line.quantity - line.discount)}
                          </span>
                          <button
                            type="button"
                            onClick={() => setCart((p) => p.filter((x) => x.key !== line.key))}
                            className="text-red-600 hover:text-red-800 cursor-pointer"
                            aria-label="Remove item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-12 gap-2 items-center text-xs">
                        {line.itemType === 'service' ? (
                          <select
                            required
                            value={line.employeeId}
                            onChange={(e) =>
                              setCart((p) =>
                                p.map((x) =>
                                  x.key === line.key ? { ...x, employeeId: e.target.value } : x
                                )
                              )
                            }
                            className="col-span-6 px-2 py-1 rounded-lg border border-[#1D1717]/15 bg-white text-xs"
                          >
                            <option value="">Assign Stylist *</option>
                            {employees.map((emp) => (
                              <option key={emp.id} value={emp.id}>
                                {emp.fullName}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="col-span-6 text-[11px] text-[#1D1717]/60">Retail Stock</span>
                        )}
                        <input
                          type="number"
                          min={1}
                          value={line.quantity}
                          onChange={(e) =>
                            setCart((p) =>
                              p.map((x) =>
                                x.key === line.key ? { ...x, quantity: Math.max(1, Number(e.target.value)) } : x
                              )
                            )
                          }
                          className="col-span-2 px-2 py-1 rounded-lg border border-[#1D1717]/15 bg-white text-xs font-mono text-center"
                          title="Qty"
                        />
                        <input
                          type="number"
                          min={0}
                          step={500}
                          value={line.unitPrice}
                          onChange={(e) =>
                            setCart((p) =>
                              p.map((x) =>
                                x.key === line.key ? { ...x, unitPrice: Math.max(0, Number(e.target.value)) } : x
                              )
                            )
                          }
                          className="col-span-4 px-2 py-1 rounded-lg border border-[#1D1717]/15 bg-white text-xs font-mono text-right"
                          title="Unit Price UGX"
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Discount Management (Always Displayed) */}
              <div className="p-3 rounded-xl bg-[#F8EEEB]/60 border border-[#1D1717]/10 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#1D1717]">Discount (Optional)</span>
                  <div className="inline-flex rounded-lg border border-[#1D1717]/15 bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setDiscountType('fixed');
                        setDiscountValue(0);
                      }}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                        discountType === 'fixed' ? 'bg-[#1D1717] text-white' : 'text-[#1D1717]/65'
                      }`}
                    >
                      UGX Fixed
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDiscountType('percentage');
                        setDiscountValue(0);
                      }}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                        discountType === 'percentage' ? 'bg-[#1D1717] text-white' : 'text-[#1D1717]/65'
                      }`}
                    >
                      % Percent
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-12 gap-2 items-center">
                  <div className="col-span-6">
                    <label className="block text-[11px] font-semibold text-[#1D1717]/70 mb-1">
                      {discountType === 'percentage' ? 'Discount Rate (%)' : 'Discount Amount (UGX)'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={discountType === 'percentage' ? 100 : subtotal}
                      step={discountType === 'percentage' ? 1 : 500}
                      value={discountValue}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (Number.isNaN(raw)) {
                          setDiscountValue(0);
                          return;
                        }
                        const clamped =
                          discountType === 'percentage'
                            ? Math.min(100, Math.max(0, raw))
                            : Math.max(0, raw);
                        setDiscountValue(clamped);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#1D1717]/15 bg-white font-mono"
                    />
                  </div>
                  <div className="col-span-6 pt-4 text-right">
                    <div className="text-[11px] text-[#1D1717]/60">
                      Applied Before Payment
                    </div>
                    <div className="font-mono font-bold text-[#E83B84] tabular-nums">
                      -{formatUGX(computedDiscountUgx)}
                      {computedDiscountUgx > 0 && subtotal > 0 && (
                        <span className="ml-1 text-[10px] text-[#1D1717]/60">
                          ({effectiveDiscountPercent.toFixed(1)}%)
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {computedDiscountUgx > 0 && (
                  <div className="space-y-2 pt-1 border-t border-[#1D1717]/10">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#1D1717]/75 mb-1">
                        Discount Reason *
                      </label>
                      <input
                        required
                        value={discountReason}
                        onChange={(e) => setDiscountReason(e.target.value)}
                        placeholder="e.g., Loyal client appreciation, bundle promo, service recovery..."
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#1D1717]/15 bg-white text-xs"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#1D1717]/70">
                      <span>
                        Applied by: <strong className="text-[#1D1717]">{user.name}</strong>
                      </span>
                      <span>
                        {user.role === 'owner'
                          ? `Authorised by: ${user.name} (Owner)`
                          : requiresOwnerApproval
                          ? `Owner Authorisation Required (>${discountThresholdPercent}%)`
                          : `Authorised by: ${user.name} (Manager <=${discountThresholdPercent}%)`}
                      </span>
                    </div>

                    {requiresOwnerApproval && (
                      <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 space-y-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-900">
                          <ShieldCheck className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                          <span>Administrator Approval Required (&gt;{discountThresholdPercent}%)</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <select
                            required
                            value={discountAuthorizerId}
                            onChange={(e) => setDiscountAuthorizerId(e.target.value)}
                            className="px-2 py-1.5 rounded-lg border border-amber-300 bg-white text-xs"
                          >
                            <option value="">Select Owner *</option>
                            {authorizers.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name} (Owner)
                              </option>
                            ))}
                          </select>
                          <input
                            type="password"
                            required
                            value={discountAuthorizerPassword}
                            onChange={(e) => setDiscountAuthorizerPassword(e.target.value)}
                            placeholder="Owner Password *"
                            className="px-2 py-1.5 rounded-lg border border-amber-300 bg-white text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Tip Management (Always Displayed, Supports Multiple Employees) */}
              <div className="p-3 rounded-xl bg-white border border-[#1D1717]/15 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-[#1D1717]">
                      Tips (Optional &middot; UGX)
                    </div>
                    <div className="text-[10px] text-[#1D1717]/60">
                      Direct to employee(s) &middot; Excluded from service revenue &amp; 40% commission
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setTipSplits((prev) => [
                        ...prev,
                        { key: `tip-${Date.now()}-${Math.random()}`, employeeId: '', amount: 0 },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E83B84] hover:underline cursor-pointer shrink-0"
                  >
                    <Plus className="w-3 h-3" /> Split Tip
                  </button>
                </div>

                <div className="space-y-2">
                  {tipSplits.map((tipRow, idx) => {
                    const selectedEmp = employees.find((e) => e.id === tipRow.employeeId);
                    const missingRecipient = Number(tipRow.amount) > 0 && !tipRow.employeeId;
                    return (
                      <div key={tipRow.key} className="space-y-1">
                        <div className="grid grid-cols-12 gap-1.5 items-center">
                          <div className="col-span-5">
                            <input
                              type="number"
                              min={0}
                              step={500}
                              value={tipRow.amount}
                              onChange={(e) => {
                                const val = Math.max(0, Number(e.target.value) || 0);
                                setTipSplits((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, amount: val } : row))
                                );
                              }}
                              placeholder="Tip UGX"
                              aria-label={`Tip amount row ${idx + 1}`}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#1D1717]/15 font-mono"
                            />
                          </div>
                          <div className={tipSplits.length > 1 ? 'col-span-6' : 'col-span-7'}>
                            <select
                              value={tipRow.employeeId}
                              onChange={(e) => {
                                const empId = e.target.value;
                                setTipSplits((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, employeeId: empId } : row))
                                );
                              }}
                              aria-label={`Tip recipient employee row ${idx + 1}`}
                              className={`w-full px-2 py-1.5 rounded-lg border bg-white text-xs ${
                                missingRecipient ? 'border-red-500 ring-1 ring-red-400' : 'border-[#1D1717]/15'
                              }`}
                            >
                              <option value="">Select Employee Recipient *</option>
                              {employees.map((e) => (
                                <option key={e.id} value={e.id}>
                                  {e.fullName}
                                </option>
                              ))}
                            </select>
                          </div>
                          {tipSplits.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setTipSplits((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="col-span-1 text-red-600 flex justify-center cursor-pointer"
                              aria-label="Remove tip recipient"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        {selectedEmp && (
                          <div className="flex items-center justify-between px-2 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-[11px]">
                            <span className="font-semibold text-emerald-900">
                              Recipient: {selectedEmp.fullName}
                            </span>
                            <span className="font-mono font-bold text-emerald-800 tabular-nums">
                              {formatUGX(tipRow.amount)}
                            </span>
                          </div>
                        )}
                        {missingRecipient && (
                          <div className="text-[11px] font-semibold text-red-600">
                            Please select the employee who received this tip before saving.
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Split Payments */}
              <div className="space-y-2 pt-2 border-t border-[#1D1717]/10">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#1D1717]">
                    Payment Reconciliation (Split or Partial)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentTouched(true);
                      setPayments((p) => [
                        ...p,
                        { method: 'Mobile Money', amount: balanceDue, reference: '', giftCardCode: '' },
                      ]);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E83B84] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Add Split Method
                  </button>
                </div>

                {payments.map((pay, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-1.5 items-center text-xs">
                    <select
                      value={pay.method}
                      onChange={(e) => {
                        setPaymentTouched(true);
                        const m = e.target.value as PaymentMethod;
                        setPayments((p) => p.map((x, i) => (i === idx ? { ...x, method: m } : x)));
                      }}
                      className="col-span-4 px-2 py-1.5 rounded-lg border border-[#1D1717]/15 bg-white"
                    >
                      <option value="Cash">Cash</option>
                      <option value="Mobile Money">Mobile Money</option>
                      <option value="Bank Transfer">Bank Transfer</option>
                      <option value="Card">Card</option>
                      <option value="Gift Card">Gift Card</option>
                    </select>
                    <input
                      type="number"
                      min={0}
                      value={pay.amount}
                      onChange={(e) => {
                        setPaymentTouched(true);
                        const val = Math.max(0, Number(e.target.value));
                        setPayments((p) => p.map((x, i) => (i === idx ? { ...x, amount: val } : x)));
                      }}
                      className="col-span-4 px-2 py-1.5 rounded-lg border border-[#1D1717]/15 font-mono text-right"
                      placeholder="Amount"
                    />
                    {pay.method === 'Gift Card' ? (
                      <input
                        value={pay.giftCardCode}
                        onChange={(e) =>
                          setPayments((p) =>
                            p.map((x, i) => (i === idx ? { ...x, giftCardCode: e.target.value } : x))
                          )
                        }
                        placeholder="Card Code"
                        className="col-span-3 px-2 py-1.5 rounded-lg border border-[#1D1717]/15 font-mono"
                      />
                    ) : (
                      <input
                        value={pay.reference}
                        onChange={(e) =>
                          setPayments((p) =>
                            p.map((x, i) => (i === idx ? { ...x, reference: e.target.value } : x))
                          )
                        }
                        placeholder="Ref / MoMo ID"
                        className="col-span-3 px-2 py-1.5 rounded-lg border border-[#1D1717]/15"
                      />
                    )}
                    {payments.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentTouched(true);
                          setPayments((p) => p.filter((_, i) => i !== idx));
                        }}
                        className="col-span-1 text-red-600 flex justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Totals & Checkout CTA */}
            <div className="pt-3 border-t border-[#1D1717]/10 space-y-2">
              <div className="flex justify-between text-xs text-[#1D1717]/70">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{formatUGX(subtotal)}</span>
              </div>
              {computedDiscountUgx > 0 && (
                <div className="flex justify-between text-xs text-[#E83B84]">
                  <span>
                    Discount
                    {discountType === 'percentage' && discountValue > 0
                      ? ` (${discountValue}%)`
                      : ''}
                    {discountReason ? ` · ${discountReason}` : ''}
                  </span>
                  <span className="font-mono tabular-nums font-semibold">
                    -{formatUGX(computedDiscountUgx)}
                  </span>
                </div>
              )}
              {totalTips > 0 && (
                <div className="flex justify-between text-xs text-emerald-800">
                  <span>
                    Staff Tips (
                    {tipSplits
                      .filter((t) => Number(t.amount) > 0 && t.employeeId)
                      .map((t) => {
                        const emp = employees.find((e) => e.id === t.employeeId);
                        return `${emp?.fullName || 'Stylist'}: ${formatUGX(t.amount)}`;
                      })
                      .join(', ') || 'Recipient required'}
                    )
                  </span>
                  <span className="font-mono tabular-nums font-semibold">
                    +{formatUGX(totalTips)}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-base font-bold text-[#1D1717] pt-1 border-t border-[#1D1717]/10">
                <span>Payable Total</span>
                <span className="font-mono tabular-nums text-[#E83B84]">{formatUGX(grandTotal)}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span>Paying Now</span>
                <span className="font-mono tabular-nums font-semibold">{formatUGX(totalPaidInput)}</span>
              </div>
              {balanceDue > 0 && (
                <div className="flex justify-between text-xs text-amber-700 font-semibold">
                  <span>Remaining Balance Due (Partial Deposit)</span>
                  <span className="font-mono tabular-nums">{formatUGX(balanceDue)}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || cart.length === 0 || hasInvalidTipRecipient}
                className="w-full mt-2 py-3 rounded-xl bg-[#E83B84] hover:bg-[#d12d73] text-white font-semibold text-sm transition-colors disabled:opacity-50 cursor-pointer"
              >
                {submitting
                  ? 'Processing Transaction...'
                  : balanceDue > 0
                  ? 'Save Partial Payment & Generate Receipt'
                  : 'Complete Sale & Calculate Commissions'}
              </button>
            </div>
          </form>
        </div>
      ) : (
        /* POS TRANSACTION HISTORY */
        <div className="bg-white border border-[#1D1717]/10 rounded-2xl p-6">
          <h3 className="text-base font-bold text-[#1D1717] mb-4">POS Transaction Ledger</h3>
          {transactions.length === 0 ? (
            <p className="text-sm text-[#1D1717]/60 py-8 text-center">
              No POS transactions recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#1D1717]/10 text-[#1D1717]/60">
                    <th className="py-3 px-3">Reference</th>
                    <th className="py-3 px-3">Date</th>
                    <th className="py-3 px-3">Customer</th>
                    <th className="py-3 px-3">Items</th>
                    <th className="py-3 px-3">Discount &amp; Auth</th>
                    <th className="py-3 px-3">Tips &amp; Recipient</th>
                    <th className="py-3 px-3 text-right">Total</th>
                    <th className="py-3 px-3 text-right">Paid</th>
                    <th className="py-3 px-3 text-right">Due</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1D1717]/10">
                  {transactions.map((tx) => {
                    const tipDisplay =
                      tx.tips && tx.tips.length > 0
                        ? tx.tips.map((t) => `${t.employeeName}: ${formatUGX(t.amount)}`).join(', ')
                        : tx.tipAmount > 0
                        ? `${tx.tipEmployeeName || employees.find((e) => e.id === tx.tipEmployeeId)?.fullName || 'Staff'}: ${formatUGX(tx.tipAmount)}`
                        : null;
                    return (
                      <tr key={tx.id} className="hover:bg-[#F8EEEB]/50 align-top">
                        <td className="py-3 px-3 font-mono font-semibold text-[#1D1717] whitespace-nowrap">
                          {tx.reference}
                          {tx.isHistorical && (
                            <span className="ml-1.5 text-[10px] text-[#1D1717]/50">(Hist)</span>
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono whitespace-nowrap">{tx.date}</td>
                        <td className="py-3 px-3 font-medium">{tx.customerName}</td>
                        <td className="py-3 px-3 text-[#1D1717]/75 max-w-[200px]">
                          {tx.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
                        </td>
                        <td className="py-3 px-3 max-w-[190px]">
                          {tx.discountTotal > 0 ? (
                            <div className="space-y-0.5">
                              <div className="font-mono font-semibold text-[#E83B84]">
                                -{formatUGX(tx.discountTotal)}
                                {tx.discountType === 'percentage' && tx.discountValue
                                  ? ` (${tx.discountValue}%)`
                                  : ''}
                              </div>
                              {tx.discountReason && (
                                <div className="text-[11px] text-[#1D1717]/70 truncate" title={tx.discountReason}>
                                  {tx.discountReason}
                                </div>
                              )}
                              {tx.discountAuthorizedByName && (
                                <div className="text-[10px] text-[#1D1717]/55">
                                  Auth: {tx.discountAuthorizedByName}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[#1D1717]/35">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 max-w-[190px]">
                          {tx.tipAmount > 0 ? (
                            <div className="space-y-0.5">
                              <div className="font-mono font-semibold text-emerald-700">
                                {formatUGX(tx.tipAmount)}
                              </div>
                              <div className="text-[11px] text-[#1D1717]/70">{tipDisplay}</div>
                            </div>
                          ) : (
                            <span className="text-[#1D1717]/35">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                          {formatUGX(tx.totalAmount)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatUGX(tx.amountPaid)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                          {formatUGX(tx.balanceDue)}
                        </td>
                        <td className="py-3 px-3 font-semibold whitespace-nowrap">
                          <span
                            className={
                              tx.status === 'Completed'
                                ? 'text-emerald-700'
                                : tx.status === 'Partial'
                                ? 'text-amber-700'
                                : 'text-red-700'
                            }
                          >
                            {tx.status}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap space-x-1.5">
                          <button
                            onClick={() => setDetailTx(tx)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#1D1717]/15 hover:bg-[#F8EEEB] cursor-pointer"
                            title="View Tip, Discount & Audit Details"
                          >
                            <Eye className="w-3 h-3" /> Details
                          </button>
                          <button
                            onClick={() => downloadReceiptPdf(tx, branding)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#1D1717]/15 hover:bg-[#F8EEEB] cursor-pointer"
                          >
                            <FileDown className="w-3 h-3" /> PDF
                          </button>
                          {tx.balanceDue > 0 && tx.status === 'Partial' && (
                            <button
                              onClick={() => {
                                setPayingTx(tx);
                                setFollowUpAmount(tx.balanceDue);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#E83B84] text-white font-semibold cursor-pointer"
                            >
                              <CreditCard className="w-3 h-3" /> Collect
                            </button>
                          )}
                          {['owner', 'manager'].includes(user.role) &&
                            !tx.isHistorical &&
                            tx.status !== 'Reversed' && (
                              <button
                                onClick={() => setReverseTarget(tx)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" /> Reverse
                              </button>
                            )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Follow-up Partial Payment Modal */}
      {payingTx && (
        <div className="fixed inset-0 z-50 bg-[#1D1717]/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleFollowUpPayment}
            className="w-full max-w-md bg-white rounded-2xl border border-[#1D1717]/15 p-6 space-y-4"
          >
            <h3 className="text-base font-bold">
              Collect Balance — {payingTx.reference}
            </h3>
            <p className="text-xs text-[#1D1717]/70">
              Customer: {payingTx.customerName} &middot; Remaining Due:{' '}
              <span className="font-mono font-bold text-[#E83B84]">
                {formatUGX(payingTx.balanceDue)}
              </span>
            </p>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Method</label>
                <select
                  value={followUpMethod}
                  onChange={(e) => setFollowUpMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 rounded-xl border border-[#1D1717]/15 bg-white"
                >
                  <option value="Cash">Cash</option>
                  <option value="Mobile Money">Mobile Money</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Card">Card</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Amount (UGX)</label>
                <input
                  type="number"
                  min={1}
                  max={payingTx.balanceDue}
                  required
                  value={followUpAmount}
                  onChange={(e) => setFollowUpAmount(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl border border-[#1D1717]/15 font-mono"
                />
              </div>
            </div>
            <input
              value={followUpRef}
              onChange={(e) => setFollowUpRef(e.target.value)}
              placeholder="Payment reference (optional)"
              className="w-full px-3 py-2 rounded-xl border border-[#1D1717]/15 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayingTx(null)}
                className="px-4 py-2 rounded-xl border border-[#1D1717]/15 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#E83B84] text-white text-xs font-semibold cursor-pointer"
              >
                Record Payment
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Controlled Reversal Modal */}
      {reverseTarget && (
        <div className="fixed inset-0 z-50 bg-[#1D1717]/45 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl border border-[#1D1717]/15 p-6 space-y-4">
            <h3 className="text-base font-bold text-red-700">
              Reverse Transaction {reverseTarget.reference}?
            </h3>
            <p className="text-xs text-[#1D1717]/75">
              This preserves the audit trail, restores retail inventory, and recalculates employee
              commissions for {reverseTarget.date}.
            </p>
            <input
              required
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              placeholder="Enter mandatory reversal reason..."
              className="w-full px-3 py-2 rounded-xl border border-[#1D1717]/15 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReverseTarget(null)}
                className="px-4 py-2 rounded-xl border border-[#1D1717]/15 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!reverseReason.trim()}
                onClick={() => void handleConfirmReverse()}
                className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                Confirm Reversal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Transaction Audit & Receipt Details Modal */}
      {detailTx && (
        <div className="fixed inset-0 z-50 bg-[#1D1717]/45 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-2xl border border-[#1D1717]/15 p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 border-b border-[#1D1717]/10 pb-3">
              <div>
                <h3 className="text-base font-bold text-[#1D1717] font-mono">
                  {detailTx.reference}
                </h3>
                <p className="text-xs text-[#1D1717]/65 mt-0.5">
                  {detailTx.date} &middot; Customer: <strong>{detailTx.customerName}</strong> &middot; Cashier: {detailTx.cashierName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailTx(null)}
                className="p-1 rounded-lg hover:bg-[#F8EEEB] text-[#1D1717]/70 cursor-pointer"
                aria-label="Close details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="font-bold text-[#1D1717]/70 uppercase tracking-wider text-[11px]">
                Services &amp; Items
              </div>
              <div className="divide-y divide-[#1D1717]/10 border border-[#1D1717]/10 rounded-xl">
                {detailTx.items.map((item) => (
                  <div key={item.id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[#1D1717]">
                        {item.quantity}x {item.name}
                      </div>
                      <div className="text-[11px] text-[#1D1717]/55">
                        {item.itemType}
                        {item.employeeName ? ` · Stylist: ${item.employeeName}` : ''}
                      </div>
                    </div>
                    <span className="font-mono font-bold">{formatUGX(item.lineTotal)}</span>
                  </div>
                ))}
              </div>
            </div>

            {detailTx.discountTotal > 0 && (
              <div className="p-3 rounded-xl bg-[#F3BFD3]/25 border border-[#E83B84]/25 text-xs space-y-1">
                <div className="flex items-center justify-between font-bold text-[#E83B84]">
                  <span>
                    Discount Applied (
                    {detailTx.discountType === 'percentage' && detailTx.discountValue
                      ? `${detailTx.discountValue}%`
                      : 'Fixed'}
                    )
                  </span>
                  <span className="font-mono">-{formatUGX(detailTx.discountTotal)}</span>
                </div>
                <div className="text-[#1D1717]/80">
                  <strong>Reason:</strong> {detailTx.discountReason || 'Not specified'}
                </div>
                <div className="flex flex-wrap justify-between gap-2 text-[11px] text-[#1D1717]/70 pt-0.5">
                  <span>Applied by: <strong>{detailTx.discountAppliedByName || detailTx.cashierName}</strong></span>
                  <span>Authorised by: <strong>{detailTx.discountAuthorizedByName || detailTx.cashierName}</strong></span>
                </div>
              </div>
            )}

            {detailTx.tipAmount > 0 && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs space-y-1.5">
                <div className="flex items-center justify-between font-bold text-emerald-900">
                  <span>Staff Tips (Excluded from Service Revenue &amp; Commission)</span>
                  <span className="font-mono">{formatUGX(detailTx.tipAmount)}</span>
                </div>
                {detailTx.tips && detailTx.tips.length > 0 ? (
                  <div className="space-y-1">
                    {detailTx.tips.map((t) => (
                      <div key={t.id} className="flex items-center justify-between text-[11px] text-emerald-900">
                        <span>
                          Recipient: <strong>{t.employeeName}</strong>
                          {t.recordedByName ? ` (Recorded by ${t.recordedByName})` : ''}
                        </span>
                        <span className="font-mono font-bold">{formatUGX(t.amount)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-emerald-900">
                    Recipient:{' '}
                    <strong>
                      {detailTx.tipEmployeeName ||
                        employees.find((e) => e.id === detailTx.tipEmployeeId)?.fullName ||
                        'Staff'}
                    </strong>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5 text-xs border-t border-[#1D1717]/10 pt-3">
              <div className="flex justify-between text-[#1D1717]/70">
                <span>Subtotal</span>
                <span className="font-mono">{formatUGX(detailTx.subtotal)}</span>
              </div>
              {detailTx.discountTotal > 0 && (
                <div className="flex justify-between text-[#E83B84]">
                  <span>Discount</span>
                  <span className="font-mono">-{formatUGX(detailTx.discountTotal)}</span>
                </div>
              )}
              {detailTx.tipAmount > 0 && (
                <div className="flex justify-between text-emerald-800">
                  <span>Tips</span>
                  <span className="font-mono">+{formatUGX(detailTx.tipAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold text-[#1D1717] pt-1 border-t border-[#1D1717]/10">
                <span>Total Payable ({detailTx.status})</span>
                <span className="font-mono">{formatUGX(detailTx.totalAmount)}</span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => downloadReceiptPdf(detailTx, branding)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1D1717] text-white text-xs font-semibold cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" /> Download PDF Receipt
              </button>
              <button
                type="button"
                onClick={() => setDetailTx(null)}
                className="px-4 py-2 rounded-xl border border-[#1D1717]/15 text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={false}
        title=""
        description=""
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    </div>
  );
};
