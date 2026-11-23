// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: invitation e-mails are queued in the database, retried
// with the same backoff as webhooks, and never fail silently: each signer's
// invitation has a status, and giving up raises signer.invitation_failed.
import { BACKOFF_SECONDS, MAX_ATTEMPTS, emitEvent } from './events.js';
import { sendSigningInvitation } from './invite.js';
import { signLinksForDocument } from './links.js';
import { withLock } from './util.js';

let timer = null;
let running = false;

async function findRow(docId, contactId) {
  const query = new Parse.Query('micrxn_Invitation');
  query.equalTo('DocId', docId);
  query.equalTo('ContactId', contactId);
  return query.first({ useMasterKey: true });
}

// Queues (or re-queues) the invitation of one signer.
export async function enqueueInvitation({ docId, contactId }) {
  await withLock(`invite:${docId}:${contactId}`, async () => {
    const row = (await findRow(docId, contactId)) || new Parse.Object('micrxn_Invitation');
    row.set('DocId', docId);
    row.set('ContactId', contactId);
    row.set('Status', 'pending');
    row.set('Attempts', 0);
    row.set('Round', (row.get('Round') || 0) + 1);
    row.set('NextAttemptAt', new Date());
    row.set('EnqueuedAt', new Date().toISOString());
    row.setACL(new Parse.ACL());
    await row.save(null, { useMasterKey: true });
  });
  setImmediate(() => dispatchInvitations().catch(() => {}));
}

// contactId -> { status, lastAttemptAt, attempts } for the status snapshot.
export async function invitationsForDocument(docId) {
  const query = new Parse.Query('micrxn_Invitation');
  query.equalTo('DocId', docId);
  query.limit(100);
  const rows = await query.find({ useMasterKey: true });
  return new Map(rows.map(r => [r.get('ContactId'), { status: r.get('Status'), lastAttemptAt: r.get('LastAttemptAt') || null, attempts: r.get('Attempts') || 0, enqueuedAt: r.get('EnqueuedAt') || null }]));
}

async function attempt(row) {
  const docId = row.get('DocId');
  const contactId = row.get('ContactId');
  const link = (await signLinksForDocument(docId)).find(l => l.contactId === contactId);
  const sent = link ? await sendSigningInvitation({ docId, contactId, url: link.url }) : { ok: false, final: true };
  const attempts = (row.get('Attempts') || 0) + 1;
  row.set('Attempts', attempts);
  row.set('LastAttemptAt', new Date().toISOString());
  if (sent.ok) {
    row.set('Status', 'sent');
  } else if (sent.final || attempts >= MAX_ATTEMPTS) {
    row.set('Status', 'failed');
    console.error(`micrxn invitation gave up after ${attempts} attempts: ${docId} signer ${contactId}`);
  } else {
    row.set('NextAttemptAt', new Date(Date.now() + BACKOFF_SECONDS[Math.min(attempts - 1, BACKOFF_SECONDS.length - 1)] * 1000));
  }
  await row.save(null, { useMasterKey: true });
  if (row.get('Status') === 'failed') {
    await emitEvent({ docId, type: 'signer.invitation_failed', subject: `${contactId}:${row.get('Round') || 1}`, signerEmail: sent.email || link?.email });
  }
}

export async function dispatchInvitations() {
  if (running) return;
  running = true;
  try {
    const query = new Parse.Query('micrxn_Invitation');
    query.equalTo('Status', 'pending');
    query.lessThanOrEqualTo('NextAttemptAt', new Date());
    query.ascending('createdAt');
    query.limit(25);
    const rows = await query.find({ useMasterKey: true });
    for (const row of rows) await attempt(row);
  } finally {
    running = false;
  }
}

export function startInvitationWorker() {
  if (timer) return;
  timer = setInterval(() => dispatchInvitations().catch(err => console.error('micrxn invitation dispatch error:', err?.message)), 5000);
  timer.unref?.();
  dispatchInvitations().catch(() => {});
}
