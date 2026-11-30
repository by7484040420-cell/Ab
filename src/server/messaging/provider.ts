import { normalizeE164Phone } from '../telephony/provider.ts';

export type MessageChannel = 'whatsapp' | 'sms';

export interface RecoveryMessageInput {
  customerName: string;
  accountType: string;
  lenderName: string;
  dueAmountRupees: number;
  dpdDays: number;
  paymentAppLink: string;
  language?: string;
}

export interface SendMessageResult {
  provider: 'free_link' | 'twilio_whatsapp' | 'twilio_sms';
  providerMessageSid: string;
  status: 'sent' | 'ready_free_launch' | 'failed';
  error?: string;
}

export function sanitizePaymentLink(rawLink: string): string {
  const trimmed = (rawLink || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function buildRecoveryPaymentMessage(
  input: RecoveryMessageInput,
  channel: MessageChannel
): { body: string; safeLink: string } {
  const safeLink = sanitizePaymentLink(input.paymentAppLink);
  const lender = input.lenderName?.trim() || 'your Lender App';
  const amountText = input.dueAmountRupees > 0 ? `Rs.${input.dueAmountRupees.toLocaleString('en-IN')}` : 'pending due';
  const dpdNote = input.dpdDays > 0 ? ` (${input.dpdDays} days overdue)` : '';
  const linkLine = safeLink
    ? `\nPay directly on ${lender} App / Link: ${safeLink}`
    : `\nPlease open your ${lender} official app to complete the payment.`;

  if (channel === 'whatsapp') {
    if (input.language === 'English') {
      return {
        safeLink,
        body: `Hello ${input.customerName}, gentle reminder regarding your ${input.accountType} (${lender}) of ${amountText}${dpdNote}. Timely payment protects your CIBIL score and avoids late fees.${linkLine}`,
      };
    }
    return {
      safeLink,
      body: `Namaste ${input.customerName} ji, aapke ${lender} ${input.accountType} ka ${amountText}${dpdNote} pending hai. Samay par payment karne se aapka CIBIL score safe rehta hai aur late charges nahi lagte. Aap unke official app se aasani se bhar sakte hain:${linkLine}`,
    };
  }

  // Concise SMS format
  return {
    safeLink,
    body: `Namaste ${input.customerName} ji, ${lender} ${input.accountType} ${amountText}${dpdNote} pending hai. CIBIL score aur late fee se bachne ke liye ${lender} app se pay karein${safeLink ? `: ${safeLink}` : '.'}`,
  };
}

export function getMessagingCapabilities() {
  const sid = Boolean(process.env.TWILIO_ACCOUNT_SID?.trim());
  const token = Boolean(process.env.TWILIO_AUTH_TOKEN?.trim());
  const smsFrom = Boolean(
    process.env.TWILIO_SMS_FROM?.trim() || process.env.TWILIO_FROM_NUMBER?.trim()
  );
  const waFrom = Boolean(process.env.TWILIO_WHATSAPP_FROM?.trim());

  return {
    smsLiveConfigured: sid && token && smsFrom,
    whatsappLiveConfigured: sid && token && waFrom,
    freeLinkModeAvailable: true,
  };
}

export async function dispatchRecoveryMessage(params: {
  channel: MessageChannel;
  recipientPhone: string;
  messageBody: string;
}): Promise<SendMessageResult> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim() || '';
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim() || '';
  const toE164 = normalizeE164Phone(params.recipientPhone);

  if (params.channel === 'whatsapp') {
    const waFrom = process.env.TWILIO_WHATSAPP_FROM?.trim() || '';
    if (!accountSid || !authToken || !waFrom) {
      return {
        provider: 'free_link',
        providerMessageSid: '',
        status: 'ready_free_launch',
      };
    }

    try {
      const form = new URLSearchParams();
      form.set('From', waFrom.startsWith('whatsapp:') ? waFrom : `whatsapp:${normalizeE164Phone(waFrom)}`);
      form.set('To', `whatsapp:${toE164}`);
      form.set('Body', params.messageBody);

      const authHeader = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;
      const resp = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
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
        return {
          provider: 'twilio_whatsapp',
          providerMessageSid: '',
          status: 'failed',
          error: data?.message || `Twilio WhatsApp error (${resp.status})`,
        };
      }
      return {
        provider: 'twilio_whatsapp',
        providerMessageSid: data.sid || '',
        status: 'sent',
      };
    } catch (err: any) {
      return {
        provider: 'twilio_whatsapp',
        providerMessageSid: '',
        status: 'failed',
        error: err?.message || 'WhatsApp dispatch failed',
      };
    }
  }

  // SMS channel
  const smsFrom = process.env.TWILIO_SMS_FROM?.trim() || process.env.TWILIO_FROM_NUMBER?.trim() || '';
  if (!accountSid || !authToken || !smsFrom) {
    return {
      provider: 'free_link',
      providerMessageSid: '',
      status: 'ready_free_launch',
    };
  }

  try {
    const form = new URLSearchParams();
    form.set('From', normalizeE164Phone(smsFrom));
    form.set('To', toE164);
    form.set('Body', params.messageBody);

    const authHeader = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`;
    const resp = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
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
      return {
        provider: 'twilio_sms',
        providerMessageSid: '',
        status: 'failed',
        error: data?.message || `Twilio SMS error (${resp.status})`,
      };
    }
    return {
      provider: 'twilio_sms',
      providerMessageSid: data.sid || '',
      status: 'sent',
    };
  } catch (err: any) {
    return {
      provider: 'twilio_sms',
      providerMessageSid: '',
      status: 'failed',
      error: err?.message || 'SMS dispatch failed',
    };
  }
}
