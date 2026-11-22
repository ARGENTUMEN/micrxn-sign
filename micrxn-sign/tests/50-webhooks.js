// SPDX-License-Identifier: AGPL-3.0-only
// Checks the webhook deliveries recorded by hook-listener.js.
'use strict';
const fs = require('node:fs');
const L = require('./lib.js');
const { check, finish, svc, sha256 } = L;
(async () => {
  await L.sleep(Number(process.env.FK_WEBHOOK_SETTLE_MS || 20000)); // let retries land
  const rows = fs.readFileSync(`${L.EVIDENCE}/webhook.log`, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.body.eventId !== 'evt_forged');
  const st = L.state();
  check('WH-1', 'deliveries were received and every one carries a valid HMAC signature', rows.length > 0 && rows.every(r => r.signatureValid), `deliveries=${rows.length}`);
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  check('WH-2', 'every body has eventId, providerDocumentId, eventAt (ms ISO-8601 UTC) and type', rows.every(r => /^evt_[0-9a-f]{32}$/.test(r.body.eventId) && r.body.providerDocumentId && iso.test(r.body.eventAt) && typeof r.body.type === 'string'));
  const d1 = rows.filter(r => r.body.providerDocumentId === st.D1 && r.answered === 200).map(r => r.body.type);
  const expected = ['document.sent', 'signer.viewed', 'signer.signed', 'signer.viewed', 'signer.signed', 'document.completed'];
  check('WH-3', 'the honest flow produced sent, viewed/signed per signer and completed', expected.every(t => d1.filter(x => x === t).length === expected.filter(x => x === t).length), d1.join(','));
  const ok = rows.filter(r => r.answered === 200);
  check('WH-4', 'each eventId was accepted exactly once (unique per state change)', new Set(ok.map(r => r.body.eventId)).size === ok.length, `accepted=${ok.length}`);
  const failedFirst = rows.filter(r => r.answered === 503);
  const redelivered = failedFirst.filter(f => rows.some(r => r.body.eventId === f.body.eventId && r.answered === 200 && r.delivery > 1 && r.t > f.t && JSON.stringify(r.body) === JSON.stringify(f.body)));
  check('WH-5', 'a delivery answered 503 was retried later with the same eventId and body', failedFirst.length > 0 && redelivered.length === failedFirst.length, `failed-first=${failedFirst.length} redelivered=${redelivered.length}`);
  const types = [...new Set(rows.map(r => r.body.type))].sort();
  check('WH-6', 'declined, revoked and expired state changes are notified too', ['document.declined', 'document.revoked', 'document.expired'].every(t => types.includes(t)), types.join(','));
  const bad = await fetch('http://127.0.0.1:9000/hook', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Micrxn-Sign-Signature': `t=${Date.now()},v1=${'0'.repeat(64)}` }, body: '{"eventId":"evt_forged"}' });
  check('WH-7', 'the listener rejects a forged signature (control of the verifier itself)', bad.status === 401);
  // downloads repeated later return the very same stored bytes
  const again = [];
  for (const [doc, first] of [[st.X, [st.Xsigned, st.Xcertificate]]]) {
    const a = await svc('service download signed.pdf (later)', 'GET', `/documents/${doc}/signed.pdf`, undefined, {}, { quiet: true });
    const b = await svc('service download certificate.pdf (later)', 'GET', `/documents/${doc}/certificate.pdf`, undefined, {}, { quiet: true });
    again.push(sha256(a.buf) === first[0] && sha256(b.buf) === first[1]);
  }
  const gap = Math.round((Date.now() - new Date(st.XdownloadedAt).getTime()) / 1000);
  check('FINAL-2', 'downloading again later returns byte-identical signed PDF and certificate', again.every(Boolean), `seconds since first download: ${gap}`);
  finish('50-webhooks');
})().catch(e => { console.error(e); process.exit(2); });
