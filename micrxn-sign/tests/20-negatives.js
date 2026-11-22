// SPDX-License-Identifier: AGPL-3.0-only
// Negative tests. Every case that was accepted by stock v3.2.0 must now be
// refused; each one is paired with a positive control on the same fixture.
'use strict';
const fs = require('node:fs');
const L = require('./lib.js');
const { fn, call, svc, ST, check, finish, refused, createDoc, otpLogin, sign, status, sha256, sleep } = L;
const A = 'signer.a@example.test';
const B = 'signer.b@example.test';
const altered = L.makePdf(L.ALTERED_TEXT).toString('base64');
const ptr = id => ({ __type: 'Pointer', className: 'contracts_Contactbook', objectId: id });

(async () => {
  const admin = await L.adminLogin();
  const AS = ST(admin.sessionToken);

  // ---------- webhook target only from the environment ------------------
  const before = (await call('admin counts documents', 'GET', '/classes/contracts_Document?count=1&limit=0', AS, undefined, { quiet: true })).json.count;
  const hooked = [];
  for (const field of ['webhookUrl', 'callbackUrl', 'webhook', 'notifyUrl']) {
    hooked.push(await svc(`NEG service create carrying ${field}`, 'POST', '/documents', { ...L.createBody({ tag: 'hook field' }), [field]: 'http://attacker.example.test/hook' }, { 'Idempotency-Key': `fk-hookfield-${field}-${Date.now()}` }, { quiet: true }));
  }
  const after = (await call('admin counts documents again', 'GET', '/classes/contracts_Document?count=1&limit=0', AS, undefined, { quiet: true })).json.count;
  check('WEBHOOK-ENV', 'a create request that names a webhook/callback target is rejected and creates nothing', hooked.every(r => r.status === 400 && r.json?.error?.code === 'unknown_field') && before === after, `${hooked.map(r => r.status).join('/')} docs ${before}->${after}`);

  // ---------- X: identity, order, substitution -------------------------
  const X = await createDoc('X negatives');
  const n1 = await fn('N1 getDocument unauthenticated', 'getDocument', { docId: X.id });
  check('N1', 'getDocument without a session is refused', refused(n1), JSON.stringify(n1.json).slice(0, 70));
  const a = await otpLogin(A, X.links[A], 'A on X');
  const b = await otpLogin(B, X.links[B], 'B on X');
  check('OTP-LEN', 'the mailed code has 6 digits', /^\d{6}$/.test(a.code || ''), `digits=${(a.code || '').length}`);
  check('LOGIN-A', 'signer A obtains a session with link token + code (positive control)', Boolean(a.session) && Boolean(b.session));
  const n1p = await fn('POS getDocument as signer A', 'getDocument', { docId: X.id }, { sessiontoken: a.session }, { show: 80 });
  check('N1-pos', 'getDocument works for signer A', n1p.json?.result?.objectId === X.id);
  const n2 = await sign('N2 unauthenticated, userId=A', X.id, null, { userId: a.contactId });
  check('N2', 'signPdf without a session is refused', refused(n2), `code=${n2.json?.code}`);
  const n4 = await sign('N4 B session, own userId, out of order', X.id, b.session, { userId: b.contactId });
  check('N4', 'B cannot sign before A (order enforced)', refused(n4), n4.json?.error?.slice(0, 50));
  const n5 = await sign('N5 B session, userId=A, ALTERED pdf', X.id, b.session, { userId: a.contactId, pdfFile: altered });
  check('N5', 'B cannot sign as A (userId from the request is not trusted)', refused(n5), n5.json?.error);
  const n5b = await sign('N5b B session, no userId, A turn', X.id, b.session, {});
  check('N5b', 'B session with no userId does not sign as A or as the owner', refused(n5b), n5b.json?.error?.slice(0, 50));
  const n6 = await sign('N6 admin session (not a signer), userId=B, ALTERED pdf', X.id, admin.sessionToken, { userId: b.contactId, pdfFile: altered });
  check('N6', 'the administrator cannot sign as a signer', refused(n6), n6.json?.error);
  const n6b = await sign('N6b admin session, no userId (owner path)', X.id, admin.sessionToken, {});
  check('N6b', 'the owner path (no userId) cannot sign a document that has signers', refused(n6b), n6b.json?.error);
  let s = await status('X after refused attempts', X.id);
  check('X-clean', 'no refused attempt left a trace: status SENT, nobody signed', s.status === 'SENT' && s.signers.every(x => x.status === 'PENDING'), s.status);
  const tv = await fn('NEG triggerevent viewed with B session and contactId=A', 'triggerevent', { event: 'viewed', contactId: a.contactId, body: { objectId: X.id } }, { sessiontoken: b.session });
  const tvu = await fn('NEG triggerevent viewed unauthenticated', 'triggerevent', { event: 'viewed', contactId: a.contactId, body: { objectId: X.id } });
  s = await status('X after forged views', X.id);
  check('VIEW-neg', 'a view cannot be recorded for another signer or without a session', s.signers[0].viewedAt === null && s.status === 'SENT', `${tv.json?.result?.message}/${tvu.json?.result?.message}`);
  await fn('POS triggerevent viewed as A', 'triggerevent', { event: 'viewed', contactId: a.contactId, body: { objectId: X.id } }, { sessiontoken: a.session }, { quiet: true });
  s = await status('X after A viewed', X.id);
  check('VIEW-pos', 'A viewing is recorded: status VIEWED', s.status === 'VIEWED' && s.signers[0].status === 'VIEWED');
  const noImg = await sign('NEG A signs without a signature image', X.id, a.session, { signature: '' });
  check('SIG-REQ', 'signing without a signature image is refused', refused(noImg), noImg.json?.error);
  // direct REST writes with a signer session
  const put = await call('NEG signer A REST PUT IsCompleted/AuditTrail', 'PUT', `/classes/contracts_Document/${X.id}`, ST(a.session), { IsCompleted: true, AuditTrail: [] });
  const del = await call('NEG signer A REST DELETE document', 'DELETE', `/classes/contracts_Document/${X.id}`, ST(a.session));
  const putOwner = await call('NEG owner REST PUT IsCompleted', 'PUT', `/classes/contracts_Document/${X.id}`, AS, { IsCompleted: true });
  const putHash = await call('NEG owner REST PUT OriginalSha256', 'PUT', `/classes/contracts_Document/${X.id}`, AS, { OriginalSha256: '0'.repeat(64) });
  check('REST-WRITE', 'a signer cannot write or delete the document over REST; the owner cannot set server-only fields', refused(put) && refused(del) && refused(putOwner) && refused(putHash), `${put.status}/${del.status}/${putOwner.status}/${putHash.status}`);
  // honest signing, with an ALTERED pdf in the request body (substitution attempt)
  const sa = await sign('A signs X (own session) while submitting an ALTERED pdf', X.id, a.session, { userId: a.contactId, pdfFile: altered });
  check('SIGN-A', 'A signs with own session (positive control)', sa.json?.result?.status === 'success', JSON.stringify(sa.json).slice(0, 60));
  const meA = await call('NEG users/me with the session A just signed with', 'GET', '/users/me', ST(a.session), undefined, { quiet: true });
  check('SESSION-END-A', 'the session A signed with is gone', meA.status >= 400);
  const aAgain = await otpLogin(A, X.links[A], 'A again on X (link + new code)');
  s = await status('X after A signed', X.id);
  check('VIEW-keep', 'signing keeps the viewed timestamp and status becomes PARTIALLY_SIGNED', s.status === 'PARTIALLY_SIGNED' && s.signers[0].status === 'SIGNED' && Boolean(s.signers[0].viewedAt));
  await fn('triggerevent viewed as A after signing', 'triggerevent', { event: 'viewed', contactId: a.contactId, body: { objectId: X.id } }, { sessiontoken: aAgain.session }, { quiet: true });
  const s2 = await status('X after A viewed again', X.id);
  check('VIEW-NO-DOWNGRADE', 'a later view does not downgrade the signature', s2.signers[0].status === 'SIGNED' && s2.signers[0].signedAt === s.signers[0].signedAt);
  const again = await sign('NEG A signs X a second time (before completion)', X.id, aAgain.session, { userId: a.contactId });
  check('RESIGN-1', 'a signer cannot sign twice before completion', refused(again), again.json?.error);
  const early = await svc('NEG download signed.pdf before completion', 'GET', `/documents/${X.id}/signed.pdf`);
  check('DL-neg', 'the signed PDF cannot be downloaded before completion', early.status === 409, early.json?.error?.code);
  const sb = await sign('B signs X (own session) while submitting an ALTERED pdf', X.id, b.session, { userId: b.contactId, pdfFile: altered });
  check('SIGN-B', 'B signs after A (positive control)', sb.json?.result?.status === 'success');
  s = await status('X completed', X.id);
  check('X-done', 'X is COMPLETED', s.status === 'COMPLETED');
  const a2 = await otpLogin(A, X.links[A], 'A on completed X (link + new code)');
  const re1 = await sign('NEG A signs X again after completion', X.id, a2.session, { userId: a.contactId });
  const re2 = await sign('NEG unauthenticated sign of completed X', X.id, null, { userId: a.contactId });
  const s3 = await status('X after re-sign attempts', X.id);
  check('RESIGN-2', 'a completed document cannot be signed again; hash unchanged', refused(re1) && refused(re2) && s3.signedPdfSha256 === s.signedPdfSha256, `${re1.json?.error}`);
  const rev = await svc('NEG service revoke of completed X', 'POST', `/documents/${X.id}/revoke`, { reason: 'x' });
  check('REVOKE-neg', 'a completed document cannot be revoked', rev.status === 409, rev.json?.error?.code);
  const xs = await svc('service download X signed.pdf', 'GET', `/documents/${X.id}/signed.pdf`, undefined, {}, { quiet: true });
  const xc = await svc('service download X certificate.pdf', 'GET', `/documents/${X.id}/certificate.pdf`, undefined, {}, { quiet: true });
  fs.writeFileSync(`${L.EVIDENCE}/X-signed.pdf`, xs.buf);
  fs.writeFileSync(`${L.EVIDENCE}/X-certificate.pdf`, xc.buf);
  check('SUBST-1', 'X signed PDF downloaded for content comparison (see 40-verify-pdfs.sh)', xs.status === 200 && sha256(xs.buf) === s.signedPdfSha256, `sha256=${sha256(xs.buf)}`);
  // completion is final
  const regen = await fn('NEG generatecertificate by the owner on completed X', 'generatecertificate', { docId: X.id }, AS, { quiet: true });
  const hashWrite = await call('NEG owner REST PUT DocumentHash/SignedUrl on completed X', 'PUT', `/classes/contracts_Document/${X.id}`, AS, { DocumentHash: '0'.repeat(64), SignedUrl: 'http://attacker.example.test/x.pdf' }, { quiet: true });
  const xs2 = await svc('service download X signed.pdf again', 'GET', `/documents/${X.id}/signed.pdf`, undefined, {}, { quiet: true });
  const xc2 = await svc('service download X certificate.pdf again', 'GET', `/documents/${X.id}/certificate.pdf`, undefined, {}, { quiet: true });
  const s4 = await status('X after regeneration attempts', X.id);
  check('FINAL-1', 'certificate regeneration and hash/file overwrite on a completed document change nothing', refused(hashWrite) && regen.json?.result?.CertificateUrl !== undefined ? s4.signedPdfSha256 === s.signedPdfSha256 && s4.certificateSha256 === s.certificateSha256 && s4.originalSha256 === s.originalSha256 && xs2.buf.equals(xs.buf) && xc2.buf.equals(xc.buf) : false, `regen=${JSON.stringify(regen.json).slice(0, 50)} put=${hashWrite.status}`);
  L.save({ X: X.id, XoriginalSha256: s.originalSha256, Xsigned: sha256(xs.buf), Xcertificate: sha256(xc.buf), XdownloadedAt: new Date().toISOString() });

  // ---------- files and open functions ---------------------------------
  const doc = (await fn('getDocument X as A (file urls)', 'getDocument', { docId: X.id }, { sessiontoken: a2.session }, { quiet: true })).json.result;
  const bare = doc.SignedUrl.split('?')[0];
  const f0 = await call('NEG GET stored file without token', 'GET', bare);
  const f1 = await call('POS GET stored file with the token issued to a party', 'GET', doc.SignedUrl, {}, undefined, { show: 40 });
  const other = await createDoc('Y other document', { signers: [{ email: 'signer.c@example.test', name: 'Signer Gamma', order: 1, fields: [{ page: 1, x: 72, y: 500 }] }] });
  const c = await otpLogin('signer.c@example.test', other.links['signer.c@example.test'], 'C on Y');
  const ydoc = (await fn('getDocument Y as C', 'getDocument', { docId: other.id }, { sessiontoken: c.session }, { quiet: true })).json.result;
  const tokenOfX = doc.SignedUrl.split('?token=')[1];
  const f2 = await call('NEG GET file of Y with a token issued for a file of X', 'GET', `${ydoc.URL.split('?')[0]}?token=${tokenOfX}`);
  check('FILE', 'file GET: no token refused, token for another file refused, own token works', f0.status === 401 && f2.status === 401 && f1.status === 200, `${f0.status}/${f2.status}/${f1.status}`);
  const g0 = await fn('NEG getsignedurl unauthenticated (docId + file url)', 'getsignedurl', { docId: X.id, url: bare });
  const g1 = await fn('NEG getsignedurl as C (not a party of X)', 'getsignedurl', { docId: X.id, url: bare }, ST(c.session));
  const g2 = await fn('NEG getsignedurl as A for a file of Y under docId X', 'getsignedurl', { docId: X.id, url: ydoc.URL.split('?')[0] }, ST(a2.session));
  const g3 = await fn('NEG getsignedurl as A without docId', 'getsignedurl', { url: ydoc.URL.split('?')[0] }, ST(a2.session));
  const g4 = await fn('POS getsignedurl as A for X own file', 'getsignedurl', { docId: X.id, url: bare }, ST(a2.session), { show: 60 });
  const g4d = typeof g4.json?.result === 'string' ? await call('POS download via getsignedurl result', 'GET', g4.json.result, {}, undefined, { show: 30 }) : { status: 0 };
  check('GETSIGNEDURL', 'getsignedurl: unauthenticated, non-party, foreign file and doc-less signer calls refused; party + own file works', refused(g0) && refused(g1) && refused(g2) && refused(g3) && g4d.status === 200, `${g0.json?.code}/${g1.json?.code}/${g2.json?.code}/${g3.json?.code}/${g4d.status}`);
  const fu = await fn('NEG fileupload unauthenticated', 'fileupload', { url: bare });
  const fuA = await fn('NEG fileupload as signer A', 'fileupload', { url: bare }, ST(a2.session));
  check('FILEUPLOAD', 'fileupload does not mint links for anonymous callers or signer contacts', refused(fu) && refused(fuA));
  const yDoc = await fn('NEG getDocument Y as A (not a party)', 'getDocument', { docId: other.id }, { sessiontoken: a2.session });
  check('N1-other', 'a signer of X cannot read document Y', refused(yDoc));
  const m0 = await fn('NEG sendmailv3 unauthenticated', 'sendmailv3', { from: 'anyone', recipient: 'victim@example.test', subject: 'relay test', html: '<p>x</p>' });
  const m1 = await fn('NEG sendmailv3 as signer A', 'sendmailv3', { from: 'a', recipient: 'victim@example.test', subject: 'relay test', html: '<p>x</p>' }, ST(a2.session));
  const m2 = await fn('NEG sendmailv3 as admin to a stranger', 'sendmailv3', { from: 'admin', recipient: 'victim@example.test', subject: 'relay test', html: '<p>x</p>' }, AS);
  const m3 = await fn('POS sendmailv3 as admin to a signer of an own document', 'sendmailv3', { from: 'admin', recipient: A, subject: 'fork positive control', html: '<p>hello</p>' }, AS);
  await sleep(800);
  const victim = await (await fetch(`${L.MAILPIT}/api/v1/search?query=${encodeURIComponent('to:victim@example.test')}`)).json();
  check('SENDMAIL', 'sendmailv3: anonymous, signer and stranger-recipient calls refused and no mail left; owner to own signer works', refused(m0) && refused(m1) && refused(m2) && victim.messages_count === 0 && m3.json?.result?.status === 'success', `victim mails=${victim.messages_count}`);
  const n3 = await fn('N3 loginuser signer B with password = e-mail', 'loginuser', { email: B, password: B });
  const n3r = await call('N3 REST /login signer B with password = e-mail', 'GET', `/login?username=${encodeURIComponent(B)}&password=${encodeURIComponent(B)}`);
  check('N3', 'a contact cannot sign in with its e-mail as password (function and REST)', refused(n3) && refused(n3r) && !JSON.stringify([n3.json, n3r.json]).includes('sessionToken'), `${n3.json?.code}/${n3r.json?.code}`);
  const gc = await fn('NEG getcontact unauthenticated', 'getcontact', { contactId: a.contactId });
  const gt = await fn('NEG gettenant unauthenticated', 'gettenant', { userId: admin.objectId });
  const gu = await fn('NEG getUserId unauthenticated', 'getUserId', { email: A });
  check('OPEN-LOOKUPS', 'getcontact, gettenant and getUserId refuse anonymous callers', refused(gc) && refused(gt) && (refused(gu) || !gu.json?.result?.id), `${gc.json?.code}/${gt.json?.code}/${gu.json?.code}`);

  // ---------- D2: document created with IsEnableOTP = false --------------
  const up = await call('admin uploads a PDF (Parse files)', 'POST', '/files/d2-source.pdf', { ...AS, 'Content-Type': 'application/pdf' }, L.makePdf(L.SOURCE_TEXT), { show: 80 });
  const contacts = (await call('admin lists own contacts', 'GET', `/classes/contracts_Contactbook?where=${encodeURIComponent(JSON.stringify({ Email: { $in: [A, B] } }))}`, AS, undefined, { quiet: true })).json.results;
  const cA = contacts.find(x => x.Email === A).objectId;
  const cB = contacts.find(x => x.Email === B).objectId;
  const ph = (id, email, i) => ({ signerObjId: id, signerPtr: ptr(id), Role: 'signer', Id: 1001 + i, blockColor: '#93a3db', email, placeHolder: [{ pageNumber: 1, pos: [{ xPosition: 72 + i * 220, yPosition: 500, isStamp: false, key: 11111 + i, scale: 1, zIndex: 1, type: 'signature', options: { name: 'signature-1', status: 'required' }, Width: 150, Height: 60 }] }] });
  const d2r = await fn('admin creates D2 with IsEnableOTP=false, non-strict order', 'createdocumentfromapp', { document: { Name: 'Fork test D2 no-otp', URL: up.json.url, SignedUrl: up.json.url, Signers: [ptr(cA), ptr(cB)], Placeholders: [ph(cA, A, 0), ph(cB, B, 1)], SentToOthers: true, SendinOrder: true, SendInOrderStrict: false, IsEnableOTP: false, TimeToCompleteDays: 7, IsSendMail: false } }, AS, { show: 120 });
  const D2 = d2r.json?.result?.objectId;
  check('D2-create', 'D2 created by the administrator (positive control)', Boolean(D2));
  check('G8-session', 'createdocumentfromapp response carries no session token', !JSON.stringify(d2r.json).includes('sessionToken') && !/r:[0-9a-f]{32}/.test(d2r.text));
  const d2a = await fn('D2 getDocument unauthenticated', 'getDocument', { docId: D2 });
  await fn('D2 triggerevent viewed unauthenticated as B', 'triggerevent', { event: 'viewed', contactId: cB, body: { objectId: D2 } });
  const d2b = await sign('D2 unauthenticated userId=B first, ALTERED', D2, null, { userId: cB, pdfFile: altered });
  const d2c = await sign('D2 unauthenticated userId=A, ALTERED', D2, null, { userId: cA, pdfFile: altered });
  const d2d = await fn('D2 declinedoc unauthenticated', 'declinedoc', { docId: D2, reason: 'no', userId: admin.objectId });
  const d2e = await sign('D2 B session, out of order (send-in-order without strict flag)', D2, b.session, { userId: cB });
  const d2raw = (await call('D2 state read by the owner over REST', 'GET', `/classes/contracts_Document/${D2}`, AS, undefined, { quiet: true })).json;
  check('D2', 'with IsEnableOTP=false nothing works without a session: read, view, sign, decline all refused; order enforced; document untouched', refused(d2a) && refused(d2b) && refused(d2c) && refused(d2d) && refused(d2e) && !d2raw.IsCompleted && !d2raw.IsDeclined && !(d2raw.AuditTrail || []).length, `IsCompleted=${d2raw.IsCompleted} IsDeclined=${d2raw.IsDeclined} audit=${(d2raw.AuditTrail || []).length}`);
  check('SEAL-UI', 'a document created through the UI function is sealed with the hash of its stored bytes', d2raw.OriginalSha256 === sha256(L.makePdf(L.SOURCE_TEXT)), d2raw.OriginalSha256);
  const d2f = await sign('NEG A signs D2 with a session issued for X', D2, a2.session, { userId: cA });
  check('SESSION-DOC', 'a session issued for X does not sign D2, where the same e-mail is a signer', refused(d2f), JSON.stringify(d2f.json).slice(0, 80));

  // ---------- D3: decline by signer; D4: revoke; D4b -------------------
  const D3 = await createDoc('D3 decline');
  const a3 = await otpLogin(A, D3.links[A], 'A on D3');
  const dn = await fn('D3 declinedoc unauthenticated', 'declinedoc', { docId: D3.id, reason: 'no', userId: admin.objectId });
  const dc = await fn('D3 declinedoc by C (not a party)', 'declinedoc', { docId: D3.id, reason: 'no', userId: admin.objectId }, ST(c.session));
  s = await status('D3 after refused declines', D3.id);
  check('D3-neg', 'declining without a session or as a non-party is refused', refused(dn) && refused(dc) && s.status === 'SENT');
  const dp = await fn('D3 declinedoc as A', 'declinedoc', { docId: D3.id, reason: 'Terms not acceptable (test)', userId: admin.objectId }, ST(a3.session));
  s = await status('D3 after decline', D3.id);
  check('D3', 'a signer declines: status DECLINED (not REVOKED), signer DECLINED', dp.json?.result === 'document declined' && s.status === 'DECLINED' && s.signers[0].status === 'DECLINED' && Boolean(s.declinedAt) && s.revokedAt === null, `${s.status} reason="${s.reason}"`);
  const d3s = await sign('D3 sign after decline (A session)', D3.id, a3.session, {});
  check('D3-sign', 'a declined document cannot be signed', refused(d3s), d3s.json?.error);
  const D4 = await createDoc('D4 revoke by owner (UI function)');
  const r4 = await fn('D4 declinedoc by owner session', 'declinedoc', { docId: D4.id, reason: 'Revoked by sender (test)', userId: admin.objectId }, AS);
  s = await status('D4 after owner revoke', D4.id);
  check('D4', 'the owner revokes: status REVOKED (distinct from DECLINED)', r4.json?.result === 'document declined' && s.status === 'REVOKED' && Boolean(s.revokedAt) && s.declinedAt === null && s.signers.every(x => x.status === 'PENDING'), s.status);
  const D4s = await createDoc('D4s revoke by service');
  const r4s = await svc('D4s service revoke', 'POST', `/documents/${D4s.id}/revoke`, { reason: 'Revoked by backend (test)' });
  const r4s2 = await svc('D4s service revoke again (idempotent)', 'POST', `/documents/${D4s.id}/revoke`, { reason: 'again' }, {}, { quiet: true });
  check('D4s', 'service revoke: status REVOKED, repeat is harmless', r4s.json?.status === 'REVOKED' && r4s2.status === 200 && r4s2.json?.revokedAt === r4s.json?.revokedAt);
  const a4 = await otpLogin(A, D4s.links[A], 'A on revoked D4s');
  check('D4s-otp', 'no code is issued (so no session) for a revoked document', !a4.session);
  const D4b = await createDoc('D4b decline as other');
  const b4 = await otpLogin(B, D4b.links[B], 'B on D4b');
  const r4b = await fn('D4b declinedoc by signer B session with userId=owner', 'declinedoc', { docId: D4b.id, reason: 'x', userId: admin.objectId }, ST(b4.session));
  s = await status('D4b', D4b.id);
  check('D4b', 'a signer passing userId=owner is recorded as the signer declining, never as an owner revocation', s.status === 'DECLINED' && s.signers[1].status === 'DECLINED' && s.revokedAt === null, `${s.status} signerB=${s.signers[1].status} result=${JSON.stringify(r4b.json).slice(0, 40)}`);

  // ---------- D5: expiry -----------------------------------------------
  const D5 = await createDoc('D5 expiry', { expiresAt: new Date(Date.now() + 9000).toISOString() });
  const a5 = await otpLogin(A, D5.links[A], 'A on D5 before expiry');
  check('D5-pre', 'before expiry the signer can open D5 (positive control)', Boolean(a5.session));
  await sleep(Math.max(0, new Date(D5.body.expiresAt).getTime() - Date.now()) + 1200);
  const d5s = await sign('D5 sign after expiry (A session)', D5.id, a5.session, {});
  s = await status('D5 after sign-on-expired', D5.id);
  check('D5', 'an expired document cannot be signed; status EXPIRED', refused(d5s) && s.status === 'EXPIRED' && s.signers[0].status === 'PENDING', `${d5s.json?.error} / ${s.status}`);

  const expiredLink = await fn('NEG resolvesignlink of the expired D5', 'resolvesignlink', { token: L.tokenOf(D5.links[A]) }, {}, { quiet: true });
  check('LINK-EXP', 'a signing link stops resolving when the document expires', refused(expiredLink), `code=${expiredLink.json?.code}`);
  const LK = await createDoc('LK link only');
  const lk = await fn('resolvesignlink (link only)', 'resolvesignlink', { token: L.tokenOf(LK.links[A]) }, {}, { quiet: true });
  const lk1 = await fn('NEG getDocument with link data only', 'getDocument', { docId: lk.json?.result?.docId, token: L.tokenOf(LK.links[A]) });
  const lk2 = await sign('NEG signPdf with link data only', LK.id, null, { userId: lk.json?.result?.contactId, token: L.tokenOf(LK.links[A]) });
  const lk3 = await fn('NEG AuthLoginAsMail with the link but a guessed code', 'AuthLoginAsMail', { email: A, otp: '123456', docId: LK.id, token: L.tokenOf(LK.links[A]) }, {}, { quiet: true });
  check('LINK-ONLY', 'the link token alone identifies the signer but opens nothing without the one-time code', Boolean(lk.json?.result?.docId) && Object.keys(lk.json.result).sort().join() === 'contactId,docId,email' && refused(lk1) && refused(lk2) && !lk3.json?.result?.sessionToken);

  // ---------- one-time codes -------------------------------------------
  const O = await createDoc('O otp');
  const o1 = await otpLogin(A, O.links[A], 'A on O');
  const token = L.tokenOf(O.links[A]);
  const reuse = await fn('NEG AuthLoginAsMail reuse of an already used code', 'AuthLoginAsMail', { email: A, otp: o1.code, docId: O.id, token }, {}, { show: 60 });
  check('OTP-REUSE', 'a used code cannot be used again', Boolean(o1.session) && !reuse.json?.result?.sessionToken, JSON.stringify(reuse.json));
  const t0 = new Date(Date.now() - 1000);
  await fn('SendOTPMailV1 fresh code for brute-force test', 'SendOTPMailV1', { email: A, docId: O.id, token }, {}, { quiet: true });
  const fresh = await L.latestOtp(A, t0);
  let wrong = 0;
  for (let i = 0; i < 5; i++) {
    const guess = String((Number(fresh.code) + 1 + i) % 1000000).padStart(6, '0');
    const w = await fn(`AuthLoginAsMail wrong code #${i + 1}`, 'AuthLoginAsMail', { email: A, otp: guess, docId: O.id, token }, {}, { quiet: true });
    if (w.json?.result === 'Invalid Otp') wrong++;
  }
  const afterWrong = await fn('NEG AuthLoginAsMail correct code after 5 wrong attempts', 'AuthLoginAsMail', { email: A, otp: fresh.code, docId: O.id, token }, {}, { show: 60 });
  check('OTP-BRUTE', 'after 5 wrong attempts the correct code is no longer accepted (lockout)', wrong === 5 && !afterWrong.json?.result?.sessionToken, `wrong=${wrong} then ${JSON.stringify(afterWrong.json)}`);
  const t1 = new Date();
  await fn('SendOTPMailV1 during lockout', 'SendOTPMailV1', { email: A, docId: O.id, token }, {}, { quiet: true });
  await sleep(1500);
  const during = await (await fetch(`${L.MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${A} subject:OTP`)}`)).json();
  check('OTP-LOCK', 'no new code is mailed during the lockout', !(during.messages[0] && new Date(during.messages[0].Created) >= t1));
  const bO = await otpLogin(B, O.links[B], 'B on O (other signer unaffected)');
  check('OTP-SCOPE', 'the lockout is per signer and document: B still signs in', Boolean(bO.session));
  const Oa = await createDoc('O2 otp cross-document');
  const t2 = new Date(Date.now() - 1000);
  await fn('SendOTPMailV1 for B on O2', 'SendOTPMailV1', { email: B, docId: Oa.id, token: L.tokenOf(Oa.links[B]) }, {}, { quiet: true });
  const codeO2 = await L.latestOtp(B, t2);
  const cross = await fn('NEG code issued for O2 presented with the link of O', 'AuthLoginAsMail', { email: B, otp: codeO2.code, docId: O.id, token: L.tokenOf(O.links[B]) }, {}, { show: 60 });
  check('OTP-DOC', 'a code issued for one document is not accepted for another', !cross.json?.result?.sessionToken, JSON.stringify(cross.json));
  const t3 = new Date(Date.now() - 500);
  const legacy = await fn('NEG SendOTPMailV1 legacy style (e-mail + docId, no link token)', 'SendOTPMailV1', { email: 'signer.c@example.test', docId: other.id }, {}, { quiet: true });
  await sleep(1200);
  const lg = await (await fetch(`${L.MAILPIT}/api/v1/search?query=${encodeURIComponent('to:signer.c@example.test subject:OTP')}`)).json();
  const legacyLogin = await fn('NEG AuthLoginAsMail without link token', 'AuthLoginAsMail', { email: 'signer.c@example.test', otp: '000000', docId: other.id }, {}, { quiet: true });
  check('LINK-REQ', 'without the link token no code is issued and no login is possible (ids alone are not enough)', legacy.json?.result === 'Otp send' && !(lg.messages[0] && new Date(lg.messages[0].Created) >= t3) && !legacyLogin.json?.result?.sessionToken);
  const badLink = await fn('NEG resolvesignlink with a made-up token', 'resolvesignlink', { token: 'msl_' + 'A'.repeat(43) });
  const b64 = Buffer.from(`${X.id}/${A}/${a.contactId}`).toString('base64');
  const oldLink = await fn('NEG resolvesignlink with base64(docId/email/contactId)', 'resolvesignlink', { token: b64 });
  check('LINK-2', 'made-up tokens and base64-of-ids links do not resolve', refused(badLink) && refused(oldLink));
  L.save({ otpCodesSeen: [a.code, o1.code, fresh.code].filter(Boolean) });
  finish('20-negatives');
})().catch(e => { console.error(e); process.exit(2); });
