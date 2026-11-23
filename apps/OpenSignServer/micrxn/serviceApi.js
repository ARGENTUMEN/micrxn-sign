// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: service API for a backend (no end-user session).
//
// Mounted by the server at /micrxn/v1. Every request must carry
//   Authorization: Bearer <MICRXN_SERVICE_TOKEN>
// The token is compared in constant time. With no token configured the API
// answers 503 and nothing else.
import express from 'express';
import { config } from './config.js';
import { ComposeError, assertComposable, assertWidgetsFit, inspectPdf } from './compose.js';
import { ensureContact } from './contacts.js';
import { emitEvent } from './events.js';
import { readStoredFile, storeFile } from './files.js';
import { createSignLink, signLinksForDocument } from './links.js';
import { buildSnapshot, loadDocument } from './status.js';
import { destroySignerSessions, isExpired, participantPlaceholders, placeholderSignerId } from './actors.js';
import { normalizeEmail, pointer, safeEqual, sha256Hex, stableStringify, withLock } from './util.js';
import { enqueueInvitation, invitationsForDocument } from './invitations.js';

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BLOCK_COLORS = ['#93a3db', '#e6c3db', '#c0e3d0', '#f5d7a3', '#b4d2f0', '#e3c0c0'];

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const fail = (status, code, message) => {
  throw new ApiError(status, code, message);
};

function authenticate(req, res, next) {
  const expected = config.serviceToken();
  if (!expected || expected.length < 32) {
    return res.status(503).json({ error: { code: 'service_api_disabled', message: 'Service API is not configured.' } });
  }
  const header = req.headers.authorization || '';
  const presented = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!presented || !safeEqual(presented, expected)) {
    return res.status(401).json({ error: { code: 'unauthorized', message: 'Missing or invalid bearer token.' } });
  }
  return next();
}

const handler = fn => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof ApiError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    }
    if (err instanceof ComposeError) {
      return res.status(422).json({ error: { code: 'unprocessable_document', message: err.message } });
    }
    console.log('micrxn service api error:', err?.message);
    return res.status(500).json({ error: { code: 'internal_error', message: 'Internal error.' } });
  }
};

async function resolveOwner() {
  const query = new Parse.Query('contracts_Users');
  const email = config.serviceOwnerEmail();
  if (email) query.equalTo('Email', email);
  else query.equalTo('UserRole', 'contracts_Admin');
  query.ascending('createdAt');
  const account = await query.first({ useMasterKey: true });
  if (!account?.get('UserId')) fail(503, 'owner_not_configured', 'No owner account exists for service documents.');
  return account;
}

function parseCreateBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'invalid_body', 'A JSON object is required.');
  // Unknown fields are refused: in particular there is no way to name a
  // webhook or callback target in a request (it comes from the environment).
  const known = ['title', 'note', 'pdfBase64', 'signers', 'expiresAt', 'expiresInDays', 'sendEmail'];
  const unknown = Object.keys(body).filter(k => !known.includes(k));
  if (unknown.length > 0) fail(400, 'unknown_field', `Unknown field: ${unknown[0].slice(0, 40)}`);
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title || title.length > 250) fail(400, 'invalid_title', 'title must be 1 to 250 characters.');
  const note = body.note === undefined ? '' : body.note;
  if (typeof note !== 'string' || note.length > 200) fail(400, 'invalid_note', 'note must be at most 200 characters.');
  if (typeof body.pdfBase64 !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(body.pdfBase64)) {
    fail(400, 'invalid_pdf', 'pdfBase64 must be standard base64.');
  }
  const pdf = Buffer.from(body.pdfBase64, 'base64');
  if (pdf.length < 8 || pdf.length > MAX_PDF_BYTES || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') {
    fail(400, 'invalid_pdf', 'pdfBase64 must decode to a PDF of at most 25 MB.');
  }
  if (!Array.isArray(body.signers) || body.signers.length < 1 || body.signers.length > 20) {
    fail(400, 'invalid_signers', 'signers must contain 1 to 20 entries.');
  }
  const seen = new Set();
  const signers = body.signers.map((s, index) => {
    if (!s || typeof s !== 'object' || Object.keys(s).some(k => !['email', 'name', 'order', 'fields'].includes(k))) {
      fail(400, 'unknown_field', `signers[${index}] has an unknown field.`);
    }
    const email = normalizeEmail(s?.email);
    const name = typeof s?.name === 'string' ? s.name.trim() : '';
    if (!EMAIL.test(email) || email.length > 254) fail(400, 'invalid_signers', `signers[${index}].email is invalid.`);
    if (!name || name.length > 120) fail(400, 'invalid_signers', `signers[${index}].name is required.`);
    if (seen.has(email)) fail(400, 'invalid_signers', 'Each signer e-mail may appear once.');
    seen.add(email);
    const order = s.order === undefined ? index + 1 : s.order;
    if (!Number.isInteger(order) || order < 1) fail(400, 'invalid_signers', `signers[${index}].order must be a positive integer.`);
    if (!Array.isArray(s.fields) || s.fields.length < 1 || s.fields.length > 50) {
      fail(400, 'invalid_signers', `signers[${index}].fields must contain 1 to 50 signature fields.`);
    }
    const fields = s.fields.map(f => {
      // `page` is a 1-based number or "last" (resolved against the stored PDF)
      const field = { page: f?.page, x: f?.x, y: f?.y, width: f?.width ?? 150, height: f?.height ?? 60 };
      const pageOk = field.page === 'last' || (Number.isInteger(field.page) && field.page >= 1);
      if (!pageOk || ![field.x, field.y, field.width, field.height].every(n => typeof n === 'number' && Number.isFinite(n)) || field.width <= 0 || field.height <= 0) {
        fail(400, 'invalid_signers', `signers[${index}].fields has an invalid entry.`);
      }
      return field;
    });
    return { email, name, order, fields };
  });
  // Orders are exactly 1..n (in any array position): a gap or a duplicate is
  // an error, not something to renumber silently.
  signers.sort((a, b) => a.order - b.order);
  if (signers.some((s, i) => s.order !== i + 1)) fail(400, 'invalid_signers', 'Signer order values must be exactly 1..n, without gaps or duplicates.');
  let expiresAt;
  if (body.expiresAt !== undefined) {
    expiresAt = new Date(body.expiresAt);
    if (typeof body.expiresAt !== 'string' || Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      fail(400, 'invalid_expiry', 'expiresAt must be a future ISO-8601 timestamp.');
    }
  } else {
    const days = body.expiresInDays === undefined ? 15 : body.expiresInDays;
    if (!Number.isInteger(days) || days < 1 || days > 365) fail(400, 'invalid_expiry', 'expiresInDays must be 1 to 365.');
    expiresAt = new Date(Date.now() + days * 86400000);
  }
  const sendEmail = body.sendEmail === undefined ? false : body.sendEmail;
  if (typeof sendEmail !== 'boolean') fail(400, 'invalid_body', 'sendEmail must be a boolean.');
  return { title, note, pdf, signers, expiresAt, sendEmail };
}

// Resolves `page: "last"` and checks every field against the real pages of
// the PDF: the page must exist and the whole rectangle must lie inside the
// visible page (its crop box, which is the media box unless the PDF crops).
function resolveAndCheckFields(signers, pages) {
  signers.forEach((s, i) => {
    s.fields.forEach((f, j) => {
      if (f.page === 'last') f.page = pages.length;
      const page = pages[f.page - 1];
      const where = `signers[${i}].fields[${j}]`;
      if (!page) fail(400, 'invalid_signers', `${where}: page ${f.page} does not exist (the document has ${pages.length}).`);
      if (f.x < 0 || f.y < 0 || f.x + f.width > page.width + 0.5 || f.y + f.height > page.height + 0.5) {
        fail(400, 'invalid_signers', `${where}: the field lies outside page ${f.page} (${Math.round(page.width)} x ${Math.round(page.height)} points).`);
      }
    });
  });
}

