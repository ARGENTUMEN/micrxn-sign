// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: outbound webhooks.
// Each state change is recorded once (stable eventId) and delivered to the
// configured URL with an HMAC signature; failed deliveries are retried with
// backoff and carry the same eventId and the same body.
import axios from 'axios';
import { config } from './config.js';
import { hmacHex, sha256Hex, withLock } from './util.js';
import { destroySignerSessions } from './actors.js';

// Waits between attempts; MICRXN_WEBHOOK_BACKOFF_SECONDS overrides the list.
const configured = (process.env.MICRXN_WEBHOOK_BACKOFF_SECONDS || '')
  .split(',')
  .map(x => Number.parseInt(x, 10))
  .filter(n => Number.isFinite(n) && n > 0);
export const BACKOFF_SECONDS = configured.length > 0 ? configured : [5, 15, 60, 300, 1800, 7200, 21600];
export const MAX_ATTEMPTS = BACKOFF_SECONDS.length + 1;
export const SIGNATURE_HEADER = 'X-Micrxn-Sign-Signature';
let timer = null;
let running = false;

export function eventIdFor(docId, type, subject = '') {
  return `evt_${sha256Hex(`${docId}|${type}|${subject}`).slice(0, 32)}`;
}

/**
 * Records a state change. Idempotent: the same (document, type, subject)
 * always maps to the same eventId and is recorded only once.
 */
export async function emitEvent({ docId, type, subject = '', signerEmail }) {
  const eventId = eventIdFor(docId, type, subject);
  try {
    await withLock(`event:${eventId}`, async () => {
      const existing = new Parse.Query('micrxn_Event');
      existing.equalTo('EventId', eventId);
      if (await existing.first({ useMasterKey: true })) return;
      const eventAt = new Date().toISOString();
      const body = { eventId, providerDocumentId: docId, eventAt, type };
      if (signerEmail) body.signerEmail = signerEmail;
      const row = new Parse.Object('micrxn_Event');
      row.set('EventId', eventId);
      row.set('DocId', docId);
      row.set('Type', type);
      row.set('EventAt', eventAt);
      row.set('RawBody', JSON.stringify(body));
      row.set('Attempts', 0);
      row.set('NextAttemptAt', new Date());
      row.setACL(new Parse.ACL());
      await row.save(null, { useMasterKey: true });
    });
  } catch (err) {
    // another process recorded the same state change first: nothing to do
    if (err?.code !== Parse.Error.DUPLICATE_VALUE) {
      console.error('micrxn event enqueue failed (the start-up reconciliation will retry):', type, docId, err?.message);
    }
  }
  setImmediate(() => dispatchDue().catch(() => {}));
  return eventId;
}

async function deliver(row) {
  const url = config.webhookUrl();
  const secret = config.webhookSecret();
  const rawBody = row.get('RawBody');
  const t = Date.now();
  const signature = hmacHex(secret, `${t}.${rawBody}`);
  const attempts = (row.get('Attempts') || 0) + 1;
  let status = 'error';
  try {
    const res = await axios.post(url, rawBody, {
      headers: { 'Content-Type': 'application/json', [SIGNATURE_HEADER]: `t=${t},v1=${signature}` },
      timeout: 10000,
      maxRedirects: 0,
      validateStatus: () => true,
      transformRequest: [data => data],
    });
    status = String(res.status);
    if (res.status >= 200 && res.status < 300) {
      row.set('DeliveredAt', new Date());
      row.set('Attempts', attempts);
      row.set('LastStatus', status);
      await row.save(null, { useMasterKey: true });
      return;
    }
  } catch (err) {
    status = `error:${err?.code || 'network'}`;
  }
  row.set('Attempts', attempts);
  row.set('LastStatus', status);
  if (attempts >= MAX_ATTEMPTS) {
    // Giving up is never silent. The consumer is expected to poll the status
    // snapshot; this line is what an operator alerts on.
    row.set('GaveUpAt', new Date());
    console.error(`micrxn webhook gave up after ${attempts} attempts: ${row.get('EventId')} ${row.get('Type')} ${row.get('DocId')} last=${status}`);
  }
  const wait = BACKOFF_SECONDS[Math.min(attempts - 1, BACKOFF_SECONDS.length - 1)];
  row.set('NextAttemptAt', new Date(Date.now() + wait * 1000));
  await row.save(null, { useMasterKey: true });
}

