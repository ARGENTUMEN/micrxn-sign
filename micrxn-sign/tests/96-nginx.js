// SPDX-License-Identifier: AGPL-3.0-only
// The shipped nginx configuration, driven through a real nginx (stack started
// with FK_PROXY=nginx): same routes, caps, refusals and headers as the bundled
// proxy, and nothing secret in its access log. The expected routes are read
// from publicRoutes.json, passed as FK_PUBLIC_ROUTES.
'use strict';
const fs = require('node:fs');
const L = require('./lib.js');
const { check, finish, rawRequest } = L;
const routes = JSON.parse(process.env.FK_PUBLIC_ROUTES || fs.readFileSync(`${L.EVIDENCE}/publicRoutes.json`, 'utf8'));
const LOG = `${L.EVIDENCE}/logs/msign-access.log`;
const APP = { 'X-Parse-Application-Id': 'opensign', 'Content-Type': 'application/json' };
const raw = (method, path, { headers = {}, body } = {}) => rawRequest(`${L.BASE}${path}`, { method, headers: { ...APP, ...headers }, body });
// 404 of the proxy itself, as opposed to one of the server
const refusedByProxy = r => r.status === 404 && r.text === '{"error":"not found"}';

(async () => {
  const d = await L.createDoc('nginx');
  const [email, link] = Object.entries(d.links)[0];
  const token = L.tokenOf(link);

  const listed = [];
  for (const r of [...routes.exact, ...routes.prefix.map(p => ({ ...p, path: `${p.path}opensign/none.pdf` }))]) {
    const body = r.method === 'POST' ? JSON.stringify(r.bodyMethod ? { _method: r.bodyMethod } : {}) : undefined;
    const res = await raw(r.method, `/api/app${r.path}`, { body });
    listed.push({ route: `${r.method} ${r.path}`, status: res.status, proxy: refusedByProxy(res) && !(r.path === '/users/me') });
  }
  check('NGINX-ROUTES', `the ${listed.length} routes of publicRoutes.json reach the server`, listed.every(x => !x.proxy && x.status > 0 && x.status < 500), listed.map(x => `${x.route}=${x.status}`).join(' '));

  const wrong = [];
  for (const r of routes.exact) for (const m of ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']) {
    if (routes.exact.some(x => x.path === r.path && x.method === m)) continue;
    const res = await raw(m, `/api/app${r.path}`);
    if (res.status !== 404) wrong.push(`${m} ${r.path}=${res.status}`);
  }
  check('NGINX-METHODS', 'any other method on those routes is 404', wrong.length === 0, wrong.join(' '));

  const others = ['/api/app/classes/_User', '/api/app/users', '/api/app/login', '/api/app/functions/loginuser', '/api/app/functions/addadmin', '/api/app/functions/sendmailv3', '/api/app/schemas', '/api/app/config', '/api/app/health', '/api/health', '/api/micrxn/v1/ping', '/api/app/functions/getDocumentX', '/api/app/functions/', '/api/app', '/api/', '/api/app/batch', '/api/app/files/opensign/a/b', '/api/app/files/opensign'];
  const leaks = [];
  for (const p of others) for (const m of ['GET', 'POST']) { const r = await raw(m, p, { body: m === 'POST' ? '{}' : undefined }); if (!refusedByProxy(r)) leaks.push(`${m} ${p}=${r.status}`); }
  check('NGINX-404', `${others.length} other API paths are refused by nginx itself`, leaks.length === 0, leaks.join(' '));

  const tricks = ['/api/app/functions/../classes/_User', '/api/app//functions/getDocument', '/api/app/functions/%2e%2e/classes/_User', '/api/app/functions%2fgetDocument', '/api//app/functions/getDocument', '/api/app/files/opensign/..%2f..%2fx', '/api/app/./functions/getDocument', '/api/app/functions/getDocument/..', '//api/app/users', '/x/../api/app/users'];
  const passed = [];
  for (const p of tricks) { const r = await raw('POST', p, { body: '{}' }); if (!refusedByProxy(r)) passed.push(`${p}=${r.status}`); }
  check('NGINX-PATH', 'dot segments, doubled slashes and encoded separators are refused', passed.length === 0, passed.join(' '));

  const auth = [];
  for (const [p, m] of [['/api/app/functions/resolvesignlink', 'POST'], ['/api/app/functions/signPdf', 'POST'], ['/api/app/micrxn-sign/version', 'GET'], ['/', 'GET']]) for (const a of ['Basic b3BlbnNpZ246eA==', 'Bearer x']) auth.push((await raw(m, p, { headers: { Authorization: a }, body: m === 'POST' ? '{}' : undefined })).status);
  check('NGINX-AUTHORIZATION', 'any request with an Authorization header is 404', auth.every(s => s === 404), auth.join('/'));

  const post = (p, n) => raw('POST', p, { body: JSON.stringify({ x: 'a'.repeat(n) }) });
  const caps = { small: await post('/api/app/functions/triggerevent', 15000), over: await post('/api/app/functions/triggerevent', 17000), sign: await post('/api/app/functions/signPdf', 900000), signOver: await post('/api/app/functions/signPdf', 1100000) };
  check('NGINX-CAPS', '16 KB everywhere and 1 MB for signPdf: 413 above, served below', caps.over.status === 413 && caps.signOver.status === 413 && [caps.small, caps.sign].every(r => r.status > 0 && ![413, 502].includes(r.status)), Object.entries(caps).map(([k, r]) => `${k}=${r.status}`).join(' '));

  const caddy = fs.readFileSync('/shipped/Caddyfile', 'utf8');
  const want = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'strict-transport-security': 'max-age=31536000', 'content-security-policy': caddy.match(/Content-Security-Policy "([^"]+)"/)[1] };
  const bad = [];
  for (const [m, p] of [['GET', '/'], ['GET', `/login/${token}`], ['GET', '/api/app/micrxn-sign/version'], ['GET', '/api/app/classes/_User'], ['POST', '/api/app/functions/resolvesignlink']]) {
    const r = await raw(m, p, { body: m === 'POST' ? '{}' : undefined });
    for (const [h, v] of Object.entries(want)) if (r.headers[h] !== v) bad.push(`${L.redact(p)} ${h}=${r.headers[h]}`);
  }
  check('NGINX-HEADERS', 'the same security headers as the Caddyfile, on pages, answers and refusals', bad.length === 0, bad.join(' | '));

  // whole journey, then the log
  const a = await L.otpLogin(email, link, 'nginx').catch(() => ({}));
  const doc = a.session ? await L.call('doc', 'POST', `${L.PUB}/functions/getDocument`, L.ST(a.session), { docId: d.id }, { quiet: true }) : {};
  const fileUrl = doc.json?.result?.URL || '';
  const file = fileUrl ? await rawRequest(fileUrl.replace(/^https?:\/\/[^/]+/, L.BASE)) : {};
  await raw('GET', `/login/${token}`); await raw('GET', `/load/recipientSignPdf/${d.id}/x`); await raw('GET', `/success?docurl=token%3Dabc`, { headers: { Referer: `${L.BASE}/login/${token}` } });
  await raw('POST', '/api/app/functions/triggerevent?token=secretquery', { body: 'x'.repeat(20000) });
  check('NGINX-JOURNEY', 'link, code, session, document and file work through nginx', Boolean(a.session) && file.status === 200 && file.text?.startsWith('%PDF'), `session=${Boolean(a.session)} file=${file.status}`);
  await L.sleep(500);
  const log = fs.readFileSync(LOG, 'utf8');
  const fileToken = (fileUrl.match(/token=([^&]+)/) || [])[1] || 'no-token';
  const secrets = [token, 'msl_', d.id, fileToken, 'token=', 'secretquery', email, a.code || '~'].filter(s => log.includes(s));
  check('NGINX-LOG', 'the access log has the requests but no link, document id, file token, query, code or e-mail', log.split('\n').length > 50 && log.includes(' /login/- 200') && log.includes('/api/app/files/- 200') && secrets.length === 0, `lines=${log.split('\n').length} found=${secrets.length}`);
  finish('96-nginx');
})().catch(e => { console.error(e); process.exit(2); });
