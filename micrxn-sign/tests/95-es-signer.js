// SPDX-License-Identifier: AGPL-3.0-only
// The signer's journey in Spanish, in a real browser against a stack started
// with FK_LANGUAGE=es: mail, link, code, reading, signing, closing page, and
// every way it can end otherwise. Nothing is intercepted except the single
// "too many requests" answer (marked below).
//
//   node 95-es-signer.js <chromium|webkit> <width> [scenario ...]
// Scenarios: signed ends codes (default: all three).
'use strict';
const fs = require('node:fs');
const playwright = require('playwright');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const L = require('./lib.js');
const { check, svc, sleep } = L;

const ENGINE = process.argv[2] || 'chromium';
const WIDTH = Number(process.argv[3] || 390);
const SCENARIOS = process.argv.slice(4).length ? process.argv.slice(4) : ['signed', 'ends', 'codes'];
const HEIGHT = { 390: 844, 820: 1180, 1440: 900 }[WIDTH] || 844;
const PHONE = WIDTH < 1000;
const TAG = `${ENGINE}-${WIDTH}`;
const SHOTS = `${L.EVIDENCE}/shots/${TAG}`;
fs.mkdirSync(SHOTS, { recursive: true });
const id = (name, desc, pass, detail) => check(`${TAG} ${name}`, desc, pass, detail);

// Words that only an untranslated text would contain.
const FOREIGN = /\b(the|and|your|you|sign|signed|signature|document|download|verify|resend|code|please|loading|finish|decline|declined|reason|close|clear|source|based on|welcome|wrong|page|certificate|completion|upload|draw|next|back|print|email|otp|hash|created|completed|requested|vous|votre|probl[eè]me|est survenu|usted|haga clic|seleccione|ingrese|ingresa)\b/i;
const strip = text => text.replace(/MICRXN Sign|OpenSign|https?:\/\/\S+|\S+@\S+/g, ' ');
const foreign = text => (strip(text).match(new RegExp(FOREIGN, 'gi')) || []).slice(0, 6).join(',');

