// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: the Spanish (Mexico) e-mails. Each function returns
// { subject, html, text }. They say what happened and what to do next; none
// of them says anything about the legal effect of a signature.
import { escapeHtml, renderDocumentEmail } from '../utils/brandContext.js';
import { sourceLink } from './version.js';
import { formatDay, timeZoneFor } from './locale.js';

const oneLine = value => String(value ?? '').replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
const short = (value, max = 120) => {
  const t = oneLine(value);
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export const senderOf = doc => {
  const name = oneLine(doc?.SenderName || doc?.ExtUserPtr?.Name);
  const company = oneLine(doc?.ExtUserPtr?.Company);
  if (name && company && company.toLowerCase() !== name.toLowerCase()) return `${name} (${company})`;
  return name || company || oneLine(doc?.SenderMail || doc?.ExtUserPtr?.Email) || 'Quien preparó el documento';
};
const senderEmailOf = doc => oneLine(doc?.SenderMail || doc?.ExtUserPtr?.Email);

const P = "style='margin:0 0 16px;font-size:16px;line-height:1.5;color:#1f2937'";
const para = html => `<p ${P}>${html}</p>`;
const box = inner => `<div style='padding:24px 20px;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif'>${inner}</div>`;
const button = (url, label) =>
  `<p style='margin:24px 0'><a href='${escapeHtml(url)}' target='_blank' style='display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;font-size:17px;font-weight:600;line-height:24px;padding:14px 28px;border-radius:8px'>${escapeHtml(label)}</a></p>`;
const docName = doc => `<strong>«${escapeHtml(oneLine(doc?.Name) || 'Documento')}»</strong>`;
const hello = name => para(`Hola${oneLine(name) ? `, ${escapeHtml(oneLine(name))}` : ''}:`);

const footerText = (brand, senderEmail) =>
  `\n\n--\nCorreo automático de ${brand.productName}.${senderEmail ? ` Si tienes dudas sobre el documento, escribe a ${senderEmail}.` : ''}\nEste servicio usa software libre basado en OpenSign (AGPL-3.0). Código fuente: ${sourceLink()}\n`;

function build({ brand, subject, heading, content, text, senderEmail = '' }) {
  return {
    subject,
    html: renderDocumentEmail({ context: brand, heading, contentHtml: box(content), senderEmail }),
    text: `${text}${footerText(brand, senderEmail)}`,
  };
}

export function invitationMail({ brand, doc, signer, url }) {
  const sender = senderOf(doc);
  const until = formatDay(doc?.ExpiryDate, timeZoneFor(doc?.ExtUserPtr));
  const name = oneLine(doc?.Name) || 'Documento';
  return build({
    brand,
    senderEmail: senderEmailOf(doc),
    subject: `${short(sender, 80)} te mandó un documento para firmar: ${short(name)}`,
    heading: 'Tienes un documento para firmar',
    content:
      hello(signer?.Name) +
      para(`${escapeHtml(sender)} te mandó el documento ${docName(doc)} para que lo leas y, si estás de acuerdo, lo firmes.`) +
      button(url, 'Leer y firmar') +
      para('Al abrirlo te mandaremos un código a este mismo correo para confirmar que eres tú. Puedes hacerlo desde tu teléfono; no necesitas instalar nada ni crear una cuenta.') +
      (until ? para(`Puedes firmarlo antes del <strong>${escapeHtml(until)}</strong>.`) : '') +
      para('Esta liga es solo para ti: no la reenvíes. Si no esperabas este documento, ignora este correo.') +
      `<p style='margin:0;font-size:13px;line-height:1.5;color:#4b5563'>Si el botón no abre, copia esta liga en tu navegador:<br><a href='${escapeHtml(url)}' target='_blank' style='word-break:break-all;color:#1d4ed8'>${escapeHtml(url)}</a></p>`,
    text:
      `Hola${oneLine(signer?.Name) ? `, ${oneLine(signer.Name)}` : ''}:\n\n${sender} te mandó el documento «${name}» para que lo leas y, si estás de acuerdo, lo firmes.\n\nLeer y firmar: ${url}\n\n` +
      'Al abrirlo te mandaremos un código a este mismo correo para confirmar que eres tú.' +
      (until ? `\nPuedes firmarlo antes del ${until}.` : '') +
      '\n\nEsta liga es solo para ti: no la reenvíes. Si no esperabas este documento, ignora este correo.',
  });
}

// `doc` is absent when an account verifies its own e-mail address. The code
// is never part of the subject: subjects show on locked phones.
export function codeMail({ brand, doc, code, ttlSeconds }) {
  const minutes = Math.floor(ttlSeconds / 60);
  const life = minutes >= 1 ? (minutes === 1 ? '1 minuto' : `${minutes} minutos`) : `${ttlSeconds} segundos`;
  const name = oneLine(doc?.Name);
  const about = doc
    ? `Este es tu código para abrir y firmar el documento ${docName(doc)}, que te mandó ${escapeHtml(senderOf(doc))}:`
    : `Este es tu código para confirmar tu correo en ${escapeHtml(brand.productName)}:`;
  const aboutText = doc
    ? `Este es tu código para abrir y firmar el documento «${name}», que te mandó ${senderOf(doc)}:`
    : `Este es tu código para confirmar tu correo en ${brand.productName}:`;
  return build({
    brand,
    senderEmail: doc ? senderEmailOf(doc) : '',
    subject: doc ? `Tu código para firmar: ${short(name || 'Documento')}` : `Tu código de ${brand.productName}`,
    heading: 'Tu código',
    content:
      para(about) +
      `<p style='margin:20px 0;font-weight:bolder;color:#1d4ed8;font-size:45px;line-height:1.2;letter-spacing:4px'>${escapeHtml(code)}</p>` +
      para(`Escríbelo en la página donde lo pediste. Dura ${life} y sirve una sola vez. Si pides otro, este deja de servir.`) +
      para('No compartas este código con nadie. Si tú no lo pediste, ignora este correo.'),
    text: `${aboutText}\n\n${code}\n\nEscríbelo en la página donde lo pediste. Dura ${life} y sirve una sola vez. Si pides otro, este deja de servir.\n\nNo compartas este código con nadie. Si tú no lo pediste, ignora este correo.`,
  });
}

export function completedMail({ brand, doc }) {
  const name = oneLine(doc?.Name) || 'Documento';
  return build({
    brand,
    senderEmail: senderEmailOf(doc),
    subject: `Ya firmaron todos: ${short(name)}`,
    heading: 'El documento quedó firmado',
    content:
      para('Hola:') +
      para(`Todas las personas que debían firmar el documento ${docName(doc)}, que mandó ${escapeHtml(senderOf(doc))}, ya lo firmaron.`) +
      para('Este correo trae dos archivos adjuntos:') +
      `<ul style='margin:0 0 16px;padding-left:22px;font-size:16px;line-height:1.5;color:#1f2937'><li>el documento firmado, y</li><li>la constancia, con la fecha y hora de cada firma.</li></ul>` +
      para('Guárdalos. Ya no tienes que hacer nada más.'),
    text: `Hola:\n\nTodas las personas que debían firmar el documento «${name}», que mandó ${senderOf(doc)}, ya lo firmaron.\n\nEste correo trae dos archivos adjuntos: el documento firmado y la constancia, con la fecha y hora de cada firma.\n\nGuárdalos. Ya no tienes que hacer nada más.`,
  });
}

export function copyMail({ brand, doc }) {
  const name = oneLine(doc?.Name) || 'Documento';
  return build({
    brand,
    senderEmail: senderEmailOf(doc),
    subject: `${short(senderOf(doc), 80)} te mandó una copia: ${short(name)}`,
    heading: 'Copia de un documento',
    content: para('Hola:') + para(`${escapeHtml(senderOf(doc))} te mandó una copia del documento ${docName(doc)}. Va adjunta en este correo.`),
    text: `Hola:\n\n${senderOf(doc)} te mandó una copia del documento «${name}». Va adjunta en este correo.`,
  });
}

// ---- to the person who sent the document ----------------------------------
export function signedNoticeMail({ brand, doc, signer, url }) {
  const name = oneLine(doc?.Name) || 'Documento';
  const who = oneLine(signer?.Name) || oneLine(signer?.Email);
  return build({
    brand,
    subject: `${short(who, 80)} firmó: ${short(name)}`,
    heading: 'Una persona ya firmó',
    content: hello(doc?.ExtUserPtr?.Name) + para(`${escapeHtml(who)} (${escapeHtml(signer?.Email)}) firmó el documento ${docName(doc)}. Todavía faltan firmas.`) + button(url, 'Ver el documento'),
    text: `Hola:\n\n${who} (${oneLine(signer?.Email)}) firmó el documento «${name}». Todavía faltan firmas.\n\nVer el documento: ${url}`,
  });
}

export function declinedMail({ brand, doc, signer, reason, url }) {
  const name = oneLine(doc?.Name) || 'Documento';
  const who = oneLine(signer?.Name) || oneLine(signer?.Email);
  const why = oneLine(reason) || 'No dio un motivo';
  const day = formatDay(new Date(), timeZoneFor(doc?.ExtUserPtr));
  return build({
    brand,
    subject: `${short(who, 80)} rechazó: ${short(name)}`,
    heading: 'Rechazaron el documento',
    content:
      hello(doc?.ExtUserPtr?.Name) +
      para(`${escapeHtml(who)} (${escapeHtml(signer?.Email)}) rechazó el documento ${docName(doc)} el ${escapeHtml(day)}. Ya nadie puede firmarlo.`) +
      para(`Motivo: ${escapeHtml(why)}`) +
      button(url, 'Ver el documento'),
    text: `Hola:\n\n${who} (${oneLine(signer?.Email)}) rechazó el documento «${name}» el ${day}. Ya nadie puede firmarlo.\n\nMotivo: ${why}\n\nVer el documento: ${url}`,
  });
}
