import { auth } from './firebase';

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required. Please sign in.');
  }
  const token = await user.getIdToken();

  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function formatInrFromPaise(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

export function maskPhone(phone: string): string {
  const clean = phone.trim();
  if (clean.length <= 4) return clean;
  return `${clean.slice(0, clean.length - 4).replace(/\d/g, '•')}${clean.slice(-4)}`;
}

export function speakText(text: string, language: string, muted = false) {
  if (muted || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = language === 'Hindi' ? 'hi-IN' : 'en-IN';
    utter.rate = 1.0;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore browser speech synthesis restrictions
  }
}

export interface ParsedCsvContact {
  name: string;
  phone: string;
  accountType: string;
  lenderName: string;
  dueAmountRupees: number;
  dpdDays: number;
  paymentAppLink: string;
  consentObtained: boolean;
  dncStatus: boolean;
  notes: string;
}

export function parseCustomersCsv(csvText: string): ParsedCsvContact[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const firstParts = lines[0].split(',').map((s) => s.trim().toLowerCase());
  const hasHeader =
    firstParts.includes('phone') ||
    firstParts.includes('mobile') ||
    firstParts.includes('name');

  const dataLines = hasHeader ? lines.slice(1) : lines;
  const nameIdx = hasHeader ? Math.max(0, firstParts.indexOf('name')) : 0;
  const phoneIdx = hasHeader
    ? firstParts.indexOf('phone') >= 0
      ? firstParts.indexOf('phone')
      : Math.max(1, firstParts.indexOf('mobile'))
    : 1;
  const accountTypeIdx = hasHeader
    ? firstParts.findIndex((h) => h.includes('type') || h.includes('account'))
    : -1;
  const lenderIdx = hasHeader
    ? firstParts.findIndex((h) => h.includes('lender') || h.includes('bank') || h.includes('app'))
    : -1;
  const dueIdx = hasHeader
    ? firstParts.findIndex((h) => h.includes('due') || h.includes('amount'))
    : -1;
  const dpdIdx = hasHeader
    ? firstParts.findIndex((h) => h.includes('dpd') || h.includes('days'))
    : -1;
  const linkIdx = hasHeader
    ? firstParts.findIndex((h) => h.includes('link') || h.includes('url'))
    : -1;
  const consentIdx = hasHeader
    ? firstParts.findIndex((h) => h.includes('consent'))
    : 2;
  const dncIdx = hasHeader
    ? firstParts.findIndex((h) => h.includes('dnc'))
    : 3;

  return dataLines
    .map((line) => {
      const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      const name = cols[nameIdx] || 'Customer';
      const phone = cols[phoneIdx] || '';
      const consentVal = (consentIdx >= 0 ? cols[consentIdx] || 'true' : 'true').toLowerCase();
      const dncVal = (dncIdx >= 0 ? cols[dncIdx] || 'false' : 'false').toLowerCase();
      return {
        name,
        phone,
        accountType: accountTypeIdx >= 0 && cols[accountTypeIdx] ? cols[accountTypeIdx] : 'Loan EMI',
        lenderName: lenderIdx >= 0 && cols[lenderIdx] ? cols[lenderIdx] : '',
        dueAmountRupees: dueIdx >= 0 ? Math.max(0, Number(cols[dueIdx]) || 0) : 0,
        dpdDays: dpdIdx >= 0 ? Math.max(0, Number(cols[dpdIdx]) || 0) : 0,
        paymentAppLink: linkIdx >= 0 && cols[linkIdx] ? cols[linkIdx] : '',
        consentObtained: ['true', 'yes', '1', 'y'].includes(consentVal),
        dncStatus: ['true', 'yes', '1', 'y'].includes(dncVal),
        notes: 'CSV import',
      };
    })
    .filter((r) => r.phone.length >= 7);
}

export function buildFreeWhatsAppUrl(phone: string, messageBody: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  const withCountry = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${withCountry}?text=${encodeURIComponent(messageBody)}`;
}

export function buildFreeSmsUrl(phone: string, messageBody: string): string {
  const clean = phone.replace(/[^\d+]/g, '');
  return `sms:${clean}?body=${encodeURIComponent(messageBody)}`;
}
