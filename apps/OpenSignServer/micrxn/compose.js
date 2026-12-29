// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: server-side composition of the signed document.
//
// The document that gets signed is built by the server from exactly two
// things: the original bytes stored (and hashed) when the document was
// created, and the inputs recorded for each signer. A PDF sent by a browser
// is never used as the document.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { readStoredFile } from './files.js';
import { participantPlaceholders, placeholderSignerId } from './actors.js';
import { isSpanish } from './locale.js';
import { sha256Hex } from './util.js';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_SIGNATURE_BYTES = 512 * 1024;
const MAX_SIGNATURE_WIDTH = 1600;
const MAX_SIGNATURE_HEIGHT = 800;
const MAX_SIGNATURE_PIXELS = 1000000;
const DEFAULT_W = 150;
const DEFAULT_H = 60;
const SUPPORTED_WIDGET = 'signature';

export class ComposeError extends Error {}

// Accepts raw base64 or a data URL; returns validated PNG bytes.
export function decodeSignatureImage(value) {
  if (typeof value !== 'string' || !value) {
    throw new ComposeError('A signature image is required.');
  }
  const b64 = value.includes(',') ? value.slice(value.indexOf(',') + 1) : value;
  if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) throw new ComposeError('Signature image is not valid base64.');
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.length < 67 || bytes.length > MAX_SIGNATURE_BYTES) {
    throw new ComposeError('Signature image size is out of range.');
  }
  if (!bytes.subarray(0, 8).equals(PNG_MAGIC)) throw new ComposeError('Signature image must be a PNG.');
  // The header is read before anything decodes the image: a small file can
  // declare an enormous bitmap. Only plain 8-bit, non-interlaced images of a
  // signature-like size are accepted.
  if (bytes.readUInt32BE(8) !== 13 || bytes.subarray(12, 16).toString('latin1') !== 'IHDR') {
    throw new ComposeError('Signature image has no valid PNG header.');
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const bitDepth = bytes[24];
  const colorType = bytes[25];
  const interlace = bytes[28];
  if (width < 1 || height < 1 || width > MAX_SIGNATURE_WIDTH || height > MAX_SIGNATURE_HEIGHT || width * height > MAX_SIGNATURE_PIXELS) {
    throw new ComposeError('Signature image dimensions are out of range.');
  }
  if (bitDepth !== 8 || ![0, 2, 3, 4, 6].includes(colorType) || interlace !== 0) {
    throw new ComposeError('Signature image format is not supported.');
  }
  return bytes;
}

const isSignatureWidget = pos => (pos?.type ? pos.type === SUPPORTED_WIDGET : !pos?.isStamp);

// Fields a signer must fill, as declared when the document was created.
export function signatureWidgets(placeholder) {
  const out = [];
  for (const page of Array.isArray(placeholder?.placeHolder) ? placeholder.placeHolder : []) {
    for (const pos of Array.isArray(page?.pos) ? page.pos : []) {
      out.push({
        pageNumber: Number(page.pageNumber),
        x: Number(pos.xPosition),
        y: Number(pos.yPosition),
        width: Number(pos.Width) || DEFAULT_W,
        height: Number(pos.Height) || DEFAULT_H,
        supported: isSignatureWidget(pos),
        type: pos?.type || 'signature',
      });
    }
  }
  return out;
}

// Server-side composition only knows how to render signature fields. A
// document that declares anything else cannot be completed faithfully, so it
// is refused instead of being silently signed without those fields.
export function assertComposable(placeholders) {
  const participants = participantPlaceholders(placeholders);
  if (participants.length === 0) throw new ComposeError('The document declares no signer fields.');
  if (participants.length !== (Array.isArray(placeholders) ? placeholders.length : 0)) {
    throw new ComposeError('Prefill fields are not supported by server-side composition.');
  }
  for (const p of participants) {
    if (!placeholderSignerId(p)) throw new ComposeError('Every field group must be assigned to a signer.');
    const widgets = signatureWidgets(p);
    if (widgets.length === 0) throw new ComposeError('Every signer needs at least one signature field.');
    for (const w of widgets) {
      if (!w.supported) throw new ComposeError(`Field type "${w.type}" is not supported by server-side composition.`);
      if (![w.pageNumber, w.x, w.y, w.width, w.height].every(Number.isFinite) || w.width <= 0 || w.height <= 0) {
        throw new ComposeError('A signature field has an invalid position.');
      }
    }
  }
  return participants;
}

// Loads the stored original and proves it is still the bytes hashed at creation.
export async function loadSealedOriginal(doc) {
  if (!doc?.OriginalSha256 || !doc?.URL) {
    throw new ComposeError('The document has no sealed original; it cannot be signed.');
  }
  const bytes = await readStoredFile(doc.URL);
  if (sha256Hex(bytes) !== doc.OriginalSha256) {
    throw new ComposeError('Stored original does not match its recorded SHA-256.');
  }
  return bytes;
}

