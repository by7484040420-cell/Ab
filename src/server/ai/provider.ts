import { GoogleGenAI, Type } from '@google/genai';
import type { TranscriptTurn } from '../../db/schema.ts';

export interface VoiceAgentConfig {
  name: string;
  language: string;
  voice: string;
  purpose: string;
  instructions: string;
  disclosureText: string;
  businessName: string;
}

export interface CustomerRecoveryContext {
  customerName: string;
  accountType: string;
  lenderName: string;
  dueAmountRupees: number;
  dpdDays: number;
  paymentAppLink: string;
}

export interface AiTurnInput {
  agent: VoiceAgentConfig;
  history: TranscriptTurn[];
  customerMessage?: string;
  isInitialGreeting?: boolean;
  direction: 'incoming' | 'outgoing';
  customerContext?: CustomerRecoveryContext;
}

export interface AiTurnOutput {
  reply: string;
  detectedLanguage: string;
  shouldTransferToHuman: boolean;
  customerOptedOut: boolean;
  shouldEndCall: boolean;
  agreedToPay: boolean;
  sendPaymentLink: boolean;
  promiseToPayDate: string;
  provider: string;
}

export interface VoiceAiProvider {
  readonly id: string;
  readonly displayName: string;
  isConfigured(): boolean;
  generateReply(input: AiTurnInput): Promise<AiTurnOutput>;
  summarizeCall(params: {
    agentName: string;
    direction: string;
    transcript: TranscriptTurn[];
  }): Promise<string>;
}

class GeminiVoiceAiProvider implements VoiceAiProvider {
  readonly id = 'gemini';
  readonly displayName = 'Google Gemini Voice Intelligence';

