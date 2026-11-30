import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  agents,
  auditLogs,
  businesses,
  calls,
  customers,
  invoices,
  messageDispatches,
  recoveryCampaigns,
  telephonyConfigs,
  users,
  type TranscriptTurn,
} from './schema.ts';

function handleDbError(message: string, error: unknown): never {
  console.error(`${message}:`, error);
  throw new Error(message, { cause: error });
}

export async function upsertUserRecord(uid: string, email: string, displayName: string) {
  try {
    const adminEmail = (process.env.ADMIN_EMAIL || 'by7484040420@gmail.com').toLowerCase();
    const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);

    if (existing.length > 0) {
      const role =
        email.toLowerCase() === adminEmail ? 'admin' : existing[0].role;
      const updated = await db
        .update(users)
        .set({ email, displayName, role })
        .where(eq(users.uid, uid))
        .returning();
      return updated[0];
    }

    const totalUsers = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users);
    const isFirstUser = (totalUsers[0]?.count ?? 0) === 0;
    const role = email.toLowerCase() === adminEmail || isFirstUser ? 'admin' : 'business_owner';

    const inserted = await db
      .insert(users)
      .values({ uid, email, displayName, role })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, displayName },
      })
      .returning();

    return inserted[0];
  } catch (error) {
    handleDbError('Failed to synchronize user profile', error);
  }
}

export async function logAuditEvent(params: {
  businessId?: number | null;
  actorUid: string;
  actorEmail: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  details?: string;
}) {
  try {
    await db.insert(auditLogs).values({
      businessId: params.businessId ?? null,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId ?? '',
      details: params.details ?? '',
    });
  } catch (error) {
    console.error('Audit log insert failed:', error);
  }
}

export async function getUserBusinesses(uid: string, role: string) {
  try {
    if (role === 'admin') {
      return await db.select().from(businesses).orderBy(desc(businesses.createdAt));
    }
    return await db
      .select()
      .from(businesses)
      .where(eq(businesses.ownerUid, uid))
      .orderBy(desc(businesses.createdAt));
  } catch (error) {
    handleDbError('Failed to load businesses', error);
  }
}

export async function verifyBusinessAccess(businessId: number, uid: string, role: string) {
  try {
    const rows = await db
      .select()
      .from(businesses)
      .where(eq(businesses.id, businessId))
      .limit(1);

    const biz = rows[0];
    if (!biz) return null;
    if (role !== 'admin' && biz.ownerUid !== uid) {
      return null;
    }
    return biz;
  } catch (error) {
    handleDbError('Failed to verify business access', error);
  }
}

