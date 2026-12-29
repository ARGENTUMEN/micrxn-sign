// SPDX-License-Identifier: AGPL-3.0-only
// Prints every e-mail of one journey (invitation, code, completion, decline
// notice) with ids, links, codes and commits masked. Run against two builds
// without MICRXN_LANGUAGE, the outputs must be identical.
'use strict';
const L = require('./lib.js');
const mask = t => String(t || '')
  .replace(/msl_[\w-]{43}/g, '<LINK>').replace(/\/tree\/[0-9a-f]{40}/g, '/tree/<COMMIT>').replace(/http:\/\/[\w.-]+:3001/g, '<BASE>')
  .replace(/(font-size:45px[^>]*>\s*)\d+/g, '$1<CODE>').replace(/(recipientSignPdf\/)\w+/g, '$1<DOC>').replace(/on \d+\/\d+\/\d{4}/g, 'on <DATE>').replace(/\r\n/g, '\n').trim();
(async () => {
  const tag = Date.now().toString(36);
  const people = ['one', 'two'].map((n, i) => ({ email: `${n}.${tag}@example.test`, name: `Signer ${n}`, order: i + 1, fields: [{ page: 1, x: 72 + i * 220, y: 500, width: 150, height: 60 }] }));
  const texts = [];
  const grab = async (to, subject) => {
    for (let i = 0; i < 40; i++) {
      const s = await (await fetch(`${L.MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json();
      const m = (s.messages || []).find(x => subject.test(x.Subject));
      if (m) { const x = await (await fetch(`${L.MAILPIT}/api/v1/message/${m.ID}`)).json(); texts.push([mask(x.Subject), x.From.Name, x.Attachments.map(a => a.FileName).join(','), mask(x.Text), mask(x.HTML)].join('\n').split(tag).join('<TAG>')); return; }
      await L.sleep(300);
    }
    texts.push(`MISSING ${subject}`);
  };
  const d = await L.createDoc('texts', { title: `Default texts ${tag}`, signers: people, sendEmail: true });
  await grab(people[0].email, /Signature requested/);
  for (const p of people) { const s = await L.otpLogin(p.email, d.links[p.email], p.name); await L.sign(p.name, d.id, s.session); }
  await grab(people[0].email, /OTP/); await grab(people[1].email, /signed by all parties/);
  const x = await L.createDoc('texts2', { title: `Declined ${tag}`, signers: people });
  const s = await L.otpLogin(people[0].email, x.links[people[0].email], 'declines');
  await L.fn('declinedoc', 'declinedoc', { docId: x.id, reason: 'no <b>thanks</b>' }, L.ST(s.session), { quiet: true });
  await grab('admin@example.test', new RegExp(`Declined ${tag}`));
  console.log(`BEGIN\n${texts.join('\n-----\n')}\nEND`);
})().catch(e => { console.error(e); process.exit(2); });