  private getClient(): GoogleGenAI {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || !apiKey.trim()) {
      throw new Error(
        'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable AI voice responses.'
      );
    }
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }

  isConfigured(): boolean {
    return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
  }

  async generateReply(input: AiTurnInput): Promise<AiTurnOutput> {
    const ai = this.getClient();
    const { agent, history, customerMessage, isInitialGreeting, direction, customerContext } = input;

    const customerContextBlock = customerContext
      ? `
Borrower / Account Details for THIS specific call:
- Customer Name: ${customerContext.customerName}
- Account Type: ${customerContext.accountType}
- Lender / Card / App Name: ${customerContext.lenderName || agent.businessName}
- Exact Pending Due Amount: Rs.${customerContext.dueAmountRupees.toLocaleString('en-IN')}
- Days Overdue (DPD): ${customerContext.dpdDays} days
- Payment App Link Available: ${customerContext.paymentAppLink ? 'Yes (' + customerContext.paymentAppLink + ')' : 'Pay via official lender app'}

Loan / Credit Card Recovery Guidelines (RBI Fair Practices Code Compliant):
- Always speak VERY POLITELY, warmly, and respectfully ("piyar se aur samman ke saath"). NEVER threaten, intimidate, or use abusive language.
- Personalize the conversation using the exact Customer Name, Lender/App Name, Account Type, and exact Due Amount above.
- Calmly explain the practical impact ("nuksan") of delaying payment: CIBIL/credit score drop affecting future loans or credit cards, extra late payment penalty/interest charges, and avoidable recovery follow-ups.
- Gently encourage them to clear the due today or confirm a Promise-to-Pay (PTP) date, and clearly tell them: "Aap apne ${customerContext.lenderName || 'lender'} app se directly pay kar sakte hain, hum aapko WhatsApp aur SMS par payment link bhej rahe hain."
- Set sendPaymentLink=true whenever you mention or offer sending the WhatsApp/SMS payment link or when the customer asks for the link.
- Set agreedToPay=true if the customer agrees to pay today or commits to a payment date (capture date/day in promiseToPayDate).
- Once the customer confirms they will pay (or says goodbye / "rakhta hoon" / "ok thank you") and you have confirmed sending the WhatsApp/SMS payment link, politely say thank you and goodbye ("Dhanyavaad, aapka din shubh ho") and set shouldEndCall=true so the system hangs up cleanly and moves to the next customer.`
      : '';

    const systemInstruction = `You are "${agent.name}", an AI voice assistant calling on behalf of "${agent.businessName}".
Call direction: ${direction.toUpperCase()}.
Primary purpose: ${agent.purpose}.
Preferred language: ${agent.language}.
Voice persona: ${agent.voice}.
${customerContextBlock}

Mandatory Compliance Rules:
1. NEVER impersonate a human. Always be transparent that you are an AI voice assistant.
2. On the very first greeting, include or paraphrase this AI & consent disclosure naturally: "${agent.disclosureText}".
3. Speak naturally, concisely (1 to 3 short spoken sentences suitable for a phone call), and politely in ${agent.language}.
   - If language is "Hindi": reply in natural conversational Devanagari or clear Hindi.
   - If language is "Hinglish": reply in natural Indian Hinglish (Roman script mixing Hindi & English smoothly).
   - If language is "English": reply in clear, warm Indian/international business English.
4. Follow the business's custom instructions:
${agent.instructions}
5. If the customer asks to stop calling, opt out, or mentions Do Not Call ("mat call karo", "stop", "unsubscribe", "remove my number", "DNC"), acknowledge politely, confirm removal, and set customerOptedOut=true.
6. If the customer asks for a human agent, manager, supervisor, or complex escalation ("human", "operator", "manager", "insaan se baat", "agent transfer"), confirm transfer and set shouldTransferToHuman=true.`;

    const formattedHistory = history
      .map((t) => `${t.speaker.toUpperCase()}: ${t.text}`)
      .join('\n');

    const prompt = isInitialGreeting
      ? `Start the ${direction} phone call with your polite personalized opening greeting (addressing the customer's specific account details if provided) and required AI assistant disclosure in ${agent.language}.`
      : `Conversation so far:\n${formattedHistory || '(none)'}\n\nLatest customer response: "${customerMessage || ''}"\n\nRespond politely and empathetically as the AI voice agent.`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            reply: {
              type: Type.STRING,
              description: 'Concise, polite spoken reply for the phone call in the selected language.',
            },
            detectedLanguage: {
              type: Type.STRING,
              description: 'Language used in reply: Hindi, English, or Hinglish.',
            },
            shouldTransferToHuman: {
              type: Type.BOOLEAN,
              description: 'True only if the caller explicitly requested a human operator or escalation.',
            },
            customerOptedOut: {
              type: Type.BOOLEAN,
              description: 'True if the caller asked to opt out or stop future calls.',
            },
            shouldEndCall: {
              type: Type.BOOLEAN,
              description: 'True once the caller agrees to pay / confirms a date or the conversation has politely concluded so the call can hang up.',
            },
            agreedToPay: {
              type: Type.BOOLEAN,
              description: 'True if the customer agreed to pay or promised a repayment date.',
            },
            sendPaymentLink: {
              type: Type.BOOLEAN,
              description: 'True if payment link should be sent via WhatsApp/SMS now.',
            },
            promiseToPayDate: {
              type: Type.STRING,
              description: 'Promised repayment date or timeframe mentioned by customer (empty string if none).',
            },
          },
          required: [
            'reply',
            'detectedLanguage',
            'shouldTransferToHuman',
            'customerOptedOut',
            'shouldEndCall',
            'agreedToPay',
            'sendPaymentLink',
            'promiseToPayDate',
          ],
        },
      },
    });

    const raw = (response.text ?? '').trim();
    if (!raw) {
      throw new Error('Gemini returned an empty response.');
    }

    const parsed = JSON.parse(raw) as {
      reply: string;
      detectedLanguage: string;
      shouldTransferToHuman: boolean;
      customerOptedOut: boolean;
      shouldEndCall: boolean;
      agreedToPay: boolean;
      sendPaymentLink: boolean;
      promiseToPayDate: string;
    };

    return {
      reply: parsed.reply,
      detectedLanguage: parsed.detectedLanguage || agent.language,
      shouldTransferToHuman: Boolean(parsed.shouldTransferToHuman),
      customerOptedOut: Boolean(parsed.customerOptedOut),
      shouldEndCall: Boolean(parsed.shouldEndCall),
      agreedToPay: Boolean(parsed.agreedToPay),
      sendPaymentLink: Boolean(parsed.sendPaymentLink),
      promiseToPayDate: parsed.promiseToPayDate || '',
      provider: this.id,
    };
  }

  async summarizeCall(params: {
    agentName: string;
    direction: string;
    transcript: TranscriptTurn[];
  }): Promise<string> {
    const ai = this.getClient();
    const lines = params.transcript
      .map((t) => `[${t.speaker.toUpperCase()}]: ${t.text}`)
      .join('\n');

    if (!lines.trim()) {
      return 'Call ended before any conversation occurred.';
    }

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Summarize this ${params.direction} AI call handled by ${params.agentName} in 2 crisp bullet-free sentences covering customer intent, outcome, payment commitment (if any), and any follow-up or opt-out:\n\n${lines}`,
      config: {
        systemInstruction:
          'You are a concise call center QA analyst. Output plain, accurate 1-2 sentence summaries.',
      },
    });

    return (response.text ?? '').trim() || 'Call completed.';
  }
}

const providers: Record<string, VoiceAiProvider> = {
  gemini: new GeminiVoiceAiProvider(),
};

export function getVoiceAiProvider(): VoiceAiProvider {
  const key = (process.env.VOICE_AI_PROVIDER || 'gemini').toLowerCase();
  return providers[key] || providers.gemini;
}
