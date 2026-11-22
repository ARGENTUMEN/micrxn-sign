// SPDX-License-Identifier: AGPL-3.0-only
// Honest end-to-end flow: the document is created through the service API
// (three identical requests, one document) and both signers sign in the web
// UI, driven by a headless browser that has no route interception and no
// internet access.
'use strict';
const fs = require('node:fs');
const { chromium } = require('playwright');
const L = require('./lib.js');
const { svc, check, finish, sha256, sleep, latestOtp } = L;
const internalHost = new URL(L.BASE).hostname;

const apiCalls = new Set();
const cspViolations = new Set();
async function signInBrowser(browser, who, link, email, fieldKey, externalHosts) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  const failed = [];
  page.on('request', r => { const u = new URL(r.url()); if (u.protocol.startsWith('http') && u.hostname !== internalHost) externalHosts.add(u.hostname); });
  page.on('requestfailed', r => failed.push(`${r.url().slice(0, 120)} ${r.failure()?.errorText}`));
  page.on('response', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) { let m = ''; try { m = JSON.parse(r.request().postData() || '{}')._method || ''; } catch { /* not json */ } apiCalls.add(`${r.status() === 404 ? 'BLOCKED ' : ''}${r.request().method()}${m ? '(' + m + ')' : ''} ${u.pathname.replace(/\/files\/.*/, '/files/*')}`); } });
  page.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) cspViolations.add(m.text().slice(0, 160)); });
  page.on('dialog', async d => { console.log(`   [${who}] dialog: ${d.message()}`); await d.accept(); });
  const shot = tag => page.screenshot({ path: `${L.EVIDENCE}/ui-${who}-${tag}.png` }).catch(() => {});
  let signStatus = null;
  try {
    await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const getCode = page.getByRole('button', { name: /verification code/i });
    await getCode.waitFor({ timeout: 45000 });
    await page.waitForTimeout(1500);
    const sourceLink = await page.locator('[data-testid="source-code-link"] a').getAttribute('href').catch(() => null);
    const loginText = await page.locator('body').innerText();
    const t0 = new Date(Date.now() - 1000);
    await getCode.click();
    const { code } = await latestOtp(email, t0);
    console.log(`   [${who}] code digits: ${code ? code.length : 'none'}`);
    await page.locator('input[type=tel]').waitFor({ timeout: 15000 });
    await shot('01-code');
    await page.locator('input[type=tel]').fill(code);
    await page.getByRole('button', { name: 'Verify' }).click();
    await page.waitForURL(/recipientSignPdf/, { timeout: 45000 });
    await page.locator(`[id="${fieldKey}"]`).waitFor({ timeout: 60000 });
    await sleep(2500);
    await shot('02-document');
    const documentText = await page.locator('body').innerText();
    await page.getByRole('button', { name: /I confirm/i }).click({ timeout: 8000 }).catch(e => console.log(`   [${who}] agree: ${e.message.slice(0, 60)}`));
    await sleep(1500);
    await page.locator(`[id="${fieldKey}"]`).click({ force: true });
    const canvas = page.locator('canvas.signatureCanvas');
    await canvas.waitFor({ timeout: 15000 });
    const bb = await canvas.boundingBox();
    await page.mouse.move(bb.x + 30, bb.y + bb.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) await page.mouse.move(bb.x + 30 + i * 12, bb.y + bb.height / 2 + (i % 2 ? -18 : 18), { steps: 3 });
    await page.mouse.up();
    await sleep(500);
    await page.getByRole('button', { name: 'Done' }).click();
    await sleep(1500);
    await shot('03-signed-field');
    const response = page.waitForResponse(r => r.url().includes('functions/signPdf'), { timeout: 90000 }).catch(() => null);
    await page.getByRole('button', { name: 'Finish' }).last().click();
    const resp = await response;
    signStatus = resp ? resp.status() : null;
    const text = resp ? (await resp.text()).replace(/token=[\w.-]+/g, 'token=<FILE_TOKEN>').slice(0, 160) : 'no response seen';
    console.log(`   [${who}] UI signPdf -> ${signStatus} ${text} at ${new Date().toISOString()}`);
    await sleep(4000);
    await shot('04-after-finish');
    return { signStatus, sourceLink, failed, pageText: `${loginText}\n${documentText}` };
  } catch (e) {
    console.log(`   [${who}] ERROR ${e.message.slice(0, 300)}`);
    await shot('99-error');
    return { signStatus, error: e.message, failed, sourceLink: await page.locator('[data-testid="source-code-link"] a').getAttribute('href').catch(() => null), pageText: await page.locator('body').innerText().catch(() => '') };
  } finally {
    await ctx.close();
  }
}

