// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork test suite: shared helpers. No secrets live in this
// file; they are read from the environment.
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const http = require('node:http');

const BASE = process.env.FK_BASE || 'http://localhost:3001';
// BASE is what a browser sees (reverse proxy -> PUBLIC listener). INTERNAL is
// the server's internal listener, where the backend and the operators work.
const INTERNAL = process.env.FK_INTERNAL || 'http://localhost:8080';
const PUB = `${BASE}/api/app`;
// the PUBLIC listener itself, without the reverse proxy in front
const PUBD = `${process.env.FK_PUBLIC_DIRECT || 'http://localhost:8081'}/app`;
const API = `${INTERNAL}/app`;
const SVC = `${INTERNAL}/micrxn/v1`;
const MAILPIT = process.env.FK_MAILPIT || 'http://127.0.0.1:8025';
const APP_ID = process.env.APP_ID || 'opensign';
const EVIDENCE = process.env.FK_EVIDENCE || '/evidence';
const TRANSCRIPT = `${EVIDENCE}/${process.env.FK_TRANSCRIPT || 'transcript.jsonl'}`;
const STATE = `${EVIDENCE}/state.json`;

const SECRET_ENV = ['MONGO_ROOT_PASSWORD', 'MONGO_APP_PASSWORD', 'MASTER_KEY', 'TEST_ADMIN_PASSWORD', 'PASS_PHRASE', 'MICRXN_SERVICE_TOKEN', 'MICRXN_BOOTSTRAP_SECRET', 'MICRXN_WEBHOOK_SECRET', 'MICRXN_SECRET_KEY'];
function redact(value) {
  if (value === undefined || value === null) return value;
  let t = typeof value === 'string' ? value : JSON.stringify(value);
  for (const name of SECRET_ENV) if (process.env[name]) t = t.split(process.env[name]).join(`<${name}>`);
  return t
    .replace(/r:[0-9a-f]{32}/g, 'r:<SESSION>')
    .replace(/msl_[A-Za-z0-9_-]{43}/g, 'msl_<LINK_TOKEN>')
    .replace(/token=[A-Za-z0-9_.-]+/g, 'token=<FILE_TOKEN>')
    .replace(/("(?:pdfFile|pdfBase64|signature|Signature|SignaturePng)":")([A-Za-z0-9+/=]{60})[A-Za-z0-9+/=]+/g, '$1$2...<TRUNCATED>')
    .replace(/("otp":")\d+/g, '$1<CODE>');
}

const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const state = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } };
const save = o => fs.writeFileSync(STATE, JSON.stringify({ ...state(), ...o }, null, 1));

async function call(label, method, url, headers = {}, body, opts = {}) {
  const full = url.startsWith('http') ? url : API + url;
  const h = { ...headers };
  if (full.startsWith(API) || full.startsWith(PUB) || full.startsWith(PUBD)) h['X-Parse-Application-Id'] = APP_ID;
  if (body !== undefined && !h['Content-Type']) h['Content-Type'] = 'application/json';
  const started = new Date();
  const res = await fetch(full, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body) });
  const buf = Buffer.from(await res.arrayBuffer());
  const ct = res.headers.get('content-type') || '';
  const text = /json|text/.test(ct) ? buf.toString('utf8') : `<binary ${buf.length} bytes>`;
  let json;
  try { json = JSON.parse(buf.toString('utf8')); } catch { /* not json */ }
  const rec = {
    label, utc: started.toISOString(), ms: Date.now() - started.getTime(),
    request: { method, url: redact(full), headers: JSON.parse(redact(h)), body: body === undefined ? null : redact(Buffer.isBuffer(body) ? `<binary ${body.length} bytes>` : body).slice(0, opts.maxReq || 1500) },
    response: { status: res.status, contentType: ct, sha256Header: res.headers.get('x-micrxn-sha256') || undefined, body: redact(text).slice(0, opts.maxRes || 3000) },
  };
  fs.appendFileSync(TRANSCRIPT, JSON.stringify(rec) + '\n');
  if (!opts.quiet) console.log(`[${rec.utc}] ${label}: ${method} ${rec.request.url} -> ${res.status} ${rec.response.body.slice(0, opts.show || 260)}`);
  return { status: res.status, json, buf, text, headers: res.headers };
}
const fn = (label, name, params, headers = {}, opts) => call(label, 'POST', `/functions/${name}`, headers, params || {}, opts);
const ST = token => ({ 'X-Parse-Session-Token': token });
const SVCH = (extra = {}) => ({ Authorization: `Bearer ${process.env.MICRXN_SERVICE_TOKEN}`, ...extra });
const svc = (label, method, path, body, extra, opts) => call(label, method, SVC + path, SVCH(extra), body, opts);

