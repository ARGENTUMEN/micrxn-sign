// SPDX-License-Identifier: AGPL-3.0-only
// Part of 70-restart.sh. prepare: a document and a signer session; check:
// signing after the stored original was changed on disk; enqueue: a document
// whose first webhook cannot be delivered.
'use strict';
const L = require('./lib.js');
const A = 'signer.a@example.test';
(async () => {
  const mode = process.argv[2];
  if (mode === 'prepare') {
    const d = await L.createDoc('T tampered original');
    const a = await L.otpLogin(A, d.links[A], 'A on T');
    const doc = (await L.fn('getDocument T', 'getDocument', { docId: d.id }, { sessiontoken: a.session }, { quiet: true })).json.result;
    L.save({ tamperDoc: d.id, tamperSession: a.session, tamperFile: doc.URL.split('?')[0].split('/').pop() });
  } else if (mode === 'check') {
    const st = L.state();
    const r = await L.sign('NEG signPdf after the stored original was modified on disk', st.tamperDoc, st.tamperSession, {});
    const s = await L.status('T after refused sign', st.tamperDoc);
    L.check('TAMPERED-ORIGINAL', 'signing is refused when the stored original no longer matches its sealed SHA-256', L.refused(r) && /does not match/.test(r.json?.error || '') && s.status === 'SENT', `${r.json?.error} / ${s.status}`);
    L.finish('73-tamper');
  } else if (mode === 'enqueue') {
    const d = await L.createDoc('G give up');
    L.save({ giveUpDoc: d.id });
    console.log(`   created ${d.id} with the receiver down at ${new Date().toISOString()}`);
  }
})().catch(e => { console.error(e); process.exit(2); });
