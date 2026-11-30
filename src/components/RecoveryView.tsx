import React, { useEffect, useState } from 'react';
import {
  PhoneCall,
  MessageSquare,
  Send,
  Upload,
  Plus,
  Play,
  CheckCircle2,
  ShieldAlert,
  ExternalLink,
  Ban,
  BadgeIndianRupee,
  Phone,
  Radio,
  Square,
} from 'lucide-react';
import {
  apiFetch,
  buildFreeSmsUrl,
  buildFreeWhatsAppUrl,
  formatInrFromPaise,
  parseCustomersCsv,
  type ParsedCsvContact,
} from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type {
  Agent,
  CallRecord,
  Customer,
  MessageDispatch,
  RecoveryCampaign,
  TelephonyConfig,
  TelephonyProviderCapability,
} from '../types';

interface AutoDialerStatus {
  running: boolean;
  campaignId: number | null;
  callMode: 'live' | 'demo';
  currentCallId: number | null;
  currentCustomerName: string;
}

interface RecoveryOverviewResponse {
  recoveryAgent: Agent;
  customers: Customer[];
  campaigns: RecoveryCampaign[];
  dispatches: MessageDispatch[];
  messagingCapabilities: {
    smsLiveConfigured: boolean;
    whatsappLiveConfigured: boolean;
    freeLinkModeAvailable: boolean;
  };
  autoDialer?: AutoDialerStatus;
}

interface RecoveryViewProps {
  onOpenCall: (call: CallRecord) => void;
}

