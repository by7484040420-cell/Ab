import React, { useEffect, useState } from 'react';
import { Search, RotateCcw, FileAudio, Eye, EyeOff, ArrowUpRight } from 'lucide-react';
import { apiFetch, formatDuration, maskPhone } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { CallRecord } from '../types';

interface HistoryViewProps {
  onOpenLiveCall: (call: CallRecord) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({ onOpenLiveCall }) => {
  const { activeBusiness } = useAuth();
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'incoming' | 'outgoing' | 'blocked'>('all');
  const [query, setQuery] = useState('');
  const [selectedCall, setSelectedCall] = useState<CallRecord | null>(null);
  const [maskNumbers, setMaskNumbers] = useState(true);

  const loadCalls = async () => {
    if (!activeBusiness) return;
    setLoading(true);
    setError(null);
    try {
      const list = await apiFetch<CallRecord[]>(`/api/businesses/${activeBusiness.id}/calls`);
      setCalls(list);
      if (list.length > 0 && !selectedCall) {
        setSelectedCall(list[0]);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load call history.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCalls();
  }, [activeBusiness?.id]);

  if (!activeBusiness) return null;

  const handleRetry = async (call: CallRecord) => {
    setError(null);
    try {
      const updated = await apiFetch<CallRecord>(
        `/api/businesses/${activeBusiness.id}/calls/${call.id}/retry`,
        { method: 'POST' }
      );
      setCalls((prev) => prev.map((c) => (c.id === call.id ? updated : c)));
      if (selectedCall?.id === call.id) setSelectedCall(updated);
    } catch (err: any) {
      setError(err?.message || 'Retry failed.');
    }
  };

  const filtered = calls.filter((c) => {
    if (filter === 'incoming' && c.direction !== 'incoming') return false;
    if (filter === 'outgoing' && c.direction !== 'outgoing') return false;
    if (filter === 'blocked' && c.status !== 'dnc_blocked' && c.status !== 'opted_out') {
      return false;
    }
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      c.customerName.toLowerCase().includes(q) ||
      c.customerPhone.toLowerCase().includes(q) ||
      c.agentName.toLowerCase().includes(q) ||
      c.summary.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Call History &amp; Recordings</h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Transcripts, AI summaries, and consent-gated recording links (retained for{' '}
            {activeBusiness.recordingRetentionDays} days).
          </p>
        </div>

        <button
          onClick={() => setMaskNumbers(!maskNumbers)}
          className="min-h-[40px] px-3 py-1.5 border border-slate-200 bg-white rounded-lg text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
        >
          {maskNumbers ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          <span>{maskNumbers ? 'Reveal Numbers' : 'Mask Numbers'}</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Filters & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {(
            [
              ['all', 'All'],
              ['outgoing', 'Outgoing'],
              ['incoming', 'Incoming'],
              ['blocked', 'DNC / Opt-Out'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer transition-colors ${
                filter === key
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search customer, phone, or summary..."
            className="w-full min-h-[40px] pl-9 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Call Records List */}
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 overflow-hidden">
          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-14 bg-slate-100 rounded-lg animate-pulse" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-8 text-center text-xs sm:text-sm text-slate-500">
              No matching call records found.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filtered.map((call) => (
                <div
                  key={call.id}
                  onClick={() => setSelectedCall(call)}
                  className={`p-4 cursor-pointer transition-colors ${
                    selectedCall?.id === call.id ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-slate-900">{call.customerName}</div>
                      <div className="text-xs text-slate-500 font-mono-tabular">
                        {maskNumbers ? maskPhone(call.customerPhone) : call.customerPhone}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-semibold text-slate-800 uppercase">
                        {call.status.replace('_', ' ')}
                      </div>
                      <div className="text-xs text-slate-500 font-mono-tabular">
                        {formatDuration(call.durationSeconds)} · {call.direction}
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <span>
                      {call.agentName} · {new Date(call.createdAt).toLocaleString('en-IN')}
                    </span>
                    <span>{call.isDemo ? 'DEMO' : 'LIVE'}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Selected Call Detail Panel */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          {!selectedCall ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              Select a call record to view its transcript, AI summary, and recording consent status.
            </p>
          ) : (
            <>
              <div className="pb-3 border-b border-slate-100 flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">{selectedCall.customerName}</h2>
                  <p className="text-xs text-slate-500 font-mono-tabular">
                    {maskNumbers
                      ? maskPhone(selectedCall.customerPhone)
                      : selectedCall.customerPhone}{' '}
                    · {selectedCall.direction} · {formatDuration(selectedCall.durationSeconds)}
                  </p>
                </div>

                {selectedCall.status === 'in_progress' && (
                  <button
                    onClick={() => onOpenLiveCall(selectedCall)}
                    className="px-3 py-1.5 bg-[#2563EB] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Open Live</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-500">AI Call Summary</div>
                <p className="text-xs sm:text-sm text-slate-800 leading-relaxed">
                  {selectedCall.summary || 'No summary generated yet.'}
                </p>
              </div>

              {/* Consent-Gated Recording Link */}
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <FileAudio className="w-4 h-4 text-[#2563EB]" />
                  <span>Recording &amp; Retention Notice</span>
                </div>
                {selectedCall.recordingConsent && selectedCall.recordingUrl ? (
                  <p className="text-slate-600 font-mono-tabular break-all">
                    Consented Artifact: {selectedCall.recordingUrl}
                  </p>
                ) : (
                  <p className="text-slate-500">
                    Recording omitted: customer consent was not granted or call did not connect.
                  </p>
                )}
              </div>

              {/* Legal Retry Control */}
              {(selectedCall.status === 'missed' || selectedCall.status === 'scheduled') && (
                <button
                  onClick={() => handleRetry(selectedCall)}
                  className="min-h-[40px] px-3.5 py-2 border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>
                    Schedule Compliant Retry ({selectedCall.retryCount}/{selectedCall.maxRetries})
                  </span>
                </button>
              )}

              {/* Transcript */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="text-xs font-semibold text-slate-500">Call Transcript</div>
                <div className="space-y-2 max-h-[280px] overflow-y-auto">
                  {(!selectedCall.transcript || selectedCall.transcript.length === 0) ? (
                    <p className="text-xs text-slate-400">No transcript turns recorded.</p>
                  ) : (
                    selectedCall.transcript.map((t, i) => (
                      <div key={i} className="text-xs leading-relaxed p-2.5 rounded-lg bg-slate-50">
                        <span className="font-semibold text-slate-800 uppercase mr-1.5">
                          [{t.speaker}]
                        </span>
                        <span className="text-slate-700">{t.text}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
