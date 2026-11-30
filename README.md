# VYRO CONNECT AI

Mobile-first, multi-tenant AI Voice Calling platform for automated outgoing and incoming customer calls in **Hindi, English, and Hinglish**.

## Architecture

- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 (mobile-first responsive SaaS dashboard with dark navy, crisp white, and electric blue theme).
- **Backend**: Node.js + Express (`server.ts`) with server-side authentication verification and strict multi-tenant access checks.
- **Database**: Cloud SQL (PostgreSQL) via Drizzle ORM (`src/db/schema.ts`, `src/db/index.ts`, `src/db/repository.ts`).
- **Authentication**: Firebase Authentication (`src/lib/firebase.ts` on client, `src/lib/firebase-admin.ts` + `src/middleware/auth.ts` on server).
- **Pluggable Voice AI (`src/server/ai/provider.ts`)**: Modular `VoiceAiProvider` interface currently wired to `@google/genai` (`gemini-4-hydrogen`) on the server.
- **Pluggable Telephony (`src/server/telephony/provider.ts`)**: Modular `TelephonyProvider` adapters for `demo`, `exotel`, `twilio`, and `sip`. Live carrier calls remain disabled in Demo Mode until credentials, DLT verification, and customer consent are active.
- **Billing (`src/server/billing/provider.ts`)**: Usage-based minute accounting (INR) with demo statements. Real payment collection remains disabled until a payment gateway is configured.

## Setup Instructions

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Environment variables**:
   Copy `.env.example` and configure your server secrets (`GEMINI_API_KEY`, `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`, and optional `ADMIN_EMAIL`). Never expose private API keys in frontend code.
3. **Push PostgreSQL schema**:
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```
4. **Run locally (port 3000)**:
   ```bash
   npm run dev
   ```

## Enabling Live Integrations (Post-Demo)

- **Voice AI**: Set `GEMINI_API_KEY` on the server (or add a custom adapter in `src/server/ai/provider.ts`).
- **Indian / Global Telephony**:
  - **Exotel**: Configure `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN`, `EXOTEL_SID`, complete TRAI DLT Entity registration, and verify compliance.
  - **Twilio**: Configure `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN`.
  - **Custom SIP Trunk**: Configure `SIP_TRUNK_URI` and media stream bridge.
- **Payment Gateway**: Set `PAYMENT_GATEWAY_PROVIDER`, `PAYMENT_GATEWAY_KEY_ID`, and `PAYMENT_GATEWAY_KEY_SECRET` after merchant approval.

## Compliance & Telecom Safeguards

- Outgoing calls block **DNC** and **Opted-Out** contacts automatically and require explicit customer consent.
- Bulk marketing calls are disabled by default and require explicit opt-in and DLT verification.
- AI agents disclose that they are automated AI assistants and never impersonate humans.
- Call recordings are linked only when recording consent is granted, with configurable retention windows and immutable audit logs.

## Deployment Instructions

1. Build the production frontend bundle:
   ```bash
   npm run build
   ```
2. Start the production server (`NODE_ENV=production` on port `3000`):
   ```bash
   NODE_ENV=production npm start
   ```
3. Ensure Cloud SQL Auth Proxy / PostgreSQL socket access and Firebase Admin project configuration (`firebase-applet-config.json`) are attached in your Cloud Run / container environment.
