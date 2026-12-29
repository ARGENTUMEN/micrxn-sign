// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: the completion record in Spanish ("constancia de firma").
// It states what this service recorded and nothing beyond that. It is not an
// official certification and says so on its first page.
import fs from 'node:fs';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import { colorToPdfRgb, resolveBrandContext } from '../utils/brandContext.js';
import { formatMoment, timeZoneFor } from './locale.js';

const PAGE = [595.28, 841.89];
const MARGIN = 42;
const INK = rgb(0.12, 0.12, 0.12);
const SOFT = rgb(0.3, 0.3, 0.3);
const clean = value => String(value ?? '').replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();

export default async function renderConstancia(doc) {
  const brand = resolveBrandContext({});
  const zone = timeZoneFor(doc?.ExtUserPtr);
  const when = value => formatMoment(value, zone) || 'Sin registro';
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fs.readFileSync(new URL('../font/times.ttf', import.meta.url)), { subset: true });
  const accent = rgb(...colorToPdfRgb(brand.colors.certificatePrimary));
  pdf.setTitle('Constancia de firma');
  pdf.setLanguage('es-MX');
  pdf.setProducer(brand.productName);
  pdf.setCreator(brand.productName);

  let page;
  let y;
  const newPage = () => {
    page = pdf.addPage(PAGE);
    y = PAGE[1] - MARGIN - 8;
  };
  const room = needed => {
    if (y - needed < MARGIN + 14) newPage();
  };
  // Breaks at spaces, and inside a word only when the word alone is too long.
  const wrap = (value, size, width) => {
    const lines = [];
    let line = '';
    const fits = t => font.widthOfTextAtSize(t, size) <= width;
    for (let word of clean(value).split(' ')) {
      if (fits(line ? `${line} ${word}` : word)) {
        line = line ? `${line} ${word}` : word;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      while (!fits(word)) {
        let n = word.length;
        while (n > 1 && !fits(word.slice(0, n))) n -= 1;
        lines.push(word.slice(0, n));
        word = word.slice(n);
      }
      line = word;
    }
    if (line) lines.push(line);
    return lines;
  };
  const write = (value, { size = 11, x = MARGIN, width = PAGE[0] - MARGIN - x, color = INK, gap = 4 } = {}) => {
    for (const line of wrap(value, size, width)) {
      room(size + 4);
      page.drawText(line, { x, y: y - size, size, font, color });
      y -= size + 4;
    }
    y -= gap;
  };
  const field = (label, value, { x = MARGIN, size = 11, labelWidth = 132, right = PAGE[0] - MARGIN } = {}) => {
    const lines = wrap(value || 'Sin registro', size, right - x - labelWidth);
    room(size + 4);
    page.drawText(label, { x, y: y - size, size, font, color: INK });
    for (const line of lines) {
      room(size + 4);
      page.drawText(line, { x: x + labelWidth, y: y - size, size, font, color: SOFT });
      y -= size + 4;
    }
    y -= 3;
  };
  const rule = () => {
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE[0] - MARGIN, y }, thickness: 0.6, color: accent });
    y -= 12;
  };
  const heading = (value, block = 60) => {
    room(block);
    y -= 6;
    write(value, { size: 15, color: accent, gap: 2 });
    rule();
  };

  newPage();
  write(brand.productName, { size: 11, color: SOFT, gap: 2 });
  write('Constancia de firma', { size: 24, color: accent, gap: 4 });
  rule();
  write(
    `${brand.productName} generó esta constancia de forma automática cuando firmó la última persona. No es una certificación oficial ni la emite una autoridad.`,
    { gap: 2 }
  );

  const signed = (Array.isArray(doc?.AuditTrail) ? doc.AuditTrail : [])
    .filter(x => ['Signed', 'Approved'].includes(x?.Activity) && x?.UserPtr?.objectId)
    .sort((a, b) => new Date(a.SignedOn || 0) - new Date(b.SignedOn || 0));
  const roster = Array.isArray(doc?.MicrxnRoster) ? doc.MicrxnRoster : [];
  const person = entry => {
    const id = entry.UserPtr.objectId;
    // the identity stated when the document was created, when it is recorded
    const frozen = roster.find(r => r.contactId === id);
    if (frozen) return { Name: frozen.name, Email: frozen.email };
    if (doc?.Signers?.length > 0) return doc.Signers.find(s => s.objectId === id) || {};
    return doc?.ExtUserPtr || {};
  };

  heading('Documento');
  field('Nombre', clean(doc?.Name));
  field('Identificador', clean(doc?.objectId));
  field('Enviado', when(doc?.DocSentAt || doc?.createdAt));
  field('Terminado', when(doc?.completedAt || new Date()));
  field('Personas que firmaron', String(signed.length));
  if (doc?.OriginalSha256) field('Huella del original', doc.OriginalSha256, { size: 10 });
  if (doc?.DocumentHash) field('Huella del firmado', doc.DocumentHash, { size: 10 });
  write('Las huellas son SHA-256. Si calculas la huella de tu archivo y coincide con la de aquí, el archivo no ha cambiado.', { size: 9.5, color: SOFT });

  heading('Quién lo mandó');
  field('Nombre', clean(doc?.SenderName || doc?.ExtUserPtr?.Name));
  if (clean(doc?.ExtUserPtr?.Company)) field('Organización', clean(doc.ExtUserPtr.Company));
  field('Correo', clean(doc?.SenderMail || doc?.ExtUserPtr?.Email));

  heading('Quiénes firmaron');
  for (const [i, entry] of signed.entries()) {
    const who = person(entry);
    room(150);
    write(`${i + 1}. ${clean(who.Name) || clean(who.Email) || 'Sin nombre'}`, { size: 13, gap: 3 });
    const right = PAGE[0] - MARGIN - 130;
    const top = y;
    const opts = { labelWidth: 112, right };
    field('Correo', clean(who.Email), opts);
    field('Abrió el documento', when(entry.ViewedOn || entry.SignedOn), opts);
    field('Firmó', when(entry.SignedOn), opts);
    field('Dirección IP', clean(entry.ipAddress), opts);
    if (doc?.IsEnableOTP) field('Cómo entró', 'Con un código de un solo uso enviado a su correo', opts);
    if (entry.Signature && y < top) {
      const image = await pdf.embedPng(entry.Signature);
      const scale = Math.min(112 / image.width, 48 / image.height);
      const [w, h] = [image.width * scale, image.height * scale];
      const left = PAGE[0] - MARGIN - 118;
      page.drawRectangle({ x: left, y: top - 56, width: 118, height: 54, borderColor: SOFT, borderWidth: 0.6 });
      page.drawImage(image, { x: left + (118 - w) / 2, y: top - 29 - h / 2, width: w, height: h });
      y = Math.min(y, top - 62);
    }
    y -= 8;
  }

  heading('Qué acredita y qué no', 165); // kept on one page
  write('Acredita lo que este servicio registró: qué archivo se mandó, con qué correo entró cada persona, cuándo lo abrió, cuándo firmó, desde qué dirección IP y qué trazo puso.');
  write('No acredita la identidad de una persona más allá de que tuvo acceso a ese correo, y no opina sobre los efectos legales del documento.');
  write('Este archivo y el documento firmado llevan un sello digital de quien opera el servicio, que permite detectar cambios posteriores.');

  const pages = pdf.getPages();
  pages.forEach((p, i) =>
    p.drawText(`Constancia de firma · ${clean(doc?.objectId)} · página ${i + 1} de ${pages.length}`, { x: MARGIN, y: 24, size: 8.5, font, color: SOFT })
  );
  return pdf.save();
}
