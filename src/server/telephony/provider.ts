import crypto from 'crypto';

export type TelephonyProviderKey = 'demo' | 'exotel' | 'twilio' | 'sip';

export interface TelephonyProviderCapabilities {
  id: TelephonyProviderKey;
  name: string;
  regionSupport: string;
  credentialsConfigured: boolean;
  requiredEnvVars: string[];
  missingEnvVars: string[];
  realCallingEnabled: boolean;
  notes: string;
}

export interface OutgoingComplianceInput {
  requestedMode?: 'demo' | 'live';
  consentObtained: boolean;
  dncStatus: boolean;
  optedOut: boolean;
  isMarketingCall: boolean;
  businessBulkMarketingEnabled: boolean;
  businessComplianceVerified: boolean;
  telephonyCredentialsConfigured: boolean;
  telephonyComplianceApproved: boolean;
}

export interface OutgoingComplianceResult {
  allowed: boolean;
  blockReason?: string;
  blockStatus?: 'dnc_blocked' | 'opted_out';
  executionMode: 'DEMO' | 'LIVE';
  notice: string;
}

export interface OutboundCallDispatchInput {
  callId: number;
  toPhone: string;
  fromPhone?: string;
  recordingConsent: boolean;
  publicBaseUrl: string;
}

export interface OutboundCallDispatchResult {
  providerCallSid: string;
  status: 'in_progress' | 'scheduled' | 'missed';
  rawStatus?: string;
}

export interface TelephonyProvider {
  readonly id: TelephonyProviderKey;
  getStatus(): TelephonyProviderCapabilities;
  placeOutboundCall?(input: OutboundCallDispatchInput): Promise<OutboundCallDispatchResult>;
  hangupCall?(providerCallSid: string): Promise<void>;
  transferCall?(providerCallSid: string, transferToPhone: string, announcement?: string): Promise<void>;
}

const RUNTIME_WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');

function getWebhookSigningSecret(): string {
  return (
    process.env.TWILIO_AUTH_TOKEN?.trim() ||
    process.env.EXOTEL_API_TOKEN?.trim() ||
    process.env.WEBHOOK_SIGNING_SECRET?.trim() ||
    RUNTIME_WEBHOOK_SECRET
  );
}

export function signWebhookToken(callId: number, businessId: number): string {
  const payload = `${callId}:${businessId}`;
  return crypto
    .createHmac('sha256', getWebhookSigningSecret())
    .update(payload)
    .digest('hex')
    .slice(0, 32);
}

