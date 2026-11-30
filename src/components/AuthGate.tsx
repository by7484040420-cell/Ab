import React, { useState } from 'react';
import { PhoneCall, ShieldCheck, Building2, ArrowRight, Globe, Mic } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';

export const SignInScreen: React.FC = () => {
  const { signInWithGoogle, authError } = useAuth();
  const [busy, setBusy] = useState(false);

  const handleLogin = async () => {
    setBusy(true);
    try {
      await signInWithGoogle();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1426] text-white flex flex-col justify-between p-6 md:p-12">
      <header className="max-w-5xl mx-auto w-full flex items-center justify-between">
        <div className="text-lg font-bold tracking-tight whitespace-nowrap">
          VYRO CONNECT AI
        </div>
        <span className="text-xs text-slate-400">Demo Mode · Voice AI Platform</span>
      </header>

      <main className="max-w-5xl mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-10 items-center my-10">
        <div className="lg:col-span-7 space-y-6">
          <p className="text-xs font-medium text-blue-400 tracking-wide">
            Enterprise AI Voice Calling · Hindi, English &amp; Hinglish
          </p>
          <h1
            className="text-3xl sm:text-5xl font-bold tracking-tight leading-tight text-white"
            style={{ textWrap: 'balance' }}
          >
            Automated inbound and outgoing voice agents built for Indian businesses.
          </h1>
          <p className="text-sm sm:text-base text-slate-300 max-w-xl leading-relaxed">
            Create natural multilingual AI calling agents, verify customer consent and DNC
            preferences before dialing, inspect live transcripts, and escalate seamlessly to human
            operators.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-800">
            <div className="pt-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Mic className="w-4 h-4 text-blue-400" />
                <span>Natural Voices</span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Conversational Hindi, English, and Hinglish responses.
              </p>
            </div>
            <div className="pt-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldCheck className="w-4 h-4 text-blue-400" />
                <span>DNC &amp; Consent First</span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Strict opt-out, consent gating, and AI assistant disclosure.
              </p>
            </div>
            <div className="pt-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Globe className="w-4 h-4 text-blue-400" />
                <span>Pluggable Stack</span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Modular AI and SIP/telephony adapters ready for live rollout.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="bg-white text-slate-900 rounded-2xl p-6 sm:p-8 border border-slate-200 space-y-5">
            <div className="space-y-1.5">
              <h2 className="text-xl font-bold text-slate-900">Sign in to Workspace</h2>
              <p className="text-sm text-slate-600">
                Access your multi-tenant business dashboard, AI voice agents, and call logs.
              </p>
            </div>

            {authError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {authError}
              </div>
            )}

            <button
              onClick={handleLogin}
              disabled={busy}
              className="w-full min-h-[48px] px-5 py-3 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
            >
              <PhoneCall className="w-4 h-4" />
              <span>{busy ? 'Connecting...' : 'Continue with Google'}</span>
            </button>

            <div className="pt-4 border-t border-slate-100 space-y-2 text-xs text-slate-500">
              <p>
                Authentication is secured via Firebase Sign-In. All business workspaces, agents,
                and transcripts are isolated per account in PostgreSQL.
              </p>
              <p className="text-slate-600 font-medium">
                Demo Mode active: Live PSTN calling and payment collection remain disabled until
                telephony and gateway credentials are configured.
              </p>
            </div>
          </div>
        </div>
      </main>

      <footer className="max-w-5xl mx-auto w-full text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-800/80">
        <span>VYRO CONNECT AI · Multi-Tenant Voice Operations</span>
        <span>AI Transparency &amp; Telecom Compliance Enforced</span>
      </footer>
    </div>
  );
};

export const BusinessOnboardingScreen: React.FC = () => {
  const { authUser, refreshSession, logout } = useAuth();
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('E-Commerce & Logistics');
  const [contactPhone, setContactPhone] = useState('+91-98765-43210');
  const [traiDltId, setTraiDltId] = useState('');
  const [seedDemoData, setSeedDemoData] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch('/api/businesses', {
        method: 'POST',
        body: JSON.stringify({
          name,
          industry,
          contactPhone,
          contactEmail: authUser?.email || '',
          traiDltId,
          seedDemoData,
        }),
      });
      await refreshSession();
    } catch (err: any) {
      setError(err?.message || 'Could not register business workspace.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center p-4 sm:p-8">
      <div className="max-w-lg mx-auto w-full bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-[#2563EB]">
              <Building2 className="w-4 h-4" />
              <span>Business Account Setup</span>
            </div>
            <h1 className="text-xl font-bold text-slate-900">Register your business workspace</h1>
            <p className="text-xs text-slate-500">
              Signed in as {authUser?.email} · Each business has isolated agents, contacts, and
              billing.
            </p>
          </div>
          <button
            type="button"
            onClick={logout}
            className="text-xs font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap cursor-pointer"
          >
            Sign out
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Business Name *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., NovaCare Clinics Pvt Ltd"
              className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Industry
              </label>
              <select
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              >
                <option value="E-Commerce & Logistics">E-Commerce &amp; Logistics</option>
                <option value="Healthcare & Clinics">Healthcare &amp; Clinics</option>
                <option value="Banking & FinTech">Banking &amp; FinTech</option>
                <option value="Education & EdTech">Education &amp; EdTech</option>
                <option value="Real Estate & Hospitality">Real Estate &amp; Hospitality</option>
                <option value="Customer Support">Customer Support</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Escalation / Support Phone
              </label>
              <input
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="+91-98765-43210"
                className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-300 rounded-lg text-sm font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              TRAI DLT Principal Entity ID (Optional for Demo Mode)
            </label>
            <input
              type="text"
              value={traiDltId}
              onChange={(e) => setTraiDltId(e.target.value)}
              placeholder="Required later for live Indian commercial calling"
              className="w-full min-h-[44px] px-3.5 py-2 bg-white border border-slate-300 rounded-lg text-sm font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
            />
          </div>

          <label className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={seedDemoData}
              onChange={(e) => setSeedDemoData(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-[#2563EB]"
            />
            <span className="text-xs text-slate-700 leading-relaxed">
              Pre-load sample Hindi, English, and Hinglish AI agents, consented contacts, and demo
              call transcripts for immediate testing.
            </span>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[48px] px-5 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>{submitting ? 'Creating Workspace...' : 'Launch Business Dashboard'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