function buildPlaceholders(signers, contacts) {
  return signers.map((s, i) => {
    const byPage = new Map();
    s.fields.forEach((f, j) => {
      if (!byPage.has(f.page)) byPage.set(f.page, []);
      byPage.get(f.page).push({
        xPosition: f.x,
        yPosition: f.y,
        isStamp: false,
        key: 100000 + i * 100 + j,
        scale: 1,
        zIndex: 1,
        type: 'signature',
        options: { name: `signature-${j + 1}`, status: 'required' },
        Width: f.width,
        Height: f.height,
      });
    });
    return {
      signerObjId: contacts[i].id,
      signerPtr: pointer('contracts_Contactbook', contacts[i].id),
      Role: 'signer',
      Id: 1001 + i,
      blockColor: BLOCK_COLORS[i % BLOCK_COLORS.length],
      email: s.email,
      placeHolder: [...byPage.entries()].sort((a, b) => a[0] - b[0]).map(([pageNumber, pos]) => ({ pageNumber, pos })),
    };
  });
}

async function describe(docId, extra = {}) {
  const doc = await loadDocument(docId);
  if (!doc) fail(404, 'not_found', 'Document not found.');
  const snapshot = buildSnapshot(doc.toJSON());
  const links = await signLinksForDocument(docId);
  const byEmail = new Map(links.map(l => [l.email, l.url]));
  // invitation: null when no invitation mail was ever queued for that signer
  const invitations = await invitationsForDocument(docId);
  const contactIds = participantPlaceholders(doc.get('Placeholders')).map(placeholderSignerId);
  snapshot.signers = snapshot.signers.map((s, i) => {
    const inv = invitations.get(contactIds[i]);
    return { ...s, signingUrl: byEmail.get(s.email) || null, invitation: inv ? { status: inv.status, lastAttemptAt: inv.lastAttemptAt, attempts: inv.attempts } : null };
  });
  return { ...snapshot, ...extra };
}

const findIdempotencyRow = keyHash => {
  const find = new Parse.Query('micrxn_Idempotency');
  find.equalTo('KeyHash', keyHash);
  return find.first({ useMasterKey: true });
};

// How long an unfinished create may still be "in flight" before its key is
// considered abandoned (MICRXN_IDEMPOTENCY_PENDING_SECONDS, default 30).
const pendingSeconds = () => {
  const n = Number.parseInt(process.env.MICRXN_IDEMPOTENCY_PENDING_SECONDS || '', 10);
  return Number.isFinite(n) ? Math.min(600, Math.max(5, n)) : 30;
};
const isStale = row => Date.now() - new Date(row.updatedAt).getTime() > pendingSeconds() * 1000;

// Test-only fault injection. It does nothing unless the server was started
// with MICRXN_TEST_FAULTS=true AND the request names the fault point, so a
// production deployment (which never sets that variable) ignores the header.
function testFault(req, point) {
  if (process.env.MICRXN_TEST_FAULTS === 'true' && req.headers['x-micrxn-test-fault'] === point) {
    console.error(`micrxn TEST FAULT: exiting at ${point}`);
    process.exit(86);
  }
}

// Second half of a create: links, then the key is marked done.
async function finishCreate(row, saved) {
  const roster = saved.get('MicrxnRoster') || [];
  const existing = new Set((await signLinksForDocument(saved.id)).map(l => l.contactId));
  for (const r of roster) {
    if (!existing.has(r.contactId)) {
      await createSignLink({ docId: saved.id, contactId: r.contactId, email: r.email, expiresAt: saved.get('ExpiryDate') });
    }
  }
  row.set('DocId', saved.id);
  row.set('State', 'done');
  await row.save(null, { useMasterKey: true });
  if (saved.get('IsSendMail') === true && roster[0]) await enqueueInvitation({ docId: saved.id, contactId: roster[0].contactId });
}

// A key left "pending" by a process that died: if its document was already
// saved the create is completed from that document; otherwise null.
async function completePending(row) {
  const orphan = new Parse.Query('contracts_Document');
  orphan.equalTo('MicrxnIdempotencyKeyHash', row.get('KeyHash'));
  const saved = await orphan.first({ useMasterKey: true });
  if (!saved) return null;
  await finishCreate(row, saved);
  return saved;
}

