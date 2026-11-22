// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: who is acting. The acting party is always derived from
// the authenticated session, never from identifiers supplied in the request.
import { pointer } from './util.js';
import { config } from './config.js';

const sessionHeader = request =>
  request?.headers?.sessiontoken || request?.headers?.['x-parse-session-token'] || '';

// Returns the authenticated Parse user or throws. Some upstream client calls
// pass the session in a custom "sessiontoken" header instead of the SDK one.
export async function requireUser(request) {
  if (request?.user) return request.user;
  const token = sessionHeader(request);
  if (token && typeof token === 'string') {
    const query = new Parse.Query(Parse.Session);
    query.equalTo('sessionToken', token);
    query.include('user');
    const session = await query.first({ useMasterKey: true });
    const expiresAt = session?.get('expiresAt');
    const user = session?.get('user');
    if (user && (!expiresAt || new Date(expiresAt).getTime() > Date.now())) {
      request.micrxnSessionToken = token;
      return user;
    }
  }
  throw new Parse.Error(Parse.Error.INVALID_SESSION_TOKEN, 'User is not authenticated.');
}

// The contact (signer) of this document that belongs to the given user.
export function findSignerForUser(doc, userId) {
  if (!userId || !Array.isArray(doc?.Signers)) return null;
  return doc.Signers.find(s => s?.UserId?.objectId === userId) || null;
}

export const isOwner = (doc, userId) => Boolean(userId) && doc?.CreatedBy?.objectId === userId;

// Registered account (has a contracts_Users row) as opposed to a guest contact.
export async function getAccount(userId) {
  if (!userId) return null;
  const query = new Parse.Query('contracts_Users');
  query.equalTo('UserId', pointer('_User', userId));
  return (await query.first({ useMasterKey: true })) || null;
}

export async function requireAccount(request) {
  const user = await requireUser(request);
  const account = await getAccount(user.id);
  if (!account) {
    throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'This action requires a registered account.');
  }
  return { user, account };
}

export const participantPlaceholders = placeholders =>
  Array.isArray(placeholders) ? placeholders.filter(p => p?.Role !== 'prefill') : [];

export const placeholderSignerId = p => p?.signerObjId || p?.signerPtr?.objectId || '';

export const hasSigned = (auditTrail, contactId) =>
  Array.isArray(auditTrail) &&
  auditTrail.some(a => a?.UserPtr?.objectId === contactId && a?.Activity === 'Signed');

export function isExpired(doc, now = Date.now()) {
  const iso = doc?.ExpiryDate?.iso || doc?.ExpiryDate;
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && t <= now;
}

// ---- signer sessions ------------------------------------------------------
// A session obtained with a signing link and a one-time code belongs to one
// document. It is short-lived, it does not open any other document (not even
// one where the same e-mail is a signer) and it is destroyed when the signer
// has acted or the document is closed.
export const sessionTokenOf = request =>
  request?.micrxnSessionToken || request?.user?.getSessionToken?.() || sessionHeader(request) || '';

async function sessionRow(token) {
  if (!token) return null;
  const query = new Parse.Query(Parse.Session);
  query.equalTo('sessionToken', token);
  return (await query.first({ useMasterKey: true })) || null;
}

export async function bindSignerSession(token, { docId, contactId }) {
  const row = await sessionRow(token);
  if (!row) throw new Error('Session not found.');
  row.set('micrxnDocId', docId);
  row.set('micrxnContactId', contactId);
  row.set('expiresAt', new Date(Date.now() + config.sessionLengthSeconds() * 1000));
  await row.save(null, { useMasterKey: true });
}

// Accounts (owners) are not bound to a document; guest signers are.
export async function assertSessionForDocument(request, user, docId) {
  if (await getAccount(user.id)) return 'account';
  const row = await sessionRow(sessionTokenOf(request));
  if (!row || row.get('micrxnDocId') !== docId) {
    throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'This session was not issued for this document.');
  }
  return 'signer';
}

export async function boundDocumentId(request) {
  const row = await sessionRow(sessionTokenOf(request));
  return row?.get('micrxnDocId') || '';
}

// Ends the signer sessions of a document (all of them, or one user's).
export async function destroySignerSessions({ docId, userId }) {
  try {
    const query = new Parse.Query(Parse.Session);
    query.equalTo('micrxnDocId', docId);
    if (userId) query.equalTo('user', pointer('_User', userId));
    query.limit(1000);
    const rows = await query.find({ useMasterKey: true });
    if (rows.length > 0) await Parse.Object.destroyAll(rows, { useMasterKey: true });
  } catch (err) {
    console.error('micrxn session cleanup failed:', err?.message);
  }
}
