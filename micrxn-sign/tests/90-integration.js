// SPDX-License-Identifier: AGPL-3.0-only
// Checks added after a consumer was integrated against the service API:
// lookup by idempotency key, explicit ordering, contiguous orders, webhook
// after the response, page "last" and field bounds, invitation status and
// resend.
'use strict';
const fs = require('node:fs');
const L = require('./lib.js');
const { call, fn, svc, check, finish, createDoc, otpLogin, sleep } = L;
const A = 'signer.a@example.test';
const B = 'signer.b@example.test';
const hook = () => { try { return fs.readFileSync(`${L.EVIDENCE}/webhook.log`, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const create = (label, body, key) => svc(label, 'POST', '/documents', body, { 'Idempotency-Key': key || `fk-int-${label.replace(/[^A-Za-z0-9]+/g, '-')}-${Date.now()}` }, { quiet: true });
const field = (page, x = 72, y = 500) => ({ page, x, y, width: 150, height: 60 });
const one = (fields, over = {}) => ({ ...L.createBody({ tag: over.tag || 'INT', pdf: over.pdf }), signers: [{ email: A, name: 'Signer Alpha', order: 1, fields }] });

(async () => {
  // ---------- lookup by idempotency key ---------------------------------
  const key = `fk-lookup-${Date.now()}`;
  const tBefore = Date.now();
  // sent byte-for-byte so that the moment the last byte of the response arrived is known
  const rawMade = await L.rawRequest(`${L.SVC}/documents`, { method: 'POST', headers: { ...L.SVCH(), 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(L.createBody({ tag: 'INT lookup' })) });
  const made = { status: rawMade.status, json: JSON.parse(rawMade.text) };
  const tResponse = rawMade.endedAt;
  const q = k => svc(`lookup ${k === key ? 'by the exact key' : 'by another key'}`, 'GET', `/documents?idempotencyKey=${encodeURIComponent(k)}`, undefined, {}, { quiet: true });
  const hit = await q(key);
  const miss = await q(`${key}x`);
  const missCase = await q(key.toUpperCase());
  const noParam = await svc('GET /documents without a key', 'GET', '/documents', undefined, {}, { quiet: true });
  const noAuth = await call('lookup without the bearer token', 'GET', `${L.SVC}/documents?idempotencyKey=${encodeURIComponent(key)}`, {}, undefined, { quiet: true });
  check('LOOKUP', 'GET /documents?idempotencyKey=<key> returns the document for the exact key, 404 for any other key and without a key, 401 without the token', made.status === 201 && hit.status === 200 && hit.json?.state === 'completed' && hit.json?.providerDocumentId === made.json?.providerDocumentId && hit.json?.originalSha256 === made.json?.originalSha256 && miss.status === 404 && missCase.status === 404 && noParam.status === 404 && noAuth.status === 401, `${hit.status}/${hit.json?.state} other=${miss.status}/${missCase.status} none=${noParam.status} noauth=${noAuth.status}`);

  // ---------- explicit ordering ------------------------------------------
  const wish = await create('ordering wish', { ...L.createBody({ tag: 'INT wish' }), signingOrder: 'parallel' });
  check('ORDER-FIELD', 'the snapshot states signingOrder "sequential"; an ordering wish in the create body is still an unknown field', made.json?.signingOrder === 'sequential' && hit.json?.signingOrder === 'sequential' && wish.status === 400 && wish.json?.error?.code === 'unknown_field', `${made.json?.signingOrder} wish=${wish.status}/${wish.json?.error?.code}`);
  const two = orders => ({ ...L.createBody({ tag: `INT orders ${orders.join('-')}` }), signers: [{ email: A, name: 'Signer Alpha', order: orders[0], fields: [field(1)] }, { email: B, name: 'Signer Beta', order: orders[1], fields: [field(1, 292)] }] });
  const gap = await create('orders 1 and 3', two([1, 3]));
  const high = await create('orders 2 and 3', two([2, 3]));
  const reversed = await create('orders 2 and 1 (array order differs)', two([2, 1]));
  check('ORDER-CONTIGUOUS', 'signer orders must be exactly 1..n: gaps are refused, 1..n in any array position is accepted and reported in order', gap.status === 400 && gap.json?.error?.code === 'invalid_signers' && high.status === 400 && reversed.status === 201 && reversed.json?.signers?.map(s => `${s.order}:${s.email}`).join() === `1:${B},2:${A}`, `${gap.status}/${high.status}/${reversed.status} ${reversed.json?.signers?.map(s => `${s.order}:${s.email}`).join()}`);

  // ---------- document.sent after the response ---------------------------
  await sleep(2500);
  const firstSent = hook().find(r => r.body?.providerDocumentId === made.json?.providerDocumentId && r.body?.type === 'document.sent');
  check('SENT-AFTER-RESPONSE', 'document.sent is delivered only after the create response was written', Boolean(firstSent) && new Date(firstSent.receivedAt).getTime() >= tResponse, `request ${new Date(tBefore).toISOString()} response ${new Date(tResponse).toISOString()} first delivery ${firstSent?.receivedAt}`);

  // ---------- field placement ---------------------------------------------
  const twoPages = L.makePdf('Two page contract', 2);
  const last = await create('field on page "last" of a 2-page PDF', one([field('last')], { tag: 'INT last', pdf: twoPages }));
  let placed = '';
  if (last.status === 201) {
    const a = await otpLogin(A, last.json.signers[0].signingUrl, 'A on INT last');
    const doc = (await fn('getDocument INT last', 'getDocument', { docId: last.json.providerDocumentId }, { sessiontoken: a.session }, { quiet: true })).json?.result;
    placed = String(doc?.Placeholders?.[0]?.placeHolder?.[0]?.pageNumber);
  }
  const outside = await create('field hanging off the right edge', one([field(1, 500, 500)], { tag: 'INT outside' }));
  const below = await create('field below the bottom edge', one([field(1, 72, 760)], { tag: 'INT below' }));
  const noPage = await create('field on page 3 of a 2-page PDF', one([field(3)], { tag: 'INT page3', pdf: twoPages }));
  const badPage = await create('field on page "first"', one([field('first')], { tag: 'INT first' }));
  const inside = await create('field exactly inside (control)', one([field(1, 462, 732)], { tag: 'INT inside' }));
  const all400 = [outside, below, noPage, badPage].every(r => r.status === 400 && r.json?.error?.code === 'invalid_signers');
  check('FIELD-PLACEMENT', 'page "last" resolves to the last page of the stored PDF; a field outside its page or on a missing page is 400 invalid_signers; a field inside is accepted', last.status === 201 && placed === '2' && all400 && inside.status === 201, `last=${last.status} page=${placed} outside=${outside.status}/${outside.json?.error?.code} below=${below.status} page3=${noPage.status} "first"=${badPage.status} inside=${inside.status}`);

  // ---------- invitation status and resend --------------------------------
  const M = await createDoc('INT invitation', { sendEmail: true, title: `Fork invitation ${Date.now()}` });
  let m;
  for (let i = 0; i < 10; i++) { await sleep(1000); m = await L.status('INT invitation', M.id); if (m.signers?.[0]?.invitation?.status === 'sent') break; }
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  check('INVITATION-STATUS', 'the snapshot reports each signer\'s invitation: sent with one attempt and a timestamp for the first signer, null for a signer not yet invited', m.signers?.[0]?.invitation?.status === 'sent' && m.signers[0].invitation.attempts === 1 && iso.test(m.signers[0].invitation.lastAttemptAt) && m.signers[1].invitation === null, JSON.stringify(m.signers?.map(s => s.invitation)));
  const N = await createDoc('INT resend', { title: `Fork resend ${Date.now()}` });
  const none = await L.status('INT resend before', N.id);
  const resend = (label, id, order, headers) => call(label, 'POST', `${L.SVC}/documents/${id}/signers/${order}/resend`, headers || L.SVCH(), {}, { quiet: true });
  const notTurn = await resend('NEG resend to signer 2 while signer 1 has not signed', N.id, 2);
  const noSigner = await resend('NEG resend to signer 9', N.id, 9);
  const noBearer = await resend('NEG resend without the bearer token', N.id, 1, {});
  const t0 = new Date(Date.now() - 1000);
  const ok = await resend('POS resend to signer 1 (their turn)', N.id, 1);
  const again = await resend('NEG resend again straight away', N.id, 1);
  await sleep(4000);
  const mail = (await (await fetch(`${L.MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${A} subject:"Signature requested"`)}`)).json()).messages.filter(x => new Date(x.Created) >= t0 && x.Subject.includes('Fork resend'));
  const after = await L.status('INT resend after', N.id);
  await svc('revoke INT resend', 'POST', `/documents/${N.id}/revoke`, { reason: 'test' }, {}, { quiet: true });
  await sleep(11000);
  const closed = await resend('NEG resend on a revoked document', N.id, 1);
  check('RESEND', 'resend works only for the signer whose turn it is: 409 otherwise and on a closed document, 404 for no such signer, 401 without the token, 429 when repeated at once; the mail goes out and the status says so', none.signers[0].invitation === null && notTurn.status === 409 && notTurn.json?.error?.code === 'not_signers_turn' && noSigner.status === 404 && noBearer.status === 401 && ok.status === 200 && again.status === 429 && mail.length === 1 && after.signers[0].invitation?.status === 'sent' && closed.status === 409 && closed.json?.error?.code === 'document_closed', `turn=${notTurn.status} none=${noSigner.status} auth=${noBearer.status} ok=${ok.status} again=${again.status} mails=${mail.length} status=${after.signers[0].invitation?.status} closed=${closed.status}/${closed.json?.error?.code}`);
  finish('90-integration');
})().catch(e => { console.error(e); process.exit(2); });
