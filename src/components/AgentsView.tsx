import React, { useEffect, useState } from 'react';
import { Bot, Plus, Play, Power, Trash2, Volume2, VolumeX, Send, Edit3 } from 'lucide-react';
import { apiFetch, speakText } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { Agent, TranscriptTurn } from '../types';

const VOICE_OPTIONS = [
  'Ananya (Natural Female · Hindi/Hinglish)',
  'Aarav (Warm Male · Hinglish/English)',
  'Priya (Calm Female · Indian English)',
  'Rohan (Energetic Male · Hindi/Hinglish)',
  'Meera (Clear Female · Bilingual)',
];

const PURPOSE_OPTIONS = [
  'Customer Support & Order Updates',
  'Appointment Confirmation & Reminders',
  'Payment Due Reminder (Consented)',
  'Inbound Helpdesk & Human Triage',
  'Service Onboarding & Feedback',
];

export const AgentsView: React.FC = () => {
  const { activeBusiness } = useAuth();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Form state
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [language, setLanguage] = useState<'Hindi' | 'English' | 'Hinglish'>('Hinglish');
  const [voice, setVoice] = useState(VOICE_OPTIONS[0]);
  const [purpose, setPurpose] = useState(PURPOSE_OPTIONS[0]);
  const [instructions, setInstructions] = useState(
    'Greet the customer politely, state the purpose clearly in 1-2 short spoken sentences, answer questions accurately, and offer a human operator if needed.'
  );
  const [disclosureText, setDisclosureText] = useState(
    'Namaste, main Vyro Connect ki ek automated AI voice assistant hoon. Yeh call aapki sahmati se quality ke liye record ho sakti hai.'
  );
  const [isActive, setIsActive] = useState(false);
  const [saving, setSaving] = useState(false);

  // Pre-activation Test Simulator
  const [testingAgent, setTestingAgent] = useState<Agent | null>(null);
  const [testTurns, setTestTurns] = useState<TranscriptTurn[]>([]);
  const [testInput, setTestInput] = useState('');
  const [testBusy, setTestBusy] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [ttsEnabled, setTtsEnabled] = useState(true);

  const loadAgents = async () => {
    if (!activeBusiness) return;
    setLoading(true);
    setError(null);
    try {
      const list = await apiFetch<Agent[]>(`/api/businesses/${activeBusiness.id}/agents`);
      setAgents(list);
    } catch (err: any) {
      setError(err?.message || 'Failed to load agents.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAgents();
  }, [activeBusiness?.id]);

  if (!activeBusiness) return null;

  const openCreateForm = () => {
    setEditingId(null);
    setName('');
    setLanguage('Hinglish');
    setVoice(VOICE_OPTIONS[0]);
    setPurpose(PURPOSE_OPTIONS[0]);
    setInstructions(
      'Greet politely in Hinglish, verify customer query, keep spoken replies concise, and offer human transfer when requested.'
    );
    setDisclosureText(
      `Namaste, main ${activeBusiness.name} ki AI voice assistant hoon. Yeh demo call aapki sahmati se record ho sakti hai.`
    );
    setIsActive(false); // Encourage testing before activation
    setShowForm(true);
  };

  const openEditForm = (agent: Agent) => {
    setEditingId(agent.id);
    setName(agent.name);
    setLanguage(agent.language);
    setVoice(agent.voice);
    setPurpose(agent.purpose);
    setInstructions(agent.instructions);
    setDisclosureText(agent.disclosureText);
    setIsActive(agent.isActive);
    setShowForm(true);
  };

  const handleSaveAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (editingId) {
        await apiFetch(`/api/businesses/${activeBusiness.id}/agents/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name,
            language,
            voice,
            purpose,
            instructions,
            disclosureText,
            isActive,
          }),
        });
      } else {
        await apiFetch(`/api/businesses/${activeBusiness.id}/agents`, {
          method: 'POST',
          body: JSON.stringify({
            name,
            language,
            voice,
            purpose,
            instructions,
            disclosureText,
            isActive,
          }),
        });
      }
      setShowForm(false);
      await loadAgents();
    } catch (err: any) {
      setError(err?.message || 'Failed to save AI agent.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (agent: Agent) => {
    try {
      const updated = await apiFetch<Agent>(
        `/api/businesses/${activeBusiness.id}/agents/${agent.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive: !agent.isActive }),
        }
      );
      setAgents((prev) => prev.map((a) => (a.id === agent.id ? updated : a)));
      if (testingAgent?.id === agent.id) setTestingAgent(updated);
    } catch (err: any) {
      setError(err?.message || 'Could not toggle agent status.');
    }
  };

  const handleDeleteAgent = async (agent: Agent) => {
    try {
      await apiFetch(`/api/businesses/${activeBusiness.id}/agents/${agent.id}`, {
        method: 'DELETE',
      });
      setAgents((prev) => prev.filter((a) => a.id !== agent.id));
      if (testingAgent?.id === agent.id) setTestingAgent(null);
    } catch (err: any) {
      setError(err?.message || 'Could not delete agent.');
    }
  };

  const startAgentTest = async (agent: Agent) => {
    setTestingAgent(agent);
    setTestTurns([]);
    setTestError(null);
    setTestBusy(true);
    try {
      const res = await apiFetch<{ reply: string; detectedLanguage: string }>(
        `/api/businesses/${activeBusiness.id}/agents/${agent.id}/test`,
        {
          method: 'POST',
          body: JSON.stringify({ isInitialGreeting: true, history: [] }),
        }
      );
      const turn: TranscriptTurn = {
        speaker: 'ai',
        text: res.reply,
        timestamp: new Date().toISOString(),
        language: res.detectedLanguage,
      };
      setTestTurns([turn]);
      speakText(res.reply, agent.language, !ttsEnabled);
    } catch (err: any) {
      setTestError(err?.message || 'Agent test failed.');
    } finally {
      setTestBusy(false);
    }
  };

  const sendTestReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testingAgent || !testInput.trim() || testBusy) return;

    const msg = testInput.trim();
    const customerTurn: TranscriptTurn = {
      speaker: 'customer',
      text: msg,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...testTurns, customerTurn];
    setTestTurns(nextHistory);
    setTestInput('');
    setTestBusy(true);
    setTestError(null);

    try {
      const res = await apiFetch<{
        reply: string;
        detectedLanguage: string;
        shouldTransferToHuman: boolean;
        customerOptedOut: boolean;
      }>(`/api/businesses/${activeBusiness.id}/agents/${testingAgent.id}/test`, {
        method: 'POST',
        body: JSON.stringify({ history: testTurns, customerMessage: msg }),
      });

      const turnsToAdd: TranscriptTurn[] = [
        {
          speaker: 'ai',
          text: res.reply,
          timestamp: new Date().toISOString(),
          language: res.detectedLanguage,
        },
      ];
      if (res.customerOptedOut) {
        turnsToAdd.push({
          speaker: 'system',
          text: 'Compliance trigger: Customer opt-out detected.',
          timestamp: new Date().toISOString(),
        });
      } else if (res.shouldTransferToHuman) {
        turnsToAdd.push({
          speaker: 'system',
          text: 'Escalation trigger: Human operator handoff requested.',
          timestamp: new Date().toISOString(),
        });
      }

      setTestTurns([...nextHistory, ...turnsToAdd]);
      speakText(res.reply, testingAgent.language, !ttsEnabled);
    } catch (err: any) {
      setTestError(err?.message || 'Failed to generate test reply.');
    } finally {
      setTestBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">AI Voice Agents</h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Configure multilingual Hindi, English, and Hinglish agents and test responses before
            activation.
          </p>
        </div>

        <button
          onClick={openCreateForm}
          className="min-h-[44px] px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold rounded-lg inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Create AI Agent</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Create / Edit Agent Form */}
      {showForm && (
        <form
          onSubmit={handleSaveAgent}
          className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h2 className="text-base font-bold text-slate-900">
              {editingId ? 'Edit AI Voice Agent' : 'New AI Voice Agent'}
            </h2>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Agent Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Kavya · Loan Reminder Desk"
                className="w-full min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Language *
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as 'Hindi' | 'English' | 'Hinglish')}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              >
                <option value="Hinglish">Hinglish (Hindi + English)</option>
                <option value="Hindi">Hindi</option>
                <option value="English">English</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Natural-Sounding Voice
              </label>
              <select
                value={voice}
                onChange={(e) => setVoice(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Agent Purpose
              </label>
              <select
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              >
                {PURPOSE_OPTIONS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Custom Conversation Instructions *
            </label>
            <textarea
              rows={3}
              required
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Write tone, script flow, escalation conditions, and key details..."
              className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Mandatory AI Identity &amp; Recording Disclosure
            </label>
            <input
              type="text"
              required
              value={disclosureText}
              onChange={(e) => setDisclosureText(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
            />
            <p className="text-xs text-slate-500 mt-1">
              Compliance rule: Agents must always disclose they are AI assistants and never
              impersonate humans.
            </p>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="rounded border-slate-300 text-[#2563EB]"
            />
            <span>Activate immediately (recommended: leave unchecked and test first)</span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="min-h-[44px] px-4 py-2 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Agent'}
            </button>
          </div>
        </form>
      )}

      {/* Main Split: Agent List + Live Pre-Activation Simulator */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-3">
          {loading ? (
            <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-3">
              {[1, 2].map((i) => (
                <div key={i} className="h-20 bg-slate-100 rounded-lg animate-pulse" />
              ))}
            </div>
          ) : agents.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-3">
              <p className="text-sm text-slate-600">No AI voice agents created yet.</p>
              <button
                onClick={openCreateForm}
                className="min-h-[44px] px-4 py-2 bg-[#2563EB] text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Create Your First AI Agent
              </button>
            </div>
          ) : (
            agents.map((agent) => (
              <div
                key={agent.id}
                className="bg-white rounded-xl border border-slate-200 p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span>{agent.language}</span>
                      <span aria-hidden="true">·</span>
                      <span>{agent.voice}</span>
                      <span aria-hidden="true">·</span>
                      <span className={agent.isActive ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                        {agent.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900 mt-1">{agent.name}</h3>
                    <p className="text-xs font-medium text-[#2563EB] mt-0.5">{agent.purpose}</p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => startAgentTest(agent)}
                      className="min-h-[40px] px-3 py-1.5 bg-[#0B1426] hover:bg-slate-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Test</span>
                    </button>
                    <button
                      onClick={() => handleToggleActive(agent)}
                      className={`min-h-[40px] px-3 py-1.5 border text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer ${
                        agent.isActive
                          ? 'border-amber-300 text-amber-800 hover:bg-amber-50'
                          : 'border-emerald-300 text-emerald-800 hover:bg-emerald-50'
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>{agent.isActive ? 'Deactivate' : 'Activate'}</span>
                    </button>
                    <button
                      onClick={() => openEditForm(agent)}
                      className="min-h-[40px] p-2 border border-slate-200 hover:bg-slate-50 text-slate-600 rounded-lg cursor-pointer"
                      title="Edit Agent"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDeleteAgent(agent)}
                      className="min-h-[40px] p-2 border border-slate-200 hover:bg-red-50 text-slate-500 hover:text-red-600 rounded-lg cursor-pointer"
                      title="Delete Agent"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">{agent.instructions}</p>
              </div>
            ))
          )}
        </div>

        {/* Interactive Pre-Activation Simulator */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 bg-[#0B1426] text-white flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold">Pre-Activation Voice Simulator</h2>
              <p className="text-xs text-slate-300">
                {testingAgent
                  ? `Testing: ${testingAgent.name} (${testingAgent.language})`
                  : 'Select "Test" on any agent to simulate a call'}
              </p>
            </div>
            <button
              onClick={() => setTtsEnabled(!ttsEnabled)}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              title={ttsEnabled ? 'Mute voice audio' : 'Unmute voice audio'}
            >
              {ttsEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          </div>

          <div className="p-4 space-y-3 min-h-[280px] max-h-[380px] overflow-y-auto bg-slate-50">
            {!testingAgent ? (
              <div className="py-16 text-center space-y-2">
                <Bot className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-xs text-slate-500">
                  Click <strong>Test</strong> on any agent to preview its Hindi, English, or
                  Hinglish voice response before activating it.
                </p>
              </div>
            ) : (
              <>
                {testTurns.map((turn, idx) => (
                  <div
                    key={idx}
                    className={`p-3 rounded-xl text-xs leading-relaxed ${
                      turn.speaker === 'customer'
                        ? 'bg-[#2563EB] text-white ml-8'
                        : turn.speaker === 'system'
                        ? 'bg-amber-50 border border-amber-200 text-amber-800'
                        : 'bg-white border border-slate-200 text-slate-800 mr-8'
                    }`}
                  >
                    <div className="font-semibold mb-0.5 text-[11px] opacity-75">
                      {turn.speaker === 'ai'
                        ? testingAgent.name
                        : turn.speaker === 'customer'
                        ? 'Test Customer'
                        : 'System'}
                    </div>
                    <div>{turn.text}</div>
                  </div>
                ))}
                {testBusy && (
                  <div className="text-xs text-slate-500 italic">AI agent is responding...</div>
                )}
                {testError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                    {testError}
                  </div>
                )}
              </>
            )}
          </div>

          <form
            onSubmit={sendTestReply}
            className="p-3 border-t border-slate-200 bg-white flex items-center gap-2"
          >
            <input
              type="text"
              disabled={!testingAgent || testBusy}
              value={testInput}
              onChange={(e) => setTestInput(e.target.value)}
              placeholder={
                testingAgent
                  ? 'Type customer reply (e.g., "Haan, kal 4 PM confirm hai")...'
                  : 'Select an agent to start testing'
              }
              className="flex-1 min-h-[44px] px-3 py-2 border border-slate-200 rounded-lg text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB] disabled:bg-slate-50"
            />
            <button
              type="submit"
              disabled={!testingAgent || testBusy || !testInput.trim()}
              className="min-h-[44px] px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white rounded-lg cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