async function createDocument(req, res) {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || !/^[\x21-\x7e]{8,200}$/.test(key)) {
    fail(400, 'idempotency_key_required', 'Idempotency-Key header (8 to 200 visible ASCII characters) is required.');
  }
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) fail(400, 'invalid_body', 'A JSON object is required.');
  const bodySha256 = sha256Hex(stableStringify(req.body));
  const keyHash = sha256Hex(key);
  const reuse = () => fail(409, 'idempotency_key_reuse', 'This Idempotency-Key was already used with a different request body.');
  const replay = async row => {
    if (row.get('BodySha256') !== bodySha256) reuse();
    return res.status(200).json(await describe(row.get('DocId'), { idempotentReplay: true }));
  };
  // document.sent is announced only after the create is durably complete
  // (document, links and idempotency key saved) and its response has been
  // written. If the process dies in between, the start-up reconciliation
  // records the event.
  const announceAfterResponse = docId => res.once('finish', () => emitEvent({ docId, type: 'document.sent' }));
  await withLock(`idem:${keyHash}`, async () => {
    // A finished request is replayed before anything time-dependent is
    // validated again (an `expiresAt` that has passed since must not turn a
    // replay into an error).
    let row = await findIdempotencyRow(keyHash);
    if (row?.get('State') === 'done') return replay(row);
    if (row) {
      if (row.get('BodySha256') !== bodySha256) reuse();
      // An earlier attempt with this key did not finish.
      const resumed = await completePending(row);
      if (resumed) {
        announceAfterResponse(resumed.id);
        return res.status(201).json(await describe(resumed.id, { idempotentReplay: false }));
      }
      if (!isStale(row)) fail(409, 'idempotency_in_progress', 'A request with this Idempotency-Key is still being processed.');
      await row.destroy({ useMasterKey: true });
      row = null;
    }
    const input = parseCreateBody(req.body);
    const pages = await inspectPdf(input.pdf);
    resolveAndCheckFields(input.signers, pages);
    row = new Parse.Object('micrxn_Idempotency');
    row.set('KeyHash', keyHash);
    row.set('BodySha256', bodySha256);
    row.set('State', 'pending');
    row.setACL(new Parse.ACL());
    try {
      await row.save(null, { useMasterKey: true });
    } catch (err) {
      if (err?.code !== Parse.Error.DUPLICATE_VALUE) throw err;
      // The unique index says another process owns this key right now.
      for (let i = 0; i < 40; i++) {
        await new Promise(resolve => setTimeout(resolve, 250));
        const other = await findIdempotencyRow(keyHash);
        if (other?.get('State') === 'done') return replay(other);
      }
      fail(409, 'idempotency_in_progress', 'A request with this Idempotency-Key is still being processed.');
    }
    testFault(req, 'crash-before-document-save');
    const owner = await resolveOwner();
    const ownerUserId = owner.get('UserId').id;
    const tenantId = owner.get('TenantId')?.id;
    const contacts = [];
    for (const s of input.signers) contacts.push(await ensureContact({ ownerUserId, tenantId, email: s.email, name: s.name }));
    const placeholders = buildPlaceholders(input.signers, contacts);
    assertComposable(placeholders);
    assertWidgetsFit(placeholders, pages);
    // who signs, as stated in this request: frozen on the document
    const roster = input.signers.map((s, i) => ({ contactId: contacts[i].id, email: s.email, name: s.name, order: i + 1 }));
    const url = await storeFile('original.pdf', input.pdf);
    const doc = new Parse.Object('contracts_Document');
    doc.set('Name', input.title);
    if (input.note) doc.set('Note', input.note);
    doc.set('URL', url);
    doc.set('SignedUrl', url);
    doc.set('OriginalSha256', sha256Hex(input.pdf));
    doc.set('ExtUserPtr', pointer('contracts_Users', owner.id));
    doc.set('CreatedBy', pointer('_User', ownerUserId));
    doc.set('Signers', contacts.map(c => pointer('contracts_Contactbook', c.id)));
    doc.set('Placeholders', placeholders);
    doc.set('MicrxnRoster', roster);
    doc.set('MicrxnIdempotencyKeyHash', keyHash);
    doc.set('SentToOthers', true);
    doc.set('SendinOrder', true);
    doc.set('SendInOrderStrict', true);
    doc.set('IsEnableOTP', true);
    doc.set('IsTourEnabled', false);
    doc.set('AllowModifications', false);
    doc.set('AutomaticReminders', false);
    doc.set('NotifyOnSignatures', false);
    doc.set('IsSendMail', input.sendEmail);
    doc.set('TimeToCompleteDays', Math.max(1, Math.ceil((input.expiresAt.getTime() - Date.now()) / 86400000)));
    doc.set('ExpiryDate', input.expiresAt);
    doc.set('MicrxnService', true);
    doc.set('DocSentAt', new Date());
    doc.set('OriginIp', 'service-api');
    // The access list is part of the very first save: the owner reads and
    // writes, each signer reads, nobody else does anything.
    const acl = new Parse.ACL();
    acl.setPublicReadAccess(false);
    acl.setPublicWriteAccess(false);
    acl.setReadAccess(ownerUserId, true);
    acl.setWriteAccess(ownerUserId, true);
    for (const c of contacts) {
      const signerUser = c.get('UserId');
      acl.setReadAccess(signerUser.id || signerUser.objectId, true);
    }
    doc.setACL(acl);
    const saved = await doc.save(null, { useMasterKey: true });
    testFault(req, 'crash-after-document-save');
    await finishCreate(row, saved);
    announceAfterResponse(saved.id);
    return res.status(201).json(await describe(saved.id, { idempotentReplay: false }));
  });
}

