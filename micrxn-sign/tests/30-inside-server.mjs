// SPDX-License-Identifier: AGPL-3.0-only
// Runs INSIDE the server container (docker exec), where the master key is
// honoured (loopback). Checks what cannot be observed from outside: codes are
// stored hashed, fork classes are closed to clients, sealed originals match.
import { createHash } from 'node:crypto';
const base = 'http://localhost:8080/app';
const H = { 'X-Parse-Application-Id': process.env.APP_ID || 'opensign', 'X-Parse-Master-Key': process.env.MASTER_KEY };
const get = async (path, headers = H) => { const r = await fetch(base + path, { headers }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
const out = [];
const check = (id, description, pass, detail = '') => { out.push({ id, description, pass: Boolean(pass), detail }); console.log(`   ${pass ? 'PASS' : 'FAIL'} ${id} ${description}${detail ? ' :: ' + detail : ''}`); };

const otp = await get('/classes/micrxn_Otp?limit=200');
const rows = otp.json.results || [];
const leaked = rows.filter(r => Object.entries(r).some(([k, v]) => !['Key', 'CodeHash', 'objectId'].includes(k) && typeof v !== 'object' && /^\d{4,8}$/.test(String(v)) && !['Attempts', 'IssuedInWindow'].includes(k)));
check('OTP-HASH', 'one-time codes are stored only as 64-hex keyed hashes', rows.length > 0 && leaked.length === 0 && rows.every(r => !r.CodeHash || /^[0-9a-f]{64}$/.test(r.CodeHash)), `rows=${rows.length} fields=${[...new Set(rows.flatMap(r => Object.keys(r)))].join(',')}`);
const legacy = await get('/classes/defaultdata_Otp?limit=5');
check('OTP-LEGACY', 'the legacy clear-text code class is empty', (legacy.json.results || []).length === 0);
const anon = { 'X-Parse-Application-Id': H['X-Parse-Application-Id'] };
const closed = [];
for (const cls of ['micrxn_Otp', 'micrxn_SignLink', 'micrxn_SignerInput', 'micrxn_Idempotency', 'micrxn_Event']) {
  const r = await get(`/classes/${cls}?limit=1`, anon);
  closed.push(`${cls}:${r.status >= 400 && r.json.code === 119 && !r.json.results ? 'denied' : 'OPEN'}`);
}
check('CLP', 'fork classes cannot be read without the master key', closed.every(x => x.endsWith(':denied')), closed.join(' '));
const links = await get('/classes/micrxn_SignLink?limit=3');
check('LINK-HASH', 'signing-link tokens are stored only as hashes', (links.json.results || []).length > 0 && links.json.results.every(r => /^[0-9a-f]{64}$/.test(r.TokenHash) && !JSON.stringify(r).includes('msl_')));
const users = await get('/users?limit=200&keys=username,email');
const docs = await get('/classes/contracts_Document?limit=200&keys=OriginalSha256,URL,IsCompleted,DocumentHash,CertificateSha256,ACL');
const sealed = (docs.json.results || []).filter(d => d.OriginalSha256);
check('SEAL-ALL', 'every document has a sealed original hash', sealed.length === (docs.json.results || []).length && sealed.length > 0, `${sealed.length}/${(docs.json.results || []).length}`);
const full = await get('/classes/contracts_Document?limit=500&keys=ACL,CreatedBy,MicrxnService');
const aclBad = (full.json.results || []).filter(d => {
  const acl = d.ACL || {};
  const owner = d.CreatedBy?.objectId;
  const writers = Object.entries(acl).filter(([, p]) => p.write).map(([who]) => who);
  return !owner || Object.keys(acl).length < 2 || acl['*'] || writers.length !== 1 || writers[0] !== owner;
});
check('ACL', 'every document has an access list: no public entry, the owner as the only writer, at least one reader besides', (full.json.results || []).length > 0 && aclBad.length === 0, `documents=${(full.json.results || []).length} bad=${aclBad.map(d => d.objectId).join(',')}`);
const sess = await get('/sessions?limit=1000&keys=createdAt,expiresAt,micrxnDocId');
const life = (sess.json.results || []).map(x => (new Date(x.expiresAt.iso) - new Date(x.createdAt)) / 1000);
check('SESSION-LIFETIME', 'no session lives longer than one hour', life.length > 0 && Math.max(...life) <= 3605, `sessions=${life.length} longest=${Math.round(Math.max(...life))}s bound-to-a-document=${(sess.json.results || []).filter(x => x.micrxnDocId).length}`);
const anyIdem = (await get('/classes/micrxn_Idempotency?limit=1')).json.results?.[0];
const dup = anyIdem ? await fetch(`${base}/classes/micrxn_Idempotency`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ KeyHash: anyIdem.KeyHash, State: 'pending', BodySha256: 'x' }) }).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) })) : { status: 0, json: {} };
check('UNIQUE-INDEX', 'MongoDB itself refuses a second row with the same idempotency key hash', dup.status === 400 && dup.json.code === 137, `${dup.status} code=${dup.json.code}`);
const schemas = (await get('/schemas')).json.results || [];
const managed = ['_Session', '_Installation', '_Product', '_PushStatus', '_JobStatus', '_JobSchedule', '_Hooks', '_GlobalConfig', '_Audience', '_Idempotency', '_GraphQLConfig'];
const openClasses = schemas.filter(c => !managed.includes(c.className) && !c.className.startsWith('_Join')).filter(c => ['find', 'get', 'count', 'create', 'update', 'delete', 'addField'].some(op => (c.classLevelPermissions?.[op] || {})['*'] === true));
check('CLP-ALL', 'no application class grants any operation to the public', schemas.length > 10 && openClasses.length === 0, `classes=${schemas.length} open=${openClasses.map(c => c.className).join(',')}`);
const completed = (docs.json.results || []).find(d => d.IsCompleted && d.DocumentHash);
if (completed) {
  const put = body => fetch(`${base}/classes/contracts_Document/${completed.objectId}`, { method: 'PUT', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }));
  const a = await put({ DocumentHash: '0'.repeat(64) });
  const b = await put({ OriginalSha256: '0'.repeat(64) });
  const c = await put({ SignedUrl: 'http://attacker.example.test/files/x.pdf' });
  const d = await put({ CertificateUrl: 'http://attacker.example.test/files/c.pdf' });
  const e = await put({ IsCompleted: false });
  const now = (await get(`/classes/contracts_Document/${completed.objectId}?keys=DocumentHash,OriginalSha256,IsCompleted,CertificateSha256`)).json;
  check('FINAL-MASTER', 'even with the master key a completed document keeps its hashes, files and state', [a, b, c, d, e].every(r => r.status >= 400) && now.DocumentHash === completed.DocumentHash && now.OriginalSha256 === completed.OriginalSha256 && now.IsCompleted === true, [a, b, c, d, e].map(r => r.status).join('/'));
} else check('FINAL-MASTER', 'a completed document exists to test against', false);
const sessions = await get('/sessions?limit=1');
check('MASTER-LOOPBACK', 'the master key works from loopback (positive control)', sessions.status === 200 && users.status === 200);
console.log(JSON.stringify({ name: '30-inside-server', utc: new Date().toISOString(), total: out.length, failed: out.filter(o => !o.pass).length, results: out }));
process.exit(out.some(o => !o.pass) ? 1 : 0);
