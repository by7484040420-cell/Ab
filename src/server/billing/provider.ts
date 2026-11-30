export const RATE_PER_MINUTE_PAISE = 250; // ₹2.50 per minute

export interface PaymentGatewayStatus {
  provider: string;
  configured: boolean;
  liveCollectionEnabled: boolean;
  requiredEnvVars: string[];
  missingEnvVars: string[];
  notice: string;
}

export function getPaymentGatewayStatus(): PaymentGatewayStatus {
  const provider = process.env.PAYMENT_GATEWAY_PROVIDER || 'disabled';
  const requiredEnvVars = ['PAYMENT_GATEWAY_KEY_ID', 'PAYMENT_GATEWAY_KEY_SECRET'];
  const missingEnvVars = requiredEnvVars.filter((k) => !process.env[k]?.trim());

  return {
    provider,
    configured: provider !== 'disabled' && missingEnvVars.length === 0,
    liveCollectionEnabled: false,
    requiredEnvVars,
    missingEnvVars,
    notice:
      'Payment gateway integration is in staging mode. No real payments are collected until gateway credentials are approved and configured.',
  };
}

export function calculateCallMinutes(durationSeconds: number): number {
  if (durationSeconds <= 0) return 0;
  return Math.max(1, Math.ceil(durationSeconds / 60));
}

export function calculateChargePaise(minutes: number): number {
  return minutes * RATE_PER_MINUTE_PAISE;
}