// ---- results -------------------------------------------------------------
const results = [];
function check(id, description, pass, detail = '') {
  results.push({ id, description, pass: Boolean(pass), detail });
  console.log(`   ${pass ? 'PASS' : 'FAIL'} ${id} ${description}${detail ? ' :: ' + detail : ''}`);
  return Boolean(pass);
}
function finish(name) {
  const failed = results.filter(r => !r.pass);
  fs.writeFileSync(`${EVIDENCE}/results-${name}.json`, JSON.stringify({ name, utc: new Date().toISOString(), total: results.length, failed: failed.length, results }, null, 1));
  console.log(`== ${name}: ${results.length - failed.length}/${results.length} checks passed at ${new Date().toISOString()}`);
  process.exit(failed.length ? 1 : 0);
}
// A refusal: the function answered with an error (HTTP >= 400, a Parse error
// code, or an {error} / plain-string result where a session was expected).
const refused = r => r.status >= 400 || Boolean(r.json?.code) || Boolean(r.json?.error) || Boolean(r.json?.result?.error);

// ---- fixtures ------------------------------------------------------------
// Minimal one-page PDF (US Letter) with one line of text.
function makePdf(text, pages = 1) {
  const esc = t => t.replace(/[()\\]/g, '\\$&');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = [];
  for (let i = 0; i < pages; i++) {
    const stream = Buffer.from(`BT /F1 16 Tf 72 720 Td (${esc(pages > 1 ? `${text} - page ${i + 1}` : text)}) Tj ET`, 'latin1');
    const pageNo = objects.length + 1;
    kids.push(`${pageNo} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${pageNo + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream.toString('latin1')}\nendstream`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`;
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
// Small RGBA PNG with a diagonal stroke, used as a signature image.
function makePng(width = 120, height = 48, seed = 0) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const on = Math.abs(y - (height / 2 + Math.sin((x + seed * 7) / 6) * (height / 3))) < 1.6;
    const o = y * (width * 4 + 1) + 1 + x * 4;
    raw[o] = 10; raw[o + 1] = 20 + seed * 40; raw[o + 2] = 120; raw[o + 3] = on ? 255 : 0;
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const SOURCE_TEXT = 'MICRXN Sign fork test contract - clause 1: the price is 100';
const ALTERED_TEXT = 'ALTERED CONTENT - clause 1: the price is 999999';

function createBody(over = {}) {
  const tag = over.tag || '';
  return {
    title: over.title || `Fork test contract ${tag}`.trim(),
    note: 'please sign',
    pdfBase64: (over.pdf || makePdf(SOURCE_TEXT)).toString('base64'),
    signers: over.signers || [
      { email: 'signer.a@example.test', name: 'Signer Alpha', order: 1, fields: [{ page: 1, x: 72, y: 500, width: 150, height: 60 }] },
      { email: 'signer.b@example.test', name: 'Signer Beta', order: 2, fields: [{ page: 1, x: 292, y: 500, width: 150, height: 60 }] },
    ],
    ...(over.expiresAt ? { expiresAt: over.expiresAt } : { expiresInDays: 7 }),
    sendEmail: over.sendEmail === true,
  };
}
async function createDoc(label, over = {}, key) {
  const idem = key || `fk-${label.replace(/[^A-Za-z0-9]+/g, "-")}-${crypto.randomUUID()}`;
  const r = await svc(`service create ${label}`, 'POST', '/documents', createBody({ tag: label, ...over }), { 'Idempotency-Key': idem }, { show: 200 });
  if (r.status !== 201 && r.status !== 200) throw new Error(`create ${label} failed: ${r.status} ${r.text.slice(0, 200)}`);
  const links = Object.fromEntries(r.json.signers.map(s => [s.email, s.signingUrl]));
  return { id: r.json.providerDocumentId, links, body: r.json, key: idem };
}
const tokenOf = url => url.slice(url.lastIndexOf('/') + 1);

// ---- mail sink -----------------------------------------------------------
async function latestOtp(email, after) {
  for (let i = 0; i < 40; i++) {
    const s = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email} subject:OTP`)}`)).json();
    const m = s.messages && s.messages[0];
    if (m && new Date(m.Created) >= after) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json();
      const code = (msg.HTML.match(/font-size:45px[^>]*>\s*(\d+)\s*</) || [])[1];
      return { code, created: m.Created };
    }
    await sleep(300);
  }
  return {};
}
// One-time-code login of a signer through the signing link. Returns the session token.
async function otpLogin(email, link, tag) {
  const token = tokenOf(link);
  const resolved = await fn(`resolvesignlink (${tag})`, 'resolvesignlink', { token }, {}, { quiet: true });
  const docId = resolved.json?.result?.docId;
  const t0 = new Date(Date.now() - 1000);
  await fn(`SendOTPMailV1 (${tag})`, 'SendOTPMailV1', { email, docId, token }, {}, { quiet: true });
  const { code } = await latestOtp(email, t0);
  const r = await fn(`AuthLoginAsMail (${tag})`, 'AuthLoginAsMail', { email, otp: code, docId, token }, {}, { quiet: true });
  return { session: r.json?.result?.sessionToken, docId, contactId: resolved.json?.result?.contactId, code, raw: r };
}
const sign = (tag, docId, session, params = {}) =>
  fn(`signPdf ${tag}`, 'signPdf', { docId, pdfFile: makePdf(SOURCE_TEXT).toString('base64'), signature: makePng().toString('base64'), isCustomCompletionMail: false, activity: 'Signed', ...params }, session ? ST(session) : {}, { show: 220, maxReq: 500 });
const status = async (tag, docId) => (await svc(`service status ${tag}`, 'GET', `/documents/${docId}`, undefined, {}, { quiet: true })).json;
async function adminLogin() {
  const r = await fn('loginuser(admin)', 'loginuser', { email: 'admin@example.test', password: process.env.TEST_ADMIN_PASSWORD }, {}, { quiet: true });
  return r.json?.result;
}

// Sends a request exactly as written: the path is not normalised and any
// header (Host included) can be set.
function rawRequest(url, { method = 'GET', headers = {}, body } = {}) {
  const m = url.match(/^http:\/\/([^/:]+)(?::(\d+))?(\/.*)?$/);
  return new Promise(resolve => {
    const req = http.request({ host: m[1], port: Number(m[2] || 80), path: m[3] || '/', method, headers: { ...headers, ...(body !== undefined ? { 'Content-Length': Buffer.byteLength(body) } : {}) } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8'), endedAt: Date.now() }));
    });
    req.on('error', err => resolve({ status: 0, headers: {}, text: String(err.message) }));
    if (body !== undefined) req.write(body);
    req.end();
  });
}

module.exports = { rawRequest, BASE, API, PUB, PUBD, INTERNAL, SVC, MAILPIT, EVIDENCE, call, fn, svc, ST, SVCH, check, finish, refused, makePdf, makePng, SOURCE_TEXT, ALTERED_TEXT, createBody, createDoc, tokenOf, latestOtp, otpLogin, sign, status, adminLogin, sha256, sleep, state, save, redact };
