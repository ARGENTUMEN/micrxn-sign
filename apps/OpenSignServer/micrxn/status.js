// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: the status snapshot a backend reads.
import { isExpired, participantPlaceholders, placeholderSignerId } from './actors.js';
import { isoMs } from './util.js';

export const DOCUMENT_STATUS = ['SENT', 'VIEWED', 'PARTIALLY_SIGNED', 'COMPLETED', 'DECLINED', 'REVOKED', 'EXPIRED'];
export const SIGNER_STATUS = ['PENDING', 'VIEWED', 'SIGNED', 'DECLINED'];

// `doc` is the JSON form of contracts_Document with Signers included.
export function buildSnapshot(doc) {
  const trail = Array.isArray(doc.AuditTrail) ? doc.AuditTrail : [];
  const signersById = new Map((Array.isArray(doc.Signers) ? doc.Signers : []).map(s => [s.objectId, s]));
  const declined = doc.IsDeclined === true;
  const revoked = declined && doc.DeclineKind === 'REVOKED';
  const signers = participantPlaceholders(doc.Placeholders).map((p, index) => {
    const contactId = placeholderSignerId(p);
    // identity as frozen at creation when available; the contact row is mutable
    const frozen = (Array.isArray(doc.MicrxnRoster) ? doc.MicrxnRoster : []).find(r => r.contactId === contactId);
    const contact = frozen ? { Email: frozen.email, Name: frozen.name } : signersById.get(contactId) || {};
    const entry = trail.find(a => a?.UserPtr?.objectId === contactId) || {};
    const signedAt = entry.Activity === 'Signed' ? isoMs(entry.SignedOn) : null;
    const viewedAt = isoMs(entry.ViewedOn);
    let status = 'PENDING';
    if (signedAt) status = 'SIGNED';
    else if (declined && !revoked && doc.DeclinedByContactId === contactId) status = 'DECLINED';
    else if (viewedAt) status = 'VIEWED';
    return { email: contact.Email || p.email || '', name: contact.Name || '', order: index + 1, status, viewedAt, signedAt };
  });
  let status = 'SENT';
  if (doc.IsCompleted === true) status = 'COMPLETED';
  else if (revoked) status = 'REVOKED';
  else if (declined) status = 'DECLINED';
  else if (isExpired(doc)) status = 'EXPIRED';
  else if (signers.some(s => s.status === 'SIGNED')) status = 'PARTIALLY_SIGNED';
  else if (signers.some(s => s.status === 'VIEWED')) status = 'VIEWED';
  const completed = status === 'COMPLETED';
  return {
    providerDocumentId: doc.objectId,
    title: doc.Name || '',
    status,
    // signers act strictly one after another, in `order`
    signingOrder: 'sequential',
    originalSha256: doc.OriginalSha256 || null,
    signedPdfSha256: completed ? doc.DocumentHash || null : null,
    certificateSha256: completed ? doc.CertificateSha256 || null : null,
    createdAt: isoMs(doc.createdAt),
    expiresAt: isoMs(doc.ExpiryDate),
    completedAt: completed ? isoMs(doc.CompletedAt) : null,
    declinedAt: declined && !revoked ? isoMs(doc.DeclinedAt) : null,
    revokedAt: revoked ? isoMs(doc.DeclinedAt) : null,
    reason: declined ? doc.DeclineReason || '' : null,
    signers,
  };
}

export async function loadDocument(docId) {
  if (typeof docId !== 'string' || !/^[A-Za-z0-9]{6,32}$/.test(docId)) return null;
  const query = new Parse.Query('contracts_Document');
  query.include('Signers,ExtUserPtr,ExtUserPtr.TenantId,CreatedBy');
  query.notEqualTo('IsArchive', true);
  query.equalTo('objectId', docId);
  return (await query.first({ useMasterKey: true })) || null;
}