export const RecoveryView: React.FC<RecoveryViewProps> = ({ onOpenCall }) => {
  const { activeBusiness } = useAuth();
  const [recoveryAgent, setRecoveryAgent] = useState<Agent | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [campaigns, setCampaigns] = useState<RecoveryCampaign[]>([]);
  const [dispatches, setDispatches] = useState<MessageDispatch[]>([]);
  const [msgCaps, setMsgCaps] = useState<{
    smsLiveConfigured: boolean;
    whatsappLiveConfigured: boolean;
  }>({ smsLiveConfigured: false, whatsappLiveConfigured: false });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Add borrower form
  const [showAddForm, setShowAddForm] = useState(false);
  const [bName, setBName] = useState('');
  const [bPhone, setBPhone] = useState('+91');
  const [bAccountType, setBAccountType] = useState('Loan EMI');
  const [bLender, setBLender] = useState('');
  const [bDueRupees, setBDueRupees] = useState('4500');
  const [bDpdDays, setBDpdDays] = useState('10');
  const [bAppLink, setBAppLink] = useState('https://');
  const [bConsent, setBConsent] = useState(true);
  const [savingBorrower, setSavingBorrower] = useState(false);

  // CSV upload
  const [csvPreview, setCsvPreview] = useState<ParsedCsvContact[]>([]);
  const [uploadingCsv, setUploadingCsv] = useState(false);

  // Campaign runner
  const [dailyLimit, setDailyLimit] = useState(200);
  const [callMode, setCallMode] = useState<'demo' | 'live'>('demo');
  const [telConfig, setTelConfig] = useState<TelephonyConfig | null>(null);
  const [providerStatus, setProviderStatus] = useState<TelephonyProviderCapability | null>(null);
  const [creatingCampaign, setCreatingCampaign] = useState(false);
  const [runningBatch, setRunningBatch] = useState(false);
  const [autoDialer, setAutoDialer] = useState<AutoDialerStatus>({
    running: false,
    campaignId: null,
    callMode: 'demo',
    currentCallId: null,
    currentCustomerName: '',
  });
  const [togglingAutoDialer, setTogglingAutoDialer] = useState(false);
  const [callingId, setCallingId] = useState<number | null>(null);
  const [sendingMsgId, setSendingMsgId] = useState<number | null>(null);
  const [filterText, setFilterText] = useState('');

  const loadOverview = async (silent = false) => {
    if (!activeBusiness) return;
    if (!silent) setLoading(true);
    setError(null);
    try {
      const [res, telRes] = await Promise.all([
        apiFetch<RecoveryOverviewResponse>(`/api/businesses/${activeBusiness.id}/recovery/overview`),
        apiFetch<{
          config: TelephonyConfig | null;
          activeProviderStatus: TelephonyProviderCapability;
        }>(`/api/businesses/${activeBusiness.id}/telephony`),
      ]);
      setRecoveryAgent(res.recoveryAgent);
      setCustomers(res.customers);
      setCampaigns(res.campaigns);
      setDispatches(res.dispatches);
      setMsgCaps(res.messagingCapabilities);
      if (res.autoDialer) {
        setAutoDialer(res.autoDialer);
      }
      setTelConfig(telRes.config);
      setProviderStatus(telRes.activeProviderStatus);

      if (!silent) {
        const readyForLive = Boolean(
          telRes.config &&
            telRes.config.provider !== 'demo' &&
            telRes.activeProviderStatus?.credentialsConfigured &&
            telRes.activeProviderStatus?.realCallingEnabled &&
            activeBusiness.complianceVerified &&
            telRes.config.complianceApproved
        );
        if (readyForLive) {
          setCallMode('live');
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load recovery desk.');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, [activeBusiness?.id]);

  useEffect(() => {
    if (!autoDialer.running || !activeBusiness) return;
    const timer = setInterval(() => {
      void loadOverview(true);
    }, 3000);
    return () => clearInterval(timer);
  }, [autoDialer.running, activeBusiness?.id]);

  if (!activeBusiness) return null;

  const activeCampaign = campaigns[0] || null;
  const pendingEligible = customers.filter(
    (c) => c.consentObtained && !c.dncStatus && !c.optedOut && c.recoveryStatus === 'pending'
  );
  const totalDuePaise = customers.reduce((sum, c) => sum + (c.dueAmountPaise || 0), 0);

  const handleAddBorrower = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBorrower(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/businesses/${activeBusiness.id}/customers`, {
        method: 'POST',
        body: JSON.stringify({
          name: bName.trim(),
          phone: bPhone.trim(),
          accountType: bAccountType,
          lenderName: bLender.trim(),
          dueAmountRupees: Number(bDueRupees) || 0,
          dpdDays: Number(bDpdDays) || 0,
          paymentAppLink: bAppLink.trim() === 'https://' ? '' : bAppLink.trim(),
          consentObtained: bConsent,
          dncStatus: false,
        }),
      });
      setBName('');
      setBPhone('+91');
      setBLender('');
      setShowAddForm(false);
      setNotice('Borrower account added to today’s recovery queue.');
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Could not add borrower.');
    } finally {
      setSavingBorrower(false);
    }
  };

  const handleCsvSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseCustomersCsv(String(reader.result || ''));
      setCsvPreview(parsed);
      if (parsed.length === 0) {
        setError(
          'CSV had no valid rows. Expected columns: name,phone,account_type,lender,due_amount,dpd_days,app_link,consent,dnc'
        );
      } else {
        setError(null);
      }
    };
    reader.readAsText(file);
  };

  const handleConfirmCsvImport = async () => {
    if (csvPreview.length === 0) return;
    setUploadingCsv(true);
    setError(null);
    try {
      const res = await apiFetch<{ count: number }>(
        `/api/businesses/${activeBusiness.id}/customers/import-csv`,
        {
          method: 'POST',
          body: JSON.stringify({ rows: csvPreview }),
        }
      );
      setCsvPreview([]);
      setNotice(`Imported ${res.count} loan/credit card borrowers into your daily queue.`);
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Failed to import borrower CSV.');
    } finally {
      setUploadingCsv(false);
    }
  };

  const downloadRecoverySampleCsv = () => {
    const csv = [
      'name,phone,account_type,lender,due_amount,dpd_days,app_link,consent,dnc',
      'Amit Kumar,+919811122334,Personal Loan,Navi App,5400,14,https://pay.example-lender.in/navi,true,false',
      'Pooja Verma,+919822233445,Credit Card Due,SBI Card App,11800,9,https://pay.example-lender.in/sbicard,true,false',
      'Rajesh Singh,+919833344556,Loan EMI,KreditBee App,3200,21,https://pay.example-lender.in/kreditbee,true,false',
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'vyro-recovery-100-sample.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const ensureCampaignAndRunBatch = async (batchSize: number) => {
    if (!recoveryAgent) return;
    setRunningBatch(true);
    setError(null);
    setNotice(null);
    try {
      let campaignId = activeCampaign?.id;
      if (!campaignId || activeCampaign.callMode !== callMode) {
        setCreatingCampaign(true);
        const created = await apiFetch<RecoveryCampaign>(
          `/api/businesses/${activeBusiness.id}/recovery/campaigns`,
          {
            method: 'POST',
            body: JSON.stringify({
              name: `Daily Recovery Batch · ${new Date().toLocaleDateString('en-IN')}`,
              agentId: recoveryAgent.id,
              dailyLimit,
              callMode,
              autoSendLinks: true,
            }),
          }
        );
        campaignId = created.id;
        setCreatingCampaign(false);
      }

      const res = await apiFetch<{
        processedCount: number;
        linksSentCount: number;
      }>(`/api/businesses/${activeBusiness.id}/recovery/campaigns/${campaignId}/run-next`, {
        method: 'POST',
        body: JSON.stringify({ batchSize }),
      });

      setNotice(
        callMode === 'live'
          ? `Dialed ${res.processedCount} LIVE PSTN calls to customer phones and sent ${res.linksSentCount} WhatsApp & SMS links.`
          : `Completed ${res.processedCount} Free AI recovery simulations and prepared ${res.linksSentCount} WhatsApp & SMS payment links.`
      );
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Could not run daily recovery batch.');
    } finally {
      setCreatingCampaign(false);
      setRunningBatch(false);
    }
  };

  const handleStartAutoDialer = async () => {
    if (!recoveryAgent) return;
    setTogglingAutoDialer(true);
    setError(null);
    setNotice(null);
    try {
      let campaignId = activeCampaign?.id;
      if (!campaignId || activeCampaign.callMode !== callMode || activeCampaign.dailyLimit !== dailyLimit) {
        const created = await apiFetch<RecoveryCampaign>(
          `/api/businesses/${activeBusiness.id}/recovery/campaigns`,
          {
            method: 'POST',
            body: JSON.stringify({
              name: `Daily Auto-Dialer · ${new Date().toLocaleDateString('en-IN')}`,
              agentId: recoveryAgent.id,
              dailyLimit,
              callMode,
              autoSendLinks: true,
            }),
          }
        );
        campaignId = created.id;
      }

      await apiFetch(`/api/businesses/${activeBusiness.id}/recovery/campaigns/${campaignId}/auto-start`, {
        method: 'POST',
        body: JSON.stringify({ callMode }),
      });

      setNotice(
        callMode === 'live'
          ? 'Sequential Live Auto-Dialer started! Calling 1 customer at a time, talking, hanging up, sending links, and automatically dialing the next.'
          : 'Sequential AI Auto-Dialer started! Processing 1 customer at a time sequentially across your list.'
      );
      await loadOverview(true);
    } catch (err: any) {
      setError(err?.message || 'Unable to start sequential auto-dialer.');
    } finally {
      setTogglingAutoDialer(false);
    }
  };

  const handleStopAutoDialer = async () => {
    const campaignId = autoDialer.campaignId || activeCampaign?.id;
    if (!campaignId) return;
    setTogglingAutoDialer(true);
    setError(null);
    try {
      await apiFetch(`/api/businesses/${activeBusiness.id}/recovery/campaigns/${campaignId}/auto-stop`, {
        method: 'POST',
      });
      setNotice('Sequential Auto-Dialer paused.');
      await loadOverview(true);
    } catch (err: any) {
      setError(err?.message || 'Failed to pause auto-dialer.');
    } finally {
      setTogglingAutoDialer(false);
    }
  };

  const handleWatchActiveCall = async () => {
    if (!autoDialer.currentCallId) return;
    try {
      const call = await apiFetch<CallRecord>(
        `/api/businesses/${activeBusiness.id}/calls/${autoDialer.currentCallId}`
      );
      onOpenCall(call);
    } catch (err: any) {
      setError(err?.message || 'Could not open active call.');
    }
  };

  const handleDialSingleCustomer = async (cust: Customer) => {
    if (!recoveryAgent) return;
    setCallingId(cust.id);
    setError(null);
    try {
      const res = await apiFetch<{ call: CallRecord }>(
        `/api/businesses/${activeBusiness.id}/calls/outgoing`,
        {
          method: 'POST',
          body: JSON.stringify({
            agentId: recoveryAgent.id,
            customerName: cust.name,
            customerPhone: cust.phone,
            consentObtained: cust.consentObtained,
            dncStatus: cust.dncStatus,
            recordingConsent: true,
            isMarketingCall: false,
            callMode,
          }),
        }
      );
      onOpenCall(res.call);
    } catch (err: any) {
      setError(err?.message || 'Unable to start AI recovery call.');
    } finally {
      setCallingId(null);
    }
  };

  const handleSendLinks = async (cust: Customer, channel: 'whatsapp' | 'sms' | 'both') => {
    setSendingMsgId(cust.id);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/businesses/${activeBusiness.id}/messages/send`, {
        method: 'POST',
        body: JSON.stringify({
          customerId: cust.id,
          channel,
          language: recoveryAgent?.language || 'Hinglish',
        }),
      });
      setNotice(
        `Prepared ${channel === 'both' ? 'WhatsApp & SMS' : channel.toUpperCase()} payment link for ${cust.name}. Use the Free Launch buttons below or add Twilio secrets for automatic carrier delivery.`
      );
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Failed to prepare recovery link message.');
    } finally {
      setSendingMsgId(null);
    }
  };

  const handleMarkStatus = async (cust: Customer, nextStatus: string) => {
    try {
      await apiFetch(`/api/businesses/${activeBusiness.id}/customers/${cust.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ recoveryStatus: nextStatus }),
      });
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Failed to update borrower status.');
    }
  };

  const filteredCustomers = customers.filter((c) => {
    const q = filterText.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q) ||
      (c.lenderName || '').toLowerCase().includes(q) ||
      (c.accountType || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Daily Loan &amp; Credit Card Recovery Desk
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Polite AI voice persuasion (100–200 calls/day), CIBIL &amp; late-fee guidance, and
            WhatsApp + SMS lender app payment links.
          </p>
        </div>

        <button
          onClick={() => setShowAddForm(!showAddForm)}
          className="min-h-[44px] px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold rounded-lg inline-flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add Customer Due</span>
        </button>
      </div>

      {/* Real PSTN vs Free AI Mode Transparency Strip */}
      <div className="p-4 rounded-xl bg-[#0B1426] text-white flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="max-w-2xl">
          <span className="font-bold text-blue-300">
            {providerStatus?.credentialsConfigured && telConfig?.complianceApproved
              ? `LIVE REAL-PHONE CALLING READY (${providerStatus.name.toUpperCase()})`
              : 'REAL-PHONE AUTO-CALLING REQUIRES TWILIO OR EXOTEL CARRIER SETUP'}
          </span>
          <p className="text-slate-300 mt-0.5">
            {providerStatus?.credentialsConfigured && telConfig?.complianceApproved
              ? 'Customer mobile phones ring via cloud telephony and Gemini AI speaks directly in Hindi/Hinglish.'
              : 'Web browsers cannot inject AI audio into a personal phone SIM. To test REAL calls to customer phones for free right now, add Twilio Free Trial keys (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER) in server secrets — or tap "Call SIM" below to dial via your phone + send WhatsApp/SMS links.'}
          </p>
        </div>
        <div className="text-right font-mono-tabular text-slate-300 shrink-0">
          <div>
            Voice Carrier:{' '}
            {providerStatus?.credentialsConfigured ? providerStatus.id.toUpperCase() : 'NOT SET'}
          </div>
          <div>
            SMS / WA: {msgCaps.smsLiveConfigured || msgCaps.whatsappLiveConfigured ? 'LIVE' : 'FREE LINK'}
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-800 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {/* KPI Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 font-medium">Pending Queue (Eligible)</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {loading ? '—' : pendingEligible.length}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 font-medium">Total Portfolio Due</div>
          <div className="text-2xl font-bold text-slate-900 font-mono-tabular mt-1">
            {loading ? '—' : formatInrFromPaise(totalDuePaise)}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 font-medium">Daily Campaign Calls</div>
          <div className="text-2xl font-bold text-[#2563EB] font-mono-tabular mt-1">
            {loading ? '—' : `${activeCampaign?.callsCompleted || 0}/${activeCampaign?.dailyLimit || dailyLimit}`}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 font-medium">WhatsApp &amp; SMS Links</div>
          <div className="text-2xl font-bold text-emerald-700 tabular-nums mt-1">
            {loading ? '—' : dispatches.length}
          </div>
        </div>
      </div>

      {/* Add Individual Borrower Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddBorrower}
          className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4"
        >
          <h2 className="text-base font-bold text-slate-900">
            Add Individual Loan / Credit Card Account
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Customer Name *
              </label>
              <input
                type="text"
                required
                value={bName}
                onChange={(e) => setBName(e.target.value)}
                placeholder="e.g., Suresh Yadav"
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mobile Number *
              </label>
              <input
                type="tel"
                required
                value={bPhone}
                onChange={(e) => setBPhone(e.target.value)}
                placeholder="+919876543210"
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Account Type
              </label>
              <select
                value={bAccountType}
                onChange={(e) => setBAccountType(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
              >
                <option value="Loan EMI">Loan EMI</option>
                <option value="Credit Card Due">Credit Card Due</option>
                <option value="Personal Loan">Personal Loan</option>
                <option value="Two-Wheeler Loan">Two-Wheeler Loan</option>
                <option value="Business Loan">Business Loan</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Lender / Bank / App Name
              </label>
              <input
                type="text"
                value={bLender}
                onChange={(e) => setBLender(e.target.value)}
                placeholder="e.g., Navi App / HDFC Card"
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Due Amount (₹)
              </label>
              <input
                type="number"
                min={0}
                value={bDueRupees}
                onChange={(e) => setBDueRupees(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Days Overdue (DPD)
              </label>
              <input
                type="number"
                min={0}
                value={bDpdDays}
                onChange={(e) => setBDpdDays(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                App / Payment Link (for WhatsApp &amp; SMS)
              </label>
              <input
                type="url"
                value={bAppLink}
                onChange={(e) => setBAppLink(e.target.value)}
                placeholder="https://pay.lender.in/pay-emi"
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={bConsent}
              onChange={(e) => setBConsent(e.target.checked)}
              className="rounded border-slate-300 text-[#2563EB]"
            />
            <span>Customer consented to service/payment reminder calls &amp; messages</span>
          </label>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingBorrower}
              className="min-h-[44px] px-5 py-2 bg-[#2563EB] text-white text-xs sm:text-sm font-semibold rounded-lg cursor-pointer"
            >
              {savingBorrower ? 'Saving...' : 'Save to Recovery Queue'}
            </button>
          </div>
        </form>
      )}

      {/* Daily 100-200 Batch Runner & CSV Import Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Daily Auto-Calling Queue (100–200 Customers/Day)
              </h2>
              <p className="text-xs text-slate-500">
                AI Agent: <strong>{recoveryAgent?.name || 'Meera · Polite Recovery'}</strong>
              </p>
            </div>
            <BadgeIndianRupee className="w-5 h-5 text-[#2563EB]" />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Call Engine
              </label>
              <div className="inline-flex rounded-lg border border-slate-300 p-0.5 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setCallMode('live')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    callMode === 'live' ? 'bg-[#2563EB] text-white' : 'text-slate-600'
                  }`}
                >
                  <Radio className="w-3.5 h-3.5" />
                  <span>Real Phone Call</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCallMode('demo')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    callMode === 'demo' ? 'bg-[#0B1426] text-white' : 'text-slate-600'
                  }`}
                >
                  Free AI Simulator
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Daily Cap
              </label>
              <select
                value={dailyLimit}
                onChange={(e) => setDailyLimit(Number(e.target.value))}
                className="min-h-[40px] px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold"
              >
                <option value={100}>100 calls / day</option>
                <option value={200}>200 calls / day</option>
              </select>
            </div>

            <div className="flex-1 flex flex-wrap items-end gap-2 pt-2 sm:pt-4">
              {autoDialer.running ? (
                <button
                  type="button"
                  disabled={togglingAutoDialer}
                  onClick={handleStopAutoDialer}
                  className="min-h-[44px] px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold rounded-lg inline-flex items-center gap-2 cursor-pointer"
                >
                  <Square className="w-4 h-4" />
                  <span>{togglingAutoDialer ? 'Stopping...' : 'Pause Auto-Dialer'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={togglingAutoDialer || pendingEligible.length === 0}
                  onClick={handleStartAutoDialer}
                  className="min-h-[44px] px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs sm:text-sm font-semibold rounded-lg inline-flex items-center gap-2 cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  <span>
                    {togglingAutoDialer
                      ? 'Starting...'
                      : `Auto-Call All (${pendingEligible.length}) 1-by-1`}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={runningBatch || creatingCampaign || autoDialer.running || pendingEligible.length === 0}
                onClick={() => ensureCampaignAndRunBatch(3)}
                className="min-h-[44px] px-4 py-2 bg-[#0B1426] hover:bg-slate-800 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold rounded-lg cursor-pointer"
              >
                {runningBatch ? 'Processing...' : 'Run Next 3'}
              </button>
            </div>
          </div>

          {autoDialer.running && (
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-blue-900 font-medium">
                <span className="font-bold">AUTO-DIALER LIVE ({autoDialer.callMode.toUpperCase()}):</span>{' '}
                {autoDialer.currentCustomerName
                  ? `Currently calling ${autoDialer.currentCustomerName} — automatically calls next after hangup.`
                  : 'Moving to next customer in queue...'}
              </div>
              {autoDialer.currentCallId && (
                <button
                  type="button"
                  onClick={handleWatchActiveCall}
                  className="px-3 py-1 bg-[#2563EB] text-white font-semibold rounded-md cursor-pointer"
                >
                  Watch Live Call
                </button>
              )}
            </div>
          )}

          <p className="text-xs text-slate-500">
            <strong>Auto-Call All 1-by-1</strong> automatically calls Customer #1, talks politely,
            hangs up, prepares WhatsApp &amp; SMS payment links, and immediately dials Customer #2
            across your entire 100–200 list.
          </p>
        </div>

        {/* Bulk CSV Upload (100-200 Numbers) */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">Upload 100–200 Numbers (CSV)</h2>
              <p className="text-[11px] text-slate-500 font-mono-tabular">
                name,phone,account_type,lender,due_amount,dpd_days,app_link
              </p>
            </div>
            <button
              type="button"
              onClick={downloadRecoverySampleCsv}
              className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer shrink-0"
            >
              Sample CSV
            </button>
          </div>

          <label className="flex flex-col items-center justify-center border border-dashed border-slate-300 rounded-xl p-4 bg-slate-50 hover:bg-slate-100/80 cursor-pointer">
            <Upload className="w-5 h-5 text-[#2563EB] mb-1" />
            <span className="text-xs font-semibold text-slate-700">
              Select Borrower List (.csv, up to 500 numbers)
            </span>
            <input type="file" accept=".csv,text/csv" onChange={handleCsvSelect} className="hidden" />
          </label>

          {csvPreview.length > 0 && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-xs font-semibold text-slate-700">
                {csvPreview.length} rows ready to import
              </span>
              <button
                type="button"
                onClick={handleConfirmCsvImport}
                disabled={uploadingCsv}
                className="min-h-[40px] px-4 py-1.5 bg-[#2563EB] text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                {uploadingCsv ? 'Importing...' : `Import ${csvPreview.length} Numbers`}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Borrower Recovery Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">
            Customer Loan &amp; Credit Card Queue ({filteredCustomers.length})
          </h2>
          <input
            type="search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Search name, phone, or lender..."
            className="min-h-[38px] px-3 py-1.5 border border-slate-200 rounded-lg text-xs w-full sm:w-64"
          />
        </div>

        {loading ? (
          <div className="p-6 h-40 bg-slate-50 animate-pulse" />
        ) : filteredCustomers.length === 0 ? (
          <div className="p-8 text-center text-xs sm:text-sm text-slate-500">
            No borrower accounts found. Click <strong>Add Customer Due</strong> or upload a CSV.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Loan / Card Account</th>
                  <th className="py-3 px-4 text-right">Due Amount</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Polite AI Call &amp; Payment Links</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                {filteredCustomers.map((c) => {
                  const blocked = c.dncStatus || c.optedOut || !c.consentObtained;
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{c.name}</div>
                        <div className="text-xs text-slate-500 font-mono-tabular">{c.phone}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-800">{c.accountType}</div>
                        <div className="text-xs text-slate-500">
                          {c.lenderName || 'Lender App'}
                          {c.dpdDays > 0 ? ` · ${c.dpdDays} DPD` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular font-bold text-slate-900">
                        {formatInrFromPaise(c.dueAmountPaise || 0)}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {c.dncStatus || c.optedOut ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                            <Ban className="w-3 h-3" />
                            <span>{c.optedOut ? 'OPTED OUT' : 'DNC BLOCKED'}</span>
                          </span>
                        ) : (
                          <div>
                            <span
                              className={`font-semibold uppercase ${
                                c.recoveryStatus === 'paid' || c.recoveryStatus === 'agreed_to_pay'
                                  ? 'text-emerald-700'
                                  : c.recoveryStatus === 'promise_to_pay'
                                  ? 'text-blue-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {c.recoveryStatus.replace('_', ' ')}
                            </span>
                            {c.promiseDate && (
                              <div className="text-[11px] text-slate-500">PTP: {c.promiseDate}</div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                        <a
                          href={`tel:${c.phone.replace(/[^+\d]/g, '')}`}
                          className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <Phone className="w-3.5 h-3.5" />
                          <span>Call SIM</span>
                        </a>
                        <button
                          type="button"
                          disabled={blocked || callingId === c.id}
                          onClick={() => handleDialSingleCustomer(c)}
                          className="px-2.5 py-1.5 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-40 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <PhoneCall className="w-3.5 h-3.5" />
                          <span>
                            {callingId === c.id
                              ? 'Dialing...'
                              : callMode === 'live'
                              ? 'Live AI Call'
                              : 'Test AI'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={c.dncStatus || c.optedOut || sendingMsgId === c.id}
                          onClick={() => handleSendLinks(c, 'both')}
                          className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>WhatsApp + SMS</span>
                        </button>
                        {c.recoveryStatus !== 'paid' && (
                          <button
                            type="button"
                            onClick={() => handleMarkStatus(c, 'paid')}
                            className="px-2.5 py-1.5 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-lg text-xs font-semibold cursor-pointer"
                          >
                            Mark Paid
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

      {/* WhatsApp & SMS Payment Link Dispatches (Free 1-Click Launch or Twilio Live) */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-[#2563EB]" />
            <h2 className="text-base font-bold text-slate-900">
              WhatsApp &amp; SMS Payment Link Dispatches ({dispatches.length})
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            Click Free Launch to open WhatsApp / Phone SMS app directly
          </span>
        </div>

        {dispatches.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No WhatsApp or SMS payment links prepared yet. Run a recovery batch or click WhatsApp +
            SMS on any borrower above.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
            {dispatches.map((d) => {
              const freeUrl =
                d.channel === 'whatsapp'
                  ? buildFreeWhatsAppUrl(d.recipientPhone, d.messageBody)
                  : buildFreeSmsUrl(d.recipientPhone, d.messageBody);

              return (
                <div
                  key={d.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`font-bold uppercase ${
                          d.channel === 'whatsapp' ? 'text-emerald-700' : 'text-[#2563EB]'
                        }`}
                      >
                        {d.channel}
                      </span>
                      <span className="font-semibold text-slate-900">{d.recipientName}</span>
                      <span className="font-mono-tabular text-slate-500">{d.recipientPhone}</span>
                      <span className="text-slate-400">
                        · {d.status === 'sent' ? 'Sent via Carrier' : 'Ready (Free Link)'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 whitespace-pre-line">{d.messageBody}</p>
                  </div>

                  <a
                    href={freeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`min-h-[38px] px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 ${
                      d.channel === 'whatsapp'
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-[#0B1426] hover:bg-slate-800 text-white'
                    }`}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>{d.channel === 'whatsapp' ? 'Open WhatsApp (Free)' : 'Open SMS (Free)'}</span>
                  </a>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