export async function dispatchDue() {
  if (running || !config.webhookUrl() || !config.webhookSecret()) return;
  running = true;
  try {
    const query = new Parse.Query('micrxn_Event');
    query.doesNotExist('DeliveredAt');
    query.lessThanOrEqualTo('NextAttemptAt', new Date());
    query.lessThan('Attempts', MAX_ATTEMPTS);
    query.ascending('createdAt');
    query.limit(25);
    const rows = await query.find({ useMasterKey: true });
    for (const row of rows) await deliver(row);
  } finally {
    running = false;
  }
}

// Documents whose deadline passed get one document.expired event.
async function sweepExpired() {
  const query = new Parse.Query('contracts_Document');
  query.lessThanOrEqualTo('ExpiryDate', new Date());
  query.notEqualTo('IsCompleted', true);
  query.notEqualTo('IsDeclined', true);
  query.notEqualTo('MicrxnExpiredNotified', true);
  query.exists('OriginalSha256');
  query.exists('Signers');
  query.select(['objectId']);
  query.limit(50);
  const docs = await query.find({ useMasterKey: true });
  for (const doc of docs) {
    await emitEvent({ docId: doc.id, type: 'document.expired' });
    await destroySignerSessions({ docId: doc.id });
    const update = new Parse.Object('contracts_Document');
    update.id = doc.id;
    update.set('MicrxnExpiredNotified', true);
    await update.save(null, { useMasterKey: true });
  }
}

// State changes whose event was never recorded (a crash or a failed insert
// between the document save and the enqueue) are recorded now. Event ids are
// derived from the state change, so this never duplicates an event.
export async function reconcileEvents() {
  const query = new Parse.Query('contracts_Document');
  query.exists('OriginalSha256');
  query.exists('Signers');
  query.greaterThan('updatedAt', new Date(Date.now() - 30 * 86400000));
  query.descending('updatedAt');
  query.include('Signers');
  query.limit(500);
  const docs = await query.find({ useMasterKey: true });
  for (const row of docs) {
    const doc = row.toJSON();
    if (doc.MicrxnService !== true) continue;
    const emails = new Map((doc.Signers || []).map(s => [s.objectId, s.Email]));
    await emitEvent({ docId: doc.objectId, type: 'document.sent' });
    for (const a of Array.isArray(doc.AuditTrail) ? doc.AuditTrail : []) {
      const id = a?.UserPtr?.objectId;
      if (!id) continue;
      if (a.ViewedOn) await emitEvent({ docId: doc.objectId, type: 'signer.viewed', subject: id, signerEmail: emails.get(id) });
      if (a.Activity === 'Signed') await emitEvent({ docId: doc.objectId, type: 'signer.signed', subject: id, signerEmail: emails.get(id) });
    }
    if (doc.IsCompleted === true) await emitEvent({ docId: doc.objectId, type: 'document.completed' });
    if (doc.IsDeclined === true) await emitEvent({ docId: doc.objectId, type: doc.DeclineKind === 'REVOKED' ? 'document.revoked' : 'document.declined' });
  }
}

export function startEventWorker() {
  if (timer) return;
  reconcileEvents().catch(err => console.error('micrxn event reconciliation failed:', err?.message));
  // documents whose deadline passed while the server was down are marked now
  sweepExpired().catch(err => console.log('micrxn expiry sweep error:', err?.message));
  let tick = 0;
  timer = setInterval(() => {
    tick += 1;
    dispatchDue().catch(err => console.log('micrxn webhook dispatch error:', err?.message));
    if (tick % 6 === 0) sweepExpired().catch(err => console.log('micrxn expiry sweep error:', err?.message));
  }, 5000);
  timer.unref?.();
}