export async function inspectPdf(bytes) {
  let pdf;
  try {
    pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    throw new ComposeError('The file is not a readable, unencrypted PDF.');
  }
  return pdf.getPages().map(page => {
    const box = page.getCropBox();
    return { width: box.width, height: box.height, rotation: ((page.getRotation().angle % 360) + 360) % 360 };
  });
}

export function assertWidgetsFit(placeholders, pages) {
  for (const p of participantPlaceholders(placeholders)) {
    for (const w of signatureWidgets(p)) {
      const page = pages[w.pageNumber - 1];
      if (!Number.isInteger(w.pageNumber) || !page) throw new ComposeError(`Page ${w.pageNumber} does not exist.`);
      if (page.rotation !== 0) throw new ComposeError('Rotated pages are not supported.');
      if (w.x < 0 || w.y < 0 || w.x + w.width > page.width + 0.5 || w.y + w.height > page.height + 0.5) {
        throw new ComposeError('A signature field lies outside its page.');
      }
    }
  }
}

/**
 * @param originalBytes Buffer of the sealed original
 * @param placeholders  the document's Placeholders (declared at creation)
 * @param inputs        Map contactId -> PNG Buffer, for signers who have signed
 * @param docId         printed in the page margin
 * @returns Uint8Array  original + the recorded signature appearances
 */
export async function composeDocument({ originalBytes, placeholders, inputs, docId }) {
  const pdf = await PDFDocument.load(originalBytes, { updateMetadata: false });
  const pages = pdf.getPages();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const page of pages) {
    const box = page.getCropBox();
    if (((page.getRotation().angle % 360) + 360) % 360 !== 0) continue;
    page.drawText(`${isSpanish() ? 'ID del documento' : 'Document ID'}: ${docId}`, {
      x: box.x + 10,
      y: box.y + box.height - 10,
      size: 6,
      font,
      color: rgb(0.45, 0.45, 0.45),
    });
  }
  for (const p of participantPlaceholders(placeholders)) {
    const png = inputs.get(placeholderSignerId(p));
    if (!png) continue;
    const image = await pdf.embedPng(png);
    for (const w of signatureWidgets(p)) {
      if (!w.supported) throw new ComposeError(`Field type "${w.type}" is not supported.`);
      const page = pages[w.pageNumber - 1];
      if (!page) throw new ComposeError(`Page ${w.pageNumber} does not exist.`);
      if (((page.getRotation().angle % 360) + 360) % 360 !== 0) throw new ComposeError('Rotated pages are not supported.');
      const box = page.getCropBox();
      // Field coordinates are PDF points measured from the top-left corner
      // of the visible page; PDF user space starts at the bottom-left.
      const scale = Math.min(w.width / image.width, w.height / image.height);
      const drawW = image.width * scale;
      const drawH = image.height * scale;
      const left = box.x + w.x + (w.width - drawW) / 2;
      const bottom = box.y + box.height - w.y - w.height + (w.height - drawH) / 2;
      page.drawImage(image, { x: left, y: bottom, width: drawW, height: drawH });
    }
  }
  return pdf.save();
}

// Recorded signer inputs -------------------------------------------------

export async function saveSignerInput({ docId, contactId, png, ip, userAgent }) {
  const query = new Parse.Query('micrxn_SignerInput');
  query.equalTo('DocId', docId);
  query.equalTo('ContactId', contactId);
  const row = (await query.first({ useMasterKey: true })) || new Parse.Object('micrxn_SignerInput');
  row.set('DocId', docId);
  row.set('ContactId', contactId);
  row.set('SignaturePng', png.toString('base64'));
  row.set('SignatureSha256', sha256Hex(png));
  row.set('Ip', ip || '');
  row.set('UserAgent', String(userAgent || '').slice(0, 300));
  row.set('RecordedAt', new Date().toISOString());
  row.setACL(new Parse.ACL());
  await row.save(null, { useMasterKey: true });
}

// Only inputs of signers that the audit trail shows as signed (plus the one
// signing right now) take part in the composition.
export async function loadSignerInputs(docId, contactIds) {
  const query = new Parse.Query('micrxn_SignerInput');
  query.equalTo('DocId', docId);
  query.containedIn('ContactId', contactIds);
  query.limit(200);
  const rows = await query.find({ useMasterKey: true });
  const map = new Map();
  for (const row of rows) map.set(row.get('ContactId'), Buffer.from(row.get('SignaturePng'), 'base64'));
  return map;
}