// Read-only lookup by the exact Idempotency-Key. Nothing is listed and
// nothing is revealed without the key.
async function lookupByKey(req, res) {
  const key = req.query?.idempotencyKey;
  if (typeof key !== 'string' || !/^[\x21-\x7e]{8,200}$/.test(key)) fail(404, 'not_found', 'Not found.');
  const keyHash = sha256Hex(key);
  await withLock(`idem:${keyHash}`, async () => {
    const row = await findIdempotencyRow(keyHash);
    if (!row) fail(404, 'not_found', 'Not found.');
    if (row.get('State') === 'done') {
      return res.status(200).json({ state: 'completed', ...(await describe(row.get('DocId'))) });
    }
    const resumed = await completePending(row);
    if (resumed) {
      res.once('finish', () => emitEvent({ docId: resumed.id, type: 'document.sent' }));
      return res.status(200).json({ state: 'completed', ...(await describe(resumed.id)) });
    }
    if (isStale(row)) {
      // abandoned before any document was saved: the key is free again
      await row.destroy({ useMasterKey: true });
      fail(404, 'not_found', 'Not found.');
    }
    return res.status(200).json({ state: 'pending' });
  });
}

async function downloadFile(req, res, kind) {
  const doc = await loadDocument(req.params.id);
  if (!doc) fail(404, 'not_found', 'Document not found.');
  const json = doc.toJSON();
  if (json.IsCompleted !== true) fail(409, 'not_completed', 'The document is not completed.');
  const url = kind === 'signed' ? json.SignedUrl : json.CertificateUrl;
  const expected = kind === 'signed' ? json.DocumentHash : json.CertificateSha256;
  if (!url || !expected) fail(409, 'not_ready', 'The file is not available yet.');
  const bytes = await readStoredFile(url);
  const actual = sha256Hex(bytes);
  if (actual !== expected) fail(500, 'integrity_error', 'Stored file does not match its recorded SHA-256.');
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Length', String(bytes.length));
  res.set('X-Micrxn-Sha256', actual);
  res.set('Content-Disposition', `attachment; filename="${kind === 'signed' ? 'signed' : 'certificate'}-${doc.id}.pdf"`);
  res.set('Cache-Control', 'no-store');
  return res.status(200).send(bytes);
}