async function contract(title) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let p = 1; p <= 4; p++) {
    const page = pdf.addPage([612, 792]);
    page.drawText(p === 1 ? title : `${title} (continúa)`, { x: 60, y: 720, size: 15, font });
    for (let i = 0; i < (p === 4 ? 12 : 30); i++) page.drawText(`${p}.${i + 1} Las partes acuerdan el punto ${i + 1} de esta página de ejemplo, con número y acentuación.`, { x: 60, y: 690 - i * 19, size: 11, font });
    page.drawText(`Página ${p} de 4`, { x: 270, y: 40, size: 9, font });
  }
  return Buffer.from(await pdf.save());
}
const field = (x, page = 4) => ({ page, x, y: 520, width: 170, height: 70 });
let counter = 0;
async function newDoc(label, over = {}) {
  const n = `${TAG}-${++counter}-${Date.now().toString(36)}`;
  const title = over.title || `Contrato de prestación de servicios ${label}`;
  const people = over.people || [['Lucía Hernández Peña', [field(60)]], ['Óscar Núñez', [field(330)]]];
  const signers = people.map(([name, fields], i) => ({ email: `firma${i + 1}.${n}@example.test`, name, order: i + 1, fields }));
  const r = await svc(`create ${label}`, 'POST', '/documents', { title, pdfBase64: (await contract(title)).toString('base64'), signers, ...(over.expiresAt ? { expiresAt: over.expiresAt } : { expiresInDays: 7 }), sendEmail: over.sendEmail !== false }, { 'Idempotency-Key': `es-${n}` }, { quiet: true });
  if (r.status !== 201) throw new Error(`create ${label}: ${r.status} ${r.text.slice(0, 200)}`);
  return { id: r.json.providerDocumentId, title, signers: r.json.signers };
}
async function mailTo(email, subject, after = 0) {
  for (let i = 0; i < 60; i++) {
    const s = await (await fetch(`${L.MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    const m = (s.messages || []).find(x => subject.test(x.Subject) && new Date(x.Created) >= after);
    if (m) return (await fetch(`${L.MAILPIT}/api/v1/message/${m.ID}`)).json();
    await sleep(500);
  }
  return null;
}

let browser;
const consoleErrors = new Set();
async function open(url, { language } = {}) {
  const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 2, hasTouch: PHONE, isMobile: PHONE, locale: language || 'en-US', acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.dialogs = [];
  page.on('dialog', async d => { page.dialogs.push(d.message()); await d.accept(); });
  page.on('pageerror', e => consoleErrors.add(e.message.slice(0, 160)));
  page.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) consoleErrors.add(m.text().slice(0, 160)); });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return page;
}
const tap = async locator => (PHONE ? locator.tap() : locator.click());

// What every screen must satisfy: Spanish only, nothing wider than the
// screen, controls of 44 px or more.
const problems = [];
const seenScreens = [];
async function screen(page, name, { big = false } = {}) {
  await sleep(350);
  // dialogs open with a short scale animation
  await page.evaluate(() => Promise.race([Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))), new Promise(r => setTimeout(r, 3000))]));
  const audit = await page.evaluate(() => {
    const visible = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
    const modal = [...document.querySelectorAll('.op-modal-open')].filter(visible).pop();
    const root = modal || document.body;
    const small = [...root.querySelectorAll('button, a.op-btn, select, input:not([type=checkbox]):not([type=radio]):not([hidden]), textarea, [role=tab], summary')]
      .filter(visible).filter(el => !el.closest('.signYourselfBlock'))
      .map(el => ({ t: (el.innerText || el.getAttribute('aria-label') || el.id || el.tagName).slice(0, 30), r: el.getBoundingClientRect() }))
      .filter(x => x.r.width < 43.5 || x.r.height < 43.5).map(x => `${x.t} ${Math.round(x.r.width)}x${Math.round(x.r.height)}`);
    const cut = [...root.querySelectorAll('button, a.op-btn, h1, h2, h3, p, label, li')].filter(visible)
      .filter(el => { const r = el.getBoundingClientRect(); const box = el.closest('.msign-card, .op-modal-box')?.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1 || (box && (r.right > box.right + 1 || r.left < box.left - 1)) || (el.matches('button, a.op-btn') && (el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 3)); })
      .filter(el => !el.closest('[data-tut="pdfArea"]')).map(el => (el.innerText || el.getAttribute('aria-label') || '').slice(0, 40));
    // nothing lies on top of a control that is on the screen
    const covered = [...root.querySelectorAll('button, a.op-btn, input, select')].filter(visible).filter(el => {
      if (el.closest('[data-tut="pdfArea"]')) return false;
      const r = el.getBoundingClientRect(); const x = r.left + r.width / 2;
      return [r.top + 6, r.top + r.height / 2, r.bottom - 6].some(y => { if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false; const top = document.elementFromPoint(x, y); return top && !el.contains(top) && !top.contains(el) && !el.closest('label')?.contains(top); });
    }).map(el => (el.innerText || el.getAttribute('aria-label') || el.id).slice(0, 30));
    const attrs = [...document.querySelectorAll('[aria-label],[placeholder],[alt],[title]')].filter(visible).map(el => ['aria-label', 'placeholder', 'alt', 'title'].map(a => el.getAttribute(a) || '').join(' ')).join('\n');
    const clone = document.body.cloneNode(true); clone.querySelectorAll('.react-pdf__Page, script, style, select').forEach(x => x.remove());
    return { small, cut, covered, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, lang: document.documentElement.lang, text: `${document.title}\n${document.body.innerText}\n${attrs}`, chrome: clone.textContent };
  });
  // the text layer of the PDF is the document, not the page
  const words = foreign(`${audit.chrome}\n${audit.text.split('\n')[0]}`);
  seenScreens.push(name);
  const where = `${name}${big ? ' (200 %)' : ''}`;
  if (words) problems.push(`${where}: idioma [${words}]`);
  if (audit.lang !== 'es-MX') problems.push(`${where}: lang=${audit.lang}`);
  if (audit.small.length) problems.push(`${where}: <44px ${audit.small.slice(0, 5).join(' | ')}`);
  if (audit.cut.length) problems.push(`${where}: cortado ${audit.cut.slice(0, 5).join(' | ')}`);
  if (audit.covered.length) problems.push(`${where}: tapado ${audit.covered.slice(0, 5).join(' | ')}`);
  if (audit.overflow > 1) problems.push(`${where}: se desborda ${audit.overflow}px`);
  await page.screenshot({ path: `${SHOTS}/${name}${big ? '-200' : ''}.jpg`, type: 'jpeg', quality: 62 });
  return audit.chrome;
}
// The same screen with the text at 200 %.
async function screenBig(page, name) {
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await screen(page, name, { big: true });
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
}

async function draw(page) {
  const canvas = page.locator('canvas.signatureCanvas');
  await canvas.waitFor();
  await canvas.scrollIntoViewIfNeeded();
  await sleep(300);
  const b = await canvas.boundingBox();
  const points = Array.from({ length: 28 }, (_, i) => [b.x + b.width * (0.12 + 0.027 * i), b.y + b.height * (0.5 + 0.3 * Math.sin(i / 1.8))]);
  if (PHONE && ENGINE === 'chromium') {
    // a finger: real touch events from the browser's input pipeline
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y })) });
    await touch('touchStart', [points[0]]);
    for (const p of points.slice(1)) await touch('touchMove', [p]);
    await touch('touchEnd', []);
    return 'touch';
  }
  if (PHONE) {
    // Playwright cannot drag a finger in WebKit: the touch events a finger
    // produces are dispatched to the canvas instead
    await canvas.evaluate(async (el, pts) => {
      const fire = (type, [x, y]) => {
        // the Touch constructor is not available in this build of WebKit
        const touch = { identifier: 1, target: el, clientX: x, clientY: y, pageX: x + scrollX, pageY: y + scrollY, force: 0.5 };
        const list = type === 'touchend' ? [] : [touch];
        el.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: list, targetTouches: list, changedTouches: [touch] }));
      };
      fire('touchstart', pts[0]);
      // the signature library samples the finger every 16 ms
      for (const p of pts.slice(1)) { await new Promise(r => setTimeout(r, 20)); fire('touchmove', p); }
      fire('touchend', pts[pts.length - 1]);
    }, points);
    return 'touch events';
  }
  await page.mouse.move(...points[0]);
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(...p);
  await page.mouse.up();
  return 'mouse';
}
const askCode = async (page, email) => {
  const since = new Date(Date.now() - 1000);
  await tap(page.getByRole('button', { name: 'Mandarme el código' }));
  const mail = await mailTo(email, /Tu código para firmar/, since);
  return { mail, code: (mail?.HTML.match(/font-size:45px[^>]*>\s*(\d{6})\s*</) || [])[1] };
};
const enterCode = async (page, code) => { await page.locator('#signer-code').fill(code); await tap(page.getByRole('button', { name: 'Entrar' })); };
const enter = async (page, email) => { const { code } = await askCode(page, email); await enterCode(page, code); await page.waitForURL(/\/load\/recipientSignPdf\//); await page.locator('.msign-toolbar').waitFor(); await page.locator('[data-tut="pdfArea"] .react-pdf__Page canvas').first().waitFor(); };
const accept = page => tap(page.getByRole('button', { name: 'Aceptar y leer el documento' }));
const notice = (page, ...kinds) => page.locator(kinds.map(k => `[data-testid="signer-notice-${k}"]`).join(', ')).waitFor().then(() => true, () => false);

async function signedJourney() {
  const doc = await newDoc('de Lucía y Óscar');
  const [a, b] = doc.signers;
  const invite = await mailTo(a.email, /te mandó un documento para firmar/);
  id('MAIL-INVITE', 'la invitación está en español, nombra el documento y a quien lo manda, y trae la liga', Boolean(invite) && !foreign(`${invite.Subject}\n${invite.Text}\n${invite.HTML.replace(/<[^>]+>/g, ' ')}`) && invite.HTML.includes(doc.title) && invite.HTML.includes(a.signingUrl) && invite.Text.includes(a.signingUrl), invite?.Subject);
  id('MAIL-LEGAL', 'la invitación no promete efectos legales y conserva la liga al código fuente', !/v[aá]lid|legal|vinculante|oficial/i.test(invite?.Text || 'legal') && /\/micrxn-sign(\/tree\/[0-9a-f]{40})?/.test(invite?.HTML || ''));
  const page = await open((invite.HTML.match(/href='([^']*\/login\/msl_[^']+)'/) || [])[1]);
  await page.getByRole('button', { name: 'Mandarme el código' }).waitFor();
  await screen(page, '01-abrir-liga'); await screenBig(page, '01-abrir-liga');
  const first = await askCode(page, a.email);
  id('MAIL-CODE', 'el código llega en español, con el documento y quien lo manda, y no va en el asunto', /^\d{6}$/.test(first.code || '') && !first.mail.Subject.includes(first.code) && first.mail.Text.includes(first.code) && first.mail.HTML.includes(doc.title) && !foreign(`${first.mail.Subject}\n${first.mail.Text}`), first.mail?.Subject);
  await page.locator('#signer-code').waitFor();
  await screen(page, '02-escribir-codigo'); await screenBig(page, '02-escribir-codigo');
  // on-screen keyboard: what is left of the screen is a little over half
  if (PHONE) {
    await page.setViewportSize({ width: WIDTH, height: Math.round(HEIGHT * 0.5) });
    await page.locator('#signer-code').focus(); await sleep(600);
    const box = await page.locator('#signer-code').boundingBox();
    id('KEYBOARD-CODE', 'con media pantalla ocupada (teclado simulado) el campo del código queda a la vista', box.y >= 0 && box.y + box.height <= HEIGHT * 0.5, JSON.stringify(box));
    await screen(page, '02b-teclado');
    await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  }
  await page.reload(); await page.locator('#signer-code').waitFor();
  id('RELOAD-CODE', 'al recargar después de pedir el código, la página sigue pidiendo el código', true);
  await enterCode(page, first.code);
  await page.waitForURL(/\/load\/recipientSignPdf\//);
  await page.getByRole('button', { name: 'Aceptar y leer el documento' }).waitFor();
  await screen(page, '03-aviso'); await screenBig(page, '03-aviso');
  await tap(page.getByRole('button', { name: /aviso sobre documentos/ })); await sleep(400);
  const terms = await screen(page, '03b-aviso-completo');
  id('TERMS', 'el aviso completo está en español y no afirma efectos legales', !foreign(terms) && !/jur[ií]dicamente vinculante|legalmente vinculante|E-SIGN|eIDAS/i.test(terms));
  await tap(page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).last());
  await accept(page);
  await page.locator('[data-tut="pdfArea"] .react-pdf__Page canvas').first().waitFor(); await sleep(1500);
  await screen(page, '04-leer-documento'); await screenBig(page, '04-leer-documento');
  const pages = await page.locator('.msign-pages').innerText();
  for (let i = 0; i < 3; i++) { await tap(page.getByRole('button', { name: 'Página siguiente' })); await sleep(700); }
  id('PAGES', 'el PDF de cuatro páginas se recorre con los botones', pages === '1 de 4' && (await page.locator('.msign-pages').innerText()) === '4 de 4', `${pages} -> ${await page.locator('.msign-pages').innerText()}`);
  await tap(page.getByRole('button', { name: 'Acercar' })); await sleep(900);
  await screen(page, '04b-acercar');
  await tap(page.getByRole('button', { name: 'Alejar' })); await sleep(500);

  // the second signer opens the link early
  const pageB = await open(b.signingUrl);
  await enter(pageB, b.email);
  const waiting = await pageB.locator('[data-testid="signer-banner"]').innerText().catch(() => '');
  id('NOT-TURN', 'quien abre antes de su turno lo lee en español, puede leer y no tiene botón de firmar', /Todavía no es tu turno/.test(waiting) && (await pageB.getByRole('button', { name: 'Firmar', exact: true }).count()) === 0);
  await sleep(1000); await screen(pageB, '05-no-es-tu-turno'); await screenBig(pageB, '05-no-es-tu-turno');
  await pageB.context().close();

  // reload in the middle of the visit
  await page.reload();
  await accept(page);
  id('RELOAD-DOC', 'al recargar a la mitad se vuelve al documento sin pedir otro código', true);
  await page.locator('[data-tut="pdfArea"] .react-pdf__Page canvas').first().waitFor(); await sleep(800);
  await tap(page.getByRole('button', { name: 'Firmar', exact: true }));
  await page.locator('canvas.signatureCanvas').waitFor(); await screen(page, '06-dibujar-vacio');
  const how = await draw(page); await sleep(300);
  // the address bar of a phone hides: the drawing must survive the resize
  const ink = () => page.locator('canvas.signatureCanvas').evaluate(c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; let lo = c.width; let hi = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) { n++; const x = ((i - 3) / 4) % c.width; if (x < lo) lo = x; if (x > hi) hi = x; } return { n, wide: Math.max(0, hi - lo) / c.width }; });
  const before = await ink();
  await page.setViewportSize({ width: WIDTH, height: HEIGHT - 60 }); await sleep(400);
  const after = await ink();
  await page.setViewportSize({ width: WIDTH, height: HEIGHT }); await sleep(300);
  id('DRAW', `la firma se dibuja (${how}) y no se pierde si cambia el alto de la pantalla`, before.n > 200 && before.wide > 0.5 && after.n === before.n, `pixeles ${before.n} -> ${after.n}, ancho ${Math.round(before.wide * 100)} %`);
  await screen(page, '07-firma-dibujada'); await screenBig(page, '07-firma-dibujada');
  await tap(page.getByRole('button', { name: 'Listo' })); await sleep(700);
  await screen(page, '08-confirmar');
  await tap(page.getByRole('button', { name: 'Seguir revisando' })); await sleep(700);
  await screen(page, '09-firma-en-documento');
  await tap(page.getByRole('button', { name: 'Terminar' }).last());
  id('DONE-A', 'quien firma primero ve que ya firmó', await notice(page, 'signed'));
  await sleep(800); await screen(page, '10-ya-firmaste'); await screenBig(page, '10-ya-firmaste');
  id('URL-CLEAN', 'la dirección de la página final no lleva la clave del archivo', !/token|docurl|msl_/.test(page.url()), new URL(page.url()).pathname);
  const copy = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
  await page.getByRole('link', { name: 'Descargar una copia' }).click();
  const file = await copy;
  id('COPY', 'la página final permite descargar la copia', Boolean(file) && fs.readFileSync(await file.path()).subarray(0, 5).toString() === '%PDF-', file?.suggestedFilename());
  await page.reload();
  id('RELOAD-DONE', 'al recargar al final sigue diciendo que ya firmó', await notice(page, 'signed'));
  // coming back through the link after having signed
  await page.goto(a.signingUrl);
  await enter(page, a.email);
  id('ALREADY', 'al volver, dice que ya firmó y no ofrece firmar otra vez', /Ya firmaste este documento/.test(await page.locator('[data-testid="signer-banner"]').innerText()) && (await page.getByRole('button', { name: 'Firmar', exact: true }).count()) === 0);
  await sleep(1000); await screen(page, '11-ya-habias-firmado');
  await page.context().close();

  // second signer: typed signature
  const inviteB = await mailTo(b.email, /te mandó un documento para firmar/);
  const pb = await open((inviteB.HTML.match(/href='([^']*\/login\/msl_[^']+)'/) || [])[1]);
  await enter(pb, b.email); await accept(pb); await sleep(600);
  await tap(pb.getByRole('button', { name: 'Firmar', exact: true }));
  await tap(pb.getByRole('tab', { name: 'Escribir' })); await sleep(400);
  const name = pb.getByPlaceholder('Escribe tu nombre');
  if (PHONE) {
    await pb.setViewportSize({ width: WIDTH, height: Math.round(HEIGHT * 0.5) });
    await name.focus(); await sleep(600);
    const box = await name.boundingBox();
    id('KEYBOARD-NAME', 'con media pantalla ocupada (teclado simulado) el campo del nombre queda a la vista', box.y >= 0 && box.y + box.height <= HEIGHT * 0.5, JSON.stringify(box));
    await pb.setViewportSize({ width: WIDTH, height: HEIGHT }); await sleep(300);
  }
  await name.fill('Óscar Núñez'); await sleep(500);
  await screen(pb, '12-firma-escrita'); await screenBig(pb, '12-firma-escrita');
  await tap(pb.getByRole('button', { name: 'Listo' })); await sleep(700);
  await tap(pb.getByRole('dialog').getByRole('button', { name: 'Terminar' }));
  id('DONE-B', 'quien firma al final ve que ya firmaron todos', await notice(pb, 'completed'));
  await sleep(600); await screen(pb, '13-firmaron-todos');
  const status = await L.status('es', doc.id);
  id('STATUS', 'el servidor da el documento por terminado, con las dos firmas en orden', status.status === 'COMPLETED' && status.signers.every(s => s.status === 'SIGNED') && status.signers[0].signedAt < status.signers[1].signedAt);
  const mail = await mailTo(a.email, /Ya firmaron todos/);
  id('MAIL-DONE', 'el aviso de terminado está en español y trae el documento y la constancia', Boolean(mail) && !foreign(`${mail.Subject}\n${mail.Text}`) && mail.Attachments.length === 2 && mail.Attachments.every(x => x.Size > 2000) && mail.Attachments.some(x => x.FileName === 'constancia.pdf'), `${mail?.Subject} [${mail?.Attachments.map(x => x.FileName)}]`);
  // the finished document through the link
  await pb.goto(b.signingUrl); await enter(pb, b.email); await sleep(1200);
  id('COMPLETED', 'la liga de un documento terminado lo abre y lo dice', /Ya firmaron todos/.test(await pb.locator('[data-testid="signer-banner"]').innerText()));
  await screen(pb, '14-documento-terminado');
  const cert = pb.waitForEvent('download', { timeout: 15000 }).catch(() => null);
  await tap(pb.getByRole('button', { name: 'Constancia' }));
  const certFile = await cert;
  id('CERT-DOWNLOAD', 'la constancia se descarga desde la página', Boolean(certFile), certFile?.suggestedFilename());
  if (TAG === 'chromium-390') {
    for (const kind of ['signed', 'certificate']) fs.writeFileSync(`${L.EVIDENCE}/es-${kind}.pdf`, (await svc('download', 'GET', `/documents/${doc.id}/${kind}.pdf`, undefined, {}, { quiet: true })).buf);
    for (const [k, m] of [['invitacion', invite], ['codigo', first.mail], ['terminado', mail]]) fs.writeFileSync(`${L.EVIDENCE}/mail-${k}.html`, m.HTML);
  }
  if (WIDTH !== 820) for (const [k, m] of [['invitacion', invite], ['codigo', first.mail], ['terminado', mail]]) {
    const p = await open('about:blank'); await p.setContent(m.HTML.replace(/msl_[\w-]{43}/g, 'msl_…')); await p.screenshot({ path: `${SHOTS}/correo-${k}.jpg`, type: 'jpeg', quality: 62, fullPage: true });
    id(`MAIL-FIT-${k}`, 'el correo cabe a lo ancho', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); await p.context().close();
  }
  await pb.context().close();
}

async function otherEnds() {
  // declined by the signer
  const d = await newDoc('para rechazar');
  let page = await open(d.signers[0].signingUrl);
  await enter(page, d.signers[0].email); await accept(page); await sleep(500);
  await tap(page.getByRole('button', { name: 'Rechazar', exact: true })); await sleep(400);
  await page.getByPlaceholder('Motivo (opcional)').fill('El monto no es el que acordamos');
  await screen(page, '20-rechazar'); await screenBig(page, '20-rechazar');
  await tap(page.getByRole('button', { name: 'Sí, rechazar' }));
  id('DECLINE', 'quien rechaza ve que su rechazo quedó hecho', await notice(page, 'declined-by-you'));
  await screen(page, '21-rechazaste');
  const st = await L.status('es', d.id);
  id('DECLINE-STATUS', 'el servidor registra el rechazo y el motivo', st.status === 'DECLINED' && st.reason === 'El monto no es el que acordamos');
  await page.context().close();
  page = await open(d.signers[1].signingUrl);
  id('DECLINED-LINK', 'otra persona que abre la liga lee que el documento fue rechazado', await notice(page, 'declined'));
  await screen(page, '22-documento-rechazado'); await page.context().close();
  // cancelled by the sender, before and during the visit
  const r = await newDoc('para cancelar');
  page = await open(r.signers[0].signingUrl);
  await enter(page, r.signers[0].email); await accept(page); await sleep(500);
  await svc('revoke', 'POST', `/documents/${r.id}/revoke`, { reason: 'Se hará otro' }, {}, { quiet: true });
  await tap(page.getByRole('button', { name: 'Firmar', exact: true })); await draw(page); await sleep(300);
  await tap(page.getByRole('button', { name: 'Listo' })); await sleep(600);
  await tap(page.getByRole('dialog').getByRole('button', { name: 'Terminar' }));
  id('REVOKED-DURING', 'si se cancela mientras firma, lo ve en español y no se firma', await notice(page, 'session', 'unavailable'));
  await screen(page, '23-acceso-terminado');
  if (await page.getByRole('button', { name: 'Volver a abrir mi documento' }).count()) await tap(page.getByRole('button', { name: 'Volver a abrir mi documento' })); else await page.goto(r.signers[0].signingUrl);
  id('REVOKED-LINK', 'la liga de un documento cancelado lo dice', await notice(page, 'revoked'));
  await screen(page, '24-documento-cancelado'); await screenBig(page, '24-documento-cancelado');
  await page.context().close();
  // deadline
  const e = await newDoc('con plazo corto', { expiresAt: new Date(Date.now() + 14000).toISOString() });
  const until = Date.now() + 14500;
  page = await open(e.signers[0].signingUrl);
  await enter(page, e.signers[0].email);
  await sleep(Math.max(0, until - Date.now()));
  await page.reload();
  id('EXPIRED-DURING', 'si vence el plazo durante la visita, lo ve en español', await notice(page, 'expired', 'session'));
  await screen(page, '25-plazo-vencido');
  await page.goto(e.signers[0].signingUrl);
  id('EXPIRED-LINK', 'una liga vencida o inventada lo dice en español', await notice(page, 'bad-link'));
  await screen(page, '26-liga-no-funciona'); await page.context().close();
}

async function codeProblems() {
  const doc = await newDoc('para códigos', { people: [['Ana', [field(60, 1), field(330, 1)]]] });
  const s = doc.signers[0];
  let page = await open(s.signingUrl);
  const first = await askCode(page, s.email);
  await page.locator('#signer-code').waitFor();
  const since = new Date(Date.now() - 200); await sleep(1100);
  await tap(page.getByRole('button', { name: 'Mandar otro código' }));
  const second = await mailTo(s.email, /Tu código para firmar/, new Date(since.getTime() + 1000));
  const code2 = (second?.HTML.match(/font-size:45px[^>]*>\s*(\d{6})\s*</) || [])[1];
  await enterCode(page, first.code === code2 ? '000000' : first.code);
  await page.getByRole('alert').waitFor();
  id('CODE-OLD', 'un código que ya no sirve se explica en español', /no es correcto o ya venció/.test(await page.getByRole('alert').innerText()));
  await screen(page, '30-codigo-incorrecto'); await screenBig(page, '30-codigo-incorrecto');
  if (process.env.FK_OTP_TTL_SECONDS && Number(process.env.FK_OTP_TTL_SECONDS) <= 60) {
    await sleep(Number(process.env.FK_OTP_TTL_SECONDS) * 1000 + 1000);
    await enterCode(page, code2); await page.getByRole('alert').waitFor();
    await page.waitForFunction(() => !document.querySelector('#signer-code').value);
    id('CODE-EXPIRED', 'el código correcto, ya vencido, se rechaza y se explica', /ya venció/.test(await page.getByRole('alert').innerText()) && /login/.test(page.url()));
  }
  const fresh = new Date(Date.now()); await sleep(1100);
  await tap(page.getByRole('button', { name: 'Mandar otro código' }));
  const third = await mailTo(s.email, /Tu código para firmar/, fresh);
  const code3 = (third?.HTML.match(/font-size:45px[^>]*>\s*(\d{6})\s*</) || [])[1];
  for (let i = 0; i < 5; i++) {
    const wrong = String((Number(code3) + i + 1) % 1000000).padStart(6, '0');
    await Promise.all([page.waitForResponse(x => x.url().includes('AuthLoginAsMail')), enterCode(page, wrong)]);
    await sleep(300);
  }
  id('CODE-LOCK', 'tras varios intentos fallidos la página explica el bloqueo', /bloquea un rato/.test(await page.locator('#code-error').innerText()));
  await screen(page, '31-bloqueo');
  await Promise.all([page.waitForResponse(x => x.url().includes('AuthLoginAsMail')), enterCode(page, code3)]); await sleep(500);
  id('CODE-LOCK-REAL', 'y el bloqueo es real: el código correcto ya no entra', /login/.test(page.url()));
  // the only simulated answer of this file: the 429 of the public listener
  await page.route('**/functions/SendOTPMailV1', r => r.fulfill({ status: 429, contentType: 'application/json', body: '{"error":"too many requests"}' }));
  await tap(page.getByRole('button', { name: 'Mandar otro código' })); await sleep(3000);
  id('TOO-MANY', 'demasiadas solicitudes (respuesta 429 simulada) se explica en español', /demasiados intentos seguidos/.test(await page.getByRole('alert').innerText()));
  await page.context().close();
  // several fields on one visit, and the choice of another language
  const two = await newDoc('con dos campos', { people: [['Ana', [field(60, 1), field(330, 1)]]], sendEmail: false });
  page = await open(two.signers[0].signingUrl);
  await enter(page, two.signers[0].email); await accept(page); await sleep(500);
  await tap(page.getByRole('button', { name: 'Firmar', exact: true })); await draw(page); await sleep(200);
  await tap(page.getByText('Usar esta firma en todos mis campos')); await screen(page, '32-dos-campos');
  await tap(page.getByRole('button', { name: 'Siguiente firma' })); await sleep(700);
  await tap(page.getByRole('button', { name: 'Listo' })); await sleep(600);
  await tap(page.getByRole('dialog').getByRole('button', { name: 'Terminar' }));
  id('TWO-FIELDS', 'una persona con dos campos firma los dos con el mismo trazo', await notice(page, 'completed'));
  const text = await page.locator('main').innerText();
  id('NO-MAIL', 'si no se mandan correos, la página final no promete uno', !/correo/.test(text));
  await page.context().close();
  page = await open(doc.signers[0].signingUrl);
  await page.locator('select').selectOption('en'); await page.getByRole('button', { name: /verification code/i }).waitFor();
  await page.reload();
  id('LANG-CHOICE', 'con un navegador en inglés abre en español, y si la persona elige otro idioma se respeta', await page.getByRole('button', { name: /verification code/i }).waitFor().then(() => true, () => false));
  await page.context().close();
}

(async () => {
  browser = await playwright[ENGINE].launch();
  for (const [name, run] of [['signed', signedJourney], ['ends', otherEnds], ['codes', codeProblems]]) {
    if (!SCENARIOS.includes(name)) continue;
    try { await run(); } catch (err) {
      id(`RUN-${name}`, 'el recorrido llegó al final', false, err.message.split('\n').slice(0, 4).join(' '));
      for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: `${SHOTS}/error-${name}.jpg`, type: 'jpeg', quality: 60 }).catch(() => {});
      for (const c of browser.contexts()) await c.close();
    }
  }
  id('SCREENS', `las ${seenScreens.length} pantallas: solo español, sin desbordes, controles de 44 px o más, también con texto al 200 %`, problems.length === 0, problems.join(' ;; '));
  id('CONSOLE', 'sin errores de página ni violaciones de la política de contenido', consoleErrors.size === 0, [...consoleErrors].join(' | '));
  await browser.close();
  L.finish(`95-es-${TAG}-${SCENARIOS.join('+')}`);
})().catch(e => { console.error(e); process.exit(2); });
