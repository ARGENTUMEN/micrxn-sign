// SPDX-License-Identifier: AGPL-3.0-only
// Part of 70-restart.sh: after the server restart and with the receiver back,
// the delivery that was pending in the database arrives, once.
'use strict';
const fs = require('node:fs');
const L = require('./lib.js');
(async () => {
  const st = L.state();
  let rows = [];
  for (let i = 0; i < 80; i++) {
    rows = fs.readFileSync(`${L.EVIDENCE}/webhook.log`, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.body.providerDocumentId === st.durableDoc && r.body.type === 'document.sent');
    if (rows.some(r => r.answered === 200)) break;
    await L.sleep(3000);
  }
  await L.sleep(8000);
  rows = fs.readFileSync(`${L.EVIDENCE}/webhook.log`, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.body.providerDocumentId === st.durableDoc && r.body.type === 'document.sent');
  const ok = rows.filter(r => r.answered === 200);
  L.check('DURABLE', 'a delivery pending while the receiver was down survives a server restart and arrives exactly once, signed, with its eventId', ok.length === 1 && rows.length === 1 && ok[0].signatureValid && /^evt_[0-9a-f]{32}$/.test(ok[0].body.eventId) && new Date(ok[0].receivedAt) > new Date(st.restartedAt) && ok[0].body.eventAt < st.restartedAt, `rows=${rows.length} eventId=${ok[0]?.body.eventId} eventAt=${ok[0]?.body.eventAt} received=${ok[0]?.receivedAt} restart=${st.restartedAt}`);
  const s = await L.status('durable doc', st.durableDoc);
  L.check('DURABLE-DATA', 'documents are intact after the restart', s.status === 'SENT' && Boolean(s.originalSha256));
  L.finish('70-restart');
})().catch(e => { console.error(e); process.exit(2); });
