import React, { useEffect, useState } from 'react';
import { ShieldCheck, Save, CheckCircle2, Building2, Lock, Plus } from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import type { AuditLogRecord, Business } from '../types';

export const ComplianceView: React.FC = () => {
  const { activeBusiness, refreshSession } = useAuth();
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [traiDltId, setTraiDltId] = useState('');
  const [bulkMarketingEnabled, setBulkMarketingEnabled] = useState(false);
  const [recordingConsentRequired, setRecordingConsentRequired] = useState(true);
  const [recordingRetentionDays, setRecordingRetentionDays] = useState(30);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Add second business tenant modal/inline form
  const [showNewBiz, setShowNewBiz] = useState(false);
  const [newBizName, setNewBizName] = useState('');
  const [newBizIndustry, setNewBizIndustry] = useState('Customer Support');
  const [creatingBiz, setCreatingBiz] = useState(false);

  useEffect(() => {
    if (!activeBusiness) return;
    setName(activeBusiness.name);
    setIndustry(activeBusiness.industry);
    setContactPhone(activeBusiness.contactPhone);
    setTraiDltId(activeBusiness.traiDltId);
    setBulkMarketingEnabled(activeBusiness.bulkMarketingEnabled);
    setRecordingConsentRequired(activeBusiness.recordingConsentRequired);
    setRecordingRetentionDays(activeBusiness.recordingRetentionDays);

    apiFetch<AuditLogRecord[]>(`/api/businesses/${activeBusiness.id}/audit-logs`)
      .then(setAuditLogs)
      .catch(() => {});
  }, [activeBusiness?.id]);

  if (!activeBusiness) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/businesses/${activeBusiness.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          industry,
          contactPhone,
          traiDltId,
          bulkMarketingEnabled,
          recordingConsentRequired,
          recordingRetentionDays: Number(recordingRetentionDays),
        }),
      });
      await refreshSession();
      const logs = await apiFetch<AuditLogRecord[]>(
        `/api/businesses/${activeBusiness.id}/audit-logs`
      );
      setAuditLogs(logs);
      setNotice('Compliance and retention controls saved.');
    } catch (err: any) {
      setError(err?.message || 'Failed to update compliance settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBizName.trim()) return;
    setCreatingBiz(true);
    setError(null);
    try {
      await apiFetch('/api/businesses', {
        method: 'POST',
        body: JSON.stringify({
          name: newBizName.trim(),
          industry: newBizIndustry,
          seedDemoData: true,
        }),
      });
      setNewBizName('');
      setShowNewBiz(false);
      await refreshSession();
    } catch (err: any) {
      setError(err?.message || 'Could not create business account.');
    } finally {
      setCreatingBiz(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Compliance, Privacy &amp; Business Settings
          </h1>
          <p className="text-xs sm:text-sm text-slate-500">
            Indian telecom DLT/DNC controls, recording retention policies, and audit trails.
          </p>
        </div>

        <button
          onClick={() => setShowNewBiz(!showNewBiz)}
          className="min-h-[44px] px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs sm:text-sm font-semibold rounded-lg inline-flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add Business Tenant</span>
        </button>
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

      {showNewBiz && (
        <form
          onSubmit={handleCreateTenant}
          className="bg-white rounded-xl border border-slate-200 p-5 space-y-4"
        >
          <h2 className="text-sm font-bold text-slate-900">Register New Isolated Business</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <input
              type="text"
              required
              value={newBizName}
              onChange={(e) => setNewBizName(e.target.value)}
              placeholder="New business name"
              className="min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-lg text-sm"
            />
            <input
              type="text"
              value={newBizIndustry}
              onChange={(e) => setNewBizIndustry(e.target.value)}
              placeholder="Industry"
              className="min-h-[44px] px-3.5 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewBiz(false)}
              className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creatingBiz}
              className="min-h-[40px] px-4 py-2 bg-[#2563EB] text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              {creatingBiz ? 'Creating...' : 'Create Business'}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSave}
          className="lg:col-span-6 bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h2 className="text-base font-bold text-slate-900">Telecom &amp; Privacy Guardrails</h2>
            <span className="text-xs font-semibold text-slate-500">
              {activeBusiness.complianceVerified ? 'DLT Verified' : 'Sandbox Unverified'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Business Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Industry
              </label>
              <input
                type="text"
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Escalation Phone
              </label>
              <input
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                TRAI DLT Principal Entity ID
              </label>
              <input
                type="text"
                value={traiDltId}
                onChange={(e) => setTraiDltId(e.target.value)}
                placeholder="Enter DLT PE ID"
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Recording &amp; Transcript Retention Window (Days)
            </label>
            <input
              type="number"
              min={7}
              max={365}
              value={recordingRetentionDays}
              onChange={(e) => setRecordingRetentionDays(Number(e.target.value))}
              className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono-tabular"
            />
          </div>

          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={recordingConsentRequired}
                onChange={(e) => setRecordingConsentRequired(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-[#2563EB]"
              />
              <span>
                Require explicit AI identity disclosure and recording consent notice on every call
              </span>
            </label>

            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={bulkMarketingEnabled}
                onChange={(e) => setBulkMarketingEnabled(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-amber-600"
              />
              <span>
                Allow promotional marketing calls (disabled by default; live carrier marketing
                requires DLT verification)
              </span>
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-5 py-2 bg-[#0B1426] hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold rounded-lg inline-flex items-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving...' : 'Save Compliance Policy'}</span>
          </button>
        </form>

        {/* Audit Logs */}
        <div className="lg:col-span-6 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
            <h2 className="text-base font-bold text-slate-900">Security &amp; Compliance Audit Log</h2>
          </div>

          <div className="divide-y divide-slate-100 max-h-[440px] overflow-y-auto">
            {auditLogs.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 text-center">No audit entries yet.</div>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="px-4 py-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{log.action}</span>
                    <span className="font-mono-tabular text-slate-400">
                      {new Date(log.createdAt).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="text-slate-600">
                    {log.actorEmail} · {log.details}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface AdminOverviewData {
  totalUsers: number;
  totalBusinesses: number;
  totalMinutes: number;
  totalCallsSampled: number;
  businesses: Business[];
  auditLogs: AuditLogRecord[];
}

export const AdminView: React.FC = () => {
  const { authUser, refreshSession } = useAuth();
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAdmin = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<AdminOverviewData>('/api/admin/overview');
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Admin access required.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (authUser?.role === 'admin') {
      loadAdmin();
    } else {
      setLoading(false);
    }
  }, [authUser?.role]);

  if (authUser?.role !== 'admin') {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-2">
        <Lock className="w-7 h-7 text-slate-400 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">Admin Console Restricted</h2>
        <p className="text-xs sm:text-sm text-slate-500">
          Only platform administrators can view cross-tenant usage and approve business accounts.
        </p>
      </div>
    );
  }

  const toggleBusinessField = async (
    biz: Business,
    patch: Partial<{
      status: 'active' | 'suspended';
      complianceVerified: boolean;
      telephonyComplianceApproved: boolean;
      balancePaise: number;
    }>
  ) => {
    try {
      await apiFetch(`/api/admin/businesses/${biz.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await loadAdmin();
      await refreshSession();
    } catch (err: any) {
      setError(err?.message || 'Failed to update business account.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Platform Admin Dashboard</h1>
        <p className="text-xs sm:text-sm text-slate-500">
          Manage multi-tenant business accounts, DLT compliance approvals, demo credits, and
          platform usage.
        </p>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <span className="text-xs text-slate-500">Total Users</span>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {loading ? '—' : data?.totalUsers ?? 0}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <span className="text-xs text-slate-500">Business Tenants</span>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {loading ? '—' : data?.totalBusinesses ?? 0}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <span className="text-xs text-slate-500">Platform Minutes</span>
          <div className="text-2xl font-bold text-[#2563EB] font-mono-tabular mt-1">
            {loading ? '—' : `${data?.totalMinutes ?? 0}m`}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <span className="text-xs text-slate-500">Calls Logged</span>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {loading ? '—' : data?.totalCallsSampled ?? 0}
          </div>
        </div>
      </div>

      {/* Business Accounts Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
          <Building2 className="w-4 h-4 text-[#2563EB]" />
          <h2 className="text-base font-bold text-slate-900">Registered Business Accounts</h2>
        </div>

        {loading ? (
          <div className="p-6 h-32 bg-slate-50 animate-pulse" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 bg-slate-50">
                  <th className="py-3 px-4">Business</th>
                  <th className="py-3 px-4">DLT / Compliance</th>
                  <th className="py-3 px-4 text-right">Usage</th>
                  <th className="py-3 px-4 text-right">Balance</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Admin Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                {(data?.businesses || []).map((b) => (
                  <tr key={b.id}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{b.name}</div>
                      <div className="text-xs text-slate-500">
                        {b.industry} · {b.contactEmail}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className={b.complianceVerified ? 'text-emerald-700 font-semibold' : 'text-amber-700'}>
                        {b.complianceVerified ? 'Verified (Live Ready)' : 'Unverified'}
                      </div>
                      <div className="text-slate-400 font-mono-tabular">
                        {b.traiDltId || 'No DLT ID'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-slate-700">
                      {b.minutesUsed} min
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-slate-900">
                      {formatInrFromPaise(b.balancePaise)}
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold">
                      <span className={b.status === 'active' ? 'text-emerald-700' : 'text-red-700'}>
                        {b.status.toUpperCase()}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        onClick={() =>
                          toggleBusinessField(b, {
                            complianceVerified: !b.complianceVerified,
                            telephonyComplianceApproved: !b.complianceVerified,
                          })
                        }
                        className="px-2.5 py-1 border border-slate-300 rounded text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        {b.complianceVerified ? 'Revoke Verify' : 'Approve DLT & Live Calling'}
                      </button>
                      <button
                        onClick={() =>
                          toggleBusinessField(b, { balancePaise: b.balancePaise + 25000 })
                        }
                        className="px-2.5 py-1 border border-blue-300 rounded text-xs font-semibold text-[#2563EB] hover:bg-blue-50 cursor-pointer"
                      >
                        +₹250 Demo
                      </button>
                      <button
                        onClick={() =>
                          toggleBusinessField(b, {
                            status: b.status === 'active' ? 'suspended' : 'active',
                          })
                        }
                        className="px-2.5 py-1 border border-slate-300 rounded text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        {b.status === 'active' ? 'Suspend' : 'Activate'}
                      </button>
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
