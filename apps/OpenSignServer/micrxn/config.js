// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: runtime configuration read from the environment.
// Only names are documented here; values never appear in logs.
import { createHmac } from 'node:crypto';

const raw = name => (process.env[name] || '').trim();
const bool = (name, fallback) => {
  const v = raw(name).toLowerCase();
  if (!v) return fallback;
  return v === 'true' || v === '1' || v === 'yes';
};
const int = (name, fallback, min, max) => {
  const n = Number.parseInt(raw(name), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

// Sub-keys are derived per purpose so that no secret is reused directly.
// MICRXN_SECRET_KEY is preferred; MASTER_KEY is the fallback root.
export function deriveKey(label) {
  const root = raw('MICRXN_SECRET_KEY') || raw('MASTER_KEY');
  if (!root) throw new Error('No root secret configured (MICRXN_SECRET_KEY or MASTER_KEY).');
  return createHmac('sha256', root).update(`micrxn-sign/${label}`).digest();
}

export const config = {
  // language and time zone of what a signer receives (see locale.js)
  language: () => raw('MICRXN_LANGUAGE').toLowerCase(),
  timeZone: () => raw('MICRXN_TIMEZONE'),
  serviceToken: () => raw('MICRXN_SERVICE_TOKEN'),
  serviceOwnerEmail: () => raw('MICRXN_SERVICE_OWNER_EMAIL').toLowerCase(),
  bootstrapSecret: () => raw('MICRXN_BOOTSTRAP_SECRET'),
  publicAppUrl: () => (raw('MICRXN_PUBLIC_APP_URL') || raw('PUBLIC_URL')).replace(/\/+$/, ''),
  webhookUrl: () => raw('MICRXN_WEBHOOK_URL'),
  webhookSecret: () => raw('MICRXN_WEBHOOK_SECRET'),
  masterKeyIps: () => {
    const list = raw('MICRXN_MASTER_KEY_IPS')
      .split(',')
      .map(x => x.trim())
      .filter(Boolean);
    return list.length > 0 ? list : ['127.0.0.1', '::1'];
  },
  trustedProxies: () =>
    raw('MICRXN_TRUSTED_PROXIES')
      .split(',')
      .map(x => x.trim())
      .filter(Boolean),
  allowPublicSignup: () => bool('MICRXN_ALLOW_PUBLIC_SIGNUP', false),
  allowLegacySignLinks: () => bool('MICRXN_ALLOW_LEGACY_SIGN_LINKS', false),
  trustCfConnectingIp: () => bool('MICRXN_TRUST_CF_CONNECTING_IP', false),
  sessionLengthSeconds: () => int('MICRXN_SESSION_LENGTH_SECONDS', 3600, 300, 3600),
  otpTtlSeconds: () => int('MICRXN_OTP_TTL_SECONDS', 600, 5, 600),
  otpMaxAttempts: () => int('MICRXN_OTP_MAX_ATTEMPTS', 5, 1, 10),
  otpLockSeconds: () => int('MICRXN_OTP_LOCK_SECONDS', 900, 60, 86400),
  otpMaxIssuesPerWindow: () => int('MICRXN_OTP_MAX_ISSUES_PER_WINDOW', 5, 1, 20),
  publicRateLimit: () => int('MICRXN_PUBLIC_RATE_LIMIT', 30, 1, 100000),
  publicRateWindowSeconds: () => int('MICRXN_PUBLIC_RATE_WINDOW_SECONDS', 60, 1, 3600),
  fileTokenTtlSeconds: () => int('MICRXN_FILE_TOKEN_TTL_SECONDS', 120, 10, 300),
};
