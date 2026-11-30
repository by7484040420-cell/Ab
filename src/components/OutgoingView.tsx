import React, { useEffect, useState } from 'react';
import {
  PhoneOutgoing,
  Upload,
  ShieldAlert,
  CheckCircle2,
  Ban,
  Calendar,
  Radio,
  Sparkles,
} from 'lucide-react';
import { apiFetch, parseCustomersCsv, type ParsedCsvContact } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type {
  Agent,
  CallRecord,
  Customer,
  TelephonyConfig,
  TelephonyProviderCapability,
} from '../types';

interface OutgoingViewProps {
  onCallStarted: (call: CallRecord) => void;
}

export const OutgoingView: React.FC<OutgoingViewProps> = ({ onCallStarted }) => {
  const { activeBusiness } = useAuth();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [telConfig, setTelConfig] = useState<TelephonyConfig | null>(null);
  const [providerStatus, setProviderStatus] = useState<TelephonyProviderCapability | null>(null);
  const [callMode, setCallMode] = useState<'live' | 'demo'>('live');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Manual dial form
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('+91');
  const [selectedAgentId, setSelectedAgentId] = useState<number>(0);
  const [consentObtained, setConsentObtained] = useState(false);
  const [dncChecked, setDncChecked] = useState(false);
  const [recordingConsent, setRecordingConsent] = useState(true);
  const [isMarketingCall, setIsMarketingCall] = useState(false);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('');
  const [dialing, setDialing] = useState(false);

  // CSV batch upload
  const [csvPreview, setCsvPreview] = useState<ParsedCsvContact[]>([]);
  const [uploadingCsv, setUploadingCsv] = useState(false);

  const loadData = async () => {
    if (!activeBusiness) return;
    setLoading(true);
    try {
      const [agentList, custList, telRes] = await Promise.all([
        apiFetch<Agent[]>(`/api/businesses/${activeBusiness.id}/agents`),
        apiFetch<Customer[]>(`/api/businesses/${activeBusiness.id}/customers`),
        apiFetch<{
          config: TelephonyConfig | null;
          activeProviderStatus: TelephonyProviderCapability;
        }>(`/api/businesses/${activeBusiness.id}/telephony`),
      ]);
      setAgents(agentList);
      setCustomers(custList);
      setTelConfig(telRes.config);
      setProviderStatus(telRes.activeProviderStatus);

      const firstActive = agentList.find((a) => a.isActive) || agentList[0];
      if (firstActive && !selectedAgentId) {
        setSelectedAgentId(firstActive.id);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load outgoing workspace.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [activeBusiness?.id]);

  if (!activeBusiness) return null;

  const isCarrierSelected = Boolean(telConfig && telConfig.provider !== 'demo');
  const isSecretsConfigured = Boolean(
    providerStatus?.credentialsConfigured && providerStatus?.realCallingEnabled
  );
  const isComplianceReady = Boolean(
    activeBusiness.complianceVerified && telConfig?.complianceApproved
  );
  const liveReady = isCarrierSelected && isSecretsConfigured && isComplianceReady;

  const handlePlaceCall = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setDialing(true);
    try {
      const res = await apiFetch<{ call: CallRecord; complianceNotice: string }>(
        `/api/businesses/${activeBusiness.id}/calls/outgoing`,
        {
          method: 'POST',
          body: JSON.stringify({
            agentId: selectedAgentId,
            customerName: customerName || 'Customer',
            customerPhone,
            consentObtained,
            dncStatus: dncChecked,
            recordingConsent,
            isMarketingCall,
            scheduledAt: scheduleEnabled && scheduledAt ? scheduledAt : null,
            callMode,
          }),
        }
      );

      if (res.call.status === 'scheduled') {
        setNotice(
          `${callMode === 'live' ? 'LIVE PSTN' : 'DEMO'} Call scheduled for ${customerPhone} at ${new Date(
            res.call.scheduledAt || ''
          ).toLocaleString('en-IN')}.`
        );
        await loadData();
      } else {
        onCallStarted(res.call);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to place outgoing call.');
    } finally {
      setDialing(false);
    }
  };

  const handleCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const parsed = parseCustomersCsv(text);
      setCsvPreview(parsed);
      if (parsed.length === 0) {
        setError('CSV file had no valid rows. Expected columns: name,phone,consent,dnc');
      } else {
        setError(null);
      }
    };
    reader.readAsText(file);
  };

  const handleImportCsv = async () => {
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
      setNotice(`Imported ${res.count} contacts into customer consent directory.`);
      setCsvPreview([]);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'CSV import failed.');
    } finally {
      setUploadingCsv(false);
    }
  };

  const handleToggleCustomerFlag = async (
    cust: Customer,
    field: 'consentObtained' | 'dncStatus' | 'optedOut'
  ) => {
    try {
      const updated = await apiFetch<Customer>(
        `/api/businesses/${activeBusiness.id}/customers/${cust.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ [field]: !cust[field] }),
        }
      );
      setCustomers((prev) => prev.map((c) => (c.id === cust.id ? updated : c)));
    } catch (err: any) {
      setError(err?.message || 'Failed to update contact flag.');
    }
  };

  const selectCustomerForDial = (cust: Customer) => {
    setCustomerName(cust.name);
    setCustomerPhone(cust.phone);
    setConsentObtained(cust.consentObtained);
    setDncChecked(cust.dncStatus);
    setError(null);
  };

  const downloadSampleCsv = () => {
    const csv =
      'name,phone,consent,dnc\nAsha Devi,+919810011223,true,false\nKaran Mehta,+919820033445,false,true\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'vyro-customers-sample.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeAgents = agents.filter((a) => a.isActive);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Outgoing AI Calling</h1>
        <p className="text-xs sm:text-sm text-slate-500">
          Place real PSTN customer calls via Twilio/Exotel or run browser Demo calls. DNC, consent,
          and bulk marketing guardrails are enforced automatically.
        </p>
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Manual Dialer & Scheduler */}
        <form
          onSubmit={handlePlaceCall}
          className="lg:col-span-6 bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <h2 className="text-base font-bold text-slate-900">Dial or Schedule Outgoing Call</h2>
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => setCallMode('live')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  callMode === 'live'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>Real Call (PSTN)</span>
              </button>
              <button
                type="button"
                onClick={() => setCallMode('demo')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  callMode === 'demo'
                    ? 'bg-[#0B1426] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Demo Simulator</span>
              </button>
            </div>
          </div>

          {callMode === 'live' && (
            <div
              className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                liveReady
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <div className="font-bold">
                {liveReady
                  ? `Live PSTN Calling Ready (${providerStatus?.name})`
                  : 'Complete these checks to place Real Phone Calls:'}
              </div>
              <ul className="space-y-1 list-disc list-inside">
                <li>
                  Telephony Carrier:{' '}
                  <strong>
                    {isCarrierSelected
                      ? `${providerStatus?.name} selected`
                      : 'Select Twilio or Exotel in Incoming Calling tab'}
                  </strong>
                </li>
                <li>
                  Server Carrier Secrets:{' '}
                  <strong>
                    {isSecretsConfigured
                      ? 'Configured on server'
                      : `Missing: ${
                          providerStatus?.missingEnvVars.join(', ') ||
                          'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER'
                        }`}
                  </strong>
                </li>
                <li>
                  DLT &amp; Compliance Approval:{' '}
                  <strong>
                    {isComplianceReady
                      ? 'Approved'
                      : 'Pending — approve in Admin Console (Verify DLT)'}
                  </strong>
                </li>
              </ul>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Customer Name
              </label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="e.g., Priya Sharma"
                className="w-full min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Phone Number (E.164) *
              </label>
              <input
                type="tel"
                required
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="+919876543210"
                className="w-full min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Select Active AI Agent *
            </label>
            <select
              value={selectedAgentId}
              onChange={(e) => setSelectedAgentId(Number(e.target.value))}
              className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
            >
              {activeAgents.length === 0 ? (
                <option value={0}>No active agents — activate an agent first</option>
              ) : (
                activeAgents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.language})
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Consent, DNC, Recording & Marketing Guardrails */}
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={consentObtained}
                onChange={(e) => setConsentObtained(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-[#2563EB]"
              />
              <span>
                <strong>Customer consent obtained:</strong> Customer opted in to receive AI-assisted
                calls. (Required)
              </span>
            </label>

            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={recordingConsent}
                onChange={(e) => setRecordingConsent(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-[#2563EB]"
              />
              <span>
                <strong>Recording &amp; transcript notice:</strong> Save call transcript and
                recording link with customer consent notice.
              </span>
            </label>

            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={dncChecked}
                onChange={(e) => setDncChecked(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-red-600"
              />
              <span>
                <strong>Mark as DNC (Do Not Call):</strong> Enforce TRAI DNC block.
              </span>
            </label>

            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isMarketingCall}
                onChange={(e) => setIsMarketingCall(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-amber-600"
              />
              <span>
                <strong>Promotional / Bulk marketing call:</strong>{' '}
                {activeBusiness.bulkMarketingEnabled
                  ? 'Enabled for this account'
                  : 'Blocked by default (enable in Compliance settings after DLT verification)'}
              </span>
            </label>

            <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={scheduleEnabled}
                onChange={(e) => setScheduleEnabled(e.target.checked)}
                className="rounded border-slate-300 text-[#2563EB]"
              />
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <span className="font-semibold">Schedule call for later</span>
            </label>

            {scheduleEnabled && (
              <input
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular"
              />
            )}
          </div>

          <button
            type="submit"
            disabled={dialing || activeAgents.length === 0}
            className={`w-full min-h-[48px] px-5 py-2.5 disabled:opacity-50 text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2 cursor-pointer ${
              callMode === 'live'
                ? 'bg-[#2563EB] hover:bg-[#1D4ED8]'
                : 'bg-[#0B1426] hover:bg-slate-800'
            }`}
          >
            <PhoneOutgoing className="w-4 h-4" />
            <span>
              {dialing
                ? callMode === 'live'
                  ? 'Dialing Real Phone...'
                  : 'Starting Demo Call...'
                : scheduleEnabled
                ? 'Schedule Compliant Call'
                : callMode === 'live'
                ? 'Place Real AI Call'
                : 'Start Demo AI Call'}
            </span>
          </button>
        </form>

        {/* CSV Upload & Customer Consent Directory */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900">Upload Customer List (CSV)</h2>
                <p className="text-xs text-slate-500">
                  Columns: <span className="font-mono-tabular">name,phone,consent,dnc</span>
                </p>
              </div>
              <button
                type="button"
                onClick={downloadSampleCsv}
                className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
              >
                Download Sample CSV
              </button>
            </div>

            <label className="flex flex-col items-center justify-center border border-dashed border-slate-300 rounded-xl p-5 bg-slate-50 hover:bg-slate-100/70 transition-colors cursor-pointer">
              <Upload className="w-5 h-5 text-[#2563EB] mb-1.5" />
              <span className="text-xs font-semibold text-slate-700">
                Select CSV file to import contacts
              </span>
              <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} className="hidden" />
            </label>

            {csvPreview.length > 0 && (
              <div className="space-y-3">
                <div className="text-xs font-semibold text-slate-700">
                  Ready to import {csvPreview.length} contacts (
                  {csvPreview.filter((c) => c.consentObtained && !c.dncStatus).length} callable,{' '}
                  {csvPreview.filter((c) => c.dncStatus).length} DNC flagged)
                </div>
                <button
                  type="button"
                  onClick={handleImportCsv}
                  disabled={uploadingCsv}
                  className="min-h-[44px] px-4 py-2 bg-[#0B1426] text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {uploadingCsv ? 'Importing...' : `Confirm Import (${csvPreview.length})`}
                </button>
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Customer Consent &amp; DNC Directory ({customers.length})
              </h3>
              <span className="text-xs text-slate-500">Click row to dial</span>
            </div>

            {loading ? (
              <div className="p-4 text-xs text-slate-500">Loading contacts...</div>
            ) : customers.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No contacts saved yet. Upload a CSV or enter a number on the left.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[320px] overflow-y-auto">
                {customers.map((c) => (
                  <div
                    key={c.id}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50"
                  >
                    <button
                      type="button"
                      onClick={() => selectCustomerForDial(c)}
                      className="text-left cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-slate-900">{c.name}</div>
                      <div className="text-xs text-slate-500 font-mono-tabular">{c.phone}</div>
                    </button>

                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => handleToggleCustomerFlag(c, 'consentObtained')}
                        className={`px-2 py-1 rounded border cursor-pointer ${
                          c.consentObtained
                            ? 'border-emerald-300 text-emerald-700 bg-emerald-50'
                            : 'border-slate-200 text-slate-500'
                        }`}
                      >
                        {c.consentObtained ? 'Consented' : 'No Consent'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleCustomerFlag(c, 'dncStatus')}
                        className={`px-2 py-1 rounded border inline-flex items-center gap-1 cursor-pointer ${
                          c.dncStatus || c.optedOut
                            ? 'border-red-300 text-red-700 bg-red-50'
                            : 'border-slate-200 text-slate-500'
                        }`}
                      >
                        <Ban className="w-3 h-3" />
                        <span>{c.optedOut ? 'Opted Out' : c.dncStatus ? 'DNC' : 'Allow'}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