export function verifyWebhookToken(callId: number, businessId: number, token: string): boolean {
  if (!token || typeof token !== 'string') return false;
  const expected = signWebhookToken(callId, businessId);
  if (token.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

export function normalizeE164Phone(raw: string): string {
  const cleaned = raw.trim().replace(/[^\d+]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) return cleaned;
  // Default 10-digit Indian mobile numbers to +91
  if (cleaned.length === 10 && /^[6-9]\d{9}$/.test(cleaned)) {
    return `+91${cleaned}`;
  }
  return `+${cleaned}`;
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function resolveTwilioVoiceLanguage(agentLang: string): {
  sayLang: string;
  gatherLang: string;
  voice: string;
} {
  if (agentLang === 'Hindi') {
    return { sayLang: 'hi-IN', gatherLang: 'hi-IN', voice: 'Polly.Aditi' };
  }
  if (agentLang === 'English') {
    return { sayLang: 'en-IN', gatherLang: 'en-IN', voice: 'Polly.Raveena' };
  }
  return { sayLang: 'hi-IN', gatherLang: 'en-IN', voice: 'Polly.Aditi' };
}

export function buildTwimlSayAndGather(params: {
  sayText: string;
  agentLanguage: string;
  actionUrl: string;
}): string {
  const { sayLang, gatherLang, voice } = resolveTwilioVoiceLanguage(params.agentLanguage);
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather input="speech" language="${gatherLang}" speechTimeout="auto" timeout="6" action="${escapeXml(
    params.actionUrl
  )}" method="POST">
    <Say voice="${voice}" language="${sayLang}">${escapeXml(params.sayText)}</Say>
  </Gather>
  <Say voice="${voice}" language="${sayLang}">Kripya apna uttar dein, main sun raha hoon.</Say>
  <Redirect method="POST">${escapeXml(params.actionUrl)}?timeout=1</Redirect>
</Response>`;
}

export function buildTwimlTransfer(params: {
  announcement: string;
  agentLanguage: string;
  transferPhone: string;
}): string {
  const { sayLang, voice } = resolveTwilioVoiceLanguage(params.agentLanguage);
  const e164 = normalizeE164Phone(params.transferPhone);
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="${voice}" language="${sayLang}">${escapeXml(params.announcement)}</Say>
  <Dial>${escapeXml(e164)}</Dial>
</Response>`;
}

export function buildTwimlHangup(params: {
  closingText: string;
  agentLanguage: string;
}): string {
  const { sayLang, voice } = resolveTwilioVoiceLanguage(params.agentLanguage);
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="${voice}" language="${sayLang}">${escapeXml(params.closingText)}</Say>
  <Hangup/>
</Response>`;
}

class DemoTelephonyProvider implements TelephonyProvider {
  readonly id = 'demo' as const;
  getStatus(): TelephonyProviderCapabilities {
    return {
      id: 'demo',
      name: 'VYRO Demo Telephony Simulator',
      regionSupport: 'Global / India Sandbox',
      credentialsConfigured: true,
      requiredEnvVars: [],
      missingEnvVars: [],
      realCallingEnabled: false,
      notes: 'Simulated WebRTC/browser demo calling active. Select Twilio or Exotel for live PSTN calls.',
    };
  }
}

class ExotelTelephonyAdapter implements TelephonyProvider {
  readonly id = 'exotel' as const;

  getStatus(): TelephonyProviderCapabilities {
    const required = ['EXOTEL_API_KEY', 'EXOTEL_API_TOKEN', 'EXOTEL_SID', 'EXOTEL_CALLER_ID'];
    const missing = required.filter((k) => !process.env[k]?.trim());
    return {
      id: 'exotel',
      name: 'Exotel (India Cloud Telephony + TRAI DLT)',
      regionSupport: 'India (+91)',
      credentialsConfigured: missing.length === 0,
      requiredEnvVars: required,
      missingEnvVars: missing,
      realCallingEnabled: missing.length === 0,
      notes:
        missing.length === 0
          ? 'Exotel credentials configured on server. Ready for compliant India PSTN calls once compliance is approved.'
          : 'Requires EXOTEL_API_KEY, EXOTEL_API_TOKEN, EXOTEL_SID, and EXOTEL_CALLER_ID server secrets.',
    };
  }

  async placeOutboundCall(input: OutboundCallDispatchInput): Promise<OutboundCallDispatchResult> {
    const apiKey = process.env.EXOTEL_API_KEY?.trim() || '';
    const apiToken = process.env.EXOTEL_API_TOKEN?.trim() || '';
    const sid = process.env.EXOTEL_SID?.trim() || '';
    const callerId = normalizeE164Phone(process.env.EXOTEL_CALLER_ID?.trim() || input.fromPhone || '');
    const subdomain = process.env.EXOTEL_SUBDOMAIN?.trim() || 'api.exotel.com';
    const toNumber = normalizeE164Phone(input.toPhone);

    if (!apiKey || !apiToken || !sid || !callerId) {
      throw new Error('Exotel server secrets are not configured.');
    }

    const authHeader = `Basic ${Buffer.from(`${apiKey}:${apiToken}`).toString('base64')}`;
    const form = new URLSearchParams();
    form.set('From', toNumber);
    form.set('CallerId', callerId);
    form.set('CallType', 'trans');
    form.set('StatusCallback', `${input.publicBaseUrl}/api/telephony/exotel/status?callId=${input.callId}`);
    if (process.env.EXOTEL_APP_ID?.trim()) {
      form.set('Url', `http://my.exotel.com/${sid}/exoml/start_voice/${process.env.EXOTEL_APP_ID.trim()}`);
    } else {
      form.set('Url', `${input.publicBaseUrl}/api/telephony/exotel/flow?callId=${input.callId}`);
    }
    if (input.recordingConsent) {
      form.set('Record', 'true');
    }

    const resp = await fetch(`https://${subdomain}/v1/Accounts/${encodeURIComponent(sid)}/Calls/connect.json`, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });

    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = data?.RestException?.Message || data?.message || `Exotel API error (${resp.status})`;
      throw new Error(msg);
    }

    const callSid = data?.Call?.Sid || '';
    return {
      providerCallSid: callSid,
      status: 'in_progress',
      rawStatus: data?.Call?.Status || 'in-progress',
    };
  }
}

