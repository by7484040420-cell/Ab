import React, { useEffect, useState } from 'react';
import { PhoneIncoming, Save, CheckCircle2, AlertTriangle, PhoneForwarded } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { Agent, CallRecord, TelephonyConfig, TelephonyProviderCapability } from '../types';

interface IncomingViewProps {
  onCallStarted: (call: CallRecord) => void;
}

export const IncomingView: React.FC<IncomingViewProps> = ({ onCallStarted }) => {
  const { activeBusiness } = useAuth();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [providers, setProviders] = useState<TelephonyProviderCapability[]>([]);
  const [activeStatus, setActiveStatus] = useState<TelephonyProviderCapability | null>(null);

  const [provider, setProvider] = useState<'demo' | 'exotel' | 'twilio' | 'sip'>('demo');
  const [businessPhoneNumber, setBusinessPhoneNumber] = useState('+91-80-4000-0100 (DEMO)');
  const [defaultAgentId, setDefaultAgentId] = useState<number>(0);
  const [autoAnswer, setAutoAnswer] = useState(true);
  const [humanTransferNumber, setHumanTransferNumber] = useState('+91-98765-00000');

  // Demo simulator inputs
  const [simCallerName, setSimCallerName] = useState('Amitabh Joshi');
  const [simCallerPhone, setSimCallerPhone] = useState('+91-98111-77889');
  const [simAgentId, setSimAgentId] = useState<number>(0);
  const [simConsent, setSimConsent] = useState(true);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadConfig = async () => {
    if (!activeBusiness) return;
    setLoading(true);
    try {
      const [telRes, agentList] = await Promise.all([
        apiFetch<{
          config: TelephonyConfig | null;
          providers: TelephonyProviderCapability[];
          activeProviderStatus: TelephonyProviderCapability;
        }>(`/api/businesses/${activeBusiness.id}/telephony`),
        apiFetch<Agent[]>(`/api/businesses/${activeBusiness.id}/agents`),
      ]);
      setAgents(agentList);
      setProviders(telRes.providers);
      setActiveStatus(telRes.activeProviderStatus);

      if (telRes.config) {
        setProvider(telRes.config.provider);
        setBusinessPhoneNumber(telRes.config.businessPhoneNumber);
        setDefaultAgentId(telRes.config.defaultAgentId || agentList[0]?.id || 0);
        setAutoAnswer(telRes.config.autoAnswer);
        setHumanTransferNumber(telRes.config.humanTransferNumber);
        setSimAgentId(telRes.config.defaultAgentId || agentList[0]?.id || 0);
      } else if (agentList[0]) {
        setDefaultAgentId(agentList[0].id);
        setSimAgentId(agentList[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load telephony configuration.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadConfig();
  }, [activeBusiness?.id]);

  if (!activeBusiness) return null;

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        config: TelephonyConfig;
        activeProviderStatus: TelephonyProviderCapability;
      }>(`/api/businesses/${activeBusiness.id}/telephony`, {
        method: 'PUT',
        body: JSON.stringify({
          provider,
          businessPhoneNumber,
          defaultAgentId: defaultAgentId || null,
          autoAnswer,
          humanTransferNumber,
        }),
      });
      setActiveStatus(res.activeProviderStatus);
      setNotice('Inbound telephony routing saved.');
    } catch (err: any) {
      setError(err?.message || 'Could not save telephony settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleSimulateIncoming = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimulating(true);
    setError(null);
    try {
      const res = await apiFetch<{ call: CallRecord }>(
        `/api/businesses/${activeBusiness.id}/calls/incoming-demo`,
        {
          method: 'POST',
          body: JSON.stringify({
            customerName: simCallerName,
            customerPhone: simCallerPhone,
            agentId: simAgentId || defaultAgentId,
            recordingConsent: simConsent,
          }),
        }
      );
      onCallStarted(res.call);
    } catch (err: any) {
      setError(err?.message || 'Failed to answer incoming demo call.');
    } finally {
      setSimulating(false);
    }
  };

  const selectedProviderMeta = providers.find((p) => p.id === provider) || activeStatus;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Incoming Calling &amp; Routing</h1>
        <p className="text-xs sm:text-sm text-slate-500">
          Connect a business number via a pluggable SIP/telephony adapter, auto-answer with AI, and
          route escalations to human operators.
        </p>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700">
          {error}
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Telephony Provider & Inbound Routing Form */}
        <form
          onSubmit={handleSaveConfig}
          className="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h2 className="text-base font-bold text-slate-900">
              Telephony Provider &amp; Number Configuration
            </h2>
            <span className="text-xs font-medium text-slate-500">
              {selectedProviderMeta?.realCallingEnabled ? 'Live Carrier' : 'Demo Mode'}
            </span>
          </div>

          {loading ? (
            <div className="h-40 bg-slate-100 rounded-lg animate-pulse" />
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Pluggable Telephony Provider
                  </label>
                  <select
                    value={provider}
                    onChange={(e) =>
                      setProvider(e.target.value as 'demo' | 'exotel' | 'twilio' | 'sip')
                    }
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  >
                    <option value="demo">VYRO Demo Telephony Simulator</option>
                    <option value="exotel">Exotel (India Cloud Telephony)</option>
                    <option value="twilio">Twilio Programmable Voice</option>
                    <option value="sip">Custom SIP Trunk / FreeSWITCH</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Business Virtual Number
                  </label>
                  <input
                    type="text"
                    value={businessPhoneNumber}
                    onChange={(e) => setBusinessPhoneNumber(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Route Incoming Calls To AI Agent
                  </label>
                  <select
                    value={defaultAgentId}
                    onChange={(e) => setDefaultAgentId(Number(e.target.value))}
                    className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.language})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Human Operator Transfer Number
                  </label>
                  <input
                    type="tel"
                    value={humanTransferNumber}
                    onChange={(e) => setHumanTransferNumber(e.target.value)}
                    placeholder="+91-98765-00000"
                    className="w-full min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={autoAnswer}
                  onChange={(e) => setAutoAnswer(e.target.checked)}
                  className="rounded border-slate-300 text-[#2563EB]"
                />
                <span>Automatically answer incoming calls within 1 ring using selected AI agent</span>
              </label>

              {selectedProviderMeta && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                  <div className="flex items-center justify-between font-semibold text-slate-800">
                    <span>{selectedProviderMeta.name}</span>
                    <span>{selectedProviderMeta.regionSupport}</span>
                  </div>
                  <p className="text-slate-600">{selectedProviderMeta.notes}</p>
                  {selectedProviderMeta.missingEnvVars.length > 0 ? (
                    <div className="flex items-start gap-2 text-amber-800 pt-1">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        Live carrier calls disabled. Configure server environment secrets:{' '}
                        <span className="font-mono-tabular">
                          {selectedProviderMeta.missingEnvVars.join(', ')}
                        </span>
                      </span>
                    </div>
                  ) : provider !== 'demo' ? (
                    <div className="pt-2 border-t border-slate-200 space-y-1 text-slate-700">
                      <div className="font-semibold text-emerald-700">
                        Server Carrier Secrets Active — Configure Inbound Webhook URL:
                      </div>
                      <div className="font-mono-tabular bg-white border border-slate-200 rounded px-2.5 py-1.5 select-all break-all">
                        {typeof window !== 'undefined' ? window.location.origin : ''}
                        /api/telephony/{provider === 'exotel' ? 'exotel/flow' : 'twilio/incoming'}
                      </div>
                    </div>
                  ) : null}
                </div>
              )}

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] px-5 py-2 bg-[#0B1426] hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold rounded-lg inline-flex items-center gap-2 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{saving ? 'Saving...' : 'Save Inbound Routing'}</span>
                </button>
              </div>
            </>
          )}
        </form>

        {/* Simulate Incoming Call Card */}
        <form
          onSubmit={handleSimulateIncoming}
          className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4"
        >
          <div className="pb-3 border-b border-slate-100">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Simulate Incoming Call</h2>
              <span className="text-xs font-semibold text-[#2563EB]">DEMO</span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Test automatic AI call answering, live Hindi/English/Hinglish dialogue, and human
              transfer.
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Incoming Caller Name
            </label>
            <input
              type="text"
              value={simCallerName}
              onChange={(e) => setSimCallerName(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Caller Phone Number
            </label>
            <input
              type="tel"
              value={simCallerPhone}
              onChange={(e) => setSimCallerPhone(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Route To AI Agent
            </label>
            <select
              value={simAgentId}
              onChange={(e) => setSimAgentId(Number(e.target.value))}
              className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.language})
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={simConsent}
              onChange={(e) => setSimConsent(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-[#2563EB]"
            />
            <span>Caller accepts call recording disclosure notice</span>
          </label>

          <button
            type="submit"
            disabled={simulating || agents.length === 0}
            className="w-full min-h-[48px] px-5 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2 cursor-pointer"
          >
            <PhoneIncoming className="w-4 h-4" />
            <span>{simulating ? 'Answering Call...' : 'Answer Incoming Demo Call'}</span>
          </button>

          <div className="pt-2 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
            <PhoneForwarded className="w-4 h-4 text-slate-400 shrink-0" />
            <span>
              Escalations transfer to{' '}
              <strong className="font-mono-tabular text-slate-700">{humanTransferNumber}</strong>
            </span>
          </div>
        </form>
      </div>
    </div>
  );
};
