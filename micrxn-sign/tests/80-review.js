// SPDX-License-Identifier: AGPL-3.0-only
// Checks added after an independent review: session scope and lifetime,
// signature image limits, one-time-code budgets, signer-reachable lookups,
// closed documents, frozen roster, idempotency races, concurrent signing,
// service API front door, mail content.
'use strict';
const L = require('./lib.js');
const { call, fn, svc, ST, check, finish, refused, createDoc, otpLogin, sign, status, sleep } = L;
const A = 'signer.a@example.test';
const B = 'signer.b@example.test';
const mails = async query => (await (await fetch(`${L.MAILPIT}/api/v1/search?query=${encodeURIComponent(query)}`)).json()).messages || [];
const mailBody = async id => (await (await fetch(`${L.MAILPIT}/api/v1/message/${id}`)).json());

(async () => {
  const admin = await L.adminLogin();
  const AS = ST(admin.sessionToken);

  // ---------- sessions: scope, end, lifetime ---------------------------
  const S1 = await createDoc('S1 session scope');
  const S2 = await createDoc('S2 session scope');
  const a1 = await otpLogin(A, S1.links[A], 'A on S1');
  const own = await fn('POS getDocument S1 with the S1 session', 'getDocument', { docId: S1.id }, { sessiontoken: a1.session }, { quiet: true });
  const other = await fn('NEG getDocument S2 with the S1 session (same e-mail is a signer of S2)', 'getDocument', { docId: S2.id }, { sessiontoken: a1.session }, { quiet: true });
  const otherSign = await sign('NEG signPdf S2 with the S1 session', S2.id, a1.session, {});
  const otherView = await fn('NEG triggerevent S2 with the S1 session', 'triggerevent', { event: 'viewed', body: { objectId: S2.id } }, { sessiontoken: a1.session }, { quiet: true });
  const otherDecline = await fn('NEG declinedoc S2 with the S1 session', 'declinedoc', { docId: S2.id, reason: 'x' }, ST(a1.session), { quiet: true });
  let s2 = await status('S2 untouched', S2.id);
  check('SESSION-SCOPE', 'a signer session opens only the document it was issued for, even where the same e-mail is a signer', own.json?.result?.objectId === S1.id && refused(other) && refused(otherSign) && refused(otherDecline) && s2.status === 'SENT' && s2.signers[0].viewedAt === null, `own=${Boolean(own.json?.result?.objectId)} other=${JSON.stringify(other.json).slice(0, 60)} view=${otherView.json?.result?.message}`);
  // read after revoke
  const rev = await svc('service revoke S1', 'POST', `/documents/${S1.id}/revoke`, { reason: 'review test' }, {}, { quiet: true });
  const afterRevoke = await fn('NEG getDocument S1 with the old session after revoke', 'getDocument', { docId: S1.id }, { sessiontoken: a1.session }, { quiet: true });
  const meAfterRevoke = await call('NEG users/me with that session after revoke', 'GET', '/users/me', ST(a1.session), undefined, { quiet: true });
  check('READ-AFTER-REVOKE', 'revoking a document ends its signer sessions and its content is no longer readable with them', rev.json?.status === 'REVOKED' && refused(afterRevoke) && !JSON.stringify(afterRevoke.json).includes('/files/') && meAfterRevoke.status >= 400, `getDocument=${JSON.stringify(afterRevoke.json).slice(0, 70)} me=${meAfterRevoke.status}`);
  // session ends when the signer has acted
  const a2 = await otpLogin(A, S2.links[A], 'A on S2');
  const signedS2 = await sign('A signs S2', S2.id, a2.session, {});
  const meAfterSign = await call('NEG users/me with the session used to sign', 'GET', '/users/me', ST(a2.session), undefined, { quiet: true });
  check('SESSION-END', 'the session is destroyed once the signer has signed', signedS2.json?.result?.status === 'success' && meAfterSign.status >= 400 && meAfterSign.json?.code === 209, `sign=${signedS2.status} me=${meAfterSign.status}/${meAfterSign.json?.code}`);
  // a closed document only tells a signer that it is closed
  const EX = await createDoc('EX closes', { expiresAt: new Date(Date.now() + 9000).toISOString() });
  const aEx = await otpLogin(A, EX.links[A], 'A on EX');
  const openDoc = await fn('POS getDocument EX before expiry', 'getDocument', { docId: EX.id }, { sessiontoken: aEx.session }, { quiet: true });
  await sleep(Math.max(0, new Date(EX.body.expiresAt).getTime() - Date.now()) + 1000);
  const closedDoc = await fn('NEG getDocument EX after expiry', 'getDocument', { docId: EX.id }, { sessiontoken: aEx.session }, { quiet: true });
  const cj = JSON.stringify(closedDoc.json);
  check('CLOSED-DOC', 'after expiry the signer gets no content: either a minimal "closed" answer or a refusal, never file URLs or fields', Boolean(openDoc.json?.result?.URL) && !cj.includes('/files/') && !cj.includes('xPosition') && (closedDoc.json?.result?.closed === true || refused(closedDoc)), cj.slice(0, 110));

  // ---------- signature image ------------------------------------------
  const P = await createDoc('P png limits');
  const aP = await otpLogin(A, P.links[A], 'A on P');
  const huge = await sign('NEG signPdf with a 2100x1100 PNG', P.id, aP.session, { signature: L.makePng(2100, 1100).toString('base64') });
  const bomb = Buffer.from(L.makePng(40, 20)); bomb.writeUInt32BE(60000, 16); bomb.writeUInt32BE(60000, 20);
  // (not sent to a baseline build that would try to decode it)
  const declared = process.env.FK_BASELINE ? { status: 400, json: { code: 1, error: 'not sent to the baseline' } } : await sign('NEG signPdf with a PNG whose header declares 60000x60000', P.id, aP.session, { signature: bomb.toString('base64') });
  let sp = await status('P after refused images', P.id);
  const okPng = await sign('POS signPdf with a 300x120 PNG', P.id, aP.session, { signature: L.makePng(300, 120).toString('base64') });
  check('PNG-LIMITS', 'oversized signature images are refused from their header, before decoding; a normal one signs', refused(huge) && refused(declared) && sp.signers[0].status !== 'SIGNED' && okPng.json?.result?.status === 'success', `${huge.json?.error} | ${declared.json?.error} | ok=${okPng.status}`);

  // ---------- one-time codes: budgets ----------------------------------
  const O = await createDoc('O3 otp budgets');
  const tokA = L.tokenOf(O.links[A]);
  const issue = async (email, token) => { const t0 = new Date(Date.now() - 1000); await fn('SendOTPMailV1', 'SendOTPMailV1', { email, docId: O.id, token }, {}, { quiet: true }); return (await L.latestOtp(email, t0)).code; };
  const wrongOf = code => String((Number(code) + 7) % 1000000).padStart(6, '0');
  const c1 = await issue(A, tokA);
  let bad = 0;
  for (let i = 0; i < 4; i++) { const r = await fn(`wrong code ${i + 1}/4 on the first code`, 'AuthLoginAsMail', { email: A, otp: wrongOf(Number(c1) + i), docId: O.id, token: tokA }, {}, { quiet: true }); if (r.json?.result === 'Invalid Otp') bad++; }
  const c2 = await issue(A, tokA);
  const fifth = await fn('wrong code on the second code (5th failure overall)', 'AuthLoginAsMail', { email: A, otp: wrongOf(c2), docId: O.id, token: tokA }, {}, { quiet: true });
  const right = await fn('NEG correct second code after 5 failures spread over two codes', 'AuthLoginAsMail', { email: A, otp: c2, docId: O.id, token: tokA }, {}, { quiet: true });
  check('OTP-REISSUE', 'asking for a new code does not reset the failure budget: 4 + 1 wrong guesses lock the signer out', bad === 4 && Boolean(c2) && fifth.json?.result === 'Invalid Otp' && !right.json?.result?.sessionToken, `second code accepted=${Boolean(right.json?.result?.sessionToken)}`);
  const tokB = L.tokenOf(O.links[B]);
  const cB = await issue(B, tokB);
  await sleep((Number(process.env.FK_OTP_TTL_SECONDS || 20) + 1) * 1000);
  const late = await fn('NEG correct code after its lifetime', 'AuthLoginAsMail', { email: B, otp: cB, docId: O.id, token: tokB }, {}, { quiet: true });
  check('OTP-TTL', 'a correct code is refused after its lifetime', Boolean(cB) && !late.json?.result?.sessionToken, JSON.stringify(late.json));
  const t0 = new Date(Date.now() - 1000);
  for (let i = 0; i < 7; i++) await fn(`SendOTPMailV1 #${i + 2} for B`, 'SendOTPMailV1', { email: B, docId: O.id, token: tokB }, {}, { quiet: true });
  await sleep(1500);
  const sentB = (await mails(`to:${B} subject:OTP`)).filter(m => new Date(m.Created) >= t0).length;
  check('OTP-ISSUE-RATE', 'at most 5 codes are mailed per signer and document in a window (1 earlier + 4 of these 7)', sentB === 4, `mailed now=${sentB}`);

  // ---------- lookups a signer can reach --------------------------------
  const Q = await createDoc('Q lookups');
  const aQ = await otpLogin(A, Q.links[A], 'A on Q');
  const t1 = await fn('NEG gettenant by owner id with a signer session', 'gettenant', { userId: admin.objectId }, ST(aQ.session), { quiet: true });
  const t2 = await fn('NEG gettenant by contact id with a signer session', 'gettenant', { contactId: aQ.contactId }, ST(aQ.session), { quiet: true });
  const u1 = await fn('NEG getUserDetails e-mail probe with a signer session', 'getUserDetails', { email: 'admin@example.test' }, ST(aQ.session), { quiet: true });
  const u2 = await fn('NEG getUserDetails e-mail probe for a non-account', 'getUserDetails', { email: 'nobody@example.test' }, ST(aQ.session), { quiet: true });
  const t3 = await fn('POS gettenant own tenant as the administrator', 'gettenant', { userId: admin.objectId }, AS, { quiet: true });
  const u3 = await fn('POS getUserDetails own record as the administrator', 'getUserDetails', {}, AS, { quiet: true });
  const empty = r => r.status === 200 && (r.json?.result === '' || (typeof r.json?.result === 'object' && Object.keys(r.json.result).length === 0));
  check('SIGNER-LOOKUPS', 'a signer session reads no tenant by id and cannot tell whether an e-mail is an account (same empty answer); the owner reads its own', empty(t1) && empty(t2) && empty(u1) && empty(u2) && JSON.stringify(u1.json) === JSON.stringify(u2.json) && Boolean(t3.json?.result?.objectId) && Boolean(u3.json?.result?.objectId), `${JSON.stringify(t1.json).slice(0, 40)} ${JSON.stringify(u1.json)} ${JSON.stringify(u2.json)}`);

  // ---------- roster frozen at creation --------------------------------
  const R = await createDoc('R roster', { signers: [{ email: A, name: 'Alpha As Named In This Request', order: 1, fields: [{ page: 1, x: 72, y: 500 }] }] });
  check('ROSTER', 'the snapshot reports the signer name given in the create request, not the name on a reused contact', R.body.signers[0].name === 'Alpha As Named In This Request', R.body.signers[0].name);

  // ---------- idempotency ----------------------------------------------
  const key = `fk-race-${Date.now()}`;
  const body = L.createBody({ tag: `I race ${Date.now()}` });
  const race = await Promise.all(Array.from({ length: 6 }, (_, i) => svc(`concurrent create #${i + 1}`, 'POST', '/documents', body, { 'Idempotency-Key': key }, { quiet: true })));
  const ids = new Set(race.map(r => r.json?.providerDocumentId));
  const count = (await call('admin counts documents titled I race', 'GET', `/classes/contracts_Document?count=1&limit=0&where=${encodeURIComponent(JSON.stringify({ Name: body.title }))}`, AS, undefined, { quiet: true })).json.count;
  check('IDEM-RACE', 'six simultaneous creates with one key yield one document, one 201 and five replays', ids.size === 1 && race.filter(r => r.status === 201).length === 1 && race.filter(r => r.status === 200 && r.json?.idempotentReplay === true).length === 5 && count === 1, `statuses=${race.map(r => r.status).join('/')} documents=${count}`);
  const keyExp = `fk-replay-${Date.now()}`;
  const bodyExp = L.createBody({ tag: 'I replay', expiresAt: new Date(Date.now() + 7000).toISOString() });
  const firstExp = await svc('create with a near expiry', 'POST', '/documents', bodyExp, { 'Idempotency-Key': keyExp }, { quiet: true });
  await sleep(8000);
  const replayExp = await svc('replay after that expiry has passed', 'POST', '/documents', bodyExp, { 'Idempotency-Key': keyExp }, { quiet: true });
  check('IDEM-REPLAY-LATE', 'a replay still returns the stored document after its expiresAt has passed', firstExp.status === 201 && replayExp.status === 200 && replayExp.json?.providerDocumentId === firstExp.json?.providerDocumentId, `${firstExp.status}/${replayExp.status} ${replayExp.json?.error?.code || ''}`);

  // ---------- concurrent double sign ------------------------------------
  const DS = await createDoc('DS double sign');
  const aDS = await otpLogin(A, DS.links[A], 'A on DS');
  const twice = await Promise.all([sign('concurrent sign #1', DS.id, aDS.session, {}), sign('concurrent sign #2', DS.id, aDS.session, {})]);
  const sds = await status('DS after concurrent signs', DS.id);
  check('DOUBLE-SIGN', 'two simultaneous signPdf calls of one signer produce exactly one signature', twice.filter(r => r.json?.result?.status === 'success').length === 1 && twice.filter(refused).length === 1 && sds.status === 'PARTIALLY_SIGNED', twice.map(r => r.status).join('/'));

  // ---------- service API front door ------------------------------------
  const noAuthBad = await L.rawRequest(`${L.SVC}/documents`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example.test' }, body: '{"broken json' });
  const noAuthBig = await L.rawRequest(`${L.SVC}/documents/x/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'x'.repeat(200000) }) });
  const authBig = await svc('NEG revoke with a 200 KB body', 'POST', `/documents/${Q.id}/revoke`, { reason: 'x'.repeat(200000) }, {}, { quiet: true });
  const authOk = await svc('POS ping', 'GET', '/ping', undefined, { Origin: 'http://evil.example.test' }, { quiet: true });
  check('SVC-FRONT', 'the service API checks the bearer token before reading a body, caps bodies and sends no CORS allowance', noAuthBad.status === 401 && noAuthBig.status === 401 && authBig.status === 413 && authOk.status === 200 && !noAuthBad.headers['access-control-allow-origin'] && !authOk.headers.get('access-control-allow-origin'), `${noAuthBad.status}/${noAuthBig.status}/${authBig.status} acao=${noAuthBad.headers['access-control-allow-origin'] || authOk.headers.get('access-control-allow-origin') || 'none'}`);

  // ---------- other internal doors --------------------------------------
  const mkParam = await fn('NEG updateuserasadmin with the master key as a parameter', 'updateuserasadmin', { email: 'nobody@example.test', masterkey: process.env.MASTER_KEY }, {}, { quiet: true });
  const restSignup = await call('NEG REST sign-up (POST /users)', 'POST', '/users', {}, { username: `rest.signup.${Date.now()}@example.test`, password: 'Aa1!aaaaaaaaaaaa', email: `rest.signup.${Date.now()}@example.test` }, { quiet: true });
  const ext = await fn('NEG isextenduser anonymous', 'isextenduser', { email: 'admin@example.test' }, {}, { quiet: true });
  const cb = await fn('NEG sendcontactbookotp with a signer session (registration closed)', 'sendcontactbookotp', {}, ST(aQ.session), { quiet: true });
  check('INTERNAL-DOORS', 'no master key as a parameter, no REST sign-up, no anonymous account probe, contact-to-account conversion closed', mkParam.json?.error === 'Invalid master key.' && restSignup.status >= 400 && !restSignup.json?.sessionToken && refused(ext) && refused(cb), `${JSON.stringify(mkParam.json).slice(0, 60)} | signup=${restSignup.status} | ${ext.json?.code} | ${cb.json?.code}`);

  // ---------- links in mail come from configuration ----------------------
  const H = await createDoc('H host header');
  const aH = await otpLogin(A, H.links[A], 'A on H');
  const t2h = new Date(Date.now() - 1000);
  const dec = await L.rawRequest(`${L.API}/functions/declinedoc`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Parse-Application-Id': 'opensign', 'X-Parse-Session-Token': aH.session, Host: 'evil.example.test' }, body: JSON.stringify({ docId: H.id, reason: 'host header test' }) });
  await sleep(2500);
  const declineMail = (await mails('to:admin@example.test subject:declined')).find(m => new Date(m.Created) >= t2h);
  const declineHtml = declineMail ? (await mailBody(declineMail.ID)).HTML : '';
  check('HOST-HEADER', 'the link in the owner notification is built from configuration, not from the Host header of the request', dec.status === 200 && Boolean(declineMail) && declineHtml.includes(`${L.BASE}/recipientSignPdf/`) && !declineHtml.includes('evil.example.test'), `mail=${Boolean(declineMail)} evil=${declineHtml.includes('evil.example.test')}`);

  // ---------- file token lifetime; HEAD ---------------------------------
  const F = await createDoc('F file token');
  const aF = await otpLogin(A, F.links[A], 'A on F');
  const fdoc = (await fn('getDocument F', 'getDocument', { docId: F.id }, { sessiontoken: aF.session }, { quiet: true })).json.result;
  const fresh = await call('POS GET file with a fresh token', 'GET', fdoc.URL, {}, undefined, { quiet: true });
  const headNoToken = await L.rawRequest(`${L.API}/files/opensign/${fdoc.URL.split('?')[0].split('/').pop()}`, { method: 'HEAD', headers: {} });
  await sleep((Number(process.env.FK_FILE_TOKEN_TTL_SECONDS || 20) + 2) * 1000);
  const stale = await call('NEG GET file with the same token after its lifetime', 'GET', fdoc.URL, {}, undefined, { quiet: true });
  check('FILE-TOKEN-TTL', 'a file token stops working after its lifetime; HEAD without a token is refused too', fresh.status === 200 && stale.status === 401 && headNoToken.status === 401, `${fresh.status}/${stale.status} HEAD=${headNoToken.status}`);

  // ---------- invitation and completion mail -----------------------------
  const tM = new Date(Date.now() - 1000);
  const M = await createDoc('M mails', { sendEmail: true, title: 'Fork mail test contract' });
  await sleep(2500);
  const src = `${process.env.REACT_APP_SOURCE_CODE_URL}/tree/${L.state().buildCommit}`;
  const brandOk = (m, html) => html.includes(src) && !`${m.Subject}${m.From?.Name}${html}`.includes('OpenSign™') && !/opensignlabs|digitaloceanspaces/i.test(html);
  const inviteA = (await mails(`to:${A} subject:"Signature requested"`)).find(m => new Date(m.Created) >= tM);
  const inviteAHtml = inviteA ? (await mailBody(inviteA.ID)).HTML : '';
  const aM = await otpLogin(A, M.links[A], 'A on M');
  await sign('A signs M', M.id, aM.session, {});
  await sleep(3000);
  const inviteB = (await mails(`to:${B} subject:"Signature requested"`)).find(m => new Date(m.Created) >= tM);
  const inviteBHtml = inviteB ? (await mailBody(inviteB.ID)).HTML : '';
  check('MAIL-INVITE', 'with sendEmail the first signer is invited with their own signing link, the next one after the first signs; neutral branding and source footer', Boolean(inviteA) && inviteAHtml.includes(M.links[A].replace(/&/g, '&amp;')) && !inviteAHtml.includes(L.tokenOf(M.links[B])) && Boolean(inviteB) && inviteBHtml.includes(M.links[B]) && brandOk(inviteA, inviteAHtml) && brandOk(inviteB, inviteBHtml), `A=${Boolean(inviteA)} B=${Boolean(inviteB)} subject="${inviteA?.Subject}"`);
  const bM = await otpLogin(B, M.links[B], 'B on M');
  await sign('B signs M', M.id, bM.session, {});
  let done;
  for (let i = 0; i < 20 && !done; i++) { await sleep(1500); done = (await mails('subject:"signed by all parties"')).find(m => new Date(m.Created) >= tM); }
  const doneFull = done ? await mailBody(done.ID) : null;
  const to = done ? done.To.map(t => t.Address).sort().join(',') : '';
  const pdfs = doneFull ? doneFull.Attachments.filter(x => /pdf/i.test(x.ContentType) && x.Size > 1000).length : 0;
  check('MAIL-COMPLETE', 'the completion mail goes to both signers and the owner with the signed PDF and the certificate attached; neutral branding and source footer', Boolean(done) && to === `admin@example.test,${A},${B}` && pdfs === 2 && brandOk(done, doneFull.HTML), `to=${to} pdf attachments=${pdfs} subject="${done?.Subject}"`);
  finish('80-review');
})().catch(e => { console.error(e); process.exit(2); });