(async () => {
  const src = L.makePdf(L.SOURCE_TEXT);
  fs.writeFileSync(`${L.EVIDENCE}/source.pdf`, src);
  const body = L.createBody({ tag: 'D1 UI', pdf: src });
  const key = `fk-d1-${Date.now()}`;
  const made = [];
  for (let i = 1; i <= 3; i++) made.push(await svc(`service create D1 #${i} (same Idempotency-Key, same body)`, 'POST', '/documents', body, { 'Idempotency-Key': key }, { show: 150 }));
  const ids = made.map(r => r.json?.providerDocumentId);
  check('IDEM-1', 'three identical creates with one key give one document', new Set(ids).size === 1 && Boolean(ids[0]), `status=${made.map(r => r.status).join('/')} replay=${made.map(r => r.json?.idempotentReplay).join('/')}`);
  const different = await svc('NEG service create same key, different body', 'POST', '/documents', { ...body, title: 'another title' }, { 'Idempotency-Key': key });
  check('IDEM-2', 'same key with a different body is 409', different.status === 409, different.json?.error?.code);
  const noKey = await svc('NEG service create without Idempotency-Key', 'POST', '/documents', body);
  check('IDEM-3', 'missing Idempotency-Key is 400', noKey.status === 400, noKey.json?.error?.code);
  const D1 = ids[0];
  const first = made[0].json;
  check('ORIG-1', 'originalSha256 equals the SHA-256 of the uploaded bytes', first.originalSha256 === sha256(src), first.originalSha256);
  check('LINK-1', 'signing links carry an opaque token, not base64 of ids', first.signers.every(s => /\/login\/msl_[A-Za-z0-9_-]{43}$/.test(s.signingUrl)));
  check('STATUS-1', 'status after create is SENT with both signers PENDING', first.status === 'SENT' && first.signers.every(s => s.status === 'PENDING'));
  L.save({ D1, sourceSha256: sha256(src) });

  const externalHosts = new Set();
  const browser = await chromium.launch();
  const a = await signInBrowser(browser, 'A', first.signers[0].signingUrl, first.signers[0].email, 100000, externalHosts);
  check('UI-A', 'signer A signs in the web UI', a.signStatus === 200, a.error || '');
  const mid = await L.status('D1 after A', D1);
  check('STATUS-2', 'status after A is PARTIALLY_SIGNED', mid.status === 'PARTIALLY_SIGNED' && mid.signers[0].status === 'SIGNED' && Boolean(mid.signers[0].viewedAt), JSON.stringify(mid.signers.map(s => [s.status, s.viewedAt, s.signedAt])));
  const b = await signInBrowser(browser, 'B', first.signers[1].signingUrl, first.signers[1].email, 100100, externalHosts);
  check('UI-B', 'signer B signs in the web UI', b.signStatus === 200, b.error || '');
  await browser.close();
  check('G7', 'the browser contacted no host other than the application', externalHosts.size === 0, `external hosts: ${JSON.stringify([...externalHosts])}; failed requests: ${JSON.stringify([...(a.failed || []), ...(b.failed || [])].slice(0, 4))}`);
  const st = L.state();
  check('AGPL-13', 'the signer page links to the source of the exact commit the server was built from', Boolean(st.buildCommit) && a.sourceLink === `${process.env.REACT_APP_SOURCE_CODE_URL}/tree/${st.buildCommit}`, String(a.sourceLink));
  const uiText = `${a.pageText || ''}\n${b.pageText || ''}`;
  check('BRAND-UI', 'signer pages show the attribution line and not the upstream product name', uiText.includes('Based on OpenSign (AGPL-3.0)') && !uiText.includes('OpenSign\u2122') && !/opensignlabs/i.test(uiText), `attribution=${uiText.includes('Based on OpenSign (AGPL-3.0)')}`);
  const mails = await (await fetch(`${L.MAILPIT}/api/v1/messages?limit=50`)).json();
  let mailOk = mails.messages.length > 0;
  const subjects = [];
  for (const m of mails.messages) {
    const msg = await (await fetch(`${L.MAILPIT}/api/v1/message/${m.ID}`)).json();
    subjects.push(m.Subject);
    const all = `${m.Subject}\n${m.From?.Name}\n${msg.HTML}`;
    if (!msg.HTML.includes(`${process.env.REACT_APP_SOURCE_CODE_URL}/tree/${st.buildCommit}`) || all.includes('OpenSign\u2122') || /opensignlabs|digitaloceanspaces/i.test(all)) mailOk = false;
  }
  check('MAIL-FOOTER', 'every e-mail of the flow carries the source link and none carries the upstream name, logo or addresses', mailOk, JSON.stringify([...new Set(subjects)]));

  fs.writeFileSync(`${L.EVIDENCE}/ui-api-calls.json`, JSON.stringify([...apiCalls].sort(), null, 1));
  check('ALLOWLIST', 'the signing pages worked through the PUBLIC listener and none of their API calls was blocked', apiCalls.size > 0 && ![...apiCalls].some(c => c.startsWith('BLOCKED')), [...apiCalls].sort().join(' | '));
  check('CSP', 'the signing pages ran under the shipped Content-Security-Policy without a single violation', cspViolations.size === 0, [...cspViolations].slice(0, 3).join(' | '));
  const home = await fetch(`${L.BASE}/`);
  const hdr = n => home.headers.get(n) || '';
  check('SEC-HEADERS', 'the proxy sends nosniff, no-referrer, frame denial and a CSP with frame-ancestors none', hdr('x-content-type-options') === 'nosniff' && hdr('referrer-policy') === 'no-referrer' && /frame-ancestors 'none'/.test(hdr('content-security-policy')) && /default-src 'self'/.test(hdr('content-security-policy')) && hdr('x-frame-options') === 'DENY', `csp=${hdr('content-security-policy').slice(0, 60)}`);
  const lic = [await fetch(`${L.BASE}/vendor/LiberationSans.LICENSE.txt`), await fetch(`${L.BASE}/vendor/pdfjs-dist.LICENSE.txt`), await fetch(`${L.BASE}/vendor/bootstrap-4.0.0.LICENSE.txt`)];
  const licText = await Promise.all(lic.map(r => r.text()));
  check('LICENCE-FILES', 'the built client serves the licence texts of the bundled font, pdf.js and Bootstrap', lic.every(r => r.status === 200) && /SIL OPEN FONT LICENSE/i.test(licText[0]) && /Apache License/i.test(licText[1]) && /MIT/i.test(licText[2]), lic.map(r => r.status).join('/'));
  {
    const ctx = await (await chromium.launch()).newContext();
    const page = await ctx.newPage();
    const foreign = [];
    page.on('request', r => { if (new URL(r.url()).hostname === 'attacker.example.test') foreign.push(r.url().slice(0, 80)); });
    await page.goto(`${L.BASE}/success?docid=x&docurl=${encodeURIComponent('http://attacker.example.test/x.pdf')}&certificate=${encodeURIComponent('http://attacker.example.test/c.pdf')}&completed=true`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await sleep(6000);
    const hrefs = await page.locator('a[href*="attacker.example.test"]').count().catch(() => 0);
    check('SUCCESS-URL', 'the success page neither fetches nor links a file URL from another origin', foreign.length === 0 && hrefs === 0, `requests=${foreign.length} links=${hrefs}`);
    await ctx.browser().close();
  }
  const done = await L.status('D1 final', D1);
  fs.writeFileSync(`${L.EVIDENCE}/D1-status.json`, JSON.stringify(done, null, 1).replace(/msl_[A-Za-z0-9_-]{43}/g, 'msl_<LINK_TOKEN>'));
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  check('STATUS-3', 'final status is COMPLETED, signers SIGNED, timestamps canonical ms ISO-8601 UTC', done.status === 'COMPLETED' && done.signers.every(s => s.status === 'SIGNED' && iso.test(s.viewedAt) && iso.test(s.signedAt)) && iso.test(done.completedAt) && iso.test(done.createdAt) && iso.test(done.expiresAt));
  const signed = await svc('service download signed.pdf', 'GET', `/documents/${D1}/signed.pdf`, undefined, {}, { show: 60 });
  const cert = await svc('service download certificate.pdf', 'GET', `/documents/${D1}/certificate.pdf`, undefined, {}, { show: 60 });
  fs.writeFileSync(`${L.EVIDENCE}/D1-signed.pdf`, signed.buf);
  fs.writeFileSync(`${L.EVIDENCE}/D1-certificate.pdf`, cert.buf);
  check('DL-1', 'signed PDF: bytes match X-Micrxn-Sha256 and the snapshot', signed.status === 200 && sha256(signed.buf) === signed.headers.get('x-micrxn-sha256') && sha256(signed.buf) === done.signedPdfSha256, `sha256=${sha256(signed.buf)} len=${signed.buf.length}`);
  check('DL-2', 'certificate: bytes match X-Micrxn-Sha256 and the snapshot', cert.status === 200 && sha256(cert.buf) === cert.headers.get('x-micrxn-sha256') && sha256(cert.buf) === done.certificateSha256, `sha256=${sha256(cert.buf)} len=${cert.buf.length}`);
  check('ORIG-2', 'originalSha256 in the final snapshot still equals the uploaded source hash', done.originalSha256 === sha256(src));
  finish('10-flow-ui');
})().catch(e => { console.error(e); process.exit(2); });