async function revokeDocument(req, res) {
  const id = req.params.id;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 500) : '';
  await withLock(`doc:${id}`, async () => {
    const doc = await loadDocument(id);
    if (!doc) fail(404, 'not_found', 'Document not found.');
    const json = doc.toJSON();
    if (json.IsCompleted === true) fail(409, 'already_completed', 'A completed document cannot be revoked.');
    if (json.IsDeclined === true && json.DeclineKind !== 'REVOKED') fail(409, 'already_declined', 'The document was declined by a signer.');
    if (json.IsDeclined !== true) {
      if (isExpired(json)) fail(409, 'already_expired', 'The document has expired.');
      const update = new Parse.Object('contracts_Document');
      update.id = id;
      update.set('IsDeclined', true);
      update.set('DeclineKind', 'REVOKED');
      update.set('DeclineReason', reason);
      update.set('DeclinedAt', new Date().toISOString());
      await update.save(null, { useMasterKey: true });
      await destroySignerSessions({ docId: id });
      await emitEvent({ docId: id, type: 'document.revoked' });
    }
  });
  return res.status(200).json(await describe(id));
}

// Sends the invitation again to the signer whose turn it is.
const resendMinSeconds = () => {
  const n = Number.parseInt(process.env.MICRXN_RESEND_MIN_SECONDS || '', 10);
  return Number.isFinite(n) ? Math.min(3600, Math.max(1, n)) : 60;
};
async function resendInvitation(req, res) {
  const id = req.params.id;
  const order = Number(req.params.order);
  await withLock(`doc:${id}`, async () => {
    const doc = await loadDocument(id);
    if (!doc) fail(404, 'not_found', 'Document not found.');
    const snapshot = buildSnapshot(doc.toJSON());
    if (!Number.isInteger(order) || !snapshot.signers[order - 1]) fail(404, 'not_found', 'No signer with that order.');
    if (['COMPLETED', 'DECLINED', 'REVOKED', 'EXPIRED'].includes(snapshot.status)) fail(409, 'document_closed', `The document is ${snapshot.status}.`);
    const next = snapshot.signers.find(s => s.status !== 'SIGNED');
    if (!next || next.order !== order) fail(409, 'not_signers_turn', 'An invitation can be resent only to the signer whose turn it is.');
    const contactId = participantPlaceholders(doc.get('Placeholders')).map(placeholderSignerId)[order - 1];
    const current = (await invitationsForDocument(id)).get(contactId);
    if (current?.enqueuedAt && Date.now() - new Date(current.enqueuedAt).getTime() < resendMinSeconds() * 1000) {
      res.set('Retry-After', String(resendMinSeconds()));
      fail(429, 'resend_rate_limited', 'An invitation was queued for this signer moments ago.');
    }
    await enqueueInvitation({ docId: id, contactId });
  });
  return res.status(200).json(await describe(id));
}

export function createServiceRouter() {
  const router = express.Router();
  router.use(authenticate);
  // Bodies are read only after the bearer token was accepted: 40 MB for the
  // create call (a 25 MB PDF in base64), 16 KB for everything else.
  const small = express.json({ limit: '16kb' });
  const large = express.json({ limit: '40mb' });
  router.use((req, res, next) => (req.method === 'POST' && req.path === '/documents' ? large : small)(req, res, next));
  router.use((err, req, res, next) =>
    err ? res.status(err.type === 'entity.too.large' ? 413 : 400).json({ error: { code: err.type === 'entity.too.large' ? 'body_too_large' : 'invalid_body', message: 'Request body rejected.' } }) : next()
  );
  router.get('/ping', (req, res) => res.json({ ok: true }));
  router.get('/documents', handler(lookupByKey));
  router.post('/documents', handler(createDocument));
  router.get('/documents/:id', handler(async (req, res) => res.json(await describe(req.params.id))));
  router.get('/documents/:id/signed.pdf', handler((req, res) => downloadFile(req, res, 'signed')));
  router.get('/documents/:id/certificate.pdf', handler((req, res) => downloadFile(req, res, 'certificate')));
  router.post('/documents/:id/revoke', handler(revokeDocument));
  router.post('/documents/:id/signers/:order/resend', handler(resendInvitation));
  router.use((req, res) => res.status(404).json({ error: { code: 'not_found', message: 'Unknown route.' } }));
  return router;
}