export async function createBusinessWithDefaults(params: {
  ownerUid: string;
  ownerEmail: string;
  name: string;
  industry: string;
  contactPhone: string;
  contactEmail: string;
  traiDltId?: string;
  seedDemoData?: boolean;
}) {
  try {
    const inserted = await db
      .insert(businesses)
      .values({
        ownerUid: params.ownerUid,
        name: params.name.trim(),
        industry: params.industry.trim() || 'Customer Support',
        contactPhone: params.contactPhone.trim(),
        contactEmail: params.contactEmail.trim() || params.ownerEmail,
        traiDltId: params.traiDltId?.trim() || '',
        complianceVerified: false,
        bulkMarketingEnabled: false,
        recordingConsentRequired: true,
        recordingRetentionDays: 30,
        balancePaise: 50000,
        minutesUsed: 0,
        status: 'active',
      })
      .returning();

    const biz = inserted[0];

    // Seed starter demo AI agents
    const starterAgents = await db
      .insert(agents)
      .values([
        {
          businessId: biz.id,
          name: 'Aarav · Hinglish Support',
          language: 'Hinglish',
          voice: 'Aarav (Warm Male)',
          purpose: 'Customer Support & Order Updates',
          instructions:
            'Greet politely in Hinglish, ask how you can help with their order, appointment, or support query. Answer clearly in 1-2 short sentences. Offer human transfer if requested.',
          disclosureText: `Namaste, main ${biz.name} ki taraf se Vyro Connect AI voice assistant bol raha hoon. Yeh demo call quality ke liye aapki sahmati se record ho sakti hai.`,
          isActive: true,
          isDemo: true,
        },
        {
          businessId: biz.id,
          name: 'Ananya · Hindi Appointment Desk',
          language: 'Hindi',
          voice: 'Ananya (Natural Female)',
          purpose: 'Appointment Confirmation & Reminders',
          instructions:
            'Speak polite, natural Hindi. Confirm the customer appointment slot, ask if they want to reschedule, and thank them warmly.',
          disclosureText: `Namaste, main ${biz.name} ki AI voice assistant Ananya bol rahi hoon. Kripya batayein kya aap apna appointment confirm karna chahenge?`,
          isActive: true,
          isDemo: true,
        },
        {
          businessId: biz.id,
          name: 'Priya · English Billing & Helpdesk',
          language: 'English',
          voice: 'Priya (Calm Female)',
          purpose: 'Billing & Service Onboarding',
          instructions:
            'Speak crisp, helpful business English. Assist with invoice queries, service onboarding, and schedule callbacks with human specialists when needed.',
          disclosureText: `Hello, I am Priya, an automated AI voice assistant calling on behalf of ${biz.name}. Please note this demo call may be transcribed with your consent.`,
          isActive: false,
          isDemo: true,
        },
        {
          businessId: biz.id,
          name: 'Meera · Polite Loan & Card Recovery',
          language: 'Hinglish',
          voice: 'Ananya (Natural Female)',
          purpose: 'Loan EMI & Credit Card Due Recovery',
          instructions:
            'Speak very politely and respectfully ("piyar se") in Hinglish. Mention the exact lender app, account type, and overdue rupees due. Gently explain that delaying payment hurts CIBIL credit score and adds late charges. Encourage payment today via the lender official app and confirm that we are sending the payment link via WhatsApp and SMS.',
          disclosureText: `Namaste, main ${biz.name} ki AI voice assistant Meera bol rahi hoon. Yeh payment reminder call aapki sahmati se record ki ja sakti hai.`,
          isActive: true,
          isDemo: true,
        },
      ])
      .returning();

    const primaryAgentId = starterAgents[0]?.id ?? null;

    await db.insert(telephonyConfigs).values({
      businessId: biz.id,
      provider: 'demo',
      businessPhoneNumber: '+91-80-4000-0100 (DEMO)',
      defaultAgentId: primaryAgentId,
      autoAnswer: true,
      humanTransferNumber: params.contactPhone.trim() || '+91-98765-00000',
      credentialsConfigured: false,
      complianceApproved: false,
    });

    if (params.seedDemoData !== false) {
      const seededCustomers = await db
        .insert(customers)
        .values([
          {
            businessId: biz.id,
            name: 'Rohan Verma',
            phone: '+91-98765-43210',
            accountType: 'Personal Loan',
            lenderName: 'Navi Finserv App',
            dueAmountPaise: 485000,
            dpdDays: 12,
            paymentAppLink: 'https://pay.example-lender.in/navi-emi',
            recoveryStatus: 'pending',
            consentObtained: true,
            dncStatus: false,
            optedOut: false,
            notes: 'Personal loan EMI overdue 12 days',
          },
          {
            businessId: biz.id,
            name: 'Sneha Gupta',
            phone: '+91-98201-11223',
            accountType: 'Credit Card Due',
            lenderName: 'HDFC MyCards App',
            dueAmountPaise: 1240000,
            dpdDays: 8,
            paymentAppLink: 'https://pay.example-lender.in/mycards-due',
            recoveryStatus: 'pending',
            consentObtained: true,
            dncStatus: false,
            optedOut: false,
            notes: 'Credit card minimum due reminder',
          },
          {
            businessId: biz.id,
            name: 'Vikram Singh',
            phone: '+91-99110-22334',
            accountType: 'Loan EMI',
            lenderName: 'Bajaj Finserv App',
            dueAmountPaise: 320000,
            dpdDays: 15,
            paymentAppLink: '',
            recoveryStatus: 'dnc_blocked',
            consentObtained: false,
            dncStatus: true,
            optedOut: false,
            notes: 'TRAI DNC registered — calling blocked',
          },
        ])
        .returning();

      const now = new Date();
      const tenMinsAgo = new Date(now.getTime() - 10 * 60000);
      const oneHourAgo = new Date(now.getTime() - 60 * 60000);

      await db.insert(calls).values([
        {
          businessId: biz.id,
          agentId: starterAgents[0]?.id ?? null,
          agentName: starterAgents[0]?.name ?? 'Aarav · Hinglish Support',
          customerId: seededCustomers[0]?.id ?? null,
          customerName: 'Rohan Verma',
          customerPhone: '+91-98765-43210',
          direction: 'outgoing',
          status: 'completed',
          isDemo: true,
          durationSeconds: 138,
          transcript: [
            {
              speaker: 'ai',
              text: `Namaste Rohan ji, main ${biz.name} ki taraf se Vyro Connect AI assistant bol raha hoon. Aapki order #VC-402 dispatch ho chuki hai.`,
              timestamp: tenMinsAgo.toISOString(),
              language: 'Hinglish',
            },
            {
              speaker: 'customer',
              text: 'Haan ji, delivery kab tak aayegi?',
              timestamp: tenMinsAgo.toISOString(),
              language: 'Hinglish',
            },
            {
              speaker: 'ai',
              text: 'Aapka parcel kal sham 5 baje tak deliver ho jayega. Dhanyavaad!',
              timestamp: tenMinsAgo.toISOString(),
              language: 'Hinglish',
            },
          ],
          summary: 'Order #VC-402 dispatch update shared in Hinglish; customer confirmed delivery window.',
          recordingConsent: true,
          recordingUrl: 'demo-recording://order-vc-402-consented',
          startedAt: tenMinsAgo,
          endedAt: new Date(tenMinsAgo.getTime() + 138000),
        },
        {
          businessId: biz.id,
          agentId: starterAgents[1]?.id ?? null,
          agentName: starterAgents[1]?.name ?? 'Ananya · Hindi Appointment Desk',
          customerId: seededCustomers[1]?.id ?? null,
          customerName: 'Sneha Gupta',
          customerPhone: '+91-98201-11223',
          direction: 'incoming',
          status: 'completed',
          isDemo: true,
          durationSeconds: 94,
          transcript: [
            {
              speaker: 'ai',
              text: `Namaste, main ${biz.name} ki AI assistant Ananya hoon. Kaise madad kar sakti hoon?`,
              timestamp: oneHourAgo.toISOString(),
              language: 'Hindi',
            },
            {
              speaker: 'customer',
              text: 'Mera kal ka appointment 4 PM confirm hai kya?',
              timestamp: oneHourAgo.toISOString(),
              language: 'Hindi',
            },
            {
              speaker: 'ai',
              text: 'Ji haan, aapka kal 4:00 PM ka slot confirmed hai. Dhanyavaad.',
              timestamp: oneHourAgo.toISOString(),
              language: 'Hindi',
            },
          ],
          summary: 'Inbound appointment verification handled in Hindi; 4:00 PM slot confirmed.',
          recordingConsent: true,
          recordingUrl: 'demo-recording://appt-4pm-consented',
          startedAt: oneHourAgo,
          endedAt: new Date(oneHourAgo.getTime() + 94000),
        },
      ]);

      await db
        .update(businesses)
        .set({ minutesUsed: 4, balancePaise: 49000 })
        .where(eq(businesses.id, biz.id));

      await db.insert(invoices).values({
        businessId: biz.id,
        invoiceNumber: `INV-DEMO-${biz.id}01`,
        periodLabel: 'Current Demo Cycle',
        minutesBilled: 4,
        ratePerMinutePaise: 250,
        amountPaise: 1000,
        status: 'demo_statement',
      });
    }

    await logAuditEvent({
      businessId: biz.id,
      actorUid: params.ownerUid,
      actorEmail: params.ownerEmail,
      action: 'BUSINESS_REGISTERED',
      resourceType: 'business',
      resourceId: String(biz.id),
      details: `Registered business "${biz.name}"`,
    });

    return biz;
  } catch (error) {
    handleDbError('Failed to create business workspace', error);
  }
}

