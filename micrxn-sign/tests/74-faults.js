// SPDX-License-Identifier: AGPL-3.0-only
// Steps of 70-restart.sh that need the server to die, the mail sink to be
// down, or the server to be stopped across a deadline.
'use strict';
const fs = require('node:fs');
const L = require('./lib.js');
const { svc, call, fn, check, sleep } = L;
const A = 'signer.a@example.test';
const hook = () => fs.readFileSync(`${L.EVIDENCE}/webhook.log`, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const lookup = key => svc('lookup by key', 'GET', `/documents?idempotencyKey=${encodeURIComponent(key)}`, undefined, {}, { quiet: true });
const count = async title => { const admin = await L.adminLogin(); return (await call('count by title', 'GET', `/classes/contracts_Document?count=1&limit=0&where=${encodeURIComponent(JSON.stringify({ Name: title }))}`, L.ST(admin.sessionToken), undefined, { quiet: true })).json.count; };
const crash = async (point, name) => {
  const title = `Fork crash ${point} ${Date.now()}`;
  const body = { ...L.createBody({ tag: 'crash' }), title };
  const key = `fk-${point}-${Date.now()}`;
  const r = await L.rawRequest(`${L.SVC}/documents`, { method: 'POST', headers: { ...L.SVCH(), 'Content-Type': 'application/json', 'Idempotency-Key': key, 'X-Micrxn-Test-Fault': point }, body: JSON.stringify(body) });
  L.save({ [name]: { key, body, title, firstStatus: r.status } });
  console.log(`   create with fault "${point}" answered ${r.status || 'nothing (connection closed)'} at ${new Date().toISOString()}`);
};
const steps = {
  'crash-after': () => crash('crash-after-document-save', 'crashAfter'),
  'crash-before': () => crash('crash-before-document-save', 'crashBefore'),
  async 'check-after'() {
    const c = L.state().crashAfter;
    const found = await lookup(c.key);
    const retry = await svc('retry with the same key and body', 'POST', '/documents', c.body, { 'Idempotency-Key': c.key }, { quiet: true });
    const n = await count(c.title);
    await sleep(8000);
    const sent = hook().filter(r => r.body?.providerDocumentId === found.json?.providerDocumentId && r.body?.type === 'document.sent' && r.answered === 200).length;
    check('CRASH-AFTER-SAVE', 'the server died after saving the document: after the restart the lookup reports it completed, the retry replays it, there is exactly one document and its document.sent is delivered once', c.firstStatus === 0 && found.status === 200 && found.json?.state === 'completed' && retry.status === 200 && retry.json?.providerDocumentId === found.json?.providerDocumentId && retry.json?.signers?.every(s => /msl_/.test(s.signingUrl)) && n === 1 && sent === 1, `first=${c.firstStatus} lookup=${found.status}/${found.json?.state} retry=${retry.status} documents=${n} sent=${sent}`);
  },
  async 'check-before'() {
    const c = L.state().crashBefore;
    const pending = await lookup(c.key);
    const early = await svc('retry while the key is still held', 'POST', '/documents', c.body, { 'Idempotency-Key': c.key }, { quiet: true });
    await sleep((Number(process.env.FK_PENDING_SECONDS || 8) + 2) * 1000);
    const gone = await lookup(c.key);
    const retry = await svc('retry after the key went stale', 'POST', '/documents', c.body, { 'Idempotency-Key': c.key }, { quiet: true });
    const replay = await svc('and once more', 'POST', '/documents', c.body, { 'Idempotency-Key': c.key }, { quiet: true });
    const n = await count(c.title);
    check('CRASH-BEFORE-SAVE', 'the server died before saving the document: the key reads "pending" and a retry is 409 while it may be in flight; once stale the lookup is 404 and a retry creates exactly one document', c.firstStatus === 0 && pending.status === 200 && pending.json?.state === 'pending' && Object.keys(pending.json).length === 1 && early.status === 409 && early.json?.error?.code === 'idempotency_in_progress' && gone.status === 404 && retry.status === 201 && replay.status === 200 && replay.json?.providerDocumentId === retry.json?.providerDocumentId && n === 1, `first=${c.firstStatus} pending=${pending.status}/${pending.json?.state} early=${early.status} stale=${gone.status} retry=${retry.status}/${replay.status} documents=${n}`);
  },
  async 'invite-create'() {
    const d = await L.createDoc('INV fail', { sendEmail: true, title: `Fork invitation failure ${Date.now()}` });
    L.save({ inviteDoc: d.id });
    console.log(`   created ${d.id} with the mail sink down at ${new Date().toISOString()}`);
  },
  async 'invite-check'() {
    const id = L.state().inviteDoc;
    const s = await L.status('after give-up', id);
    const events = hook().filter(r => r.body?.providerDocumentId === id && r.body?.type === 'signer.invitation_failed' && r.answered === 200);
    check('INVITATION-FAILED', 'an invitation that cannot be sent is retried, then reported as failed in the snapshot and by one signer.invitation_failed webhook', s.signers[0].invitation?.status === 'failed' && s.signers[0].invitation.attempts >= 2 && events.length === 1 && events[0].body.signerEmail === A && events[0].signatureValid, `invitation=${JSON.stringify(s.signers[0].invitation)} webhooks=${events.length}`);
  },
  async 'invite-resend'() {
    const id = L.state().inviteDoc;
    const t0 = new Date(Date.now() - 1000);
    const r = await call('resend after the mail sink is back', 'POST', `${L.SVC}/documents/${id}/signers/1/resend`, L.SVCH(), {}, { quiet: true });
    let s;
    for (let i = 0; i < 10; i++) { await sleep(1000); s = await L.status('after resend', id); if (s.signers[0].invitation?.status === 'sent') break; }
    const mail = (await (await fetch(`${L.MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${A} subject:"Signature requested"`)}`)).json()).messages.filter(x => new Date(x.Created) >= t0);
    check('INVITATION-RESEND', 'after a failure the backend resends and the invitation is delivered', r.status === 200 && s.signers[0].invitation?.status === 'sent' && mail.length === 1, `resend=${r.status} invitation=${JSON.stringify(s.signers[0].invitation)} mails=${mail.length}`);
  },
  async 'expiry-create'() {
    const d = await L.createDoc('EXP down', { expiresAt: new Date(Date.now() + 9000).toISOString() });
    L.save({ expiryDoc: d.id, expiryLink: d.links[A], expiryAt: d.body.expiresAt });
    console.log(`   created ${d.id}, expires ${d.body.expiresAt}`);
  },
  async 'expiry-check'() {
    const st = L.state();
    let events = [];
    for (let i = 0; i < 20 && events.length === 0; i++) { await sleep(2000); events = hook().filter(r => r.body?.providerDocumentId === st.expiryDoc && r.body?.type === 'document.expired' && r.answered === 200); }
    const s = await L.status('expired while down', st.expiryDoc);
    const link = await fn('resolvesignlink of the expired document', 'resolvesignlink', { token: L.tokenOf(st.expiryLink) }, {}, { quiet: true });
    check('EXPIRED-WHILE-DOWN', 'a document whose deadline passed while the server was stopped is EXPIRED after the start, its link no longer resolves and one document.expired webhook is delivered', s.status === 'EXPIRED' && L.refused(link) && events.length === 1 && new Date(events[0].receivedAt) > new Date(st.restartedForExpiryAt), `status=${s.status} link=${link.status} webhooks=${events.length} deadline=${st.expiryAt} started=${st.restartedForExpiryAt}`);
  },
  async 'mark'() { L.save({ [process.argv[3]]: new Date().toISOString() }); },
};
(async () => {
  const name = process.argv[2];
  await steps[name]();
  if (name.includes('check') || name === 'invite-resend') L.finish(`74-${name}`);
})().catch(e => { console.error(e); process.exit(2); });