class TwilioTelephonyAdapter implements TelephonyProvider {
  readonly id = 'twilio' as const;

  getStatus(): TelephonyProviderCapabilities {
    const required = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER'];
    const missing = required.filter((k) => !process.env[k]?.trim());
    return {
      id: 'twilio',
      name: 'Twilio Programmable Voice & Speech AI',
      regionSupport: 'Global + India',
      credentialsConfigured: missing.length === 0,
      requiredEnvVars: required,
      missingEnvVars: missing,
      realCallingEnabled: missing.length === 0,
      notes:
        missing.length === 0
          ? 'Twilio credentials configured on server. Live PSTN outbound & inbound AI voice calls ready once compliance is approved.'
          : 'Requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER server secrets.',
    };
  }

  async placeOutboundCall(input: OutboundCallDispatchInput & { webhookToken?: string }): Promise<OutboundCallDispatchResult> {
    const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim() || '';
    const authToken = process.env.TWILIO_AUTH_TOKEN?.trim() || '';
    const fromNumber = normalizeE164Phone(
      process.env.TWILIO_FROM_NUMBER?.trim() || input.fromPhone || ''
    );
    const toNumber = normalizeE164Phone(input.toPhone);

    if (!accountSid || !authToken || !fromNumber) {
      throw new Error(
        'Twilio server secrets missing (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER).'
      );
    }
    if (!toNumber || toNumber.length < 8) {
      throw new Error('Customer phone number must be a valid E.164 number (e.g., +919876543210).');
    }

    const tokenParam = input.webhookToken ? `&token=${encodeURIComponent(input.webhookToken)}` : '';
    const voiceUrl = `${input.publicBaseUrl}/api/telephony/twilio/voice?callId=${input.callId}${tokenParam}`;
    const statusUrl = `${input.publicBaseUrl}/api/telephony/twilio/status?callId=${input.callId}${tokenParam}`;

    const form = new URLSearchParams();
    form.set('To', toNumber);
    form.set('From', fromNumber);
    form.set('Url', voiceUrl);
    form.set('Method', 'POST');
    form.set('StatusCallback', statusUrl);
    form.set('StatusCallbackMethod', 'POST');
    form.append('StatusCallbackEvent', 'initiated');
    form.append('StatusCallbackEvent', 'ringing');
    form.append('StatusCallbackEvent', 'answered');
    form.append('StatusCallbackEvent', 'completed');
    if (input.recordingConsent) {
      form.set('Record', 'true');
    }

    const authHeader = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;
    const resp = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Calls.json`,
      {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      }
    );

    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data?.message || `Twilio API error (${resp.status})`);
    }

    return {
      providerCallSid: data.sid || '',
      status: 'in_progress',
      rawStatus: data.status || 'queued',
    };
  }

  async hangupCall(providerCallSid: string): Promise<void> {
    const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim() || '';
    const authToken = process.env.TWILIO_AUTH_TOKEN?.trim() || '';
    if (!accountSid || !authToken || !providerCallSid) return;

    const form = new URLSearchParams();
    form.set('Status', 'completed');

    const authHeader = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;
    await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Calls/${encodeURIComponent(
        providerCallSid
      )}.json`,
      {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      }
    );
  }

  async transferCall(
    providerCallSid: string,
    transferToPhone: string,
    announcement = 'Aapki call ab hamare human support specialist ko transfer ki ja rahi hai.'
  ): Promise<void> {
    const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim() || '';
    const authToken = process.env.TWILIO_AUTH_TOKEN?.trim() || '';
    if (!accountSid || !authToken || !providerCallSid) return;

    const twiml = buildTwimlTransfer({
      announcement,
      agentLanguage: 'Hinglish',
      transferPhone: transferToPhone,
    });

    const form = new URLSearchParams();
    form.set('Twiml', twiml);

    const authHeader = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;
    const resp = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Calls/${encodeURIComponent(
        providerCallSid
      )}.json`,
      {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      }
    );

    if (!resp.ok) {
      const data: any = await resp.json().catch(() => ({}));
      throw new Error(data?.message || 'Failed to transfer live call on Twilio.');
    }
  }
}

class SipTrunkAdapter implements TelephonyProvider {
  readonly id = 'sip' as const;
  getStatus(): TelephonyProviderCapabilities {
    const required = ['SIP_TRUNK_URI'];
    const missing = required.filter((k) => !process.env[k]?.trim());
    return {
      id: 'sip',
      name: 'Custom SIP Trunk / Asterisk / FreeSWITCH',
      regionSupport: 'Enterprise On-Prem / Cloud',
      credentialsConfigured: missing.length === 0,
      requiredEnvVars: required,
      missingEnvVars: missing,
      realCallingEnabled: false,
      notes:
        'Custom SIP SBC trunks require an external WebSocket/RTP media gateway; use Twilio or Exotel for direct cloud PSTN calling.',
    };
  }
}

const adapters: Record<TelephonyProviderKey, TelephonyProvider> = {
  demo: new DemoTelephonyProvider(),
  exotel: new ExotelTelephonyAdapter(),
  twilio: new TwilioTelephonyAdapter(),
  sip: new SipTrunkAdapter(),
};

export function getTelephonyAdapter(provider?: string): TelephonyProvider {
  const key = (provider || process.env.TELEPHONY_PROVIDER || 'demo').toLowerCase() as TelephonyProviderKey;
  return adapters[key] || adapters.demo;
}

export function getAllTelephonyProviders(): TelephonyProviderCapabilities[] {
  return Object.values(adapters).map((a) => a.getStatus());
}

export function getTelephonyProvider(provider?: string): TelephonyProviderCapabilities {
  return getTelephonyAdapter(provider).getStatus();
}

export function evaluateOutgoingCallCompliance(
  input: OutgoingComplianceInput,
  providerKey?: string
): OutgoingComplianceResult {
  if (input.dncStatus) {
    return {
      allowed: false,
      blockReason: 'Blocked: Customer number is registered on Do Not Call (DNC).',
      blockStatus: 'dnc_blocked',
      executionMode: 'DEMO',
      notice: 'Blocked per TRAI/DNC preference.',
    };
  }

  if (input.optedOut) {
    return {
      allowed: false,
      blockReason: 'Blocked: Customer has previously opted out of AI calls.',
      blockStatus: 'opted_out',
      executionMode: 'DEMO',
      notice: 'Blocked per customer opt-out.',
    };
  }

  if (!input.consentObtained) {
    return {
      allowed: false,
      blockReason: 'Customer consent is required before initiating an outgoing AI call.',
      executionMode: 'DEMO',
      notice: 'Consent verification required.',
    };
  }

  if (input.isMarketingCall && !input.businessBulkMarketingEnabled) {
    return {
      allowed: false,
      blockReason:
        'Bulk marketing calls are disabled by default. Enable and verify DLT compliance in Business Settings first.',
      executionMode: 'DEMO',
      notice: 'Marketing guardrails enforced.',
    };
  }

  const provider = getTelephonyProvider(providerKey);
  const requestedLive = input.requestedMode === 'live';

  if (requestedLive) {
    if (provider.id === 'demo') {
      return {
        allowed: false,
        blockReason:
          'Real PSTN calling requires selecting Twilio or Exotel in Incoming & Telephony Routing (currently set to Demo Simulator).',
        executionMode: 'LIVE',
        notice: 'Select a live telephony provider first.',
      };
    }

    if (!provider.credentialsConfigured) {
      return {
        allowed: false,
        blockReason: `Live carrier secrets missing on server for ${provider.name}: ${provider.missingEnvVars.join(
          ', '
        )}. Add these server secrets to place real calls.`,
        executionMode: 'LIVE',
        notice: 'Server telephony credentials missing.',
      };
    }

    if (!provider.realCallingEnabled) {
      return {
        allowed: false,
        blockReason: `${provider.name} does not support direct REST PSTN bridging yet. Please select Twilio or Exotel.`,
        executionMode: 'LIVE',
        notice: 'Unsupported live bridge.',
      };
    }

    if (!input.businessComplianceVerified || !input.telephonyComplianceApproved) {
      return {
        allowed: false,
        blockReason:
          'Business DLT / Telephony compliance approval is required before placing real phone calls. Approve it in the Admin tab.',
        executionMode: 'LIVE',
        notice: 'Compliance verification pending.',
      };
    }

    return {
      allowed: true,
      executionMode: 'LIVE',
      notice: `LIVE PSTN CALL via ${provider.name}: Carrier call initiated with AI disclosure and DNC compliance.`,
    };
  }

  return {
    allowed: true,
    executionMode: 'DEMO',
    notice:
      'DEMO MODE: Simulated browser call session. Switch Call Mode to "Real Call (PSTN)" after configuring Twilio/Exotel server secrets and compliance approval.',
  };
}
