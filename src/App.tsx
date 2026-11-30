import React, { useState } from 'react';
import {
  LayoutDashboard,
  Bot,
  PhoneOutgoing,
  PhoneIncoming,
  Radio,
  History,
  CreditCard,
  ShieldCheck,
  Building2,
  Menu,
  X,
  LogOut,
  BadgeIndianRupee,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { BusinessOnboardingScreen, SignInScreen } from './components/AuthGate';
import { DashboardView } from './components/DashboardView';
import { RecoveryView } from './components/RecoveryView';
import { AgentsView } from './components/AgentsView';
import { OutgoingView } from './components/OutgoingView';
import { IncomingView } from './components/IncomingView';
import { LiveCallView } from './components/LiveCallView';
import { HistoryView } from './components/HistoryView';
import { BillingView } from './components/BillingView';
import { AdminView, ComplianceView } from './components/ComplianceAdminView';
import type { CallRecord, NavTab } from './types';

const NAV_ITEMS: { id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'recovery', label: 'Loan Recovery', icon: BadgeIndianRupee },
  { id: 'agents', label: 'AI Voice Agents', icon: Bot },
  { id: 'outgoing', label: 'Outgoing Calls', icon: PhoneOutgoing },
  { id: 'incoming', label: 'Incoming Calls', icon: PhoneIncoming },
  { id: 'live', label: 'Live Call Screen', icon: Radio },
  { id: 'history', label: 'Call History', icon: History },
  { id: 'billing', label: 'Billing', icon: CreditCard },
  { id: 'compliance', label: 'Compliance & Privacy', icon: ShieldCheck },
];

const TAB_TITLES: Record<NavTab, string> = {
  dashboard: 'Overview Dashboard',
  recovery: 'Loan & Credit Card Recovery',
  agents: 'AI Voice Agents',
  outgoing: 'Outgoing Calling',
  incoming: 'Incoming Calling',
  live: 'Live Call Screen',
  history: 'Call History',
  billing: 'Usage & Billing',
  compliance: 'Compliance & Privacy',
  admin: 'Admin Console',
};

const AppShell: React.FC = () => {
  const {
    firebaseUser,
    authUser,
    businesses,
    activeBusiness,
    setActiveBusinessId,
    loading,
    logout,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [activeCall, setActiveCall] = useState<CallRecord | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0B1426] text-white flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-300">Loading VYRO CONNECT AI...</div>
      </div>
    );
  }

  if (!firebaseUser) {
    return <SignInScreen />;
  }

  if (businesses.length === 0) {
    return <BusinessOnboardingScreen />;
  }

  const navigate = (tab: NavTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const handleOpenCall = (call: CallRecord) => {
    setActiveCall(call);
    setActiveTab('live');
  };

  const allNavItems =
    authUser?.role === 'admin'
      ? [...NAV_ITEMS, { id: 'admin' as NavTab, label: 'Admin Console', icon: Building2 }]
      : NAV_ITEMS;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Dark Navy Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0B1426] text-white border-r border-slate-800">
        <div className="h-16 px-5 flex items-center border-b border-slate-800">
          <span className="text-base font-bold tracking-tight text-white whitespace-nowrap">
            VYRO CONNECT AI
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {allNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => navigate(item.id)}
                className={`w-full min-h-[42px] px-3 py-2 rounded-lg text-sm font-medium flex items-center gap-3 transition-colors whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3">
          <div className="text-xs">
            <div className="font-semibold text-white truncate">{authUser?.displayName}</div>
            <div className="text-slate-400 truncate">{authUser?.email}</div>
          </div>
          <button
            onClick={logout}
            className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Slide-over Navigation */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#0B1426] text-white flex flex-col z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-800">
              <span className="text-sm font-bold tracking-tight">VYRO CONNECT AI</span>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {allNavItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => navigate(item.id)}
                    className={`w-full min-h-[44px] px-3 py-2 rounded-lg text-sm font-medium flex items-center gap-3 cursor-pointer ${
                      isActive ? 'bg-[#2563EB] text-white' : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-800">
              <button
                onClick={logout}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-slate-800 text-slate-200 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out ({authUser?.email})</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Clean Top Bar (follows 3-zone contract & 15% mobile sticky cap) */}
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-semibold text-slate-900 truncate">
              {TAB_TITLES[activeTab]}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {businesses.length > 0 && (
              <select
                value={activeBusiness?.id || ''}
                onChange={(e) => setActiveBusinessId(Number(e.target.value))}
                aria-label="Select business workspace"
                className="max-w-[160px] sm:max-w-[220px] min-h-[36px] px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 truncate"
              >
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}

            <button
              onClick={() => navigate('outgoing')}
              className="min-h-[36px] px-3.5 py-1.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              Dial Call
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto pb-24 lg:pb-10">
          {activeTab === 'dashboard' && (
            <DashboardView onNavigate={navigate} onOpenCall={handleOpenCall} />
          )}
          {activeTab === 'recovery' && <RecoveryView onOpenCall={handleOpenCall} />}
          {activeTab === 'agents' && <AgentsView />}
          {activeTab === 'outgoing' && <OutgoingView onCallStarted={handleOpenCall} />}
          {activeTab === 'incoming' && <IncomingView onCallStarted={handleOpenCall} />}
          {activeTab === 'live' && (
            <LiveCallView
              call={activeCall}
              onCallUpdated={setActiveCall}
              onExitToHistory={() => navigate('history')}
            />
          )}
          {activeTab === 'history' && <HistoryView onOpenLiveCall={handleOpenCall} />}
          {activeTab === 'billing' && <BillingView />}
          {activeTab === 'compliance' && <ComplianceView />}
          {activeTab === 'admin' && <AdminView />}
        </main>

        {/* Compact Mobile Bottom Navigation Bar */}
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white border-t border-slate-200 grid grid-cols-5">
          {(
            [
              { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
              { id: 'recovery', label: 'Recovery', icon: BadgeIndianRupee },
              { id: 'outgoing', label: 'Dial', icon: PhoneOutgoing },
              { id: 'live', label: 'Live', icon: Radio },
              { id: 'history', label: 'History', icon: History },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => navigate(item.id)}
                className={`flex flex-col items-center justify-center text-[11px] font-medium cursor-pointer ${
                  isActive ? 'text-[#2563EB]' : 'text-slate-500'
                }`}
              >
                <Icon className="w-4 h-4 mb-0.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
};

export function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}

export default App;
