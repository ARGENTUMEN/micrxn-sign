// Exposure: the PUBLIC listener serves only the allowlisted signer routes.
// Every other Parse route answers 404 there, while the same route answers on
// the INTERNAL listener when properly authenticated (positive control).
'use strict';
const L = require('./lib.js');
const { call, fn, svc, ST, check, finish, createDoc, sleep } = L;
const A = 'signer.a@example.test';
const B = 'signer.b@example.test';
const pub = (label, method, path, headers, body, opts) => call(label, method, L.PUB + path, headers, body, { quiet: true, ...opts });
const pfn = (label, name, params, headers = {}) => pub(label, 'POST', `/functions/${name}`, headers, params || {});

(async () => {
  const admin = await L.adminLogin();
  const AS = ST(admin.sessionToken);
  const MK = { 'X-Parse-Master-Key': process.env.MASTER_KEY };
  const svcAuth = { Authorization: `Bearer ${process.env.MICRXN_SERVICE_TOKEN}` };
  // [label, method, path on the Parse mount, headers that make it work internally, body]
  const blocked = [
    ['classes/_User', 'GET', '/classes/_User', AS],
    ['classes/contracts_Document', 'GET', '/classes/contracts_Document', AS],
    ['classes/contracts_Contactbook', 'GET', '/classes/contracts_Contactbook', AS],
    ['users', 'GET', '/users', AS],
    ['login', 'GET', `/login?username=admin%40example.test&password=${encodeURIComponent(process.env.TEST_ADMIN_PASSWORD)}`, {}],
    ['functions/loginuser', 'POST', '/functions/loginuser', {}, { email: 'admin@example.test', password: process.env.TEST_ADMIN_PASSWORD }],
    ['functions/addadmin', 'POST', '/functions/addadmin', {}, {}, 'refusal'],
    ['functions/sendmailv3', 'POST', '/functions/sendmailv3', AS, { recipient: A, subject: 'exposure control', html: '<p>x</p>', from: 'admin' }],
    ['functions/getsignedurl', 'POST', '/functions/getsignedurl', AS, { url: 'x' }, 'refusal'],
    ['functions/fileupload', 'POST', '/functions/fileupload', AS, { url: 'x' }, 'refusal'],
    ['functions/createdocumentfromapp', 'POST', '/functions/createdocumentfromapp', AS, {}, 'refusal'],
    ['functions/usersignup', 'POST', '/functions/usersignup', {}, {}, 'refusal'],
    ['functions/checkadminexist', 'POST', '/functions/checkadminexist', {}, {}],
    ['sessions', 'GET', '/sessions', AS],
    ['schemas', 'GET', '/schemas', MK, undefined, 'loopback-only'],
    ['config', 'GET', '/config', {}],
    ['batch', 'POST', '/batch', AS, { requests: [] }],
    ['health', 'GET', '/health', {}],
    ['files upload', 'POST', '/files/exposure.txt', { ...AS, 'Content-Type': 'text/plain' }, 'x'],
    ['roles', 'GET', '/roles', AS],
    ['installations', 'GET', '/installations', MK, undefined, 'loopback-only'],
    ['serverInfo', 'GET', '/serverInfo', MK, undefined, 'loopback-only'],
    ['aggregate', 'GET', '/aggregate/contracts_Document', MK, undefined, 'loopback-only'],
    ['requestPasswordReset', 'POST', '/requestPasswordReset', {}, { email: 'nobody@example.test' }, 'routed'],
  ];
  const rows = [];
  for (const [label, method, path, headers, body, kind] of blocked) {
    const p = await pub(`PUBLIC ${method} ${path.split('?')[0]}`, method, path, headers, body);
    const i = await call(`INTERNAL ${method} ${path.split('?')[0]}`, method, path, headers, body, { quiet: true });
    // internal control: the route exists there (it answers something other than "route not found")
    const routed = i.status !== 404 || (i.json && i.json.code !== undefined);
    const works = i.status >= 200 && i.status < 300;
    rows.push({ label, public: p.status, internal: i.status, kind: kind || 'works', ok: p.status === 404 && routed && (kind ? true : works) });
  }
  console.log(rows.map(r => `   ${r.ok ? 'ok ' : 'BAD'} ${r.label}: public=${r.public} internal=${r.internal}${r.kind !== 'works' ? ' (' + r.kind + ')' : ''}`).join('\n'));
  check('EXPOSE-404', `all ${rows.length} non-allowlisted Parse routes answer 404 on the public listener`, rows.every(r => r.public === 404), rows.filter(r => r.public !== 404).map(r => `${r.label}=${r.public}`).join(','));
  check('EXPOSE-CTRL', 'the same routes answer on the internal listener (authenticated ones with 2xx)', rows.every(r => r.ok), rows.filter(r => !r.ok).map(r => `${r.label}=${r.internal}`).join(','));
  // the service API and the proxy prefix
  const s1 = await call('PUBLIC service ping via proxy prefix', 'GET', `${L.BASE}/api/micrxn/v1/ping`, svcAuth, undefined, { quiet: true });
  const s2 = await call('PUBLIC service create via proxy prefix', 'POST', `${L.BASE}/api/micrxn/v1/documents`, { ...svcAuth, 'Idempotency-Key': 'exposure-probe-1' }, L.createBody({ tag: 'exposure' }), { quiet: true });
  const s3 = await svc('INTERNAL service ping', 'GET', '/ping', undefined, {}, { quiet: true });
  check('EXPOSE-SVC', 'the service API is not reachable through the public listener, even with the right token; it answers internally', s1.status === 404 && s2.status === 404 && s3.status === 200, `${s1.status}/${s2.status}/${s3.status}`);
  // master key through the public listener, on allowlisted routes
  const X = await createDoc('E exposure');
  const m1 = await pfn('PUBLIC allowlisted function with master-key header', 'getDocument', { docId: X.id }, MK);
  const m2 = await pfn('PUBLIC allowlisted function with _MasterKey in the body', 'getDocument', { docId: X.id, _MasterKey: process.env.MASTER_KEY, _ApplicationId: 'opensign' });
  const m3 = await pub('PUBLIC allowlisted function, text/plain body with _MasterKey', 'POST', '/functions/getDocument', { 'Content-Type': 'text/plain' }, JSON.stringify({ docId: X.id, _MasterKey: process.env.MASTER_KEY, _ApplicationId: 'opensign' }));
  const m4 = await pfn('PUBLIC function with _method override', 'getDocument', { docId: X.id, _method: 'DELETE' });
  const m5 = await pub('PUBLIC users/me POST with _method=DELETE', 'POST', '/users/me', {}, { _method: 'DELETE' });
  const m6 = await pub('PUBLIC GET with X-HTTP-Method-Override', 'GET', '/users/me', { 'X-HTTP-Method-Override': 'DELETE' });
  check('EXPOSE-MASTER', 'master-key credentials and method overrides are refused on the public listener (header, JSON body, text/plain body)', [m1, m2, m3, m4, m5, m6].every(r => r.status === 404), [m1, m2, m3, m4, m5, m6].map(r => r.status).join('/'));
  // path tricks
  const tricks = ['/functions/getDocument/../addadmin', '/functions/getDocument/%2e%2e/addadmin', '//classes/_User', '/functions//addadmin', '/files/../classes/_User', '/files/opensign/..%2f..%2fclasses%2f_User', '/Functions/addadmin', '/functions/getDocument/', '/functions/getDocument%00', '/files/'];
  const tr = [];
  for (const t of tricks) {
    const r = await fetch(L.PUB + t, { method: t.includes('functions') ? 'POST' : 'GET', headers: { 'X-Parse-Application-Id': 'opensign', 'Content-Type': 'application/json' }, body: t.includes('functions') ? '{}' : undefined }).catch(() => ({ status: 0 }));
    tr.push(`${t}=${r.status}`);
  }
  check('EXPOSE-PATH', 'path tricks do not escape the allowlist', tr.every(x => /=(404|400|401)$/.test(x)), tr.join(' '));
  // positive: a whole signer journey through the public listener only
  const P = url => url; // signing links already point at the public origin
  const login = async (email, link) => {
    const token = L.tokenOf(P(link));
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
  const declined = await pfn('PUBLIC declinedoc as B', 'declinedoc', { docId: X.id, reason: 'exposure test' }, ST(b.session || 'none'));
  const ver = await pub('PUBLIC version', 'GET', '/micrxn-sign/version');
  await sleep(300);
  const st = await L.status('E final', X.id);
  check('EXPOSE-POS', 'a signer can do everything through the public listener: link, code, session, document, file, view, sign, decline, version', Boolean(a.session) && me.status === 200 && doc.json?.result?.objectId === X.id && file.status === 200 && signed.json?.result?.status === 'success' && declined.json?.result === 'document declined' && ver.status === 200 && st.status === 'DECLINED' && st.signers[0].status === 'SIGNED', `me=${me.status} file=${file.status} sign=${signed.status} decline=${declined.status} status=${st.status}`);
  finish('60-exposure');
})().catch(e => { console.error(e); process.exit(2); });
