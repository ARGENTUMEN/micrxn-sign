// SPDX-License-Identifier: AGPL-3.0-only
// Exposure: the PUBLIC listener serves only the allowlisted signer routes.
// Every other Parse route answers 404 there because it is not on the list
// (requests carry no credential the header filter would catch), while the
// same route is shown to exist on the INTERNAL listener by a control with a
// stated expected answer.
'use strict';
const L = require('./lib.js');
const { call, fn, svc, ST, check, finish, createDoc, sleep } = L;
const A = 'signer.a@example.test';
const B = 'signer.b@example.test';
const pub = (label, method, path, headers, body, opts) => call(label, method, L.PUB + path, headers, body, { quiet: true, ...opts });
const pfn = (label, name, params, headers = {}) => pub(label, 'POST', `/functions/${name}`, headers, params || {});
const APP = { 'X-Parse-Application-Id': 'opensign', 'Content-Type': 'application/json' };

(async () => {
  const admin = await L.adminLogin();
  const AS = ST(admin.sessionToken);
  const MK = { 'X-Parse-Master-Key': process.env.MASTER_KEY };
  const svcAuth = { Authorization: `Bearer ${process.env.MICRXN_SERVICE_TOKEN}` };
  // [label, method, path, headers for the INTERNAL control, body, expected internal answer]
  //   '2xx'      the route works for this caller
  //   'function' the cloud function ran and answered with its own error
  //   'master'   Parse refuses the master key from this address (403): the route exists
  const blocked = [
    ['classes/_User', 'GET', '/classes/_User', AS, undefined, '2xx'],
    ['classes/contracts_Document', 'GET', '/classes/contracts_Document', AS, undefined, '2xx'],
    ['classes/contracts_Contactbook', 'GET', '/classes/contracts_Contactbook', AS, undefined, '2xx'],
    ['users', 'GET', '/users', AS, undefined, '2xx'],
    ['login', 'GET', `/login?username=admin%40example.test&password=${encodeURIComponent(process.env.TEST_ADMIN_PASSWORD)}`, {}, undefined, '2xx'],
    ['functions/loginuser', 'POST', '/functions/loginuser', {}, { email: 'admin@example.test', password: process.env.TEST_ADMIN_PASSWORD }, '2xx'],
    ['functions/addadmin', 'POST', '/functions/addadmin', {}, {}, 'function'],
    ['functions/sendmailv3', 'POST', '/functions/sendmailv3', AS, { recipient: A, subject: 'exposure control', html: '<p>x</p>', from: 'admin' }, '2xx'],
    ['functions/getsignedurl', 'POST', '/functions/getsignedurl', AS, {}, 'function'],
    ['functions/fileupload', 'POST', '/functions/fileupload', AS, { url: 'x' }, 'function'],
    ['functions/createdocumentfromapp', 'POST', '/functions/createdocumentfromapp', AS, {}, 'function'],
    ['functions/usersignup', 'POST', '/functions/usersignup', {}, {}, 'function'],
    ['functions/checkadminexist', 'POST', '/functions/checkadminexist', {}, {}, '2xx'],
    ['sessions', 'GET', '/sessions', AS, undefined, '2xx'],
    ['schemas', 'GET', '/schemas', MK, undefined, 'master'],
    ['config', 'GET', '/config', {}, undefined, '2xx'],
    ['batch', 'POST', '/batch', AS, { requests: [] }, '2xx'],
    ['health', 'GET', '/health', {}, undefined, '2xx'],
    ['files upload', 'POST', '/files/exposure.txt', { ...AS, 'Content-Type': 'text/plain' }, 'x', '2xx'],
    ['roles', 'GET', '/roles', AS, undefined, '2xx'],
    ['serverInfo', 'GET', '/serverInfo', MK, undefined, 'master'],
    ['aggregate', 'GET', '/aggregate/contracts_Document', MK, undefined, 'master'],
  ];
  const rows = [];
  for (const [label, method, path, headers, body, expect] of blocked) {
    // On the public side no master key is ever sent: a 404 can only come from the allowlist.
    const publicHeaders = Object.fromEntries(Object.entries(headers).filter(([k]) => k !== 'X-Parse-Master-Key'));
    const p = await pub(`PUBLIC ${method} ${path.split('?')[0]}`, method, path, publicHeaders, body);
    const d = await call(`PUBLIC-DIRECT ${method} ${path.split('?')[0]}`, method, L.PUBD + path, publicHeaders, body, { quiet: true });
    const i = await call(`INTERNAL ${method} ${path.split('?')[0]}`, method, path, headers, body, { quiet: true });
    const control = expect === '2xx' ? i.status >= 200 && i.status < 300 : expect === 'function' ? i.status === 400 && Number.isInteger(i.json?.code) : i.status === 403;
    rows.push({ label, public: p.status, direct: d.status, internal: i.status, expect, control });
  }
  console.log(rows.map(r => `   ${r.public === 404 && r.direct === 404 && r.control ? 'ok ' : 'BAD'} ${r.label}: public=${r.public} direct=${r.direct} internal=${r.internal} (expected ${r.expect})`).join('\n'));
  check('EXPOSE-404', `all ${rows.length} non-allowlisted Parse routes answer 404 on the public listener, through the proxy and directly, without any credential the header filter would catch`, rows.every(r => r.public === 404 && r.direct === 404), rows.filter(r => r.public !== 404 || r.direct !== 404).map(r => `${r.label}=${r.public}/${r.direct}`).join(','));
  check('EXPOSE-CTRL', 'every one of those routes gives its stated answer on the internal listener (2xx, function error, or master-key address refusal)', rows.every(r => r.control), rows.filter(r => !r.control).map(r => `${r.label}=${r.internal} expected ${r.expect}`).join(','));

  // an attacker who knows only the (public) application id: exact expected refusals
  const params = { email: 'admin@example.test', docId: 'AAAAAAAAAA', userId: 'AAAAAAAAAA', contactId: 'AAAAAAAAAA', event: 'viewed', body: { objectId: 'AAAAAAAAAA' } };
  const expectAnon = {
    getDocument: r => r.status === 200 && Object.keys(r.json.result).join() === 'error',
    getUserDetails: r => r.status === 400 && r.json.code === 209,
    getcontact: r => r.status === 400 && r.json.code === 209,
    gettenant: r => r.status === 400 && r.json.code === 209,
    triggerevent: r => r.status === 200 && JSON.stringify(r.json) === '{"result":{"message":"User not found!"}}',
    signPdf: r => r.status === 400 && r.json.code === 209,
    declinedoc: r => r.status === 400 && r.json.code === 209,
  };
  const anon = [];
  for (const [name, ok] of Object.entries(expectAnon)) {
    const r = await pfn(`PUBLIC ${name} with the app id only`, name, params);
    anon.push({ name, ok: ok(r), got: `${r.status} ${JSON.stringify(r.json).slice(0, 70)}` });
  }
  const anonMe = await pub('PUBLIC users/me with the app id only', 'GET', '/users/me');
  const anonFile = await pub('PUBLIC files with the app id only', 'GET', '/files/opensign/0123456789abcdef0123456789abcdef_original.pdf');
  const anonLogout = await pub('PUBLIC logout with the app id only', 'POST', '/logout', {}, {});
  check('APPID-ONLY', 'holding only the application id yields exactly the expected refusal on every allowlisted route', anon.every(x => x.ok) && anonMe.status === 400 && anonMe.json?.code === 209 && anonFile.status === 401 && !/sessionToken/.test(anonLogout.text), anon.filter(x => !x.ok).map(x => `${x.name}: ${x.got}`).join(' | ') || `me=${anonMe.status} file=${anonFile.status}`);

  // the service API and the proxy prefix
  const s1 = await call('PUBLIC service ping via proxy prefix', 'GET', `${L.BASE}/api/micrxn/v1/ping`, svcAuth, undefined, { quiet: true });
  const s2 = await call('PUBLIC-DIRECT service ping', 'GET', `${L.PUBD.replace(/\/app$/, '')}/micrxn/v1/ping`, svcAuth, undefined, { quiet: true });
  const s3 = await svc('INTERNAL service ping', 'GET', '/ping', undefined, {}, { quiet: true });
  check('EXPOSE-SVC', 'the service API is not reachable through the public listener, even with the right token; it answers internally', s1.status === 404 && s2.status === 404 && s3.status === 200, `${s1.status}/${s2.status}/${s3.status}`);

  // master key through the public listener, on allowlisted routes
  const X = await createDoc('E exposure');
  const basic = { Authorization: `Basic ${Buffer.from(`opensign:${process.env.MASTER_KEY}`).toString('base64')}` };
  const viaDirect = (label, headers, body, ct) => call(label, 'POST', `${L.PUBD}/functions/getDocument`, { ...(ct ? { 'Content-Type': ct } : {}), ...headers }, body, { quiet: true });
  const m = [
    await pfn('PUBLIC allowlisted function with master-key header', 'getDocument', { docId: X.id }, MK),
    await pfn('PUBLIC allowlisted function with _MasterKey in the body', 'getDocument', { docId: X.id, _MasterKey: process.env.MASTER_KEY, _ApplicationId: 'opensign' }),
    await pub('PUBLIC allowlisted function, text/plain body with _MasterKey', 'POST', '/functions/getDocument', { 'Content-Type': 'text/plain' }, JSON.stringify({ docId: X.id, _MasterKey: process.env.MASTER_KEY, _ApplicationId: 'opensign' })),
    await pfn('PUBLIC function with _method override', 'getDocument', { docId: X.id, _method: 'DELETE' }),
    await pub('PUBLIC users/me POST with _method=DELETE', 'POST', '/users/me', {}, { _method: 'DELETE' }),
    await pub('PUBLIC GET with X-HTTP-Method-Override', 'GET', '/users/me', { 'X-HTTP-Method-Override': 'DELETE' }),
    await viaDirect('PUBLIC-DIRECT master-key header', MK, { docId: X.id }),
  ];
  check('EXPOSE-MASTER', 'master-key credentials and method overrides are refused on the public listener (header, JSON body, text/plain body)', m.every(r => r.status === 404), m.map(r => r.status).join('/'));
  const b1 = await pfn('PUBLIC allowlisted function with Authorization: Basic appId:masterKey', 'getDocument', { docId: X.id }, basic);
  const b2 = await viaDirect('PUBLIC-DIRECT Authorization: Basic appId:masterKey', basic, { docId: X.id });
  const b3 = await viaDirect('PUBLIC-DIRECT Authorization: Bearer anything', { Authorization: 'Bearer x' }, { docId: X.id });
  const b4 = await viaDirect('PUBLIC-DIRECT same call without Authorization (control)', {}, { docId: X.id });
  check('BASIC-AUTH', 'an Authorization header (the Basic master-key carrier Parse accepts) is refused on the public listener; the same call without it is served', b1.status === 404 && b2.status === 404 && b3.status === 404 && b4.status === 200, `${b1.status}/${b2.status}/${b3.status} control=${b4.status}`);

  // body size limits, before parsing
  const big = n => JSON.stringify({ docId: X.id, pad: 'x'.repeat(n) });
  const z1 = await viaDirect('PUBLIC-DIRECT getDocument with a 100 KB body', {}, big(100 * 1024));
  const z2 = await pub('PUBLIC getDocument with a 100 KB body (through the proxy)', 'POST', '/functions/getDocument', {}, big(100 * 1024));
  const z3 = await viaDirect('PUBLIC-DIRECT getDocument with a 100 KB text/plain body', {}, big(100 * 1024), 'text/plain');
  const z4 = await call('PUBLIC-DIRECT signPdf with a 2 MB body', 'POST', `${L.PUBD}/functions/signPdf`, {}, JSON.stringify({ docId: X.id, signature: 'A'.repeat(2 * 1024 * 1024) }), { quiet: true });
  const z5 = await call('PUBLIC-DIRECT signPdf with a 600 KB body (control: reaches the function)', 'POST', `${L.PUBD}/functions/signPdf`, {}, JSON.stringify({ docId: X.id, signature: 'A'.repeat(600 * 1024) }), { quiet: true });
  const z6 = await viaDirect('PUBLIC-DIRECT getDocument with a 2 KB body (control)', {}, big(2000));
  check('BODY-LIMIT', 'bodies over 16 KB (1 MB for signPdf) are refused with 413 before parsing; bodies within the cap are served', z1.status === 413 && z2.status === 413 && z3.status === 413 && z4.status === 413 && z5.status === 400 && z5.json?.code === 209 && z6.status === 200, `${z1.status}/${z2.status}/${z3.status}/${z4.status} controls=${z5.status}/${z6.status}`);

  // path tricks, sent byte-for-byte (no client-side normalisation); only 404 is accepted
  const tricks = [['POST', '/functions/getDocument/../addadmin'], ['POST', '/functions/getDocument/%2e%2e/addadmin'], ['GET', '//classes/_User'], ['POST', '/functions//addadmin'], ['GET', '/files/../classes/_User'], ['GET', '/files/opensign/..%2f..%2fclasses%2f_User'], ['POST', '/Functions/addadmin'], ['POST', '/functions/getDocument/'], ['GET', '/files/'], ['GET', '/files/opensign/a/b/c/d'], ['POST', '/functions/getDocument;x=1'], ['GET', '/users/me/..;/classes/_User']];
  const tr = [];
  for (const [method, t] of tricks) {
    const r = await L.rawRequest(L.PUBD + t, { method, headers: APP, body: method === 'POST' ? '{}' : undefined });
    tr.push(`${t}=${r.status}`);
  }
  const head = await L.rawRequest(`${L.PUBD}/users/me`, { method: 'HEAD', headers: APP });
  const headFile = await L.rawRequest(`${L.PUBD}/files/opensign/0123456789abcdef0123456789abcdef_original.pdf`, { method: 'HEAD', headers: APP });
  check('EXPOSE-PATH', 'path tricks and HEAD requests get 404 from the public listener (nothing else is accepted as a pass)', tr.every(x => x.endsWith('=404')) && head.status === 404 && headFile.status === 404, `${tr.join(' ')} HEAD=${head.status}/${headFile.status}`);

  // positive: a whole signer journey through the public listener only
  const login = async (email, link) => {
    const token = L.tokenOf(link);
    const res = await pfn(`PUBLIC resolvesignlink ${email}`, 'resolvesignlink', { token });
    const t0 = new Date(Date.now() - 1000);
    await pfn(`PUBLIC SendOTPMailV1 ${email}`, 'SendOTPMailV1', { email, docId: res.json?.result?.docId, token });
    const { code } = await L.latestOtp(email, t0);
    const auth = await pfn(`PUBLIC AuthLoginAsMail ${email}`, 'AuthLoginAsMail', { email, otp: code, docId: res.json?.result?.docId, token });
    return { session: auth.json?.result?.sessionToken, contactId: res.json?.result?.contactId };
  };
  const a = await login(A, X.links[A]);
  const me = await pub('PUBLIC users/me as A', 'GET', '/users/me', ST(a.session || 'none'));
  const doc = await pfn('PUBLIC getDocument as A', 'getDocument', { docId: X.id }, { sessiontoken: a.session });
  await pfn('PUBLIC triggerevent as A', 'triggerevent', { event: 'viewed', contactId: a.contactId, body: { objectId: X.id } }, { sessiontoken: a.session });
  const file = await call('PUBLIC GET document file with its token', 'GET', doc.json?.result?.URL || `${L.PUB}/files/none`, {}, undefined, { quiet: true });
  const signed = await pfn('PUBLIC signPdf as A', 'signPdf', { docId: X.id, userId: a.contactId, pdfFile: '', signature: L.makePng().toString('base64') }, ST(a.session || 'none'));
  const b = await login(B, X.links[B]);
  const b2nd = await login(B, X.links[B]);
  const out = await pub('PUBLIC logout of one session of B', 'POST', '/logout', ST(b2nd.session || 'none'), {});
  const meOut = await pub('PUBLIC users/me with the logged-out session', 'GET', '/users/me', ST(b2nd.session || 'none'));
  const declined = await pfn('PUBLIC declinedoc as B', 'declinedoc', { docId: X.id, reason: 'exposure test' }, ST(b.session || 'none'));
  const ver = await pub('PUBLIC version', 'GET', '/micrxn-sign/version');
  await sleep(300);
  const st = await L.status('E final', X.id);
  check('EXPOSE-POS', 'a signer can do everything through the public listener: link, code, session, document, file, view, sign, logout, decline, version', Boolean(a.session) && me.status === 200 && doc.json?.result?.objectId === X.id && file.status === 200 && signed.json?.result?.status === 'success' && out.status === 200 && meOut.status === 400 && declined.json?.result === 'document declined' && ver.status === 200 && st.status === 'DECLINED' && st.signers[0].status === 'SIGNED', `me=${me.status} file=${file.status} sign=${signed.status} logout=${out.status}/${meOut.status} decline=${declined.status} status=${st.status}`);

  // per-address budget, also against a client that forges X-Forwarded-For
  const hammer = async (label, makeHeaders) => {
    const codes = [];
    for (let i = 0; i < 45; i++) {
      const r = await fetch(`${L.PUBD}/functions/resolvesignlink`, { method: 'POST', headers: { ...APP, ...makeHeaders(i) }, body: JSON.stringify({ token: 'msl_' + String(i).padStart(43, 'B') }) });
      codes.push(r.status);
    }
    return codes;
  };
  const forged = await hammer('forged', i => ({ 'X-Forwarded-For': `203.0.113.${i + 1}` }));
  const otpAfter = await pfn('PUBLIC SendOTPMailV1 once the budget is spent', 'SendOTPMailV1', { email: A, docId: X.id, token: L.tokenOf(X.links[A]) });
  const authAfter = await pfn('PUBLIC AuthLoginAsMail once the budget is spent', 'AuthLoginAsMail', { email: A, otp: '000000', docId: X.id, token: L.tokenOf(X.links[A]) });
  const internalStill = await fn('INTERNAL resolvesignlink is not rate limited', 'resolvesignlink', { token: L.tokenOf(X.links[A]) }, {}, { quiet: true });
  const otherRoute = await pub('PUBLIC version is not rate limited', 'GET', '/micrxn-sign/version');
  check('RATE-LIMIT', 'the per-address budget holds against a client that sends a different X-Forwarded-For on every request (the header is ignored unless the peer is a trusted proxy)', forged.includes(429) && forged.slice(0, 5).every(c => c !== 429) && otpAfter.status === 429 && authAfter.status === 429 && internalStill.status === 200 && otherRoute.status === 200, `first 429 at request ${forged.indexOf(429) + 1} of 45; otp=${otpAfter.status} auth=${authAfter.status}`);
  finish('60-exposure');
})().catch(e => { console.error(e); process.exit(2); });
