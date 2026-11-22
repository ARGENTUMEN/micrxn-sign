// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork test suite: webhook receiver.
// Verifies X-Micrxn-Sign-Signature (t=<unix ms>,v1=<hex HMAC-SHA256(secret, t + "." + rawBody)>),
// logs every delivery, and answers 503 to the first delivery of every event
// whose type is listed in HOOK_FAIL_FIRST_TYPES so that a retry can be observed.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');

const secret = process.env.MICRXN_WEBHOOK_SECRET || '';
const log = process.env.HOOK_LOG || '/evidence/webhook.log';
const failFirst = new Set((process.env.HOOK_FAIL_FIRST_TYPES || '').split(',').filter(Boolean));
const seen = new Map();

http.createServer((req, res) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const header = String(req.headers['x-micrxn-sign-signature'] || '');
    const m = header.match(/^t=(\d+),v1=([0-9a-f]{64})$/);
    let signatureValid = false;
    if (m && secret) {
      const expected = crypto.createHmac('sha256', secret).update(`${m[1]}.${rawBody}`).digest();
      const got = Buffer.from(m[2], 'hex');
      signatureValid = got.length === expected.length && crypto.timingSafeEqual(got, expected);
    }
    let body = {};
    try { body = JSON.parse(rawBody); } catch { /* keep empty */ }
    const deliveries = (seen.get(body.eventId) || 0) + 1;
    if (body.eventId) seen.set(body.eventId, deliveries);
    const fail = signatureValid && failFirst.has(body.type) && deliveries === 1;
    const status = !signatureValid ? 401 : fail ? 503 : 200;
    fs.appendFileSync(log, JSON.stringify({ receivedAt: new Date().toISOString(), path: req.url, signatureValid, t: m ? Number(m[1]) : null, delivery: deliveries, answered: status, body }) + '\n');
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: status === 200 }));
  });
}).listen(9000, '0.0.0.0', () => console.log('hook listener up'));
