import sendSystemMail from './sendSystemMail.js';
import { escapeHtml, renderDocumentEmail, resolveBrandContext } from '../../utils/brandContext.js';
import {
  assertSessionForDocument,
  destroySignerSessions,
  findSignerForUser,
  hasSigned,
  isExpired,
  isOwner,
} from '../../micrxn/actors.js';
import { isSpanish } from '../../micrxn/locale.js';
import { declinedMail } from '../../micrxn/mailEs.js';
import { emitEvent } from '../../micrxn/events.js';
import { withLock } from '../../micrxn/util.js';

async function sendDeclineMail(doc, publicUrl, userId, reason) {
  try {
    const brand = resolveBrandContext({});
    const removePrefill =
      doc?.Placeholders?.length > 0 && doc?.Placeholders?.filter(x => x?.Role !== 'prefill');
    const signUser =
      removePrefill?.length > 0 &&
      removePrefill?.find(x => x?.signerPtr?.UserId?.objectId === userId);

    const sender = doc.ExtUserPtr;
    const pdfName = doc.Name;
    const creatorName = doc.ExtUserPtr.Name;
    const creatorEmail = doc.ExtUserPtr.Email;
    const signerName = signUser?.signerPtr?.Name || '';
    const signerEmail = signUser?.signerPtr?.Email || signUser?.email || '';
    const viewDocUrl = `${publicUrl}/recipientSignPdf/${doc.objectId}`;
    const subject = `Document "${pdfName}" has been declined by ${signerName}`;
    const es = isSpanish()
      ? declinedMail({ brand, doc, signer: { Name: signerName, Email: signerEmail }, reason, url: viewDocUrl })
      : null;
    const body = es?.html || renderDocumentEmail({
      context: brand,
      heading: `Document declined by ${signerName}`,
      contentHtml:
        `<div style='padding:20px;font-family:system-ui;font-size:14px'><p>Dear ${escapeHtml(creatorName)},</p>` +
        `<p>${escapeHtml(pdfName)} has been declined by ${escapeHtml(signerName)} "${escapeHtml(signerEmail)}" on ${new Date().toLocaleDateString()}.</p>` +
        `<p>Decline Reason: ${escapeHtml(reason || 'Not specified')}</p>` +
        `<p><a href='${escapeHtml(viewDocUrl)}' target=_blank>View Document</a></p></div>`,
      senderEmail: creatorEmail,
    });

    const params = {
      extUserId: sender.objectId,
      from: brand.senderName,
      recipient: creatorEmail,
      subject: es?.subject || subject,
      ...(es ? { text: es.text } : {}),
      pdfName: pdfName,
      html: body,
    };
    await sendSystemMail({ params });
  } catch (err) {
    console.log('err in sendnotifymail', err);
  }
}
// Fork change: who declines is derived from the authenticated session.
// - the owner of the document revokes it (DeclineKind = REVOKED)
// - a signer of the document declines it (DeclineKind = DECLINED)
// - anyone else, or no session, is refused. `userId` is not trusted.
export default async function declinedocument(request) {
  const docId = request.params.docId;
  const reason = String(request.params?.reason || '').slice(0, 500);
  let publicUrl = request.headers.public_url;
  if (!docId || typeof docId !== 'string') {
    throw new Parse.Error(Parse.Error.SCRIPT_FAILED, 'missing parameter docId.');
  }
  if (!request?.user) {
    throw new Parse.Error(Parse.Error.INVALID_SESSION_TOKEN, 'User is not authenticated.');
  }
  const userId = request.user.id;
  try {
    return await withLock(`doc:${docId}`, async () => {
      const docCls = new Parse.Query('contracts_Document');
      docCls.include('ExtUserPtr.TenantId,Placeholders.signerPtr,Signers,CreatedBy');
      docCls.notEqualTo('IsArchive', true);
      docCls.equalTo('objectId', docId);
      const found = await docCls.first({ useMasterKey: true });
      if (!found) {
        throw new Parse.Error(Parse.Error.OBJECT_NOT_FOUND, 'Document not found.');
      }
      const _doc = JSON.parse(JSON.stringify(found));
      const owner = isOwner(_doc, userId);
      const signer = findSignerForUser(_doc, userId);
      if (!owner && !signer) {
        throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'Only the owner or a signer of this document can decline it.');
      }
      if (!owner) await assertSessionForDocument(request, request.user, docId);
      if (_doc.IsCompleted === true) {
        throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'A completed document cannot be declined.');
      }
      if (_doc.IsDeclined === true) {
        throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'This document was already declined or revoked.');
      }
      if (!owner && isExpired(_doc)) {
        throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'This document has expired.');
      }
      if (!owner && hasSigned(_doc.AuditTrail, signer.objectId)) {
        throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'A signer who already signed cannot decline.');
      }
      const updateDoc = new Parse.Object('contracts_Document');
      updateDoc.id = docId;
      updateDoc.set('IsDeclined', true);
      updateDoc.set('DeclineReason', reason);
      updateDoc.set('DeclineBy', { __type: 'Pointer', className: '_User', objectId: userId });
      updateDoc.set('DeclineKind', owner ? 'REVOKED' : 'DECLINED');
      updateDoc.set('DeclinedAt', new Date().toISOString());
      if (!owner) updateDoc.set('DeclinedByContactId', signer.objectId);
      await updateDoc.save(null, { useMasterKey: true });
      await destroySignerSessions({ docId });
      if (owner) {
        await emitEvent({ docId, type: 'document.revoked' });
      } else {
        await emitEvent({ docId, type: 'document.declined', signerEmail: signer.Email });
        sendDeclineMail(_doc, publicUrl, userId, reason);
      }
      return 'document declined';
    });
  } catch (err) {
    console.log('err while decling doc', err?.code, err?.message);
    throw err;
  }
}
