import express, { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { requireAuth, requireAdmin, type AuthRequest } from './src/middleware/auth.ts';
import {
  adminUpdateBusiness,
  createAgent,
  createBusinessWithDefaults,
  createCallRecord,
  createDemoInvoice,
  createMessageDispatch,
  createRecoveryCampaign,
  deleteAgent,
  ensureRecoveryAgentForBusiness,
  findTelephonyConfigByInboundNumber,
  getAdminOverview,
  getAgentById,
  getBusinessById,
  getCallById,
  getCallByIdWebhook,
  getCallByProviderSid,
  getCustomerById,
  getDashboardSummary,
  getRecoveryCampaignById,
  getTelephonyConfig,
  getUserBusinesses,
  incrementCampaignCounters,
  listAgents,
  listAuditLogs,
  listCalls,
  listCustomers,
  listInvoices,
  listMessageDispatches,
  listRecoveryCampaigns,
  logAuditEvent,
  recordBillingUsageForCall,
  updateAgent,
  updateBusinessCompliance,
  updateCallRecord,
  updateCustomerCompliance,
  updateRecoveryCampaignStatus,
  upsertCustomer,
  upsertTelephonyConfig,
  verifyBusinessAccess,
} from './src/db/repository.ts';
import type { TranscriptTurn } from './src/db/schema.ts';
import { getVoiceAiProvider, type CustomerRecoveryContext } from './src/server/ai/provider.ts';
import {
  buildTwimlHangup,
  buildTwimlSayAndGather,
  buildTwimlTransfer,
  evaluateOutgoingCallCompliance,
  getAllTelephonyProviders,
  getTelephonyAdapter,
  getTelephonyProvider,
  normalizeE164Phone,
  signWebhookToken,
  verifyWebhookToken,
} from './src/server/telephony/provider.ts';
import {
  buildRecoveryPaymentMessage,
  dispatchRecoveryMessage,
  getMessagingCapabilities,
  sanitizePaymentLink,
} from './src/server/messaging/provider.ts';
import {
  calculateCallMinutes,
  calculateChargePaise,
  getPaymentGatewayStatus,
  RATE_PER_MINUTE_PAISE,
} from './src/server/billing/provider.ts';

function parsePositiveInt(val: string | string[] | undefined): number | null {
  if (typeof val !== 'string') return null;
  const n = Number(val);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function sanitizePhone(phone: string): string {
  return phone.trim().replace(/[^\d+\-\s()]/g, '').slice(0, 24);
}

function buildCustomerRecoveryContext(customer: any): CustomerRecoveryContext | undefined {
  if (!customer || (!customer.dueAmountPaise && !customer.lenderName && !customer.paymentAppLink)) {
    return undefined;
  }
  return {
    customerName: customer.name,
    accountType: customer.accountType || 'Loan EMI',
    lenderName: customer.lenderName || '',
    dueAmountRupees: Math.round((customer.dueAmountPaise || 0) / 100),
    dpdDays: customer.dpdDays || 0,
    paymentAppLink: sanitizePaymentLink(customer.paymentAppLink || ''),
  };
}

async function sendRecoveryLinksForCustomer(params: {
  businessId: number;
  customer: any;
  callId?: number | null;
  channels: ('whatsapp' | 'sms')[];
  language?: string;
}) {
  const dispatches = [];
  for (const channel of params.channels) {
    const built = buildRecoveryPaymentMessage(
      {
        customerName: params.customer.name,
        accountType: params.customer.accountType || 'Loan EMI',
        lenderName: params.customer.lenderName || '',
        dueAmountRupees: Math.round((params.customer.dueAmountPaise || 0) / 100),
        dpdDays: params.customer.dpdDays || 0,
        paymentAppLink: params.customer.paymentAppLink || '',
        language: params.language,
      },
      channel
    );
    const result = await dispatchRecoveryMessage({
      channel,
      recipientPhone: params.customer.phone,
      messageBody: built.body,
    });
    const saved = await createMessageDispatch({
      businessId: params.businessId,
      customerId: params.customer.id,
      callId: params.callId ?? null,
      channel,
      recipientName: params.customer.name,
      recipientPhone: params.customer.phone,
      messageBody: built.body,
      paymentLink: built.safeLink,
      provider: result.provider,
      providerMessageSid: result.providerMessageSid,
      status: result.status,
    });
    dispatches.push(saved);
  }
  return dispatches;
}

function getPublicBaseUrl(req: Request): string {
  const configured = process.env.PUBLIC_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const forwardedHost = req.get('x-forwarded-host');
  const host = forwardedHost || req.get('host') || 'localhost:3000';
  const isLocal = host.startsWith('localhost') || host.startsWith('127.0.0.1');
  const proto = isLocal ? 'http' : req.get('x-forwarded-proto') || 'https';
  return `${proto}://${host}`;
}

interface SequentialAutoDialerState {
  businessId: number;
  campaignId: number;
  callMode: 'live' | 'demo';
  running: boolean;
  currentCallId: number | null;
  currentCustomerId: number | null;
  currentCustomerName: string;
  baseUrl: string;
  actorUid: string;
  actorEmail: string;
  nextTimer?: ReturnType<typeof setTimeout>;
  watchdogTimer?: ReturnType<typeof setTimeout>;
}

const autoDialers = new Map<number, SequentialAutoDialerState>();

function clearDialerTimers(state: SequentialAutoDialerState) {
  if (state.nextTimer) {
    clearTimeout(state.nextTimer);
    state.nextTimer = undefined;
  }
  if (state.watchdogTimer) {
    clearTimeout(state.watchdogTimer);
    state.watchdogTimer = undefined;
  }
}

async function stopSequentialDialer(businessId: number, status: 'paused' | 'completed' = 'paused') {
  const existing = autoDialers.get(businessId);
  if (existing) {
    existing.running = false;
    clearDialerTimers(existing);
    await updateRecoveryCampaignStatus(businessId, existing.campaignId, { status }).catch(() => {});
    autoDialers.delete(businessId);
  }
}

async function advanceSequentialDialerAfterCall(businessId: number, finishedCallId: number) {
  const state = autoDialers.get(businessId);
  if (!state || !state.running || state.currentCallId !== finishedCallId) return;

  clearDialerTimers(state);
  state.currentCallId = null;
  const customerId = state.currentCustomerId;
  state.currentCustomerId = null;
  state.currentCustomerName = '';

  try {
    const [campaign, finishedCall, customer] = await Promise.all([
      getRecoveryCampaignById(businessId, state.campaignId),
      getCallById(businessId, finishedCallId),
      customerId ? getCustomerById(businessId, customerId) : Promise.resolve(null),
    ]);

    let linksSent = 0;
    if (
      campaign &&
      campaign.autoSendLinks &&
      customer &&
      !customer.dncStatus &&
      !customer.optedOut &&
      finishedCall?.status !== 'opted_out'
    ) {
      const existingDispatches = await listMessageDispatches(businessId);
      const alreadySentForCall = existingDispatches.some((d) => d.callId === finishedCallId);
      if (!alreadySentForCall) {
        const agent = campaign.agentId ? await getAgentById(businessId, campaign.agentId) : null;
        const sent = await sendRecoveryLinksForCustomer({
          businessId,
          customer,
          callId: finishedCallId,
          channels: ['whatsapp', 'sms'],
          language: agent?.language || 'Hinglish',
        });
        linksSent = sent.length;
      }
    }

    const agreedDelta =
      customer && (customer.recoveryStatus === 'agreed_to_pay' || customer.recoveryStatus === 'promise_to_pay')
        ? 1
        : 0;

    await incrementCampaignCounters(businessId, state.campaignId, {
      callsCompleted: 1,
      agreedCount: agreedDelta,
      linksSentCount: linksSent,
    });
  } catch (err) {
    console.error('Sequential dialer post-call accounting error:', err);
  }

  if (state.running) {
    state.nextTimer = setTimeout(() => {
      void runNextSequentialCallForBusiness(businessId);
    }, 2500);
  }
}

async function runNextSequentialCallForBusiness(businessId: number) {
  const state = autoDialers.get(businessId);
  if (!state || !state.running) return;
  if (state.currentCallId !== null) return;

  try {
    const [biz, campaign, allCustomers] = await Promise.all([
      getBusinessById(businessId),
      getRecoveryCampaignById(businessId, state.campaignId),
      listCustomers(businessId),
    ]);

    if (!biz || !campaign || campaign.status !== 'active') {
      await stopSequentialDialer(businessId, 'paused');
      return;
    }

    if (campaign.callsCompleted >= campaign.dailyLimit) {
      await stopSequentialDialer(businessId, 'completed');
      return;
    }

    const nextBorrower = allCustomers.find(
      (c) => c.consentObtained && !c.dncStatus && !c.optedOut && c.recoveryStatus === 'pending'
    );

    if (!nextBorrower) {
      await stopSequentialDialer(businessId, 'completed');
      return;
    }

    const agent =
      (campaign.agentId ? await getAgentById(businessId, campaign.agentId) : null) ||
      (await ensureRecoveryAgentForBusiness(businessId, biz.name));

    const customerCtx = buildCustomerRecoveryContext(nextBorrower);
    const aiProvider = getVoiceAiProvider();

    if (state.callMode === 'live') {
      const telConfig = await getTelephonyConfig(businessId);
      const activeProviderKey = telConfig?.provider || 'demo';
      const providerCaps = getTelephonyProvider(activeProviderKey);
      const gate = evaluateOutgoingCallCompliance(
        {
          requestedMode: 'live',
          consentObtained: true,
          dncStatus: false,
          optedOut: false,
          isMarketingCall: false,
          businessBulkMarketingEnabled: biz.bulkMarketingEnabled,
          businessComplianceVerified: biz.complianceVerified,
          telephonyCredentialsConfigured: providerCaps.credentialsConfigured,
          telephonyComplianceApproved: telConfig?.complianceApproved ?? false,
        },
        activeProviderKey
      );
      if (!gate.allowed || biz.balancePaise < RATE_PER_MINUTE_PAISE) {
        await stopSequentialDialer(businessId, 'paused');
        return;
      }

      const call = await createCallRecord({
        businessId,
        agentId: agent.id,
        agentName: agent.name,
        customerId: nextBorrower.id,
        customerName: nextBorrower.name,
        customerPhone: normalizeE164Phone(nextBorrower.phone),
        direction: 'outgoing',
        status: 'in_progress',
        isDemo: false,
        provider: activeProviderKey,
        recordingConsent: true,
        transcript: [
          {
            speaker: 'system',
            text: `AUTO-DIALER CALLING ${nextBorrower.name} (${normalizeE164Phone(
              nextBorrower.phone
            )}) via ${providerCaps.name}...`,
            timestamp: new Date().toISOString(),
          },
        ],
      });

      state.currentCallId = call.id;
      state.currentCustomerId = nextBorrower.id;
      state.currentCustomerName = nextBorrower.name;

      try {
        const adapter = getTelephonyAdapter(activeProviderKey);
        if (!adapter.placeOutboundCall) {
          throw new Error('Selected telephony provider does not support outbound calling.');
        }
        const webhookToken = signWebhookToken(call.id, businessId);
        const dispatch = await (adapter as any).placeOutboundCall({
          callId: call.id,
          toPhone: nextBorrower.phone,
          fromPhone: telConfig?.businessPhoneNumber,
          recordingConsent: true,
          publicBaseUrl: state.baseUrl,
          webhookToken,
        });

        await updateCallRecord(businessId, call.id, {
          providerCallSid: dispatch.providerCallSid,
        });
        await updateCustomerCompliance(businessId, nextBorrower.id, {
          recoveryStatus: 'called',
        });

        // Safety watchdog in case carrier webhook takes >180s
        state.watchdogTimer = setTimeout(() => {
          void (async () => {
            const latest = await getCallById(businessId, call.id);
            if (latest && latest.status === 'in_progress') {
              await updateCallRecord(businessId, call.id, {
                status: 'completed',
                summary: latest.summary || 'Live auto-dialer call timed out waiting for carrier completion.',
                endedAt: new Date(),
              });
            }
            await advanceSequentialDialerAfterCall(businessId, call.id);
          })();
        }, 180000);
      } catch (err: any) {
        await updateCallRecord(businessId, call.id, {
          status: 'missed',
          failureReason: err?.message || 'Carrier failed',
          summary: `Auto-dialer carrier error: ${err?.message || 'Failed'}`,
          endedAt: new Date(),
        });
        await updateCustomerCompliance(businessId, nextBorrower.id, {
          recoveryStatus: 'called',
        });
        await advanceSequentialDialerAfterCall(businessId, call.id);
      }
      return;
    }

    // DEMO / Free Sequential Mode: 1 borrower at a time, polite AI call -> hang up -> send links -> next!
    const greeting = await aiProvider.generateReply({
      agent: {
        name: agent.name,
        language: agent.language,
        voice: agent.voice,
        purpose: agent.purpose,
        instructions: agent.instructions,
        disclosureText: agent.disclosureText,
        businessName: biz.name,
      },
      history: [],
      isInitialGreeting: true,
      direction: 'outgoing',
      customerContext: customerCtx,
    });

    const call = await createCallRecord({
      businessId,
      agentId: agent.id,
      agentName: agent.name,
      customerId: nextBorrower.id,
      customerName: nextBorrower.name,
      customerPhone: nextBorrower.phone,
      direction: 'outgoing',
      status: 'in_progress',
      isDemo: true,
      provider: 'demo',
      recordingConsent: true,
      transcript: [
        {
          speaker: 'system',
          text: `AUTO-DIALER CALLING ${nextBorrower.name} (${nextBorrower.accountType}, Due Rs.${Math.round(
            (nextBorrower.dueAmountPaise || 0) / 100
          )})...`,
          timestamp: new Date().toISOString(),
        },
        {
          speaker: 'ai',
          text: greeting.reply,
          timestamp: new Date().toISOString(),
          language: greeting.detectedLanguage,
        },
      ],
    });

    state.currentCallId = call.id;
    state.currentCustomerId = nextBorrower.id;
    state.currentCustomerName = nextBorrower.name;

    state.watchdogTimer = setTimeout(() => {
      void (async () => {
        try {
          const curState = autoDialers.get(businessId);
          if (!curState || !curState.running || curState.currentCallId !== call.id) return;

          const latest = await getCallById(businessId, call.id);
          if (latest && latest.status === 'in_progress') {
            const finalTranscript: TranscriptTurn[] = [
              ...(Array.isArray(latest.transcript) ? latest.transcript : []),
              {
                speaker: 'system',
                text: 'Polite AI call completed & hung up. Moving to next customer after preparing WhatsApp & SMS payment links.',
                timestamp: new Date().toISOString(),
              },
            ];
            await updateCallRecord(businessId, call.id, {
              status: 'completed',
              durationSeconds: 36,
              recordingUrl: `demo-recording://call-${call.id}-consented-transcript`,
              transcript: finalTranscript,
              summary: `Auto-dialer polite ${agent.language} call completed for ${nextBorrower.name} (${nextBorrower.accountType}).`,
              endedAt: new Date(),
            });
          }
          await updateCustomerCompliance(businessId, nextBorrower.id, {
            recoveryStatus: 'called',
          });
          await advanceSequentialDialerAfterCall(businessId, call.id);
        } catch (err) {
          console.error('Demo sequential dialer turn error:', err);
          await stopSequentialDialer(businessId, 'paused');
        }
      })();
    }, 3500);
  } catch (err) {
    console.error('runNextSequentialCallForBusiness error:', err);
    await stopSequentialDialer(businessId, 'paused');
  }
}

async function startServer() {
  const app = express();
  const PORT = 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false }));

  // Health endpoint (non-DB check)
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'vyro-connect-ai' });
  });

  // Ensure any legacy service worker updates immediately and clears old caches
  app.get('/sw.js', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.sendFile(path.resolve(process.cwd(), 'public/sw.js'));
  });

  // Current authenticated user, workspaces, and integration readiness
  app.get('/api/me', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const businessesList = await getUserBusinesses(user.uid, user.role);
      const aiProvider = getVoiceAiProvider();

      res.json({
        user,
        businesses: businessesList,
        integrations: {
          ai: {
            provider: aiProvider.id,
            displayName: aiProvider.displayName,
            configured: aiProvider.isConfigured(),
          },
          telephonyProviders: getAllTelephonyProviders(),
          paymentGateway: getPaymentGatewayStatus(),
        },
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to load account profile' });
    }
  });

  // Register a new business account
  app.post('/api/businesses', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const user = req.authUser!;
      const { name, industry, contactPhone, contactEmail, traiDltId, seedDemoData } = req.body || {};

      if (!name || typeof name !== 'string' || name.trim().length < 2) {
        return res.status(400).json({ error: 'Business name must be at least 2 characters.' });
      }

      const biz = await createBusinessWithDefaults({
        ownerUid: user.uid,
        ownerEmail: user.email,
        name,
        industry: typeof industry === 'string' ? industry : 'Customer Support',
        contactPhone: typeof contactPhone === 'string' ? sanitizePhone(contactPhone) : '',
        contactEmail: typeof contactEmail === 'string' ? contactEmail : user.email,
        traiDltId: typeof traiDltId === 'string' ? traiDltId : '',
        seedDemoData: seedDemoData !== false,
      });

      res.status(201).json(biz);
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to register business' });
    }
  });

  // Update business compliance & retention settings
  app.patch('/api/businesses/:businessId', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const businessId = parsePositiveInt(req.params.businessId);
      if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });

      const user = req.authUser!;
      const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
      if (!biz) return res.status(403).json({ error: 'Forbidden: Business access denied' });

      const {
        name,
        industry,
        contactPhone,
        traiDltId,
        bulkMarketingEnabled,
        recordingConsentRequired,
        recordingRetentionDays,
      } = req.body || {};

      const updates: Parameters<typeof updateBusinessCompliance>[1] = {};
      if (typeof name === 'string' && name.trim().length >= 2) updates.name = name.trim();
      if (typeof industry === 'string') updates.industry = industry.trim();
      if (typeof contactPhone === 'string') updates.contactPhone = sanitizePhone(contactPhone);
      if (typeof traiDltId === 'string') updates.traiDltId = traiDltId.trim();
      if (typeof bulkMarketingEnabled === 'boolean') updates.bulkMarketingEnabled = bulkMarketingEnabled;
      if (typeof recordingConsentRequired === 'boolean') {
        updates.recordingConsentRequired = recordingConsentRequired;
      }
      if (
        typeof recordingRetentionDays === 'number' &&
        recordingRetentionDays >= 7 &&
        recordingRetentionDays <= 365
      ) {
        updates.recordingRetentionDays = Math.floor(recordingRetentionDays);
      }

      const updated = await updateBusinessCompliance(businessId, updates);
      await logAuditEvent({
        businessId,
        actorUid: user.uid,
        actorEmail: user.email,
        action: 'BUSINESS_COMPLIANCE_UPDATED',
        resourceType: 'business',
        resourceId: String(businessId),
        details: JSON.stringify(updates),
      });

      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to update business settings' });
    }
  });

  // Dashboard summary
  app.get('/api/businesses/:businessId/dashboard', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const businessId = parsePositiveInt(req.params.businessId);
      if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });

      const biz = await verifyBusinessAccess(businessId, req.authUser!.uid, req.authUser!.role);
      if (!biz) return res.status(403).json({ error: 'Forbidden' });

      const summary = await getDashboardSummary(businessId);
      res.json({ business: biz, ...summary });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to load dashboard' });
    }
  });

  // AI Voice Agents CRUD + Test
  app.get('/api/businesses/:businessId/agents', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const businessId = parsePositiveInt(req.params.businessId);
      if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
      const biz = await verifyBusinessAccess(businessId, req.authUser!.uid, req.authUser!.role);
      if (!biz) return res.status(403).json({ error: 'Forbidden' });

      const list = await listAgents(businessId);
      res.json(list);
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to list agents' });
    }
  });

  app.post('/api/businesses/:businessId/agents', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const businessId = parsePositiveInt(req.params.businessId);
      if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
      const user = req.authUser!;
      const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
      if (!biz) return res.status(403).json({ error: 'Forbidden' });

      const { name, language, voice, purpose, instructions, disclosureText, isActive } = req.body || {};
      if (!name || typeof name !== 'string' || !instructions || typeof instructions !== 'string') {
        return res.status(400).json({ error: 'Agent name and instructions are required.' });
      }

      const validLang = ['Hindi', 'English', 'Hinglish'].includes(language) ? language : 'Hinglish';
      const created = await createAgent({
        businessId,
        name: name.trim(),
        language: validLang,
        voice: typeof voice === 'string' && voice.trim() ? voice.trim() : 'Ananya (Natural Female)',
        purpose: typeof purpose === 'string' && purpose.trim() ? purpose.trim() : 'Customer Support',
        instructions: instructions.trim(),
        disclosureText:
          typeof disclosureText === 'string' && disclosureText.trim()
            ? disclosureText.trim()
            : `Namaste, main ${biz.name} ki AI voice assistant hoon. Yeh call aapki sahmati se record ki ja sakti hai.`,
        isActive: isActive !== false,
      });

      await logAuditEvent({
        businessId,
        actorUid: user.uid,
        actorEmail: user.email,
        action: 'AGENT_CREATED',
        resourceType: 'agent',
        resourceId: String(created.id),
        details: `Created AI agent "${created.name}" (${created.language})`,
      });

      res.status(201).json(created);
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to create agent' });
    }
  });

  app.patch(
    '/api/businesses/:businessId/agents/:agentId',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        const agentId = parsePositiveInt(req.params.agentId);
        if (!businessId || !agentId) return res.status(400).json({ error: 'Invalid IDs' });

        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const { name, language, voice, purpose, instructions, disclosureText, isActive } = req.body || {};
        const updates: Parameters<typeof updateAgent>[2] = {};
        if (typeof name === 'string' && name.trim()) updates.name = name.trim();
        if (['Hindi', 'English', 'Hinglish'].includes(language)) updates.language = language;
        if (typeof voice === 'string' && voice.trim()) updates.voice = voice.trim();
        if (typeof purpose === 'string' && purpose.trim()) updates.purpose = purpose.trim();
        if (typeof instructions === 'string' && instructions.trim()) updates.instructions = instructions.trim();
        if (typeof disclosureText === 'string' && disclosureText.trim()) {
          updates.disclosureText = disclosureText.trim();
        }
        if (typeof isActive === 'boolean') updates.isActive = isActive;

        const updated = await updateAgent(businessId, agentId, updates);
        if (!updated) return res.status(404).json({ error: 'Agent not found' });

        await logAuditEvent({
          businessId,
          actorUid: user.uid,
          actorEmail: user.email,
          action: typeof isActive === 'boolean' ? (isActive ? 'AGENT_ACTIVATED' : 'AGENT_DEACTIVATED') : 'AGENT_UPDATED',
          resourceType: 'agent',
          resourceId: String(agentId),
          details: `Updated agent "${updated.name}"`,
        });

        res.json(updated);
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to update agent' });
      }
    }
  );

  app.delete(
    '/api/businesses/:businessId/agents/:agentId',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        const agentId = parsePositiveInt(req.params.agentId);
        if (!businessId || !agentId) return res.status(400).json({ error: 'Invalid IDs' });

        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const deleted = await deleteAgent(businessId, agentId);
        if (!deleted) return res.status(404).json({ error: 'Agent not found' });

        await logAuditEvent({
          businessId,
          actorUid: user.uid,
          actorEmail: user.email,
          action: 'AGENT_DELETED',
          resourceType: 'agent',
          resourceId: String(agentId),
          details: `Deleted agent "${deleted.name}"`,
        });

        res.json({ deleted: true });
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to delete agent' });
      }
    }
  );

  // Test AI Agent before activation
  app.post(
    '/api/businesses/:businessId/agents/:agentId/test',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        const agentId = parsePositiveInt(req.params.agentId);
        if (!businessId || !agentId) return res.status(400).json({ error: 'Invalid IDs' });

        const biz = await verifyBusinessAccess(businessId, req.authUser!.uid, req.authUser!.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const agent = await getAgentById(businessId, agentId);
        if (!agent) return res.status(404).json({ error: 'Agent not found' });

        const { history, customerMessage, isInitialGreeting } = req.body || {};
        const aiProvider = getVoiceAiProvider();

        const turn = await aiProvider.generateReply({
          agent: {
            name: agent.name,
            language: agent.language,
            voice: agent.voice,
            purpose: agent.purpose,
            instructions: agent.instructions,
            disclosureText: agent.disclosureText,
            businessName: biz.name,
          },
          history: Array.isArray(history) ? (history as TranscriptTurn[]) : [],
          customerMessage: typeof customerMessage === 'string' ? customerMessage : undefined,
          isInitialGreeting: Boolean(isInitialGreeting),
          direction: 'outgoing',
        });

        res.json(turn);
      } catch (error: any) {
        const msg = error?.message || 'AI test failed';
        const status = msg.includes('GEMINI_API_KEY') ? 503 : 500;
        res.status(status).json({ error: msg });
      }
    }
  );

  // Customers & DNC / Consent Directory
  app.get('/api/businesses/:businessId/customers', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const businessId = parsePositiveInt(req.params.businessId);
      if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
      const biz = await verifyBusinessAccess(businessId, req.authUser!.uid, req.authUser!.role);
      if (!biz) return res.status(403).json({ error: 'Forbidden' });

      const list = await listCustomers(businessId);
      res.json(list);
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to load customers' });
    }
  });

  app.post('/api/businesses/:businessId/customers', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const businessId = parsePositiveInt(req.params.businessId);
      if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
      const biz = await verifyBusinessAccess(businessId, req.authUser!.uid, req.authUser!.role);
      if (!biz) return res.status(403).json({ error: 'Forbidden' });

      const {
        name,
        phone,
        accountType,
        lenderName,
        dueAmountRupees,
        dpdDays,
        paymentAppLink,
        consentObtained,
        dncStatus,
        notes,
      } = req.body || {};
      const cleanPhone = typeof phone === 'string' ? sanitizePhone(phone) : '';
      if (!name || typeof name !== 'string' || cleanPhone.length < 7) {
        return res.status(400).json({ error: 'Valid customer name and phone number are required.' });
      }

      const duePaise = Math.max(0, Math.round(Number(dueAmountRupees || 0) * 100));
      const safeDpd = Math.max(0, Math.floor(Number(dpdDays || 0)));

      const saved = await upsertCustomer({
        businessId,
        name: name.trim(),
        phone: cleanPhone,
        accountType: typeof accountType === 'string' && accountType.trim() ? accountType.trim() : 'Loan EMI',
        lenderName: typeof lenderName === 'string' ? lenderName.trim() : '',
        dueAmountPaise: duePaise,
        dpdDays: safeDpd,
        paymentAppLink: typeof paymentAppLink === 'string' ? sanitizePaymentLink(paymentAppLink) : '',
        consentObtained: Boolean(consentObtained),
        dncStatus: Boolean(dncStatus),
        notes: typeof notes === 'string' ? notes.trim() : '',
      });

      res.status(201).json(saved);
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to save customer' });
    }
  });

  app.post(
    '/api/businesses/:businessId/customers/import-csv',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const { rows } = req.body || {};
        if (!Array.isArray(rows) || rows.length === 0) {
          return res.status(400).json({ error: 'No CSV rows provided.' });
        }
        if (rows.length > 500) {
          return res.status(400).json({ error: 'Maximum 500 contacts per CSV upload.' });
        }

        const imported = [];
        for (const r of rows) {
          const cleanPhone = typeof r.phone === 'string' ? sanitizePhone(r.phone) : '';
          const cleanName = typeof r.name === 'string' ? r.name.trim() : 'Customer';
          if (cleanPhone.length < 7) continue;

          const duePaise = Math.max(0, Math.round(Number(r.dueAmountRupees || 0) * 100));
          const safeDpd = Math.max(0, Math.floor(Number(r.dpdDays || 0)));

          const saved = await upsertCustomer({
            businessId,
            name: cleanName || 'Customer',
            phone: cleanPhone,
            accountType:
              typeof r.accountType === 'string' && r.accountType.trim()
                ? r.accountType.trim()
                : 'Loan EMI',
            lenderName: typeof r.lenderName === 'string' ? r.lenderName.trim() : '',
            dueAmountPaise: duePaise,
            dpdDays: safeDpd,
            paymentAppLink:
              typeof r.paymentAppLink === 'string' ? sanitizePaymentLink(r.paymentAppLink) : '',
            consentObtained: Boolean(r.consentObtained),
            dncStatus: Boolean(r.dncStatus),
            notes: typeof r.notes === 'string' ? r.notes.trim() : 'CSV upload',
          });
          imported.push(saved);
        }

        await logAuditEvent({
          businessId,
          actorUid: user.uid,
          actorEmail: user.email,
          action: 'CUSTOMERS_CSV_IMPORTED',
          resourceType: 'customer',
          details: `Imported ${imported.length} contacts from CSV`,
        });

        res.status(201).json({ count: imported.length, customers: imported });
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to import CSV contacts' });
      }
    }
  );

  app.patch(
    '/api/businesses/:businessId/customers/:customerId',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        const customerId = parsePositiveInt(req.params.customerId);
        if (!businessId || !customerId) return res.status(400).json({ error: 'Invalid IDs' });
        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const { consentObtained, dncStatus, optedOut, recoveryStatus, promiseDate } = req.body || {};
        const updates: Parameters<typeof updateCustomerCompliance>[2] = {};
        if (typeof consentObtained === 'boolean') updates.consentObtained = consentObtained;
        if (typeof dncStatus === 'boolean') updates.dncStatus = dncStatus;
        if (typeof optedOut === 'boolean') updates.optedOut = optedOut;
        if (typeof recoveryStatus === 'string' && recoveryStatus.trim()) {
          updates.recoveryStatus = recoveryStatus.trim();
        }
        if (typeof promiseDate === 'string') updates.promiseDate = promiseDate.trim();

        const updated = await updateCustomerCompliance(businessId, customerId, updates);
        if (!updated) return res.status(404).json({ error: 'Customer not found' });

        await logAuditEvent({
          businessId,
          actorUid: user.uid,
          actorEmail: user.email,
          action: 'CUSTOMER_COMPLIANCE_UPDATED',
          resourceType: 'customer',
          resourceId: String(customerId),
          details: JSON.stringify(updates),
        });

        res.json(updated);
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to update customer' });
      }
    }
  );

  // Calls History & Execution
  app.get('/api/businesses/:businessId/calls', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const businessId = parsePositiveInt(req.params.businessId);
      if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
      const biz = await verifyBusinessAccess(businessId, req.authUser!.uid, req.authUser!.role);
      if (!biz) return res.status(403).json({ error: 'Forbidden' });

      const list = await listCalls(businessId);
      res.json(list);
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to load calls' });
    }
  });

  app.get('/api/businesses/:businessId/calls/:callId', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const businessId = parsePositiveInt(req.params.businessId);
      const callId = parsePositiveInt(req.params.callId);
      if (!businessId || !callId) return res.status(400).json({ error: 'Invalid IDs' });
      const biz = await verifyBusinessAccess(businessId, req.authUser!.uid, req.authUser!.role);
      if (!biz) return res.status(403).json({ error: 'Forbidden' });

      const call = await getCallById(businessId, callId);
      if (!call) return res.status(404).json({ error: 'Call not found' });
      res.json(call);
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to fetch call' });
    }
  });

  // Outgoing Call (Immediate LIVE PSTN or DEMO, or Scheduled)
  app.post('/api/businesses/:businessId/calls/outgoing', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const businessId = parsePositiveInt(req.params.businessId);
      if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
      const user = req.authUser!;
      const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
      if (!biz) return res.status(403).json({ error: 'Forbidden' });
      if (biz.status === 'suspended') {
        return res.status(403).json({ error: 'Business account is suspended. Contact admin.' });
      }

      const {
        agentId,
        customerName,
        customerPhone,
        consentObtained,
        dncStatus,
        recordingConsent,
        isMarketingCall,
        scheduledAt,
        callMode,
      } = req.body || {};

      const cleanPhone = typeof customerPhone === 'string' ? sanitizePhone(customerPhone) : '';
      if (!agentId || cleanPhone.length < 7) {
        return res.status(400).json({ error: 'AI agent and valid phone number are required.' });
      }

      const agent = await getAgentById(businessId, Number(agentId));
      if (!agent) return res.status(404).json({ error: 'Selected AI agent not found.' });
      if (!agent.isActive) {
        return res.status(400).json({ error: 'Selected AI agent is inactive. Activate it first.' });
      }

      const customer = await upsertCustomer({
        businessId,
        name: typeof customerName === 'string' && customerName.trim() ? customerName.trim() : 'Customer',
        phone: cleanPhone,
        consentObtained: Boolean(consentObtained),
        dncStatus: Boolean(dncStatus),
      });

      const requestedMode: 'demo' | 'live' = callMode === 'live' ? 'live' : 'demo';
      const telConfig = await getTelephonyConfig(businessId);
      const activeProviderKey = telConfig?.provider || 'demo';
      const providerCaps = getTelephonyProvider(activeProviderKey);

      const compliance = evaluateOutgoingCallCompliance(
        {
          requestedMode,
          consentObtained: customer.consentObtained && Boolean(consentObtained),
          dncStatus: customer.dncStatus || Boolean(dncStatus),
          optedOut: customer.optedOut,
          isMarketingCall: Boolean(isMarketingCall),
          businessBulkMarketingEnabled: biz.bulkMarketingEnabled,
          businessComplianceVerified: biz.complianceVerified,
          telephonyCredentialsConfigured: providerCaps.credentialsConfigured,
          telephonyComplianceApproved: telConfig?.complianceApproved ?? false,
        },
        activeProviderKey
      );

      if (!compliance.allowed) {
        if (compliance.blockStatus) {
          const blockedCall = await createCallRecord({
            businessId,
            agentId: agent.id,
            agentName: agent.name,
            customerId: customer.id,
            customerName: customer.name,
            customerPhone: customer.phone,
            direction: 'outgoing',
            status: compliance.blockStatus,
            isDemo: requestedMode !== 'live',
            provider: activeProviderKey,
            recordingConsent: false,
            summary: compliance.blockReason || 'Call blocked by compliance rules.',
          });
          await logAuditEvent({
            businessId,
            actorUid: user.uid,
            actorEmail: user.email,
            action: 'OUTGOING_CALL_BLOCKED',
            resourceType: 'call',
            resourceId: String(blockedCall.id),
            details: compliance.blockReason || 'Blocked',
          });
          return res.status(403).json({ error: compliance.blockReason, blockedCall });
        }
        return res.status(403).json({ error: compliance.blockReason });
      }

      const isLiveCall = compliance.executionMode === 'LIVE';
      if (isLiveCall && biz.balancePaise < RATE_PER_MINUTE_PAISE) {
        return res.status(402).json({
          error: 'Insufficient account balance for live PSTN calling. Please add balance.',
        });
      }

      const parsedSchedule =
        typeof scheduledAt === 'string' && scheduledAt.trim() ? new Date(scheduledAt) : null;
      const isFutureSchedule =
        parsedSchedule && !isNaN(parsedSchedule.getTime()) && parsedSchedule.getTime() > Date.now() + 30000;

      if (isLiveCall) {
        const call = await createCallRecord({
          businessId,
          agentId: agent.id,
          agentName: agent.name,
          customerId: customer.id,
          customerName: customer.name,
          customerPhone: normalizeE164Phone(customer.phone),
          direction: 'outgoing',
          status: isFutureSchedule ? 'scheduled' : 'in_progress',
          isDemo: false,
          provider: activeProviderKey,
          recordingConsent: Boolean(recordingConsent),
          scheduledAt: isFutureSchedule ? parsedSchedule : null,
          transcript: [
            {
              speaker: 'system',
              text: isFutureSchedule
                ? `LIVE PSTN CALL SCHEDULED via ${providerCaps.name}`
                : `Dialing real phone ${normalizeE164Phone(customer.phone)} via ${providerCaps.name}...`,
              timestamp: new Date().toISOString(),
            },
          ],
        });

        if (!isFutureSchedule) {
          const adapter = getTelephonyAdapter(activeProviderKey);
          if (!adapter.placeOutboundCall) {
            return res.status(400).json({ error: 'Selected provider does not support outbound PSTN calls.' });
          }

          try {
            const webhookToken = signWebhookToken(call.id, businessId);
            const publicBaseUrl = getPublicBaseUrl(req);
            const dispatch = await (adapter as any).placeOutboundCall({
              callId: call.id,
              toPhone: customer.phone,
              fromPhone: telConfig?.businessPhoneNumber,
              recordingConsent: Boolean(recordingConsent),
              publicBaseUrl,
              webhookToken,
            });

            const updatedCall = await updateCallRecord(businessId, call.id, {
              providerCallSid: dispatch.providerCallSid,
              status: dispatch.status,
              transcript: [
                {
                  speaker: 'system',
                  text: `LIVE PSTN CALL CONNECTED (${providerCaps.name} · SID: ${dispatch.providerCallSid}). Ringing ${normalizeE164Phone(
                    customer.phone
                  )}...`,
                  timestamp: new Date().toISOString(),
                },
              ],
            });

            await logAuditEvent({
              businessId,
              actorUid: user.uid,
              actorEmail: user.email,
              action: 'OUTGOING_LIVE_CALL_STARTED',
              resourceType: 'call',
              resourceId: String(call.id),
              details: `Live call via ${activeProviderKey} (${dispatch.providerCallSid}) -> ${customer.phone}`,
            });

            return res.status(201).json({ call: updatedCall, complianceNotice: compliance.notice });
          } catch (carrierErr: any) {
            await updateCallRecord(businessId, call.id, {
              status: 'missed',
              failureReason: carrierErr?.message || 'Carrier rejected call',
              summary: `Live call failed: ${carrierErr?.message || 'Carrier error'}`,
              endedAt: new Date(),
            });
            return res.status(502).json({
              error: `Telecom carrier error: ${carrierErr?.message || 'Unable to place live call.'}`,
            });
          }
        }

        await logAuditEvent({
          businessId,
          actorUid: user.uid,
          actorEmail: user.email,
          action: 'OUTGOING_LIVE_CALL_SCHEDULED',
          resourceType: 'call',
          resourceId: String(call.id),
          details: `Scheduled live call via ${activeProviderKey} -> ${customer.phone}`,
        });

        return res.status(201).json({ call, complianceNotice: compliance.notice });
      }

      // DEMO mode execution
      let initialTranscript: TranscriptTurn[] = [];
      const status = isFutureSchedule ? 'scheduled' : 'in_progress';

      if (!isFutureSchedule) {
        const aiProvider = getVoiceAiProvider();
        const greeting = await aiProvider.generateReply({
          agent: {
            name: agent.name,
            language: agent.language,
            voice: agent.voice,
            purpose: agent.purpose,
            instructions: agent.instructions,
            disclosureText: agent.disclosureText,
            businessName: biz.name,
          },
          history: [],
          isInitialGreeting: true,
          direction: 'outgoing',
          customerContext: buildCustomerRecoveryContext(customer),
        });

        initialTranscript = [
          {
            speaker: 'system',
            text: `DEMO CALL CONNECTED · ${compliance.notice}`,
            timestamp: new Date().toISOString(),
          },
          {
            speaker: 'ai',
            text: greeting.reply,
            timestamp: new Date().toISOString(),
            language: greeting.detectedLanguage,
          },
        ];
      }

      const call = await createCallRecord({
        businessId,
        agentId: agent.id,
        agentName: agent.name,
        customerId: customer.id,
        customerName: customer.name,
        customerPhone: customer.phone,
        direction: 'outgoing',
        status,
        isDemo: true,
        provider: 'demo',
        recordingConsent: Boolean(recordingConsent),
        scheduledAt: isFutureSchedule ? parsedSchedule : null,
        transcript: initialTranscript,
      });

      await logAuditEvent({
        businessId,
        actorUid: user.uid,
        actorEmail: user.email,
        action: isFutureSchedule ? 'OUTGOING_CALL_SCHEDULED' : 'OUTGOING_DEMO_CALL_STARTED',
        resourceType: 'call',
        resourceId: String(call.id),
        details: `Agent "${agent.name}" -> ${customer.phone}`,
      });

      res.status(201).json({ call, complianceNotice: compliance.notice });
    } catch (error: any) {
      const msg = error?.message || 'Failed to initiate outgoing call';
      const status = msg.includes('GEMINI_API_KEY') ? 503 : 500;
      res.status(status).json({ error: msg });
    }
  });

  // Simulate Incoming Call (routed to selected/default AI agent)
  app.post(
    '/api/businesses/:businessId/calls/incoming-demo',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const { customerName, customerPhone, agentId, recordingConsent } = req.body || {};
        const cleanPhone =
          typeof customerPhone === 'string' && sanitizePhone(customerPhone).length >= 7
            ? sanitizePhone(customerPhone)
            : '+91-98111-77889';

        const telConfig = await getTelephonyConfig(businessId);
        const chosenAgentId = Number(agentId) || telConfig?.defaultAgentId;
        const agentsList = await listAgents(businessId);
        const agent =
          agentsList.find((a) => a.id === chosenAgentId) ||
          agentsList.find((a) => a.isActive) ||
          agentsList[0];

        if (!agent) {
          return res.status(400).json({ error: 'Create at least one AI agent before receiving calls.' });
        }

        const aiProvider = getVoiceAiProvider();
        const greeting = await aiProvider.generateReply({
          agent: {
            name: agent.name,
            language: agent.language,
            voice: agent.voice,
            purpose: agent.purpose,
            instructions: agent.instructions,
            disclosureText: agent.disclosureText,
            businessName: biz.name,
          },
          history: [],
          isInitialGreeting: true,
          direction: 'incoming',
        });

        const initialTranscript: TranscriptTurn[] = [
          {
            speaker: 'system',
            text: `DEMO INCOMING CALL ANSWERED ON ${telConfig?.businessPhoneNumber || '+91-80-4000-0100 (DEMO)'} · Routed to ${agent.name}`,
            timestamp: new Date().toISOString(),
          },
          {
            speaker: 'ai',
            text: greeting.reply,
            timestamp: new Date().toISOString(),
            language: greeting.detectedLanguage,
          },
        ];

        const call = await createCallRecord({
          businessId,
          agentId: agent.id,
          agentName: agent.name,
          customerName: typeof customerName === 'string' && customerName.trim() ? customerName.trim() : 'Inbound Caller',
          customerPhone: cleanPhone,
          direction: 'incoming',
          status: 'in_progress',
          isDemo: true,
          recordingConsent: recordingConsent !== false,
          transcript: initialTranscript,
        });

        await logAuditEvent({
          businessId,
          actorUid: user.uid,
          actorEmail: user.email,
          action: 'INCOMING_DEMO_CALL_ANSWERED',
          resourceType: 'call',
          resourceId: String(call.id),
          details: `Incoming from ${cleanPhone} -> Agent "${agent.name}"`,
        });

        res.status(201).json({ call });
      } catch (error: any) {
        const msg = error?.message || 'Failed to simulate incoming call';
        const status = msg.includes('GEMINI_API_KEY') ? 503 : 500;
        res.status(status).json({ error: msg });
      }
    }
  );

  // Live Call Conversation Turn
  app.post(
    '/api/businesses/:businessId/calls/:callId/turn',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        const callId = parsePositiveInt(req.params.callId);
        if (!businessId || !callId) return res.status(400).json({ error: 'Invalid IDs' });

        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const call = await getCallById(businessId, callId);
        if (!call) return res.status(404).json({ error: 'Call not found' });
        if (call.status !== 'in_progress') {
          return res.status(400).json({ error: `Call is currently ${call.status}.` });
        }

        const { customerMessage } = req.body || {};
        if (!customerMessage || typeof customerMessage !== 'string' || !customerMessage.trim()) {
          return res.status(400).json({ error: 'Customer message cannot be empty.' });
        }

        const agent = call.agentId ? await getAgentById(businessId, call.agentId) : null;
        const agentConfig = {
          name: agent?.name || call.agentName,
          language: agent?.language || 'Hinglish',
          voice: agent?.voice || 'Ananya (Natural Female)',
          purpose: agent?.purpose || 'Customer Support',
          instructions: agent?.instructions || 'Be helpful, concise, and polite.',
          disclosureText: agent?.disclosureText || 'I am an AI assistant.',
          businessName: biz.name,
        };

        const existingTranscript = Array.isArray(call.transcript) ? call.transcript : [];
        const customerTurn: TranscriptTurn = {
          speaker: 'customer',
          text: customerMessage.trim(),
          timestamp: new Date().toISOString(),
        };

        const customer = call.customerId
          ? await getCustomerById(businessId, call.customerId)
          : null;

        const aiProvider = getVoiceAiProvider();
        const aiResult = await aiProvider.generateReply({
          agent: agentConfig,
          history: existingTranscript,
          customerMessage: customerMessage.trim(),
          direction: call.direction === 'incoming' ? 'incoming' : 'outgoing',
          customerContext: buildCustomerRecoveryContext(customer),
        });

        const aiTurn: TranscriptTurn = {
          speaker: 'ai',
          text: aiResult.reply,
          timestamp: new Date().toISOString(),
          language: aiResult.detectedLanguage,
        };

        const updatedTranscript = [...existingTranscript, customerTurn, aiTurn];
        let nextStatus = call.status;
        let transferredToHuman = call.transferredToHuman;

        if (aiResult.customerOptedOut) {
          nextStatus = 'opted_out';
          if (call.customerId) {
            await updateCustomerCompliance(businessId, call.customerId, {
              optedOut: true,
              recoveryStatus: 'opted_out',
            });
          }
          updatedTranscript.push({
            speaker: 'system',
            text: 'Customer opted out. Added to suppression list per compliance policy.',
            timestamp: new Date().toISOString(),
          });
        } else if (aiResult.shouldTransferToHuman) {
          nextStatus = 'transferred';
          transferredToHuman = true;
          updatedTranscript.push({
            speaker: 'system',
            text: 'Transferring live call to human operator queue.',
            timestamp: new Date().toISOString(),
          });
        }

        if (customer && (aiResult.agreedToPay || aiResult.promiseToPayDate)) {
          await updateCustomerCompliance(businessId, customer.id, {
            recoveryStatus: aiResult.promiseToPayDate ? 'promise_to_pay' : 'agreed_to_pay',
            promiseDate: aiResult.promiseToPayDate || '',
          });
        }

        if (customer && (aiResult.sendPaymentLink || aiResult.agreedToPay) && !aiResult.customerOptedOut) {
          await sendRecoveryLinksForCustomer({
            businessId,
            customer,
            callId: call.id,
            channels: ['whatsapp', 'sms'],
            language: agentConfig.language,
          });
          updatedTranscript.push({
            speaker: 'system',
            text: 'Payment link prepared/dispatched via WhatsApp & SMS.',
            timestamp: new Date().toISOString(),
          });
        }

        if (aiResult.shouldEndCall && nextStatus === 'in_progress') {
          nextStatus = 'completed';
          updatedTranscript.push({
            speaker: 'system',
            text: 'AI politely concluded the call and hung up.',
            timestamp: new Date().toISOString(),
          });
        }

        const updatedCall = await updateCallRecord(businessId, callId, {
          transcript: updatedTranscript,
          status: nextStatus,
          transferredToHuman,
          endedAt: nextStatus !== 'in_progress' ? new Date() : undefined,
        });

        if (nextStatus !== 'in_progress') {
          void advanceSequentialDialerAfterCall(businessId, callId);
        }

        res.json({
          call: updatedCall,
          aiReply: aiResult,
        });
      } catch (error: any) {
        const msg = error?.message || 'Failed to process conversation turn';
        const status = msg.includes('GEMINI_API_KEY') ? 503 : 500;
        res.status(status).json({ error: msg });
      }
    }
  );

  // Transfer active call to Human Operator
  app.post(
    '/api/businesses/:businessId/calls/:callId/transfer',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        const callId = parsePositiveInt(req.params.callId);
        if (!businessId || !callId) return res.status(400).json({ error: 'Invalid IDs' });

        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const call = await getCallById(businessId, callId);
        if (!call) return res.status(404).json({ error: 'Call not found' });

        const telConfig = await getTelephonyConfig(businessId);
        const durationSeconds =
          typeof req.body?.durationSeconds === 'number'
            ? Math.max(call.durationSeconds, Math.floor(req.body.durationSeconds))
            : call.durationSeconds;

        if (!call.isDemo && call.providerCallSid && telConfig?.humanTransferNumber) {
          const adapter = getTelephonyAdapter(call.provider || telConfig.provider);
          if (adapter.transferCall) {
            await adapter.transferCall(call.providerCallSid, telConfig.humanTransferNumber);
          }
        }

        const transcript: TranscriptTurn[] = [
          ...(Array.isArray(call.transcript) ? call.transcript : []),
          {
            speaker: 'system',
            text: `Live call transferred to human operator (${telConfig?.humanTransferNumber || 'Support Desk'}).`,
            timestamp: new Date().toISOString(),
          },
        ];

        const updated = await updateCallRecord(businessId, callId, {
          status: 'transferred',
          transferredToHuman: true,
          durationSeconds,
          transcript,
          summary: `Call handed off from ${call.agentName} to human operator.`,
          endedAt: new Date(),
        });

        await logAuditEvent({
          businessId,
          actorUid: user.uid,
          actorEmail: user.email,
          action: 'CALL_TRANSFERRED_TO_HUMAN',
          resourceType: 'call',
          resourceId: String(callId),
          details: `Transferred to ${telConfig?.humanTransferNumber || 'operator'}`,
        });

        res.json(updated);
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to transfer call' });
      }
    }
  );

  // End call + hangup carrier + generate AI summary + record usage billing
  app.post(
    '/api/businesses/:businessId/calls/:callId/end',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        const callId = parsePositiveInt(req.params.callId);
        if (!businessId || !callId) return res.status(400).json({ error: 'Invalid IDs' });

        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const call = await getCallById(businessId, callId);
        if (!call) return res.status(404).json({ error: 'Call not found' });

        if (!call.isDemo && call.providerCallSid && call.status === 'in_progress') {
          const adapter = getTelephonyAdapter(call.provider);
          if (adapter.hangupCall) {
            await adapter.hangupCall(call.providerCallSid).catch(() => {});
          }
        }

        const durationSeconds = Math.max(
          1,
          typeof req.body?.durationSeconds === 'number'
            ? Math.floor(req.body.durationSeconds)
            : call.durationSeconds || 30
        );
        const finalStatus =
          call.status === 'opted_out' || call.status === 'transferred' || call.status === 'missed'
            ? call.status
            : 'completed';

        const transcript = Array.isArray(call.transcript) ? call.transcript : [];
        let summary = call.summary;

        if (!summary) {
          try {
            const aiProvider = getVoiceAiProvider();
            if (aiProvider.isConfigured()) {
              summary = await aiProvider.summarizeCall({
                agentName: call.agentName,
                direction: call.direction,
                transcript,
              });
            } else {
              summary = `${call.isDemo ? 'Demo' : 'Live'} ${call.direction} call completed (${durationSeconds}s).`;
            }
          } catch {
            summary = `${call.isDemo ? 'Demo' : 'Live'} ${call.direction} call completed (${durationSeconds}s).`;
          }
        }

        const recordingUrl = call.recordingUrl
          ? call.recordingUrl
          : call.recordingConsent && call.isDemo
          ? `demo-recording://call-${call.id}-consented-transcript`
          : '';

        const updated = await updateCallRecord(businessId, callId, {
          status: finalStatus,
          durationSeconds,
          summary,
          recordingUrl,
          endedAt: new Date(),
        });

        const billedMinutes = calculateCallMinutes(durationSeconds);
        const chargePaise = calculateChargePaise(billedMinutes);
        await recordBillingUsageForCall(businessId, billedMinutes, chargePaise);

        void advanceSequentialDialerAfterCall(businessId, callId);

        res.json({ call: updated, billedMinutes, chargePaise });
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to finalize call' });
      }
    }
  );

  // Legal/compliant retry endpoint
  app.post(
    '/api/businesses/:businessId/calls/:callId/retry',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        const callId = parsePositiveInt(req.params.callId);
        if (!businessId || !callId) return res.status(400).json({ error: 'Invalid IDs' });

        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const call = await getCallById(businessId, callId);
        if (!call) return res.status(404).json({ error: 'Call not found' });

        if (call.status === 'dnc_blocked' || call.status === 'opted_out') {
          return res.status(403).json({
            error: 'Retry blocked: Cannot retry calls marked as DNC or Opted Out.',
          });
        }

        if (call.retryCount >= call.maxRetries) {
          return res.status(400).json({
            error: `Maximum legal retry limit (${call.maxRetries}) reached for this call.`,
          });
        }

        const updated = await updateCallRecord(businessId, callId, {
          retryCount: call.retryCount + 1,
          status: 'scheduled',
        });

        await logAuditEvent({
          businessId,
          actorUid: user.uid,
          actorEmail: user.email,
          action: 'CALL_RETRY_SCHEDULED',
          resourceType: 'call',
          resourceId: String(callId),
          details: `Retry #${(call.retryCount || 0) + 1} scheduled`,
        });

        res.json(updated);
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to schedule retry' });
      }
    }
  );

  // Telephony configuration (Incoming & Provider Routing)
  app.get('/api/businesses/:businessId/telephony', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const businessId = parsePositiveInt(req.params.businessId);
      if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
      const biz = await verifyBusinessAccess(businessId, req.authUser!.uid, req.authUser!.role);
      if (!biz) return res.status(403).json({ error: 'Forbidden' });

      const config = await getTelephonyConfig(businessId);
      const activeProviderStatus = getTelephonyProvider(config?.provider);
      res.json({
        config: config
          ? {
              ...config,
              credentialsConfigured: activeProviderStatus.credentialsConfigured,
            }
          : null,
        providers: getAllTelephonyProviders(),
        activeProviderStatus,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to load telephony configuration' });
    }
  });

  app.put('/api/businesses/:businessId/telephony', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const businessId = parsePositiveInt(req.params.businessId);
      if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
      const user = req.authUser!;
      const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
      if (!biz) return res.status(403).json({ error: 'Forbidden' });

      const {
        provider,
        businessPhoneNumber,
        defaultAgentId,
        autoAnswer,
        humanTransferNumber,
        complianceApproved,
      } = req.body || {};

      const validProvider = ['demo', 'exotel', 'twilio', 'sip'].includes(provider) ? provider : 'demo';
      const providerCaps = getTelephonyProvider(validProvider);

      const updated = await upsertTelephonyConfig(businessId, {
        provider: validProvider,
        businessPhoneNumber:
          typeof businessPhoneNumber === 'string' && businessPhoneNumber.trim()
            ? businessPhoneNumber.trim()
            : '+91-80-4000-0100 (DEMO)',
        defaultAgentId: defaultAgentId ? Number(defaultAgentId) : null,
        autoAnswer: autoAnswer !== false,
        humanTransferNumber:
          typeof humanTransferNumber === 'string' && humanTransferNumber.trim()
            ? sanitizePhone(humanTransferNumber)
            : '+91-98765-00000',
        credentialsConfigured: providerCaps.credentialsConfigured,
        complianceApproved:
          user.role === 'admin' && typeof complianceApproved === 'boolean'
            ? complianceApproved
            : undefined,
      });

      await logAuditEvent({
        businessId,
        actorUid: user.uid,
        actorEmail: user.email,
        action: 'TELEPHONY_CONFIG_UPDATED',
        resourceType: 'telephony_config',
        resourceId: String(businessId),
        details: `Provider set to ${validProvider}, number ${updated.businessPhoneNumber}`,
      });

      res.json({
        config: updated,
        activeProviderStatus: providerCaps,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to save telephony configuration' });
    }
  });

  // =========================================================================
  // REAL TELEPHONY CARRIER WEBHOOKS (Twilio Programmable Voice & Exotel)
  // =========================================================================
  app.post('/api/telephony/twilio/voice', async (req: Request, res: Response) => {
    try {
      const callId = parsePositiveInt(req.query.callId as string);
      const token = String(req.query.token || '');
      if (!callId) return res.status(400).send('Invalid callId');

      const call = await getCallByIdWebhook(callId);
      if (!call || !verifyWebhookToken(callId, call.businessId, token)) {
        return res.status(403).send('Forbidden webhook request');
      }

      const [biz, agent, customer] = await Promise.all([
        getBusinessById(call.businessId),
        call.agentId ? getAgentById(call.businessId, call.agentId) : Promise.resolve(null),
        call.customerId ? getCustomerById(call.businessId, call.customerId) : Promise.resolve(null),
      ]);

      const agentLang = agent?.language || 'Hinglish';
      const aiProvider = getVoiceAiProvider();
      const greeting = await aiProvider.generateReply({
        agent: {
          name: agent?.name || call.agentName,
          language: agentLang,
          voice: agent?.voice || 'Ananya (Natural Female)',
          purpose: agent?.purpose || 'Customer Support',
          instructions: agent?.instructions || 'Be helpful, concise, and polite.',
          disclosureText:
            agent?.disclosureText ||
            `Namaste, main ${biz?.name || 'Vyro Connect'} ki AI assistant bol rahi hoon.`,
          businessName: biz?.name || 'Vyro Connect AI',
        },
        history: [],
        isInitialGreeting: true,
        direction: call.direction === 'incoming' ? 'incoming' : 'outgoing',
        customerContext: buildCustomerRecoveryContext(customer),
      });

      const updatedTranscript: TranscriptTurn[] = [
        ...(Array.isArray(call.transcript) ? call.transcript : []),
        {
          speaker: 'ai',
          text: greeting.reply,
          timestamp: new Date().toISOString(),
          language: greeting.detectedLanguage,
        },
      ];

      await updateCallRecord(call.businessId, call.id, {
        transcript: updatedTranscript,
        startedAt: call.startedAt ?? new Date(),
      });

      const baseUrl = getPublicBaseUrl(req);
      const gatherAction = `${baseUrl}/api/telephony/twilio/gather?callId=${call.id}&token=${encodeURIComponent(
        token
      )}`;

      res.type('text/xml').send(
        buildTwimlSayAndGather({
          sayText: greeting.reply,
          agentLanguage: agentLang,
          actionUrl: gatherAction,
        })
      );
    } catch (error) {
      console.error('Twilio voice webhook error:', error);
      res.type('text/xml').send(
        buildTwimlHangup({
          closingText: 'Technical issue occurred. Please try again later.',
          agentLanguage: 'English',
        })
      );
    }
  });

  app.post('/api/telephony/twilio/gather', async (req: Request, res: Response) => {
    try {
      const callId = parsePositiveInt(req.query.callId as string);
      const token = String(req.query.token || '');
      if (!callId) return res.status(400).send('Invalid callId');

      const call = await getCallByIdWebhook(callId);
      if (!call || !verifyWebhookToken(callId, call.businessId, token)) {
        return res.status(403).send('Forbidden webhook request');
      }

      const speechResult = typeof req.body?.SpeechResult === 'string' ? req.body.SpeechResult.trim() : '';
      const [biz, agent, telConfig, customer] = await Promise.all([
        getBusinessById(call.businessId),
        call.agentId ? getAgentById(call.businessId, call.agentId) : Promise.resolve(null),
        getTelephonyConfig(call.businessId),
        call.customerId ? getCustomerById(call.businessId, call.customerId) : Promise.resolve(null),
      ]);

      const agentLang = agent?.language || 'Hinglish';
      const baseUrl = getPublicBaseUrl(req);
      const gatherAction = `${baseUrl}/api/telephony/twilio/gather?callId=${call.id}&token=${encodeURIComponent(
        token
      )}`;

      if (!speechResult) {
        return res.type('text/xml').send(
          buildTwimlSayAndGather({
            sayText: 'Maaf kijiye, main sun nahi paaya. Kripya dobara boliye.',
            agentLanguage: agentLang,
            actionUrl: gatherAction,
          })
        );
      }

      const existingTranscript = Array.isArray(call.transcript) ? call.transcript : [];
      const customerTurn: TranscriptTurn = {
        speaker: 'customer',
        text: speechResult,
        timestamp: new Date().toISOString(),
      };

      const aiProvider = getVoiceAiProvider();
      const aiResult = await aiProvider.generateReply({
        agent: {
          name: agent?.name || call.agentName,
          language: agentLang,
          voice: agent?.voice || 'Ananya (Natural Female)',
          purpose: agent?.purpose || 'Customer Support',
          instructions: agent?.instructions || 'Be helpful, concise, and polite.',
          disclosureText: agent?.disclosureText || 'I am an AI assistant.',
          businessName: biz?.name || 'Vyro Connect AI',
        },
        history: existingTranscript,
        customerMessage: speechResult,
        direction: call.direction === 'incoming' ? 'incoming' : 'outgoing',
        customerContext: buildCustomerRecoveryContext(customer),
      });

      const aiTurn: TranscriptTurn = {
        speaker: 'ai',
        text: aiResult.reply,
        timestamp: new Date().toISOString(),
        language: aiResult.detectedLanguage,
      };

      const nextTranscript = [...existingTranscript, customerTurn, aiTurn];

      if (aiResult.customerOptedOut) {
        if (call.customerId) {
          await updateCustomerCompliance(call.businessId, call.customerId, {
            optedOut: true,
            recoveryStatus: 'opted_out',
          });
        }
        nextTranscript.push({
          speaker: 'system',
          text: 'Caller opted out during live call. Added to Do Not Call list.',
          timestamp: new Date().toISOString(),
        });
        await updateCallRecord(call.businessId, call.id, {
          transcript: nextTranscript,
          status: 'opted_out',
          endedAt: new Date(),
        });
        return res.type('text/xml').send(
          buildTwimlHangup({
            closingText: aiResult.reply,
            agentLanguage: aiResult.detectedLanguage,
          })
        );
      }

      if (customer && (aiResult.agreedToPay || aiResult.promiseToPayDate)) {
        await updateCustomerCompliance(call.businessId, customer.id, {
          recoveryStatus: aiResult.promiseToPayDate ? 'promise_to_pay' : 'agreed_to_pay',
          promiseDate: aiResult.promiseToPayDate || '',
        });
      }

      if (customer && (aiResult.sendPaymentLink || aiResult.agreedToPay)) {
        await sendRecoveryLinksForCustomer({
          businessId: call.businessId,
          customer,
          callId: call.id,
          channels: ['whatsapp', 'sms'],
          language: agentLang,
        });
        nextTranscript.push({
          speaker: 'system',
          text: 'WhatsApp & SMS payment link dispatched to caller.',
          timestamp: new Date().toISOString(),
        });
      }

      if (aiResult.shouldTransferToHuman && telConfig?.humanTransferNumber) {
        nextTranscript.push({
          speaker: 'system',
          text: `Live call transferring to human operator (${telConfig.humanTransferNumber}).`,
          timestamp: new Date().toISOString(),
        });
        await updateCallRecord(call.businessId, call.id, {
          transcript: nextTranscript,
          status: 'transferred',
          transferredToHuman: true,
        });
        return res.type('text/xml').send(
          buildTwimlTransfer({
            announcement: aiResult.reply,
            agentLanguage: aiResult.detectedLanguage,
            transferPhone: telConfig.humanTransferNumber,
          })
        );
      }

      const aiTurnCount = nextTranscript.filter((t) => t.speaker === 'ai').length;
      if (aiResult.shouldEndCall || aiTurnCount >= 8) {
        nextTranscript.push({
          speaker: 'system',
          text: 'AI politely concluded the conversation and hung up.',
          timestamp: new Date().toISOString(),
        });
        await updateCallRecord(call.businessId, call.id, {
          transcript: nextTranscript,
          status: 'completed',
          endedAt: new Date(),
        });
        return res.type('text/xml').send(
          buildTwimlHangup({
            closingText: aiResult.reply,
            agentLanguage: aiResult.detectedLanguage,
          })
        );
      }

      await updateCallRecord(call.businessId, call.id, {
        transcript: nextTranscript,
      });

      return res.type('text/xml').send(
        buildTwimlSayAndGather({
          sayText: aiResult.reply,
          agentLanguage: aiResult.detectedLanguage,
          actionUrl: gatherAction,
        })
      );
    } catch (error) {
      console.error('Twilio gather webhook error:', error);
      res.type('text/xml').send(
        buildTwimlHangup({
          closingText: 'Dhanyavaad, call disconnect ho rahi hai.',
          agentLanguage: 'Hinglish',
        })
      );
    }
  });

  app.post('/api/telephony/twilio/incoming', async (req: Request, res: Response) => {
    try {
      const configuredSid = process.env.TWILIO_ACCOUNT_SID?.trim();
      if (configuredSid && req.body?.AccountSid && req.body.AccountSid !== configuredSid) {
        return res.status(403).send('AccountSid mismatch');
      }

      const toPhone = String(req.body?.To || '');
      const fromPhone = String(req.body?.From || 'Unknown Caller');
      const twilioSid = String(req.body?.CallSid || '');

      const telConfig = await findTelephonyConfigByInboundNumber(toPhone);
      if (!telConfig || !telConfig.defaultAgentId) {
        return res.type('text/xml').send(
          buildTwimlHangup({
            closingText: 'No AI routing configured for this business number.',
            agentLanguage: 'English',
          })
        );
      }

      const [biz, agent] = await Promise.all([
        getBusinessById(telConfig.businessId),
        getAgentById(telConfig.businessId, telConfig.defaultAgentId),
      ]);

      if (!biz || !agent) {
        return res.type('text/xml').send(
          buildTwimlHangup({
            closingText: 'Business AI agent is currently unavailable.',
            agentLanguage: 'English',
          })
        );
      }

      const aiProvider = getVoiceAiProvider();
      const greeting = await aiProvider.generateReply({
        agent: {
          name: agent.name,
          language: agent.language,
          voice: agent.voice,
          purpose: agent.purpose,
          instructions: agent.instructions,
          disclosureText: agent.disclosureText,
          businessName: biz.name,
        },
        history: [],
        isInitialGreeting: true,
        direction: 'incoming',
      });

      const call = await createCallRecord({
        businessId: biz.id,
        agentId: agent.id,
        agentName: agent.name,
        customerName: 'Inbound PSTN Caller',
        customerPhone: normalizeE164Phone(fromPhone) || fromPhone,
        direction: 'incoming',
        status: 'in_progress',
        isDemo: false,
        provider: 'twilio',
        providerCallSid: twilioSid,
        recordingConsent: !biz.recordingConsentRequired,
        transcript: [
          {
            speaker: 'system',
            text: `LIVE INCOMING PSTN CALL ANSWERED on ${toPhone} (SID: ${twilioSid})`,
            timestamp: new Date().toISOString(),
          },
          {
            speaker: 'ai',
            text: greeting.reply,
            timestamp: new Date().toISOString(),
            language: greeting.detectedLanguage,
          },
        ],
      });

      const token = signWebhookToken(call.id, biz.id);
      const baseUrl = getPublicBaseUrl(req);
      const gatherAction = `${baseUrl}/api/telephony/twilio/gather?callId=${call.id}&token=${encodeURIComponent(
        token
      )}`;

      res.type('text/xml').send(
        buildTwimlSayAndGather({
          sayText: greeting.reply,
          agentLanguage: agent.language,
          actionUrl: gatherAction,
        })
      );
    } catch (error) {
      console.error('Twilio incoming webhook error:', error);
      res.type('text/xml').send(
        buildTwimlHangup({
          closingText: 'System error answering incoming call.',
          agentLanguage: 'English',
        })
      );
    }
  });

  app.post('/api/telephony/twilio/status', async (req: Request, res: Response) => {
    try {
      const callId = parsePositiveInt(req.query.callId as string);
      const token = String(req.query.token || '');
      const providerSid = String(req.body?.CallSid || '');

      const call = callId
        ? await getCallByIdWebhook(callId)
        : providerSid
        ? await getCallByProviderSid(providerSid)
        : null;

      if (!call) return res.status(404).send('Not found');
      if (callId && !verifyWebhookToken(call.id, call.businessId, token)) {
        return res.status(403).send('Forbidden');
      }

      const rawStatus = String(req.body?.CallStatus || '').toLowerCase();
      const callDuration = parseInt(String(req.body?.CallDuration || '0'), 10) || call.durationSeconds;
      const recordingUrl =
        call.recordingConsent && typeof req.body?.RecordingUrl === 'string'
          ? req.body.RecordingUrl
          : call.recordingUrl;

      if (['completed', 'busy', 'no-answer', 'failed', 'canceled'].includes(rawStatus)) {
        const finalStatus =
          call.status === 'opted_out' || call.status === 'transferred'
            ? call.status
            : rawStatus === 'completed'
            ? 'completed'
            : 'missed';

        let summary = call.summary;
        if (!summary) {
          try {
            const aiProvider = getVoiceAiProvider();
            if (aiProvider.isConfigured() && Array.isArray(call.transcript) && call.transcript.length > 0) {
              summary = await aiProvider.summarizeCall({
                agentName: call.agentName,
                direction: call.direction,
                transcript: call.transcript,
              });
            } else {
              summary = `Live PSTN ${call.direction} call ended (${rawStatus}, ${callDuration}s).`;
            }
          } catch {
            summary = `Live PSTN ${call.direction} call ended (${rawStatus}, ${callDuration}s).`;
          }
        }

        const wasAlreadyEnded = Boolean(call.endedAt);
        await updateCallRecord(call.businessId, call.id, {
          status: finalStatus,
          durationSeconds: callDuration,
          recordingUrl,
          summary,
          endedAt: call.endedAt ?? new Date(),
        });

        if (!wasAlreadyEnded && callDuration > 0) {
          const mins = calculateCallMinutes(callDuration);
          const charge = calculateChargePaise(mins);
          await recordBillingUsageForCall(call.businessId, mins, charge);
        }

        void advanceSequentialDialerAfterCall(call.businessId, call.id);
      } else if (recordingUrl) {
        await updateCallRecord(call.businessId, call.id, { recordingUrl });
      }

      res.status(200).send('OK');
    } catch (error) {
      console.error('Twilio status webhook error:', error);
      res.status(500).send('Error');
    }
  });

  app.post('/api/telephony/exotel/flow', async (req: Request, res: Response) => {
    const callId = parsePositiveInt(req.query.callId as string);
    res.json({ status: 'ok', callId, message: 'Exotel AI voice Passthru ready.' });
  });

  app.post('/api/telephony/exotel/status', async (req: Request, res: Response) => {
    try {
      const callId = parsePositiveInt(req.query.callId as string);
      const callSid = String(req.body?.CallSid || '');
      const call = callId
        ? await getCallByIdWebhook(callId)
        : callSid
        ? await getCallByProviderSid(callSid)
        : null;
      if (!call) return res.status(200).send('OK');

      const statusRaw = String(req.body?.Status || '').toLowerCase();
      const duration = parseInt(String(req.body?.Duration || req.body?.ConversationDuration || '0'), 10) || 0;
      const recordingUrl =
        call.recordingConsent && typeof req.body?.RecordingUrl === 'string'
          ? req.body.RecordingUrl
          : call.recordingUrl;

      if (['completed', 'failed', 'busy', 'no-answer'].includes(statusRaw)) {
        const finalStatus = statusRaw === 'completed' ? 'completed' : 'missed';
        const wasEnded = Boolean(call.endedAt);
        await updateCallRecord(call.businessId, call.id, {
          status: finalStatus,
          durationSeconds: duration,
          recordingUrl,
          summary: call.summary || `Live Exotel ${call.direction} call (${statusRaw}, ${duration}s).`,
          endedAt: call.endedAt ?? new Date(),
        });
        if (!wasEnded && duration > 0) {
          const mins = calculateCallMinutes(duration);
          await recordBillingUsageForCall(call.businessId, mins, calculateChargePaise(mins));
        }

        void advanceSequentialDialerAfterCall(call.businessId, call.id);
      }
      res.status(200).send('OK');
    } catch (error) {
      console.error('Exotel status webhook error:', error);
      res.status(500).send('Error');
    }
  });

  // =========================================================================
  // LOAN & CREDIT CARD RECOVERY CAMPAIGNS + WHATSAPP / SMS LINK DISPATCH
  // =========================================================================
  app.get(
    '/api/businesses/:businessId/recovery/overview',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
        const biz = await verifyBusinessAccess(businessId, req.authUser!.uid, req.authUser!.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const [recoveryAgent, customersList, campaigns, dispatches] = await Promise.all([
          ensureRecoveryAgentForBusiness(businessId, biz.name),
          listCustomers(businessId),
          listRecoveryCampaigns(businessId),
          listMessageDispatches(businessId),
        ]);

        const dialer = autoDialers.get(businessId);
        res.json({
          recoveryAgent,
          customers: customersList,
          campaigns,
          dispatches,
          messagingCapabilities: getMessagingCapabilities(),
          autoDialer: dialer
            ? {
                running: dialer.running,
                campaignId: dialer.campaignId,
                callMode: dialer.callMode,
                currentCallId: dialer.currentCallId,
                currentCustomerName: dialer.currentCustomerName,
              }
            : {
                running: false,
                campaignId: null,
                callMode: 'demo',
                currentCallId: null,
                currentCustomerName: '',
              },
        });
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to load recovery workspace' });
      }
    }
  );

  app.post(
    '/api/businesses/:businessId/recovery/campaigns/:campaignId/auto-start',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        const campaignId = parsePositiveInt(req.params.campaignId);
        if (!businessId || !campaignId) return res.status(400).json({ error: 'Invalid IDs' });

        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const campaign = await getRecoveryCampaignById(businessId, campaignId);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const requestedMode: 'live' | 'demo' = req.body?.callMode === 'live' ? 'live' : 'demo';
        if (requestedMode === 'live') {
          const telConfig = await getTelephonyConfig(businessId);
          const activeProviderKey = telConfig?.provider || 'demo';
          const providerCaps = getTelephonyProvider(activeProviderKey);
          const gate = evaluateOutgoingCallCompliance(
            {
              requestedMode: 'live',
              consentObtained: true,
              dncStatus: false,
              optedOut: false,
              isMarketingCall: false,
              businessBulkMarketingEnabled: biz.bulkMarketingEnabled,
              businessComplianceVerified: biz.complianceVerified,
              telephonyCredentialsConfigured: providerCaps.credentialsConfigured,
              telephonyComplianceApproved: telConfig?.complianceApproved ?? false,
            },
            activeProviderKey
          );
          if (!gate.allowed) {
            return res.status(403).json({ error: gate.blockReason });
          }
          if (biz.balancePaise < RATE_PER_MINUTE_PAISE) {
            return res.status(402).json({
              error: 'Insufficient balance for Live PSTN auto-dialing.',
            });
          }
        }

        const allCustomers = await listCustomers(businessId);
        const pendingCount = allCustomers.filter(
          (c) => c.consentObtained && !c.dncStatus && !c.optedOut && c.recoveryStatus === 'pending'
        ).length;
        if (pendingCount === 0) {
          return res.status(400).json({
            error: 'No pending consented non-DNC borrowers left in today’s queue.',
          });
        }

        await stopSequentialDialer(businessId, 'paused');
        await updateRecoveryCampaignStatus(businessId, campaignId, {
          status: 'active',
          callMode: requestedMode,
        });

        const state: SequentialAutoDialerState = {
          businessId,
          campaignId,
          callMode: requestedMode,
          running: true,
          currentCallId: null,
          currentCustomerId: null,
          currentCustomerName: '',
          baseUrl: getPublicBaseUrl(req),
          actorUid: user.uid,
          actorEmail: user.email,
        };
        autoDialers.set(businessId, state);

        await logAuditEvent({
          businessId,
          actorUid: user.uid,
          actorEmail: user.email,
          action: 'SEQUENTIAL_AUTODIALER_STARTED',
          resourceType: 'recovery_campaign',
          resourceId: String(campaignId),
          details: `Started 1-by-1 auto-dialer (${requestedMode}) for ${pendingCount} pending borrowers`,
        });

        void runNextSequentialCallForBusiness(businessId);

        res.json({
          running: true,
          campaignId,
          callMode: requestedMode,
          pendingCount,
        });
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to start sequential auto-dialer' });
      }
    }
  );

  app.post(
    '/api/businesses/:businessId/recovery/campaigns/:campaignId/auto-stop',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        const campaignId = parsePositiveInt(req.params.campaignId);
        if (!businessId || !campaignId) return res.status(400).json({ error: 'Invalid IDs' });

        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        await stopSequentialDialer(businessId, 'paused');
        await updateRecoveryCampaignStatus(businessId, campaignId, { status: 'paused' });

        await logAuditEvent({
          businessId,
          actorUid: user.uid,
          actorEmail: user.email,
          action: 'SEQUENTIAL_AUTODIALER_STOPPED',
          resourceType: 'recovery_campaign',
          resourceId: String(campaignId),
          details: 'User paused sequential auto-dialer',
        });

        res.json({ running: false, campaignId });
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to pause auto-dialer' });
      }
    }
  );

  app.post(
    '/api/businesses/:businessId/recovery/campaigns',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const { name, agentId, dailyLimit, callMode, autoSendLinks } = req.body || {};
        const fallbackAgent = await ensureRecoveryAgentForBusiness(businessId, biz.name);
        let chosenAgentId = fallbackAgent.id;
        if (agentId) {
          const requestedAgent = await getAgentById(businessId, Number(agentId));
          if (!requestedAgent) {
            return res.status(404).json({ error: 'Selected AI agent not found in this workspace.' });
          }
          chosenAgentId = requestedAgent.id;
        }

        const created = await createRecoveryCampaign({
          businessId,
          name:
            typeof name === 'string' && name.trim()
              ? name.trim()
              : `Daily Recovery Batch · ${new Date().toLocaleDateString('en-IN')}`,
          agentId: chosenAgentId,
          dailyLimit: Math.min(200, Math.max(1, Number(dailyLimit || 200))),
          callMode: callMode === 'live' ? 'live' : 'demo',
          autoSendLinks: autoSendLinks !== false,
        });

        await logAuditEvent({
          businessId,
          actorUid: user.uid,
          actorEmail: user.email,
          action: 'RECOVERY_CAMPAIGN_CREATED',
          resourceType: 'recovery_campaign',
          resourceId: String(created.id),
          details: `${created.name} (limit ${created.dailyLimit}/day, mode: ${created.callMode})`,
        });

        res.status(201).json(created);
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to create recovery campaign' });
      }
    }
  );

  app.post(
    '/api/businesses/:businessId/recovery/campaigns/:campaignId/run-next',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        const campaignId = parsePositiveInt(req.params.campaignId);
        if (!businessId || !campaignId) return res.status(400).json({ error: 'Invalid IDs' });

        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const campaign = await getRecoveryCampaignById(businessId, campaignId);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const remainingQuota = Math.max(0, campaign.dailyLimit - campaign.callsCompleted);
        if (remainingQuota <= 0) {
          return res.status(400).json({
            error: `Daily campaign limit (${campaign.dailyLimit} calls) reached for today.`,
          });
        }

        const batchSize = Math.min(10, remainingQuota, Math.max(1, Number(req.body?.batchSize || 3)));
        const allCustomers = await listCustomers(businessId);
        const eligibleQueue = allCustomers
          .filter(
            (c) =>
              c.consentObtained &&
              !c.dncStatus &&
              !c.optedOut &&
              c.recoveryStatus === 'pending'
          )
          .slice(0, batchSize);

        if (eligibleQueue.length === 0) {
          return res.status(400).json({
            error: 'No pending consented non-DNC borrowers left in today’s queue.',
          });
        }

        const agent =
          (campaign.agentId ? await getAgentById(businessId, campaign.agentId) : null) ||
          (await ensureRecoveryAgentForBusiness(businessId, biz.name));

        const telConfig = await getTelephonyConfig(businessId);
        const activeProviderKey = telConfig?.provider || 'demo';
        const providerCaps = getTelephonyProvider(activeProviderKey);
        const useLiveMode = campaign.callMode === 'live';

        if (useLiveMode) {
          const gate = evaluateOutgoingCallCompliance(
            {
              requestedMode: 'live',
              consentObtained: true,
              dncStatus: false,
              optedOut: false,
              isMarketingCall: false,
              businessBulkMarketingEnabled: biz.bulkMarketingEnabled,
              businessComplianceVerified: biz.complianceVerified,
              telephonyCredentialsConfigured: providerCaps.credentialsConfigured,
              telephonyComplianceApproved: telConfig?.complianceApproved ?? false,
            },
            activeProviderKey
          );
          if (!gate.allowed) {
            return res.status(403).json({ error: gate.blockReason });
          }
        }

        const aiProvider = getVoiceAiProvider();
        const processedCalls = [];
        let linksSentNow = 0;

        for (const borrower of eligibleQueue) {
          const customerCtx = buildCustomerRecoveryContext(borrower);

          if (useLiveMode) {
            const call = await createCallRecord({
              businessId,
              agentId: agent.id,
              agentName: agent.name,
              customerId: borrower.id,
              customerName: borrower.name,
              customerPhone: normalizeE164Phone(borrower.phone),
              direction: 'outgoing',
              status: 'in_progress',
              isDemo: false,
              provider: activeProviderKey,
              recordingConsent: true,
              transcript: [
                {
                  speaker: 'system',
                  text: `LIVE RECOVERY CALL INITIATED via ${providerCaps.name} for ${borrower.accountType} (Rs.${Math.round(
                    (borrower.dueAmountPaise || 0) / 100
                  )})`,
                  timestamp: new Date().toISOString(),
                },
              ],
            });

            const adapter = getTelephonyAdapter(activeProviderKey);
            if (adapter.placeOutboundCall) {
              const token = signWebhookToken(call.id, businessId);
              const dispatch = await (adapter as any).placeOutboundCall({
                callId: call.id,
                toPhone: borrower.phone,
                fromPhone: telConfig?.businessPhoneNumber,
                recordingConsent: true,
                publicBaseUrl: getPublicBaseUrl(req),
                webhookToken: token,
              });
              await updateCallRecord(businessId, call.id, {
                providerCallSid: dispatch.providerCallSid,
              });
            }

            if (campaign.autoSendLinks) {
              const dispatches = await sendRecoveryLinksForCustomer({
                businessId,
                customer: borrower,
                callId: call.id,
                channels: ['whatsapp', 'sms'],
                language: agent.language,
              });
              linksSentNow += dispatches.length;
            }

            await updateCustomerCompliance(businessId, borrower.id, {
              recoveryStatus: 'called',
            });
            processedCalls.push(call);
          } else {
            // Free AI Voice Campaign Mode (Gemini personalized persuasion + WhatsApp/SMS payment link)
            const greeting = await aiProvider.generateReply({
              agent: {
                name: agent.name,
                language: agent.language,
                voice: agent.voice,
                purpose: agent.purpose,
                instructions: agent.instructions,
                disclosureText: agent.disclosureText,
                businessName: biz.name,
              },
              history: [],
              isInitialGreeting: true,
              direction: 'outgoing',
              customerContext: customerCtx,
            });

            const transcript: TranscriptTurn[] = [
              {
                speaker: 'system',
                text: `FREE AI RECOVERY CALL · ${borrower.accountType} (${borrower.lenderName || 'Lender'}) · Due Rs.${Math.round(
                  (borrower.dueAmountPaise || 0) / 100
                )}`,
                timestamp: new Date().toISOString(),
              },
              {
                speaker: 'ai',
                text: greeting.reply,
                timestamp: new Date().toISOString(),
                language: greeting.detectedLanguage,
              },
              {
                speaker: 'system',
                text: 'WhatsApp & SMS payment link prepared for borrower.',
                timestamp: new Date().toISOString(),
              },
            ];

            const call = await createCallRecord({
              businessId,
              agentId: agent.id,
              agentName: agent.name,
              customerId: borrower.id,
              customerName: borrower.name,
              customerPhone: borrower.phone,
              direction: 'outgoing',
              status: 'completed',
              isDemo: true,
              provider: 'demo',
              recordingConsent: true,
              transcript,
              summary: `Polite ${agent.language} recovery call completed for ${borrower.name} (${borrower.accountType}, due Rs.${Math.round(
                (borrower.dueAmountPaise || 0) / 100
              )}). WhatsApp & SMS lender app payment link prepared.`,
            });

            await updateCallRecord(businessId, call.id, {
              durationSeconds: 42,
              recordingUrl: `demo-recording://call-${call.id}-consented-transcript`,
              endedAt: new Date(),
            });

            if (campaign.autoSendLinks) {
              const dispatches = await sendRecoveryLinksForCustomer({
                businessId,
                customer: borrower,
                callId: call.id,
                channels: ['whatsapp', 'sms'],
                language: agent.language,
              });
              linksSentNow += dispatches.length;
            }

            await updateCustomerCompliance(businessId, borrower.id, {
              recoveryStatus: 'called',
            });
            processedCalls.push(call);
          }
        }

        const updatedCampaign = await incrementCampaignCounters(businessId, campaign.id, {
          callsCompleted: processedCalls.length,
          linksSentCount: linksSentNow,
        });

        await logAuditEvent({
          businessId,
          actorUid: user.uid,
          actorEmail: user.email,
          action: 'RECOVERY_BATCH_EXECUTED',
          resourceType: 'recovery_campaign',
          resourceId: String(campaign.id),
          details: `Processed ${processedCalls.length} borrowers, prepared/sent ${linksSentNow} WhatsApp/SMS links`,
        });

        res.json({
          campaign: updatedCampaign,
          processedCount: processedCalls.length,
          linksSentCount: linksSentNow,
          calls: processedCalls,
        });
      } catch (error: any) {
        const msg = error?.message || 'Failed to run recovery batch';
        res.status(msg.includes('GEMINI_API_KEY') ? 503 : 500).json({ error: msg });
      }
    }
  );

  app.post(
    '/api/businesses/:businessId/messages/send',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });

        const user = req.authUser!;
        const biz = await verifyBusinessAccess(businessId, user.uid, user.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const { customerId, channel, language, callId } = req.body || {};
        if (!customerId) return res.status(400).json({ error: 'customerId is required.' });

        const customer = await getCustomerById(businessId, Number(customerId));
        if (!customer) return res.status(404).json({ error: 'Customer not found.' });
        if (customer.dncStatus || customer.optedOut) {
          return res.status(403).json({
            error: 'Messaging blocked: Customer is marked as DNC or Opted Out.',
          });
        }

        const channels: ('whatsapp' | 'sms')[] =
          channel === 'both'
            ? ['whatsapp', 'sms']
            : channel === 'sms'
            ? ['sms']
            : ['whatsapp'];

        const dispatches = await sendRecoveryLinksForCustomer({
          businessId,
          customer,
          callId: callId ? Number(callId) : null,
          channels,
          language: typeof language === 'string' ? language : 'Hinglish',
        });

        res.status(201).json({ dispatches });
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to send recovery link message' });
      }
    }
  );

  // Billing & Invoices
  app.get('/api/businesses/:businessId/billing', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const businessId = parsePositiveInt(req.params.businessId);
      if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
      const biz = await verifyBusinessAccess(businessId, req.authUser!.uid, req.authUser!.role);
      if (!biz) return res.status(403).json({ error: 'Forbidden' });

      const invoiceList = await listInvoices(businessId);
      res.json({
        balancePaise: biz.balancePaise,
        minutesUsed: biz.minutesUsed,
        ratePerMinutePaise: RATE_PER_MINUTE_PAISE,
        invoices: invoiceList,
        paymentGateway: getPaymentGatewayStatus(),
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to load billing' });
    }
  });

  app.post(
    '/api/businesses/:businessId/billing/invoices',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
        const biz = await verifyBusinessAccess(businessId, req.authUser!.uid, req.authUser!.role);
        if (!biz) return res.status(403).json({ error: 'Forbidden' });

        const invoice = await createDemoInvoice({
          businessId,
          minutesBilled: biz.minutesUsed,
          ratePerMinutePaise: RATE_PER_MINUTE_PAISE,
        });
        res.status(201).json(invoice);
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to generate invoice statement' });
      }
    }
  );

  // Audit Logs
  app.get('/api/businesses/:businessId/audit-logs', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const businessId = parsePositiveInt(req.params.businessId);
      if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });
      const biz = await verifyBusinessAccess(businessId, req.authUser!.uid, req.authUser!.role);
      if (!biz) return res.status(403).json({ error: 'Forbidden' });

      const logs = await listAuditLogs(businessId);
      res.json(logs);
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to load audit logs' });
    }
  });

  // Admin Console Endpoints
  app.get('/api/admin/overview', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const overview = await getAdminOverview();
      res.json(overview);
    } catch (error: any) {
      res.status(500).json({ error: error.message || 'Failed to load admin overview' });
    }
  });

  app.patch(
    '/api/admin/businesses/:businessId',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      try {
        const businessId = parsePositiveInt(req.params.businessId);
        if (!businessId) return res.status(400).json({ error: 'Invalid business ID' });

        const {
          status,
          complianceVerified,
          telephonyComplianceApproved,
          balancePaise,
          bulkMarketingEnabled,
        } = req.body || {};
        const updates: Parameters<typeof adminUpdateBusiness>[1] = {};
        if (status === 'active' || status === 'suspended') updates.status = status;
        if (typeof complianceVerified === 'boolean') updates.complianceVerified = complianceVerified;
        if (typeof balancePaise === 'number' && balancePaise >= 0) {
          updates.balancePaise = Math.floor(balancePaise);
        }
        if (typeof bulkMarketingEnabled === 'boolean') {
          updates.bulkMarketingEnabled = bulkMarketingEnabled;
        }

        const updated = await adminUpdateBusiness(
          businessId,
          updates,
          typeof telephonyComplianceApproved === 'boolean' ? telephonyComplianceApproved : undefined
        );
        if (!updated) return res.status(404).json({ error: 'Business not found' });

        await logAuditEvent({
          businessId,
          actorUid: req.authUser!.uid,
          actorEmail: req.authUser!.email,
          action: 'ADMIN_BUSINESS_UPDATED',
          resourceType: 'business',
          resourceId: String(businessId),
          details: JSON.stringify({ ...updates, telephonyComplianceApproved }),
        });

        res.json(updated);
      } catch (error: any) {
        res.status(500).json({ error: error.message || 'Failed to update business account' });
      }
    }
  );

  // Vite Dev Middleware or Production Static Bundle
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, host: '0.0.0.0', port: PORT, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VYRO CONNECT AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