export async function updateBusinessCompliance(
  businessId: number,
  updates: {
    name?: string;
    industry?: string;
    contactPhone?: string;
    traiDltId?: string;
    bulkMarketingEnabled?: boolean;
    recordingConsentRequired?: boolean;
    recordingRetentionDays?: number;
  }
) {
  try {
    const updated = await db
      .update(businesses)
      .set(updates)
      .where(eq(businesses.id, businessId))
      .returning();
    return updated[0];
  } catch (error) {
    handleDbError('Failed to update business settings', error);
  }
}

export async function getDashboardSummary(businessId: number) {
  try {
    const [allCalls, activeAgents, bizRows] = await Promise.all([
      db
        .select()
        .from(calls)
        .where(eq(calls.businessId, businessId))
        .orderBy(desc(calls.createdAt)),
      db
        .select()
        .from(agents)
        .where(and(eq(agents.businessId, businessId), eq(agents.isActive, true))),
      db.select().from(businesses).where(eq(businesses.id, businessId)).limit(1),
    ]);

    const totalCalls = allCalls.length;
    const successfulCalls = allCalls.filter(
      (c) => c.status === 'completed' || c.status === 'transferred'
    ).length;
    const missedCalls = allCalls.filter(
      (c) => c.status === 'missed' || c.status === 'dnc_blocked' || c.status === 'opted_out'
    ).length;
    const totalDurationSeconds = allCalls.reduce((acc, c) => acc + (c.durationSeconds || 0), 0);
    const incomingCalls = allCalls.filter((c) => c.direction === 'incoming').length;
    const outgoingCalls = allCalls.filter((c) => c.direction === 'outgoing').length;

    return {
      metrics: {
        totalCalls,
        successfulCalls,
        missedCalls,
        totalDurationSeconds,
        activeAgents: activeAgents.length,
        incomingCalls,
        outgoingCalls,
        minutesUsed: bizRows[0]?.minutesUsed ?? 0,
        balancePaise: bizRows[0]?.balancePaise ?? 0,
      },
      recentCalls: allCalls.slice(0, 8),
    };
  } catch (error) {
    handleDbError('Failed to load dashboard metrics', error);
  }
}

