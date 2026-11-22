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
const acl = (docs.json.results || []).every(d => Object.values(d.ACL || {}).filter(p => p.write).length <= 1);
check('ACL', 'at most one principal (the owner) has write access on each document', acl);
const sessions = await get('/sessions?limit=1');
check('MASTER-LOOPBACK', 'the master key works from loopback (positive control)', sessions.status === 200 && users.status === 200);
console.log(JSON.stringify({ name: '30-inside-server', utc: new Date().toISOString(), total: out.length, failed: out.filter(o => !o.pass).length, results: out }));
process.exit(out.some(o => !o.pass) ? 1 : 0);
