import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  PhoneOff,
  PhoneForwarded,
  Volume2,
  VolumeX,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, formatDuration, speakText } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { CallRecord, TranscriptTurn } from '../types';

interface LiveCallViewProps {
  call: CallRecord | null;
  onCallUpdated: (call: CallRecord) => void;
  onExitToHistory: () => void;
}

export const LiveCallView: React.FC<LiveCallViewProps> = ({
  call,
  onCallUpdated,
  onExitToHistory,
}) => {
  const { activeBusiness, refreshSession } = useAuth();
  const [durationSeconds, setDurationSeconds] = useState<number>(call?.durationSeconds || 0);
  const [muted, setMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [customerInput, setCustomerInput] = useState('');
  const [sending, setSending] = useState(false);
  const [ending, setEnding] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDurationSeconds(call?.durationSeconds || 0);
  }, [call?.id]);

  useEffect(() => {
    if (!call || call.status !== 'in_progress') return;
    const timer = setInterval(() => {
      setDurationSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [call?.id, call?.status]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [call?.transcript?.length]);

  // Poll real PSTN call status & transcript every 2 seconds while active
  useEffect(() => {
    if (!call || call.isDemo || call.status !== 'in_progress' || !activeBusiness) return;
    const bizId = activeBusiness.id;
    const poller = setInterval(async () => {
      try {
        const fresh = await apiFetch<CallRecord>(
          `/api/businesses/${bizId}/calls/${call.id}`
        );
        onCallUpdated(fresh);
      } catch {
        // Ignore transient poll errors
      }
    }, 2000);
    return () => clearInterval(poller);
  }, [call?.id, call?.isDemo, call?.status, activeBusiness?.id]);

  // Speak initial AI greeting on first open if demo live
  useEffect(() => {
    if (call && call.isDemo && call.status === 'in_progress' && call.transcript?.length) {
      const last = call.transcript[call.transcript.length - 1];
      if (last.speaker === 'ai' && speakerOn) {
        speakText(last.text, last.language || 'Hinglish', false);
      }
    }
  }, [call?.id]);

  if (!activeBusiness) return null;

  if (!call) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-10 text-center space-y-3">
        <h1 className="text-lg font-bold text-slate-900">No Active Live Call</h1>
        <p className="text-sm text-slate-500 max-w-md mx-auto">
          Start an outgoing demo call or simulate an incoming call to inspect real-time
          transcripts, audio playback, and human operator handoff controls.
        </p>
      </div>
    );
  }

  const isLive = call.status === 'in_progress';
  const transcript: TranscriptTurn[] = Array.isArray(call.transcript) ? call.transcript : [];

  const handleSendTurn = async (textOverride?: string) => {
    const msg = (textOverride ?? customerInput).trim();
    if (!msg || sending || !isLive) return;

    setSending(true);
    setError(null);
    if (!textOverride) setCustomerInput('');

    try {
      const res = await apiFetch<{
        call: CallRecord;
        aiReply: { reply: string; detectedLanguage: string };
      }>(`/api/businesses/${activeBusiness.id}/calls/${call.id}/turn`, {
        method: 'POST',
        body: JSON.stringify({ customerMessage: msg }),
      });

      onCallUpdated(res.call);
      if (speakerOn) {
        speakText(res.aiReply.reply, res.aiReply.detectedLanguage, false);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to get AI voice response.');
    } finally {
      setSending(false);
    }
  };

  const handleSpeechToText = () => {
    if (muted || !isLive) return;
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setError('Browser microphone speech recognition is unavailable. Type the customer response below.');
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    setListening(true);
    setError(null);

    recognition.onresult = (event: any) => {
      const spoken = event.results?.[0]?.[0]?.transcript || '';
      setListening(false);
      if (spoken.trim()) {
        handleSendTurn(spoken.trim());
      }
    };
    recognition.onerror = () => {
      setListening(false);
      setError('Could not capture voice input. Please type your customer response.');
    };
    recognition.onend = () => setListening(false);
    recognition.start();
  };

  const handleTransferToHuman = async () => {
    if (!isLive || ending) return;
    setEnding(true);
    setError(null);
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      const updated = await apiFetch<CallRecord>(
        `/api/businesses/${activeBusiness.id}/calls/${call.id}/transfer`,
        {
          method: 'POST',
          body: JSON.stringify({ durationSeconds }),
        }
      );
      onCallUpdated(updated);
    } catch (err: any) {
      setError(err?.message || 'Transfer failed.');
    } finally {
      setEnding(false);
    }
  };

  const handleEndCall = async () => {
    if (ending) return;
    setEnding(true);
    setError(null);
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      const res = await apiFetch<{ call: CallRecord }>(
        `/api/businesses/${activeBusiness.id}/calls/${call.id}/end`,
        {
          method: 'POST',
          body: JSON.stringify({ durationSeconds }),
        }
      );
      onCallUpdated(res.call);
      await refreshSession();
    } catch (err: any) {
      setError(err?.message || 'Failed to end call.');
    } finally {
      setEnding(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {/* Live Call Header Card */}
      <div className="bg-[#0B1426] text-white rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-blue-300 font-medium">
              <span>
                {call.isDemo
                  ? 'DEMO CALL'
                  : `LIVE PSTN CALL (${(call.provider || 'CARRIER').toUpperCase()})`}
              </span>
              <span aria-hidden="true">·</span>
              <span className="uppercase">{call.direction}</span>
              <span aria-hidden="true">·</span>
              <span>Status: {call.status.replace('_', ' ').toUpperCase()}</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold font-mono-tabular">
              {call.customerPhone}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300">
              Caller: {call.customerName} · AI Agent: <strong>{call.agentName}</strong>
            </p>
          </div>

          <div className="text-left sm:text-right">
            <div className="text-xs text-slate-400">Call Duration</div>
            <div className="text-2xl sm:text-3xl font-bold font-mono-tabular text-white">
              {formatDuration(durationSeconds)}
            </div>
          </div>
        </div>

        {/* AI Identity & Recording Disclosure Notice */}
        <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 flex items-start gap-2.5 text-xs text-slate-300">
          <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
          <span>
            AI Transparency Active: This agent discloses it is an automated AI assistant.{' '}
            {call.recordingConsent
              ? 'Customer recording consent granted.'
              : 'No recording consent — transcript-only session.'}
          </span>
        </div>

        {/* Call Controls */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => setMuted(!muted)}
            disabled={!isLive}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 ${
              muted ? 'bg-amber-600 text-white' : 'bg-slate-800 hover:bg-slate-700 text-white'
            }`}
          >
            {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            <span>{muted ? 'Mic Muted' : 'Mute Mic'}</span>
          </button>

          <button
            type="button"
            onClick={() => setSpeakerOn(!speakerOn)}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            {speakerOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            <span>{speakerOn ? 'Voice Playback On' : 'Voice Muted'}</span>
          </button>

          <button
            type="button"
            onClick={handleTransferToHuman}
            disabled={!isLive || ending}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <PhoneForwarded className="w-4 h-4" />
            <span>Transfer to Human</span>
          </button>

          {isLive ? (
            <button
              type="button"
              onClick={handleEndCall}
              disabled={ending}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-2 ml-auto cursor-pointer disabled:opacity-50"
            >
              <PhoneOff className="w-4 h-4" />
              <span>{ending ? 'Ending...' : 'End Call'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onExitToHistory}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-white text-slate-900 text-xs font-semibold ml-auto cursor-pointer"
            >
              View in Call History
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Live Transcript Window */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Live Transcript</h2>
          <span className="text-xs text-slate-500 tabular-nums">{transcript.length} turns</span>
        </div>

        <div className="p-5 space-y-3 min-h-[280px] max-h-[400px] overflow-y-auto bg-slate-50">
          {transcript.map((t, idx) => (
            <div
              key={idx}
              className={`p-3.5 rounded-xl text-sm leading-relaxed ${
                t.speaker === 'customer'
                  ? 'bg-[#2563EB] text-white ml-8 sm:ml-16'
                  : t.speaker === 'system'
                  ? 'bg-slate-200/80 text-slate-700 text-xs text-center'
                  : 'bg-white border border-slate-200 text-slate-900 mr-8 sm:mr-16'
              }`}
            >
              {t.speaker !== 'system' && (
                <div className="text-[11px] font-semibold opacity-75 mb-1">
                  {t.speaker === 'ai' ? call.agentName : call.customerName}
                  {t.language ? ` · ${t.language}` : ''}
                </div>
              )}
              <div>{t.text}</div>
            </div>
          ))}
          {sending && (
            <div className="text-xs text-slate-500 italic">AI agent is speaking...</div>
          )}
          <div ref={transcriptEndRef} />
        </div>

        {/* Caller Interaction Bar (Demo) or Live Carrier Status Strip (Real PSTN) */}
        {isLive ? (
          call.isDemo ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendTurn();
              }}
              className="p-3.5 border-t border-slate-200 bg-white flex flex-wrap sm:flex-nowrap items-center gap-2"
            >
              <button
                type="button"
                onClick={handleSpeechToText}
                disabled={muted || sending || listening}
                className={`min-h-[44px] px-3.5 py-2 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  listening
                    ? 'bg-red-50 border-red-300 text-red-700'
                    : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Mic className="w-4 h-4" />
                <span>{listening ? 'Listening...' : 'Speak as Caller'}</span>
              </button>

              <input
                type="text"
                value={customerInput}
                onChange={(e) => setCustomerInput(e.target.value)}
                disabled={sending}
                placeholder='Type caller reply (Hindi / English / Hinglish, e.g. "Mera order kab aayega?")...'
                className="flex-1 min-w-[200px] min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />

              <button
                type="submit"
                disabled={sending || !customerInput.trim()}
                className="min-h-[44px] px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>Send</span>
              </button>
            </form>
          ) : (
            <div className="p-4 border-t border-slate-200 bg-blue-50/70 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>Live PSTN Call Active:</strong> Customer audio is streamed and transcribed in
                real time from the carrier. Transcript updates automatically.
              </span>
              {call.providerCallSid && (
                <span className="font-mono-tabular text-slate-500">SID: {call.providerCallSid}</span>
              )}
            </div>
          )
        ) : (
          <div className="p-4 border-t border-slate-200 bg-slate-50 space-y-1">
            <div className="text-xs font-semibold text-slate-700">AI Call Summary</div>
            <p className="text-sm text-slate-700">{call.summary || 'Call session ended.'}</p>
          </div>
        )}
      </div>
    </div>
  );
};
