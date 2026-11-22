// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: one-time codes.
// 6 digits from the system CSPRNG, stored only as a keyed hash, single use,
// short expiry, bounded attempts with lockout. Codes are never logged.
import { randomInt, timingSafeEqual } from 'node:crypto';
import { config, deriveKey } from './config.js';
import { hmacHex, sha256Hex, withLock, normalizeEmail } from './util.js';

const WINDOW_MS = 10 * 60 * 1000;
const scopeKey = (email, scope) => sha256Hex(`${normalizeEmail(email)}|${scope || '-'}`);
const codeHash = (key, code) => hmacHex(deriveKey('otp'), `${key}|${code}`);

async function findRow(key) {
  const query = new Parse.Query('micrxn_Otp');
  query.equalTo('Key', key);
  return query.first({ useMasterKey: true });
}

// Returns { code } to be mailed, or { refused: reason } (locked / rate limited).
export async function issueOtp(email, scope) {
  const key = scopeKey(email, scope);
  return withLock(`otp:${key}`, async () => {
    const now = Date.now();
    let row = await findRow(key);
    if (!row) {
      row = new Parse.Object('micrxn_Otp');
      row.set('Key', key);
      row.setACL(new Parse.ACL());
    }
    const lockedUntil = row.get('LockedUntil');
    if (lockedUntil && new Date(lockedUntil).getTime() > now) return { refused: 'locked' };
    if (lockedUntil) {
      // a served lockout starts a new failure budget
      row.unset('LockedUntil');
      row.set('Attempts', 0);
    }
    const windowStart = row.get('WindowStart');
    const inWindow = windowStart && now - new Date(windowStart).getTime() < WINDOW_MS;
    const issued = inWindow ? row.get('IssuedInWindow') || 0 : 0;
    if (issued >= config.otpMaxIssuesPerWindow()) return { refused: 'rate' };
    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    row.set('CodeHash', codeHash(key, code));
    row.set('ExpiresAt', new Date(now + config.otpTtlSeconds() * 1000));
    // Failed attempts are NOT reset by asking for a new code: the budget of
    // wrong guesses is per signer and document, not per code.
    if (!inWindow) row.set('WindowStart', new Date(now));
    row.set('IssuedInWindow', issued + 1);
    await row.save(null, { useMasterKey: true });
    return { code };
  });
}

// true only for the correct, unexpired, unused code within the attempt budget.
export async function verifyOtp(email, scope, code) {
  const key = scopeKey(email, scope);
  const candidate = String(code ?? '').trim();
  return withLock(`otp:${key}`, async () => {
    const now = Date.now();
    const row = await findRow(key);
    if (!row) return false;
    const lockedUntil = row.get('LockedUntil');
    if (lockedUntil && new Date(lockedUntil).getTime() > now) return false;
    const stored = row.get('CodeHash');
    const expiresAt = row.get('ExpiresAt');
    if (!stored || !expiresAt || new Date(expiresAt).getTime() <= now) return false;
    const a = Buffer.from(codeHash(key, candidate), 'hex');
    const b = Buffer.from(stored, 'hex');
    const ok = /^\d{6}$/.test(candidate) && a.length === b.length && timingSafeEqual(a, b);
    if (ok) {
      row.unset('CodeHash');
      row.unset('ExpiresAt');
      row.set('Attempts', 0);
      await row.save(null, { useMasterKey: true });
      return true;
    }
    const attempts = (row.get('Attempts') || 0) + 1;
    row.set('Attempts', attempts);
    if (attempts >= config.otpMaxAttempts()) {
      row.unset('CodeHash');
      row.unset('ExpiresAt');
      row.set('LockedUntil', new Date(now + config.otpLockSeconds() * 1000));
    }
    await row.save(null, { useMasterKey: true });
    return false;
  });
}
