import React, { useEffect, useState } from 'react';
import {
  PhoneIncoming,
  PhoneOutgoing,
  Bot,
  Clock,
  CheckCircle2,
  AlertTriangle,
  ArrowUpRight,
  RefreshCw,
} from 'lucide-react';
import { apiFetch, formatDuration, formatInrFromPaise, maskPhone } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { CallRecord, DashboardData, NavTab } from '../types';

interface DashboardViewProps {
  onNavigate: (tab: NavTab) => void;
  onOpenCall: (call: CallRecord) => void;
}

const STATUS_LABEL: Record<string, { text: string; color: string }> = {
  completed: { text: 'Completed', color: 'text-emerald-700' },
  transferred: { text: 'Transferred', color: 'text-blue-700' },
  in_progress: { text: 'Live Demo', color: 'text-blue-700' },
  scheduled: { text: 'Scheduled', color: 'text-amber-700' },
  missed: { text: 'Missed', color: 'text-red-700' },
  dnc_blocked: { text: 'DNC Blocked', color: 'text-red-700' },
  opted_out: { text: 'Opted Out', color: 'text-amber-700' },
};

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate, onOpenCall }) => {
  const { activeBusiness, integrations } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [maskNumbers, setMaskNumbers] = useState(true);

  const fetchDashboard = async () => {
    if (!activeBusiness) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<DashboardData>(
        `/api/businesses/${activeBusiness.id}/dashboard`
      );
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
  }, [activeBusiness?.id]);

  if (!activeBusiness) return null;

  const metrics = data?.metrics;

  return (
    <div className="space-y-6">
      {/* Free Mode & Live PSTN Readiness Banner */}
      <div className="bg-[#0B1426] text-white rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-blue-300 font-medium">
            <span>
              {integrations?.telephonyProviders.some((t) => t.credentialsConfigured)
                ? 'LIVE CARRIER READY'
                : 'FREE MODE ACTIVE'}
            </span>
            <span aria-hidden="true">·</span>
            <span>AI Provider: {integrations?.ai.configured ? 'Gemini Connected' : 'Gemini Key Missing'}</span>
            <span aria-hidden="true">·</span>
            <span>
              {integrations?.telephonyProviders.some((t) => t.credentialsConfigured)
                ? 'Twilio / Exotel PSTN Supported'
                : 'Browser Voice + Free WhatsApp/SMS Links'}
            </span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold text-white">
            {activeBusiness.name} Voice Operations
          </h1>
          <p className="text-xs sm:text-sm text-slate-300">
            Run polite AI Loan &amp; Credit Card recovery calls, Hinglish/English voice sessions,
            and WhatsApp/SMS payment link workflows right away in Free Mode—or connect paid
            Twilio/Exotel carrier credentials when ready for automated PSTN dialing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            onClick={() => onNavigate('recovery')}
            className="min-h-[44px] px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold rounded-lg whitespace-nowrap transition-colors cursor-pointer"
          >
            Loan Recovery Desk
          </button>
          <button
            onClick={() => onNavigate('outgoing')}
            className="min-h-[44px] px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs sm:text-sm font-semibold rounded-lg whitespace-nowrap transition-colors cursor-pointer"
          >
            Dial Call
          </button>
          <button
            onClick={() => onNavigate('incoming')}
            className="min-h-[44px] px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs sm:text-sm font-semibold rounded-lg whitespace-nowrap transition-colors cursor-pointer"
          >
            Incoming
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 flex items-center justify-between gap-4">
          <span>{error}</span>
          <button
            onClick={fetchDashboard}
            className="text-xs font-semibold underline cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* 8 Core KPI Metrics Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
          <span className="text-xs text-slate-500">Total Calls</span>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {loading ? '—' : metrics?.totalCalls ?? 0}
          </div>
          <p className="text-xs text-slate-500">All recorded demo sessions</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
          <span className="text-xs text-slate-500">Successful Calls</span>
          <div className="text-2xl font-bold text-emerald-700 tabular-nums">
            {loading ? '—' : metrics?.successfulCalls ?? 0}
          </div>
          <p className="text-xs text-slate-500">Completed or transferred</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
          <span className="text-xs text-slate-500">Missed / Blocked</span>
          <div className="text-2xl font-bold text-amber-700 tabular-nums">
            {loading ? '—' : metrics?.missedCalls ?? 0}
          </div>
          <p className="text-xs text-slate-500">Missed, DNC, or opted out</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
          <span className="text-xs text-slate-500">Total Call Duration</span>
          <div className="text-2xl font-bold text-slate-900 font-mono-tabular">
            {loading ? '—' : formatDuration(metrics?.totalDurationSeconds ?? 0)}
          </div>
          <p className="text-xs text-slate-500">MM:SS handled by AI</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>AI Agents Active</span>
            <Bot className="w-4 h-4 text-[#2563EB]" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {loading ? '—' : metrics?.activeAgents ?? 0}
          </div>
          <button
            onClick={() => onNavigate('agents')}
            className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
          >
            Manage agents
          </button>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Incoming Calls</span>
            <PhoneIncoming className="w-4 h-4 text-slate-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {loading ? '—' : metrics?.incomingCalls ?? 0}
          </div>
          <p className="text-xs text-slate-500">Auto-answered by AI</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Outgoing Calls</span>
            <PhoneOutgoing className="w-4 h-4 text-slate-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {loading ? '—' : metrics?.outgoingCalls ?? 0}
          </div>
          <p className="text-xs text-slate-500">Consented &amp; scheduled</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Demo Balance</span>
            <Clock className="w-4 h-4 text-slate-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono-tabular">
            {loading ? '—' : formatInrFromPaise(metrics?.balancePaise ?? 0)}
          </div>
          <p className="text-xs text-slate-500 tabular-nums">
            {metrics?.minutesUsed ?? 0} min consumed
          </p>
        </div>
      </div>

      {/* Recent Call History Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Recent Call History</h2>
            <p className="text-xs text-slate-500">
              Latest incoming and outgoing AI voice sessions
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => setMaskNumbers(!maskNumbers)}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              {maskNumbers ? 'Show Numbers' : 'Mask PII Numbers'}
            </button>
            <button
              onClick={fetchDashboard}
              className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              onClick={() => onNavigate('history')}
              className="text-xs font-semibold text-[#2563EB] hover:underline whitespace-nowrap cursor-pointer"
            >
              View All
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : !data?.recentCalls.length ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-slate-600">
              No calls recorded yet. Start an outgoing or incoming demo call to see live transcripts
              and AI summaries here.
            </p>
            <button
              onClick={() => onNavigate('outgoing')}
              className="min-h-[44px] px-4 py-2 bg-[#2563EB] text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              Place First Demo Call
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 bg-slate-50">
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Direction</th>
                  <th className="py-3 px-4">AI Agent</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Duration</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {data.recentCalls.map((call) => {
                  const st = STATUS_LABEL[call.status] || {
                    text: call.status,
                    color: 'text-slate-700',
                  };
                  return (
                    <tr key={call.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{call.customerName}</div>
                        <div className="text-xs text-slate-500 font-mono-tabular">
                          {maskNumbers ? maskPhone(call.customerPhone) : call.customerPhone}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 capitalize">
                        {call.direction} · {call.isDemo ? 'DEMO' : 'LIVE'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">{call.agentName}</td>
                      <td className={`py-3 px-4 text-xs font-semibold ${st.color}`}>
                        <span className="inline-flex items-center gap-1">
                          {call.status === 'completed' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : call.status === 'dnc_blocked' || call.status === 'missed' ? (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          ) : null}
                          <span>{st.text}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right text-xs font-mono-tabular text-slate-700">
                        {formatDuration(call.durationSeconds)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={() => onOpenCall(call)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
                        >
                          <span>{call.status === 'in_progress' ? 'Join Live' : 'Inspect'}</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
