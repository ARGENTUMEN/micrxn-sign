// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: small shared helpers.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const sha256Hex = data => createHash('sha256').update(data).digest('hex');
export const hmacHex = (key, data) => createHmac('sha256', key).update(data).digest('hex');
export const hmacB64Url = (key, data) =>
  createHmac('sha256', key).update(data).digest('base64url');

// Constant-time comparison of two strings of arbitrary length: both sides are
// hashed first so the comparison never leaks length or prefix.
export function safeEqual(a, b) {
  const x = createHash('sha256').update(String(a ?? '')).digest();
  const y = createHash('sha256').update(String(b ?? '')).digest();
  return timingSafeEqual(x, y);
}

// A password nobody knows: contact users authenticate with a one-time code,
// never with a password.
export const randomUnusablePassword = () => randomBytes(48).toString('base64url');
export const randomId = (bytes = 16) => randomBytes(bytes).toString('hex');

export const normalizeEmail = value =>
  String(value || '')
    .toLowerCase()
    .replace(/\s/g, '');

// Canonical ISO-8601 UTC with millisecond precision, or null.
export function isoMs(value) {
  if (value === undefined || value === null || value === '') return null;
  const v = value && typeof value === 'object' && value.iso ? value.iso : value;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// Deterministic JSON used to fingerprint a request body.
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

// In-process mutual exclusion per key. The server runs as a single process;
// a multi-instance deployment needs a shared lock instead.
const tails = new Map();
export async function withLock(key, fn) {
  const previous = tails.get(key) || Promise.resolve();
  let release;
  const gate = new Promise(resolve => (release = resolve));
  const tail = previous.then(() => gate);
  tails.set(key, tail);
  try {
    await previous;
    return await fn();
  } finally {
    release();
    if (tails.get(key) === tail) tails.delete(key);
  }
}

export const pointer = (className, objectId) => ({ __type: 'Pointer', className, objectId });
