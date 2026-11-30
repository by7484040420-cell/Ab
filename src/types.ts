export type NavTab =
  | 'dashboard'
  | 'recovery'
  | 'agents'
  | 'outgoing'
  | 'incoming'
  | 'live'
  | 'history'
  | 'billing'
  | 'compliance'
  | 'admin';

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'business_owner';
}

export interface Business {
  id: number;
  ownerUid: string;
  name: string;
  industry: string;
  contactPhone: string;
  contactEmail: string;
  traiDltId: string;
  complianceVerified: boolean;
  bulkMarketingEnabled: boolean;
  recordingConsentRequired: boolean;
  recordingRetentionDays: number;
  balancePaise: number;
  minutesUsed: number;
  status: 'active' | 'suspended';
  createdAt: string;
}

export interface Agent {
  id: number;
  businessId: number;
  name: string;
  language: 'Hindi' | 'English' | 'Hinglish';
  voice: string;
  purpose: string;
  instructions: string;
  disclosureText: string;
  isActive: boolean;
  isDemo: boolean;
  createdAt: string;
}

export interface Customer {
  id: number;
  businessId: number;
  name: string;
  phone: string;
  accountType: string;
  lenderName: string;
  dueAmountPaise: number;
  dpdDays: number;
  paymentAppLink: string;
  recoveryStatus: string;
  promiseDate: string;
  consentObtained: boolean;
  dncStatus: boolean;
  optedOut: boolean;
  notes: string;
  createdAt: string;
}

export interface RecoveryCampaign {
  id: number;
  businessId: number;
  name: string;
  agentId: number | null;
  dailyLimit: number;
  callsCompleted: number;
  agreedCount: number;
  linksSentCount: number;
  callMode: 'demo' | 'live';
  autoSendLinks: boolean;
  status: 'active' | 'paused' | 'completed';
  createdAt: string;
}

export interface MessageDispatch {
  id: number;
  businessId: number;
  customerId: number | null;
  callId: number | null;
  channel: 'whatsapp' | 'sms';
  recipientName: string;
  recipientPhone: string;
  messageBody: string;
  paymentLink: string;
  provider: string;
  providerMessageSid: string;
  status: 'sent' | 'ready_free_launch' | 'failed';
  createdAt: string;
}

export interface TranscriptTurn {
  speaker: 'ai' | 'customer' | 'system';
  text: string;
  timestamp: string;
  language?: string;
}

export interface CallRecord {
  id: number;
  businessId: number;
  agentId: number | null;
  agentName: string;
  customerId: number | null;
  customerName: string;
  customerPhone: string;
  direction: 'outgoing' | 'incoming';
  status:
    | 'scheduled'
    | 'in_progress'
    | 'completed'
    | 'missed'
    | 'transferred'
    | 'opted_out'
    | 'dnc_blocked';
  isDemo: boolean;
  provider?: 'demo' | 'exotel' | 'twilio' | 'sip';
  providerCallSid?: string;
  failureReason?: string;
  durationSeconds: number;
  transcript: TranscriptTurn[];
  summary: string;
  recordingConsent: boolean;
  recordingUrl: string;
  scheduledAt: string | null;
  retryCount: number;
  maxRetries: number;
  transferredToHuman: boolean;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
}

export interface TelephonyProviderCapability {
  id: 'demo' | 'exotel' | 'twilio' | 'sip';
  name: string;
  regionSupport: string;
  credentialsConfigured: boolean;
  requiredEnvVars: string[];
  missingEnvVars: string[];
  realCallingEnabled: boolean;
  notes: string;
}

export interface TelephonyConfig {
  id: number;
  businessId: number;
  provider: 'demo' | 'exotel' | 'twilio' | 'sip';
  businessPhoneNumber: string;
  defaultAgentId: number | null;
  autoAnswer: boolean;
  humanTransferNumber: string;
  credentialsConfigured: boolean;
  complianceApproved: boolean;
  updatedAt: string;
}

export interface InvoiceRecord {
  id: number;
  businessId: number;
  invoiceNumber: string;
  periodLabel: string;
  minutesBilled: number;
  ratePerMinutePaise: number;
  amountPaise: number;
  status: string;
  createdAt: string;
}

export interface AuditLogRecord {
  id: number;
  businessId: number | null;
  actorUid: string;
  actorEmail: string;
  action: string;
  resourceType: string;
  resourceId: string;
  details: string;
  createdAt: string;
}

export interface DashboardData {
  business: Business;
  metrics: {
    totalCalls: number;
    successfulCalls: number;
    missedCalls: number;
    totalDurationSeconds: number;
    activeAgents: number;
    incomingCalls: number;
    outgoingCalls: number;
    minutesUsed: number;
    balancePaise: number;
  };
  recentCalls: CallRecord[];
}

export interface IntegrationsMeta {
  ai: {
    provider: string;
    displayName: string;
    configured: boolean;
  };
  telephonyProviders: TelephonyProviderCapability[];
  paymentGateway: {
    provider: string;
    configured: boolean;
    liveCollectionEnabled: boolean;
    requiredEnvVars: string[];
    missingEnvVars: string[];
    notice: string;
  };
}
