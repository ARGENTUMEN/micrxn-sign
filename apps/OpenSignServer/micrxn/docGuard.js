// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: what may change on a document, and sealing of the
// original bytes.
import { bareFileUrl, fileNameFromUrl, readStoredFile } from './files.js';
import { sha256Hex } from './util.js';

// Written by server code only (master key); never by a client session.
const SERVER_ONLY = [
  'AuditTrail',
  'IsCompleted',
  'IsDeclined',
  'DocumentHash',
  'OriginalSha256',
  'CertificateUrl',
  'CertificateSha256',
  'CompletedAt',
  'DeclineKind',
  'DeclineBy',
  'DeclinedAt',
  'DeclinedByContactId',
  'DeclineReason',
  'MicrxnService',
  'MicrxnRoster',
  'MicrxnIdempotencyKeyHash',
  'MicrxnExpiredNotified',
];
// Frozen for everyone but the server once signing has started or ended.
const FROZEN_ONCE_STARTED = ['URL', 'SignedUrl', 'Placeholders', 'Signers', 'SendinOrder', 'SendInOrderStrict', 'ExpiryDate', 'IsEnableOTP', 'ACL'];

const forbidden = message => new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, message);

export async function guardDocumentSave(request) {
  const object = request.object;
  const original = request.original;
  if (!request.master) {
    if (original) {
      const ownerId = original.get('CreatedBy')?.id;
      if (!request.user || request.user.id !== ownerId) {
        throw forbidden('Only the owner can modify a document.');
      }
    }
    for (const key of SERVER_ONLY) {
      if (object.dirty(key)) throw forbidden(`"${key}" is set by the server only.`);
    }
    if (original) {
      const trail = Array.isArray(original.get('AuditTrail')) ? original.get('AuditTrail') : [];
      const started =
        original.get('IsCompleted') === true ||
        original.get('IsDeclined') === true ||
        trail.some(a => a?.Activity === 'Signed');
      if (started) {
        for (const key of FROZEN_ONCE_STARTED) {
          if (object.dirty(key)) throw forbidden(`"${key}" cannot change once signing has started.`);
        }
      }
    }
  }

  // Completion is final, for everyone including server code: the signed
  // file, its hash, the audit trail and (once stored) the certificate of a
  // completed document never change again.
  if (original?.get('IsCompleted') === true) {
    for (const key of ['IsCompleted', 'DocumentHash', 'AuditTrail', 'CompletedAt']) {
      if (object.dirty(key)) throw forbidden(`"${key}" of a completed document is immutable.`);
    }
    if (bareFileUrl(object.get('SignedUrl')) !== bareFileUrl(original.get('SignedUrl'))) {
      throw forbidden('The signed file of a completed document is immutable.');
    }
    if (object.dirty('SignedUrl')) object.set('SignedUrl', original.get('SignedUrl'));
    for (const key of ['CertificateUrl', 'CertificateSha256']) {
      const before = original.get(key);
      if (before && bareFileUrl(object.get(key)) !== bareFileUrl(before)) {
        throw forbidden('The certificate of a completed document is immutable.');
      }
      if (before && object.dirty(key)) object.set(key, before);
    }
  }

  // Sealing: the first time a document is saved with a stored file, the
  // server hashes those bytes itself. From then on neither the hash nor the
  // file the document points at can change, not even with the master key.
  if (original && object.dirty('MicrxnRoster')) throw forbidden('The signer roster is immutable.');
  const sealed = original?.get('OriginalSha256');
  if (sealed) {
    if (object.get('OriginalSha256') !== sealed) throw forbidden('The original hash is immutable.');
    if (bareFileUrl(object.get('URL')) !== bareFileUrl(original.get('URL'))) {
      throw forbidden('The original file of a document is immutable.');
    }
    if (object.dirty('URL')) object.set('URL', original.get('URL'));
    return;
  }
  const url = object.get('URL');
  if (url && fileNameFromUrl(url)) {
    let bytes;
    try {
      bytes = await readStoredFile(url);
    } catch (err) {
      throw new Parse.Error(Parse.Error.VALIDATION_ERROR, 'The original file of the document could not be read.');
    }
    object.set('OriginalSha256', sha256Hex(bytes));
    object.set('URL', bareFileUrl(url));
  } else if (object.get('OriginalSha256')) {
    object.unset('OriginalSha256');
  }
}

export function guardDocumentDelete(request) {
  if (request.master) return;
  const ownerId = request.object.get('CreatedBy')?.id;
  if (!request.user || request.user.id !== ownerId) {
    throw forbidden('Only the owner can delete a document.');
  }
}
