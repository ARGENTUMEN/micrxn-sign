// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: optional invitation e-mail carrying the signing link.
import sendSystemMail from '../cloud/parsefunction/sendSystemMail.js';
import { escapeHtml, renderDocumentEmail, resolveBrandContext } from '../utils/brandContext.js';
import { loadDocument } from './status.js';

export async function sendSigningInvitation({ docId, contactId, url }) {
  try {
    const doc = (await loadDocument(docId))?.toJSON();
    const signer = doc?.Signers?.find(s => s.objectId === contactId);
    if (!doc || !signer?.Email || doc.IsSendMail !== true) return;
    const brand = resolveBrandContext({});
    const html = renderDocumentEmail({
      context: brand,
      heading: 'Signature requested',
      contentHtml:
        `<div style='padding:20px;font-family:system-ui;font-size:14px'><p>Dear ${escapeHtml(signer.Name || '')},</p>` +
        `<p>You have been asked to sign "${escapeHtml(doc.Name || '')}".</p>` +
        `<p><a href='${escapeHtml(url)}' target=_blank>Review and sign</a></p></div>`,
      senderEmail: doc.ExtUserPtr?.Email || '',
    });
    await sendSystemMail({
      params: {
        extUserId: doc.ExtUserPtr?.objectId,
        from: brand.senderName,
        recipient: signer.Email,
        subject: `Signature requested: ${doc.Name || 'document'}`,
        html,
      },
    });
  } catch (err) {
    console.log('micrxn invitation mail error:', err?.message);
  }
}
