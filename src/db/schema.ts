import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export interface TranscriptTurn {
  speaker: 'ai' | 'customer' | 'system';
  text: string;
  timestamp: string;
  language?: string;
}

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default(''),
  role: text('role').notNull().default('business_owner'), // 'admin' | 'business_owner'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const businesses = pgTable('businesses', {
  id: serial('id').primaryKey(),
  ownerUid: text('owner_uid')
    .references(() => users.uid)
    .notNull(),
  name: text('name').notNull(),
  industry: text('industry').notNull().default('Customer Support'),
  contactPhone: text('contact_phone').notNull().default(''),
  contactEmail: text('contact_email').notNull().default(''),
  traiDltId: text('trai_dlt_id').notNull().default(''),
  complianceVerified: boolean('compliance_verified').notNull().default(false),
  bulkMarketingEnabled: boolean('bulk_marketing_enabled').notNull().default(false),
  recordingConsentRequired: boolean('recording_consent_required').notNull().default(true),
  recordingRetentionDays: integer('recording_retention_days').notNull().default(30),
  balancePaise: integer('balance_paise').notNull().default(50000), // ₹500.00 demo credit
  minutesUsed: integer('minutes_used').notNull().default(0),
  status: text('status').notNull().default('active'), // 'active' | 'suspended'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const agents = pgTable('agents', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  language: text('language').notNull().default('Hinglish'), // 'Hindi' | 'English' | 'Hinglish'
  voice: text('voice').notNull().default('Ananya (Natural Female)'),
  purpose: text('purpose').notNull().default('Customer Support'),
  instructions: text('instructions').notNull(),
  disclosureText: text('disclosure_text')
    .notNull()
    .default('Namaste, main Vyro Connect ki ek AI voice assistant hoon. Yeh call quality aur training ke liye aapki sahmati se record ki ja sakti hai.'),
  isActive: boolean('is_active').notNull().default(true),
  isDemo: boolean('is_demo').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const customers = pgTable('customers', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  accountType: text('account_type').notNull().default('Loan EMI'), // 'Loan EMI' | 'Credit Card Due' | 'Personal Loan' | 'Two-Wheeler Loan' | 'Business Loan'
  lenderName: text('lender_name').notNull().default(''),
  dueAmountPaise: integer('due_amount_paise').notNull().default(0),
  dpdDays: integer('dpd_days').notNull().default(0),
  paymentAppLink: text('payment_app_link').notNull().default(''),
  recoveryStatus: text('recovery_status').notNull().default('pending'), // 'pending' | 'called' | 'agreed_to_pay' | 'promise_to_pay' | 'paid' | 'opted_out' | 'dnc_blocked'
  promiseDate: text('promise_date').notNull().default(''),
  consentObtained: boolean('consent_obtained').notNull().default(false),
  dncStatus: boolean('dnc_status').notNull().default(false),
  optedOut: boolean('opted_out').notNull().default(false),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const calls = pgTable('calls', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  agentId: integer('agent_id').references(() => agents.id, { onDelete: 'set null' }),
  agentName: text('agent_name').notNull().default('AI Agent'),
  customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
  customerName: text('customer_name').notNull().default('Customer'),
  customerPhone: text('customer_phone').notNull(),
  direction: text('direction').notNull().default('outgoing'), // 'outgoing' | 'incoming'
  status: text('status').notNull().default('scheduled'), // 'scheduled' | 'in_progress' | 'completed' | 'missed' | 'transferred' | 'opted_out' | 'dnc_blocked'
  isDemo: boolean('is_demo').notNull().default(true),
  provider: text('provider').notNull().default('demo'), // 'demo' | 'exotel' | 'twilio' | 'sip'
  providerCallSid: text('provider_call_sid').notNull().default(''),
  failureReason: text('failure_reason').notNull().default(''),
  durationSeconds: integer('duration_seconds').notNull().default(0),
  transcript: jsonb('transcript').$type<TranscriptTurn[]>().notNull().default([]),
  summary: text('summary').notNull().default(''),
  recordingConsent: boolean('recording_consent').notNull().default(false),
  recordingUrl: text('recording_url').notNull().default(''),
  scheduledAt: timestamp('scheduled_at'),
  retryCount: integer('retry_count').notNull().default(0),
  maxRetries: integer('max_retries').notNull().default(2),
  transferredToHuman: boolean('transferred_to_human').notNull().default(false),
  startedAt: timestamp('started_at'),
  endedAt: timestamp('ended_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const recoveryCampaigns = pgTable('recovery_campaigns', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  agentId: integer('agent_id').references(() => agents.id, { onDelete: 'set null' }),
  dailyLimit: integer('daily_limit').notNull().default(200),
  callsCompleted: integer('calls_completed').notNull().default(0),
  agreedCount: integer('agreed_count').notNull().default(0),
  linksSentCount: integer('links_sent_count').notNull().default(0),
  callMode: text('call_mode').notNull().default('demo'), // 'demo' | 'live'
  autoSendLinks: boolean('auto_send_links').notNull().default(true),
  status: text('status').notNull().default('active'), // 'active' | 'paused' | 'completed'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const messageDispatches = pgTable('message_dispatches', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
  callId: integer('call_id').references(() => calls.id, { onDelete: 'set null' }),
  channel: text('channel').notNull(), // 'whatsapp' | 'sms'
  recipientName: text('recipient_name').notNull().default('Customer'),
  recipientPhone: text('recipient_phone').notNull(),
  messageBody: text('message_body').notNull(),
  paymentLink: text('payment_link').notNull().default(''),
  provider: text('provider').notNull().default('free_link'), // 'free_link' | 'twilio_whatsapp' | 'twilio_sms'
  providerMessageSid: text('provider_message_sid').notNull().default(''),
  status: text('status').notNull().default('ready_free_launch'), // 'sent' | 'ready_free_launch' | 'failed'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const telephonyConfigs = pgTable('telephony_configs', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  provider: text('provider').notNull().default('demo'), // 'demo' | 'exotel' | 'twilio' | 'sip'
  businessPhoneNumber: text('business_phone_number').notNull().default('+91-80-4000-0100 (DEMO)'),
  defaultAgentId: integer('default_agent_id').references(() => agents.id, { onDelete: 'set null' }),
  autoAnswer: boolean('auto_answer').notNull().default(true),
  humanTransferNumber: text('human_transfer_number').notNull().default('+91-98765-00000'),
  credentialsConfigured: boolean('credentials_configured').notNull().default(false),
  complianceApproved: boolean('compliance_approved').notNull().default(false),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const invoices = pgTable('invoices', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  invoiceNumber: text('invoice_number').notNull(),
  periodLabel: text('period_label').notNull(),
  minutesBilled: integer('minutes_billed').notNull().default(0),
  ratePerMinutePaise: integer('rate_per_minute_paise').notNull().default(250), // ₹2.50/min
  amountPaise: integer('amount_paise').notNull().default(0),
  status: text('status').notNull().default('demo_statement'), // 'demo_statement' | 'pending_gateway' | 'paid'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id').references(() => businesses.id, { onDelete: 'cascade' }),
  actorUid: text('actor_uid').notNull(),
  actorEmail: text('actor_email').notNull(),
  action: text('action').notNull(),
  resourceType: text('resource_type').notNull(),
  resourceId: text('resource_id').notNull().default(''),
  details: text('details').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  businesses: many(businesses),
}));

export const businessesRelations = relations(businesses, ({ one, many }) => ({
  owner: one(users, {
    fields: [businesses.ownerUid],
    references: [users.uid],
  }),
  agents: many(agents),
  customers: many(customers),
  calls: many(calls),
  recoveryCampaigns: many(recoveryCampaigns),
  messageDispatches: many(messageDispatches),
  telephonyConfig: one(telephonyConfigs),
  invoices: many(invoices),
  auditLogs: many(auditLogs),
}));

export const agentsRelations = relations(agents, ({ one, many }) => ({
  business: one(businesses, {
    fields: [agents.businessId],
    references: [businesses.id],
  }),
  calls: many(calls),
}));

export const customersRelations = relations(customers, ({ one, many }) => ({
  business: one(businesses, {
    fields: [customers.businessId],
    references: [businesses.id],
  }),
  calls: many(calls),
  messageDispatches: many(messageDispatches),
}));

export const callsRelations = relations(calls, ({ one }) => ({
  business: one(businesses, {
    fields: [calls.businessId],
    references: [businesses.id],
  }),
  agent: one(agents, {
    fields: [calls.agentId],
    references: [agents.id],
  }),
  customer: one(customers, {
    fields: [calls.customerId],
    references: [customers.id],
  }),
}));

export const recoveryCampaignsRelations = relations(recoveryCampaigns, ({ one }) => ({
  business: one(businesses, {
    fields: [recoveryCampaigns.businessId],
    references: [businesses.id],
  }),
}));

export const messageDispatchesRelations = relations(messageDispatches, ({ one }) => ({
  business: one(businesses, {
    fields: [messageDispatches.businessId],
    references: [businesses.id],
  }),
  customer: one(customers, {
    fields: [messageDispatches.customerId],
    references: [customers.id],
  }),
}));

export const telephonyConfigsRelations = relations(telephonyConfigs, ({ one }) => ({
  business: one(businesses, {
    fields: [telephonyConfigs.businessId],
    references: [businesses.id],
  }),
}));

export const invoicesRelations = relations(invoices, ({ one }) => ({
  business: one(businesses, {
    fields: [invoices.businessId],
    references: [businesses.id],
  }),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  business: one(businesses, {
    fields: [auditLogs.businessId],
    references: [businesses.id],
  }),
}));
