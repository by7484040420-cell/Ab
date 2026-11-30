import React, { useEffect, useState } from 'react';
import { CreditCard, FileText, AlertTriangle, Plus } from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { InvoiceRecord } from '../types';

interface BillingPayload {
  balancePaise: number;
  minutesUsed: number;
  ratePerMinutePaise: number;
  invoices: InvoiceRecord[];
  paymentGateway: {
    provider: string;
    configured: boolean;
    liveCollectionEnabled: boolean;
    requiredEnvVars: string[];
    missingEnvVars: string[];
    notice: string;
  };
}

export const BillingView: React.FC = () => {
  const { activeBusiness } = useAuth();
  const [billing, setBilling] = useState<BillingPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [creatingInvoice, setCreatingInvoice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadBilling = async () => {
    if (!activeBusiness) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<BillingPayload>(
        `/api/businesses/${activeBusiness.id}/billing`
      );
      setBilling(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load billing.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBilling();
  }, [activeBusiness?.id]);

  if (!activeBusiness) return null;

  const handleGenerateStatement = async () => {
    setCreatingInvoice(true);
    setError(null);
    try {
      await apiFetch(`/api/businesses/${activeBusiness.id}/billing/invoices`, {
        method: 'POST',
      });
      await loadBilling();
    } catch (err: any) {
      setError(err?.message || 'Failed to generate demo invoice.');
    } finally {
      setCreatingInvoice(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Usage &amp; Billing</h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Usage-based voice minutes tracking and demo statements. Real payment collection stays
            disabled until a gateway is configured.
          </p>
        </div>

        <button
          onClick={handleGenerateStatement}
          disabled={creatingInvoice || loading}
          className="min-h-[44px] px-4 py-2 bg-[#0B1426] hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold rounded-lg inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <Plus className="w-4 h-4" />
          <span>{creatingInvoice ? 'Generating...' : 'Generate Usage Statement'}</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Metrics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-1">
          <span className="text-xs text-slate-500">Demo Account Balance</span>
          <div className="text-2xl font-bold text-slate-900 font-mono-tabular">
            {loading ? '—' : formatInrFromPaise(billing?.balancePaise ?? 0)}
          </div>
          <p className="text-xs text-slate-500">Pre-loaded sandbox credits</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-1">
          <span className="text-xs text-slate-500">Minutes Consumed</span>
          <div className="text-2xl font-bold text-slate-900 font-mono-tabular">
            {loading ? '—' : `${billing?.minutesUsed ?? 0} min`}
          </div>
          <p className="text-xs text-slate-500">Billed per started demo minute</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-1">
          <span className="text-xs text-slate-500">Standard Voice Rate</span>
          <div className="text-2xl font-bold text-[#2563EB] font-mono-tabular">
            {loading ? '—' : `${formatInrFromPaise(billing?.ratePerMinutePaise ?? 250)} / min`}
          </div>
          <p className="text-xs text-slate-500">Includes AI + TTS + Transcription</p>
        </div>
      </div>

      {/* Payment Gateway Staging Notice */}
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
        <div className="space-y-1 text-xs sm:text-sm text-amber-900">
          <div className="font-bold flex items-center gap-2">
            <CreditCard className="w-4 h-4" />
            <span>Payment Gateway Integration: Not Configured</span>
          </div>
          <p>{billing?.paymentGateway.notice}</p>
          <p className="font-mono-tabular text-xs text-amber-800">
            Required secrets:{' '}
            {billing?.paymentGateway.requiredEnvVars.join(', ') ||
              'PAYMENT_GATEWAY_KEY_ID, PAYMENT_GATEWAY_KEY_SECRET'}
          </p>
        </div>
      </div>

      {/* Invoice History */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-slate-500" />
            <h2 className="text-base font-bold text-slate-900">Invoice &amp; Statement History</h2>
          </div>
        </div>

        {loading ? (
          <div className="p-6 h-24 bg-slate-50 animate-pulse" />
        ) : !billing?.invoices.length ? (
          <div className="p-8 text-center text-xs sm:text-sm text-slate-500">
            No usage statements generated yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 bg-slate-50">
                  <th className="py-3 px-4">Invoice #</th>
                  <th className="py-3 px-4">Period</th>
                  <th className="py-3 px-4 text-right">Minutes</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                {billing.invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-3 px-4 font-mono-tabular font-semibold text-slate-900">
                      {inv.invoiceNumber}
                    </td>
                    <td className="py-3 px-4 text-slate-700">{inv.periodLabel}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-slate-700">
                      {inv.minutesBilled}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-slate-900">
                      {formatInrFromPaise(inv.amountPaise)}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 uppercase">
                      {inv.status.replace('_', ' ')}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono-tabular text-slate-500">
                      {new Date(inv.createdAt).toLocaleDateString('en-IN')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