export async function listAgents(businessId: number) {
  try {
    return await db
      .select()
      .from(agents)
      .where(eq(agents.businessId, businessId))
      .orderBy(desc(agents.createdAt));
  } catch (error) {
    handleDbError('Failed to list AI voice agents', error);
  }
}

export async function getAgentById(businessId: number, agentId: number) {
  try {
    const rows = await db
      .select()
      .from(agents)
      .where(and(eq(agents.id, agentId), eq(agents.businessId, businessId)))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    handleDbError('Failed to fetch AI voice agent', error);
  }
}

export async function createAgent(params: {
  businessId: number;
  name: string;
  language: string;
  voice: string;
  purpose: string;
  instructions: string;
  disclosureText: string;
  isActive: boolean;
}) {
  try {
    const inserted = await db
      .insert(agents)
      .values({
        businessId: params.businessId,
        name: params.name,
        language: params.language,
        voice: params.voice,
        purpose: params.purpose,
        instructions: params.instructions,
        disclosureText: params.disclosureText,
        isActive: params.isActive,
        isDemo: true,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    handleDbError('Failed to create AI voice agent', error);
  }
}

export async function updateAgent(
  businessId: number,
  agentId: number,
  updates: Partial<{
    name: string;
    language: string;
    voice: string;
    purpose: string;
    instructions: string;
    disclosureText: string;
    isActive: boolean;
  }>
) {
  try {
    const updated = await db
      .update(agents)
      .set(updates)
      .where(and(eq(agents.id, agentId), eq(agents.businessId, businessId)))
      .returning();
    return updated[0] ?? null;
  } catch (error) {
    handleDbError('Failed to update AI voice agent', error);
  }
}

export async function deleteAgent(businessId: number, agentId: number) {
  try {
    const deleted = await db
      .delete(agents)
      .where(and(eq(agents.id, agentId), eq(agents.businessId, businessId)))
      .returning();
    return deleted[0] ?? null;
  } catch (error) {
    handleDbError('Failed to delete AI voice agent', error);
  }
}

export async function listCustomers(businessId: number) {
  try {
    return await db
      .select()
      .from(customers)
      .where(eq(customers.businessId, businessId))
      .orderBy(desc(customers.createdAt));
  } catch (error) {
    handleDbError('Failed to load customers', error);
  }
}

export async function getCustomerById(businessId: number, customerId: number) {
  try {
    const rows = await db
      .select()
      .from(customers)
      .where(and(eq(customers.id, customerId), eq(customers.businessId, businessId)))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    handleDbError('Failed to load customer', error);
  }
}

export async function upsertCustomer(params: {
  businessId: number;
  name: string;
  phone: string;
  accountType?: string;
  lenderName?: string;
  dueAmountPaise?: number;
  dpdDays?: number;
  paymentAppLink?: string;
  recoveryStatus?: string;
  promiseDate?: string;
  consentObtained: boolean;
  dncStatus: boolean;
  optedOut?: boolean;
  notes?: string;
}) {
  try {
    const existing = await db
      .select()
      .from(customers)
      .where(and(eq(customers.businessId, params.businessId), eq(customers.phone, params.phone)))
      .limit(1);

    if (existing.length > 0) {
      const cur = existing[0];
      const updated = await db
        .update(customers)
        .set({
          name: params.name || cur.name,
          accountType: params.accountType ?? cur.accountType,
          lenderName: params.lenderName ?? cur.lenderName,
          dueAmountPaise: params.dueAmountPaise ?? cur.dueAmountPaise,
          dpdDays: params.dpdDays ?? cur.dpdDays,
          paymentAppLink: params.paymentAppLink ?? cur.paymentAppLink,
          recoveryStatus: params.recoveryStatus ?? cur.recoveryStatus,
          promiseDate: params.promiseDate ?? cur.promiseDate,
          consentObtained: params.consentObtained,
          dncStatus: params.dncStatus,
          optedOut: params.optedOut ?? cur.optedOut,
          notes: params.notes ?? cur.notes,
        })
        .where(eq(customers.id, cur.id))
        .returning();
      return updated[0];
    }

    const inserted = await db
      .insert(customers)
      .values({
        businessId: params.businessId,
        name: params.name,
        phone: params.phone,
        accountType: params.accountType ?? 'Loan EMI',
        lenderName: params.lenderName ?? '',
        dueAmountPaise: params.dueAmountPaise ?? 0,
        dpdDays: params.dpdDays ?? 0,
        paymentAppLink: params.paymentAppLink ?? '',
        recoveryStatus: params.recoveryStatus ?? (params.dncStatus ? 'dnc_blocked' : 'pending'),
        promiseDate: params.promiseDate ?? '',
        consentObtained: params.consentObtained,
        dncStatus: params.dncStatus,
        optedOut: params.optedOut ?? false,
        notes: params.notes ?? '',
      })
      .returning();
    return inserted[0];
  } catch (error) {
    handleDbError('Failed to save customer contact', error);
  }
}

export async function updateCustomerCompliance(
  businessId: number,
  customerId: number,
  updates: Partial<{
    consentObtained: boolean;
    dncStatus: boolean;
    optedOut: boolean;
    recoveryStatus: string;
    promiseDate: string;
    dueAmountPaise: number;
    dpdDays: number;
    lenderName: string;
    accountType: string;
    paymentAppLink: string;
  }>
) {
  try {
    const updated = await db
      .update(customers)
      .set(updates)
      .where(and(eq(customers.id, customerId), eq(customers.businessId, businessId)))
      .returning();
    return updated[0] ?? null;
  } catch (error) {
    handleDbError('Failed to update customer compliance flags', error);
  }
}

export async function ensureRecoveryAgentForBusiness(businessId: number, businessName: string) {
  try {
    const existing = await listAgents(businessId);
    const found = existing.find((a) =>
      a.purpose.toLowerCase().includes('recovery') || a.name.toLowerCase().includes('recovery')
    );
    if (found) return found;

    return await createAgent({
      businessId,
      name: 'Meera · Polite Loan & Card Recovery',
      language: 'Hinglish',
      voice: 'Ananya (Natural Female)',
      purpose: 'Loan EMI & Credit Card Due Recovery',
      instructions:
        'Speak very politely and respectfully ("piyar se") in Hinglish. Mention the exact lender app, account type, and overdue rupees due. Gently explain that delaying payment hurts CIBIL credit score and adds late charges. Encourage payment today via the lender official app and confirm that we are sending the payment link via WhatsApp and SMS.',
      disclosureText: `Namaste, main ${businessName} ki AI voice assistant Meera bol rahi hoon. Yeh payment reminder call aapki sahmati se record ki ja sakti hai.`,
      isActive: true,
    });
  } catch (error) {
    handleDbError('Failed to ensure recovery AI agent', error);
  }
}

export async function listRecoveryCampaigns(businessId: number) {
  try {
    return await db
      .select()
      .from(recoveryCampaigns)
      .where(eq(recoveryCampaigns.businessId, businessId))
      .orderBy(desc(recoveryCampaigns.createdAt));
  } catch (error) {
    handleDbError('Failed to list recovery campaigns', error);
  }
}

export async function createRecoveryCampaign(params: {
  businessId: number;
  name: string;
  agentId: number | null;
  dailyLimit: number;
  callMode: string;
  autoSendLinks: boolean;
}) {
  try {
    const inserted = await db
      .insert(recoveryCampaigns)
      .values({
        businessId: params.businessId,
        name: params.name,
        agentId: params.agentId,
        dailyLimit: Math.min(200, Math.max(1, params.dailyLimit)),
        callMode: params.callMode === 'live' ? 'live' : 'demo',
        autoSendLinks: params.autoSendLinks,
        status: 'active',
      })
      .returning();
    return inserted[0];
  } catch (error) {
    handleDbError('Failed to create recovery campaign', error);
  }
}

export async function getRecoveryCampaignById(businessId: number, campaignId: number) {
  try {
    const rows = await db
      .select()
      .from(recoveryCampaigns)
      .where(
        and(eq(recoveryCampaigns.id, campaignId), eq(recoveryCampaigns.businessId, businessId))
      )
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    handleDbError('Failed to load recovery campaign', error);
  }
}

export async function incrementCampaignCounters(
  businessId: number,
  campaignId: number,
  deltas: { callsCompleted?: number; agreedCount?: number; linksSentCount?: number; status?: string }
) {
  try {
    const updated = await db
      .update(recoveryCampaigns)
      .set({
        callsCompleted: sql`${recoveryCampaigns.callsCompleted} + ${deltas.callsCompleted ?? 0}`,
        agreedCount: sql`${recoveryCampaigns.agreedCount} + ${deltas.agreedCount ?? 0}`,
        linksSentCount: sql`${recoveryCampaigns.linksSentCount} + ${deltas.linksSentCount ?? 0}`,
        ...(deltas.status ? { status: deltas.status } : {}),
      })
      .where(
        and(eq(recoveryCampaigns.id, campaignId), eq(recoveryCampaigns.businessId, businessId))
      )
      .returning();
    return updated[0] ?? null;
  } catch (error) {
    handleDbError('Failed to update campaign stats', error);
  }
}

export async function updateRecoveryCampaignStatus(
  businessId: number,
  campaignId: number,
  updates: { status?: string; callMode?: string }
) {
  try {
    const updated = await db
      .update(recoveryCampaigns)
      .set(updates)
      .where(
        and(eq(recoveryCampaigns.id, campaignId), eq(recoveryCampaigns.businessId, businessId))
      )
      .returning();
    return updated[0] ?? null;
  } catch (error) {
    handleDbError('Failed to update campaign status', error);
  }
}

export async function listMessageDispatches(businessId: number) {
  try {
    return await db
      .select()
      .from(messageDispatches)
      .where(eq(messageDispatches.businessId, businessId))
      .orderBy(desc(messageDispatches.createdAt))
      .limit(100);
  } catch (error) {
    handleDbError('Failed to load WhatsApp and SMS dispatches', error);
  }
}

export async function createMessageDispatch(params: {
  businessId: number;
  customerId?: number | null;
  callId?: number | null;
  channel: 'whatsapp' | 'sms';
  recipientName: string;
  recipientPhone: string;
  messageBody: string;
  paymentLink: string;
  provider: string;
  providerMessageSid?: string;
  status: string;
}) {
  try {
    const inserted = await db
      .insert(messageDispatches)
      .values({
        businessId: params.businessId,
        customerId: params.customerId ?? null,
        callId: params.callId ?? null,
        channel: params.channel,
        recipientName: params.recipientName,
        recipientPhone: params.recipientPhone,
        messageBody: params.messageBody,
        paymentLink: params.paymentLink,
        provider: params.provider,
        providerMessageSid: params.providerMessageSid ?? '',
        status: params.status,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    handleDbError('Failed to log message dispatch', error);
  }
}

export async function listCalls(businessId: number) {
  try {
    return await db
      .select()
      .from(calls)
      .where(eq(calls.businessId, businessId))
      .orderBy(desc(calls.createdAt));
  } catch (error) {
    handleDbError('Failed to load call history', error);
  }
}

export async function getCallById(businessId: number, callId: number) {
  try {
    const rows = await db
      .select()
      .from(calls)
      .where(and(eq(calls.id, callId), eq(calls.businessId, businessId)))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    handleDbError('Failed to fetch call record', error);
  }
}

export async function createCallRecord(params: {
  businessId: number;
  agentId: number | null;
  agentName: string;
  customerId?: number | null;
  customerName: string;
  customerPhone: string;
  direction: 'incoming' | 'outgoing';
  status: string;
  isDemo: boolean;
  provider?: string;
  providerCallSid?: string;
  failureReason?: string;
  recordingConsent: boolean;
  scheduledAt?: Date | null;
  transcript?: TranscriptTurn[];
  summary?: string;
}) {
  try {
    const inserted = await db
      .insert(calls)
      .values({
        businessId: params.businessId,
        agentId: params.agentId,
        agentName: params.agentName,
        customerId: params.customerId ?? null,
        customerName: params.customerName,
        customerPhone: params.customerPhone,
        direction: params.direction,
        status: params.status,
        isDemo: params.isDemo,
        provider: params.provider ?? (params.isDemo ? 'demo' : 'twilio'),
        providerCallSid: params.providerCallSid ?? '',
        failureReason: params.failureReason ?? '',
        recordingConsent: params.recordingConsent,
        scheduledAt: params.scheduledAt ?? null,
        transcript: params.transcript ?? [],
        summary: params.summary ?? '',
        startedAt: params.status === 'in_progress' ? new Date() : null,
      })
      .returning();
    return inserted[0];
  } catch (error) {
    handleDbError('Failed to create call record', error);
  }
}

export async function updateCallRecord(
  businessId: number,
  callId: number,
  updates: Partial<{
    status: string;
    provider: string;
    providerCallSid: string;
    failureReason: string;
    durationSeconds: number;
    transcript: TranscriptTurn[];
    summary: string;
    recordingConsent: boolean;
    recordingUrl: string;
    retryCount: number;
    transferredToHuman: boolean;
    startedAt: Date;
    endedAt: Date;
  }>
) {
  try {
    const updated = await db
      .update(calls)
      .set(updates)
      .where(and(eq(calls.id, callId), eq(calls.businessId, businessId)))
      .returning();
    return updated[0] ?? null;
  } catch (error) {
    handleDbError('Failed to update call record', error);
  }
}

export async function getCallByIdWebhook(callId: number) {
  try {
    const rows = await db.select().from(calls).where(eq(calls.id, callId)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    handleDbError('Failed to fetch call for webhook', error);
  }
}

export async function getCallByProviderSid(providerCallSid: string) {
  try {
    const rows = await db
      .select()
      .from(calls)
      .where(eq(calls.providerCallSid, providerCallSid))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    handleDbError('Failed to fetch call by provider SID', error);
  }
}

export async function getBusinessById(businessId: number) {
  try {
    const rows = await db
      .select()
      .from(businesses)
      .where(eq(businesses.id, businessId))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    handleDbError('Failed to fetch business record', error);
  }
}

export async function findTelephonyConfigByInboundNumber(phone: string) {
  try {
    const normalized = phone.replace(/[^\d+]/g, '');
    const all = await db.select().from(telephonyConfigs);
    return (
      all.find((c) => c.businessPhoneNumber.replace(/[^\d+]/g, '') === normalized) ??
      all.find((c) => c.provider !== 'demo') ??
      null
    );
  } catch (error) {
    handleDbError('Failed to lookup inbound telephony routing', error);
  }
}

export async function recordBillingUsageForCall(
  businessId: number,
  minutes: number,
  chargePaise: number
) {
  try {
    const updated = await db
      .update(businesses)
      .set({
        minutesUsed: sql`${businesses.minutesUsed} + ${minutes}`,
        balancePaise: sql`GREATEST(${businesses.balancePaise} - ${chargePaise}, 0)`,
      })
      .where(eq(businesses.id, businessId))
      .returning();
    return updated[0];
  } catch (error) {
    handleDbError('Failed to record usage billing', error);
  }
}

export async function getTelephonyConfig(businessId: number) {
  try {
    const rows = await db
      .select()
      .from(telephonyConfigs)
      .where(eq(telephonyConfigs.businessId, businessId))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    handleDbError('Failed to load telephony configuration', error);
  }
}

export async function upsertTelephonyConfig(
  businessId: number,
  updates: {
    provider: string;
    businessPhoneNumber: string;
    defaultAgentId: number | null;
    autoAnswer: boolean;
    humanTransferNumber: string;
    credentialsConfigured?: boolean;
    complianceApproved?: boolean;
  }
) {
  try {
    const existing = await getTelephonyConfig(businessId);
    const resolvedCompliance =
      typeof updates.complianceApproved === 'boolean'
        ? updates.complianceApproved
        : existing?.complianceApproved ?? false;
    const resolvedCreds =
      typeof updates.credentialsConfigured === 'boolean'
        ? updates.credentialsConfigured
        : existing?.credentialsConfigured ?? false;

    const inserted = await db
      .insert(telephonyConfigs)
      .values({
        businessId,
        provider: updates.provider,
        businessPhoneNumber: updates.businessPhoneNumber,
        defaultAgentId: updates.defaultAgentId,
        autoAnswer: updates.autoAnswer,
        humanTransferNumber: updates.humanTransferNumber,
        credentialsConfigured: resolvedCreds,
        complianceApproved: resolvedCompliance,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: telephonyConfigs.businessId,
        set: {
          provider: updates.provider,
          businessPhoneNumber: updates.businessPhoneNumber,
          defaultAgentId: updates.defaultAgentId,
          autoAnswer: updates.autoAnswer,
          humanTransferNumber: updates.humanTransferNumber,
          credentialsConfigured: resolvedCreds,
          complianceApproved: resolvedCompliance,
          updatedAt: new Date(),
        },
      })
      .returning();
    return inserted[0];
  } catch (error) {
    handleDbError('Failed to save telephony configuration', error);
  }
}

export async function listInvoices(businessId: number) {
  try {
    return await db
      .select()
      .from(invoices)
      .where(eq(invoices.businessId, businessId))
      .orderBy(desc(invoices.createdAt));
  } catch (error) {
    handleDbError('Failed to load invoice history', error);
  }
}

export async function createDemoInvoice(params: {
  businessId: number;
  minutesBilled: number;
  ratePerMinutePaise: number;
}) {
  try {
    const amountPaise = params.minutesBilled * params.ratePerMinutePaise;
    const invNum = `INV-DEMO-${Date.now().toString().slice(-6)}`;
    const inserted = await db
      .insert(invoices)
      .values({
        businessId: params.businessId,
        invoiceNumber: invNum,
        periodLabel: new Date().toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }),
        minutesBilled: params.minutesBilled,
        ratePerMinutePaise: params.ratePerMinutePaise,
        amountPaise,
        status: 'demo_statement',
      })
      .returning();
    return inserted[0];
  } catch (error) {
    handleDbError('Failed to generate invoice statement', error);
  }
}

export async function listAuditLogs(businessId: number) {
  try {
    return await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.businessId, businessId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);
  } catch (error) {
    handleDbError('Failed to fetch audit logs', error);
  }
}

// Admin queries
export async function getAdminOverview() {
  try {
    const [allUsers, allBusinesses, allCalls, recentAudits] = await Promise.all([
      db.select().from(users).orderBy(desc(users.createdAt)),
      db.select().from(businesses).orderBy(desc(businesses.createdAt)),
      db.select().from(calls).orderBy(desc(calls.createdAt)).limit(50),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(50),
    ]);

    return {
      totalUsers: allUsers.length,
      totalBusinesses: allBusinesses.length,
      totalMinutes: allBusinesses.reduce((acc, b) => acc + (b.minutesUsed || 0), 0),
      totalCallsSampled: allCalls.length,
      businesses: allBusinesses,
      users: allUsers,
      auditLogs: recentAudits,
    };
  } catch (error) {
    handleDbError('Failed to fetch admin overview', error);
  }
}

export async function adminUpdateBusiness(
  businessId: number,
  updates: Partial<{
    status: string;
    complianceVerified: boolean;
    balancePaise: number;
    bulkMarketingEnabled: boolean;
  }>,
  telephonyComplianceApproved?: boolean
) {
  try {
    const updated = await db
      .update(businesses)
      .set(updates)
      .where(eq(businesses.id, businessId))
      .returning();

    if (typeof telephonyComplianceApproved === 'boolean') {
      await db
        .update(telephonyConfigs)
        .set({ complianceApproved: telephonyComplianceApproved, updatedAt: new Date() })
        .where(eq(telephonyConfigs.businessId, businessId));
    } else if (typeof updates.complianceVerified === 'boolean') {
      await db
        .update(telephonyConfigs)
        .set({ complianceApproved: updates.complianceVerified, updatedAt: new Date() })
        .where(eq(telephonyConfigs.businessId, businessId));
    }

    return updated[0] ?? null;
  } catch (error) {
    handleDbError('Failed to update business account', error);
  }
}
