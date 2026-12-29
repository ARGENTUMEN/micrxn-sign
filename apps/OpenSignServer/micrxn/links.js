// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: per-signer signing links carrying an unguessable token.
// Only a hash of the token is stored; the token itself is re-derivable by the
// server from a per-link nonce and a secret key.
import { config, deriveKey } from './config.js';
import { hmacB64Url, randomId, sha256Hex } from './util.js';

const PREFIX = 'msl_';
const tokenOf = (docId, contactId, nonce) =>
  PREFIX + hmacB64Url(deriveKey('sign-link'), `${docId}.${contactId}.${nonce}`);

export const signingUrl = token => `${config.publicAppUrl()}/login/${token}`;

// A link stops working at `expiresAt` (the document's deadline). It only
// identifies the signer and the document: without the one-time code it gives
// access to nothing.
export async function createSignLink({ docId, contactId, email, expiresAt }) {
  const nonce = randomId(16);
  const token = tokenOf(docId, contactId, nonce);
  const row = new Parse.Object('micrxn_SignLink');
  row.set('TokenHash', sha256Hex(token));
  row.set('DocId', docId);
  row.set('ContactId', contactId);
  row.set('Email', email);
  row.set('Nonce', nonce);
  if (expiresAt) row.set('ExpiresAt', new Date(expiresAt));
  row.setACL(new Parse.ACL());
  await row.save(null, { useMasterKey: true });
  return token;
}

export async function resolveSignLink(token) {
  if (typeof token !== 'string' || !/^msl_[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const query = new Parse.Query('micrxn_SignLink');
  query.equalTo('TokenHash', sha256Hex(token));
  const row = await query.first({ useMasterKey: true });
  if (!row) return null;
  const expiresAt = row.get('ExpiresAt');
  if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) return null;
  return { docId: row.get('DocId'), contactId: row.get('ContactId'), email: row.get('Email') };
}

export async function signLinksForDocument(docId) {
  const query = new Parse.Query('micrxn_SignLink');
  query.equalTo('DocId', docId);
  query.limit(100);
  const rows = await query.find({ useMasterKey: true });
  return rows.map(row => ({
    contactId: row.get('ContactId'),
    email: row.get('Email'),
    url: signingUrl(tokenOf(row.get('DocId'), row.get('ContactId'), row.get('Nonce'))),
  }));
}

// One word for the holder of a valid link when nothing can be signed any more
// ('REVOKED', 'DECLINED' or 'UNAVAILABLE'); '' while the document is usable.
export async function closedState(docId) {
  const query = new Parse.Query('contracts_Document');
  query.equalTo('objectId', docId);
  query.notEqualTo('IsArchive', true);
  query.select('IsDeclined', 'DeclineKind');
  const doc = await query.first({ useMasterKey: true });
  if (!doc) return 'UNAVAILABLE';
  if (doc.get('IsDeclined') !== true) return '';
  return doc.get('DeclineKind') === 'REVOKED' ? 'REVOKED' : 'DECLINED';
}
