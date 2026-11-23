// SPDX-License-Identifier: AGPL-3.0-only
// Bootstrap of the first administrator, and the checks around it.
'use strict';
const L = require('./lib.js');
const { fn, call, svc, check, finish, refused } = L;
const admin = extra => ({ userDetails: { name: 'Fork Test Admin', email: 'admin@example.test', password: process.env.TEST_ADMIN_PASSWORD, company: 'Fork Test Org', jobTitle: 'Tester', role: 'contracts_Admin', timezone: 'UTC', ...extra } });

(async () => {
  const before = await fn('checkadminexist (before)', 'checkadminexist', {});
  if (before.json?.result !== 'exist') {
    const noSecret = await fn('NEG addadmin without bootstrap secret', 'addadmin', admin());
    check('BOOT-1', 'addadmin without the bootstrap secret is refused', refused(noSecret), `code=${noSecret.json?.code}`);
    const wrong = await fn('NEG addadmin with wrong bootstrap secret', 'addadmin', { ...admin(), bootstrapSecret: 'x'.repeat(40) });
    check('BOOT-2', 'addadmin with a wrong bootstrap secret is refused', refused(wrong), `code=${wrong.json?.code}`);
    const ok = await fn('POS addadmin with bootstrap secret (first admin)', 'addadmin', { ...admin(), bootstrapSecret: process.env.MICRXN_BOOTSTRAP_SECRET });
    check('BOOT-3', 'first administrator is created with the bootstrap secret', ok.status === 200 && ok.json?.result?.message === 'User sign up', JSON.stringify(ok.json).slice(0, 80).replace(/r:[0-9a-f]+/, 'r:<SESSION>'));
  }
  const second = await fn('NEG addadmin second administrator (with correct secret)', 'addadmin', { ...admin({ email: 'admin2@example.test', name: 'Second Admin' }), bootstrapSecret: process.env.MICRXN_BOOTSTRAP_SECRET });
  check('ADDADMIN', 'addadmin after the first administrator exists is refused, even with the secret', refused(second), `code=${second.json?.code} ${second.json?.error || ''}`);
  const sameMail = await fn('NEG addadmin with the existing admin e-mail (no session must be returned)', 'addadmin', { ...admin(), bootstrapSecret: process.env.MICRXN_BOOTSTRAP_SECRET });
  check('NO-SESSION-GIFT-1', 'addadmin with an existing e-mail returns no session', refused(sameMail) && !JSON.stringify(sameMail.json).includes('sessionToken'));
  const signup = await fn('NEG usersignup with the existing admin e-mail', 'usersignup', { userDetails: { name: 'x', email: 'admin@example.test', password: 'irrelevant-irrelevant', company: 'x', role: 'contracts_User' } });
  check('NO-SESSION-GIFT-2', 'usersignup never returns a session (registration closed)', refused(signup) && !JSON.stringify(signup.json).includes('sessionToken'), `code=${signup.json?.code}`);
  const u = await L.adminLogin();
  check('LOGIN', 'administrator signs in with the password (positive control)', Boolean(u?.sessionToken));
  // service API authentication
  const none = await call('NEG service ping without token', 'GET', `${L.SVC}/ping`);
  const bad = await call('NEG service ping with wrong token', 'GET', `${L.SVC}/ping`, { Authorization: 'Bearer ' + 'z'.repeat(48) });
  const good = await svc('POS service ping', 'GET', '/ping');
  check('SVC-AUTH', 'service API: no token 401, wrong token 401, right token 200', none.status === 401 && bad.status === 401 && good.status === 200, `${none.status}/${bad.status}/${good.status}`);
  // master key is honoured from loopback only
  const mk = await call('NEG REST with master key from a non-loopback address', 'GET', '/classes/contracts_Document?limit=1', { 'X-Parse-Master-Key': process.env.MASTER_KEY });
  check('MASTERKEY-IP', 'master key presented from another container is refused', mk.status === 403 || refused(mk), `status=${mk.status}`);
  // public statement of the running source
  const ver = await call('POS version endpoint without any credentials', 'GET', '/micrxn-sign/version');
  check('VERSION', 'the version endpoint is public and names base commit, build commit and source URL', ver.status === 200 && ver.json?.name === 'micrxn-sign' && ver.json?.baseCommit === 'f430730903ce988d98fec1f407321cbefa2ed9e8' && /^[0-9a-f]{40}$/.test(ver.json?.commit || '') && /^https:\/\//.test(ver.json?.sourceUrl || ''), `commit=${ver.json?.commit}`);
  check('VERSION-IDENTIFIED', 'this build knows its commit: unidentifiedBuild is false', ver.json?.unidentifiedBuild === false, String(ver.json?.unidentifiedBuild));
  L.save({ buildCommit: ver.json?.commit, sourceUrl: ver.json?.sourceUrl });
  finish('00-bootstrap');
})().catch(e => { console.error(e); process.exit(2); });
