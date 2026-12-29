import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { replaceMailVaribles, saveFileUsage } from '../../../Utils.js';
import {
  escapeHtml,
  renderDocumentEmail,
  resolveBrandContext,
  resolveDeploymentBrand,
} from '../../../utils/brandContext.js';
import GenerateCertificate from './GenerateCertificate.js';
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib';
import { Placeholder } from './Placeholder.js';
import { SignPdf } from '@signpdf/signpdf';
import { P12Signer } from '@signpdf/signer-p12';
import { buildDownloadFilename } from '../../../utils/fileUtils.js';
import sendMailWithAttachment from '../sendMailWithAttachment.js';
import sendSystemMail from '../sendSystemMail.js';
import {
  COMPLETION_ACTIVITIES,
  findPlaceholderIndex,
  findPendingPriorSigner,
  isCompletionRelevant,
} from '../../../utils/workflowUtils.js';
// --- MICRXN Sign fork ---
import {
  assertSessionForDocument,
  destroySignerSessions,
  findSignerForUser,
  hasSigned,
  isExpired,
  placeholderSignerId,
} from '../../../micrxn/actors.js';
import {
  ComposeError,
  assertComposable,
  composeDocument,
  decodeSignatureImage,
  loadSealedOriginal,
  loadSignerInputs,
  saveSignerInput,
} from '../../../micrxn/compose.js';
import { emitEvent } from '../../../micrxn/events.js';
import { fileUrlWithToken, storeFile } from '../../../micrxn/files.js';
import { enqueueInvitation } from '../../../micrxn/invitations.js';
import { isSpanish } from '../../../micrxn/locale.js';
import { completedMail, signedNoticeMail } from '../../../micrxn/mailEs.js';
import { sha256Hex, withLock } from '../../../micrxn/util.js';

const deploymentBrand = resolveDeploymentBrand();
const eSignName = deploymentBrand.digitalSignature.name;
const eSigncontact = deploymentBrand.digitalSignature.contact;

async function unlinkFile(path) {
  if (fs.existsSync(path)) {
    try {
      fs.unlinkSync(path);
    } catch (err) {
      console.log('Err in unlink file: ', path);
    }
  }
}

// `sendNotifyMail` is used to send notification mail of signer signed the document
async function sendNotifyMail(doc, signUser, mailProvider, publicUrl) {
  try {
    const brand = resolveBrandContext({});
    const auditTrailCount =
      doc?.AuditTrail?.filter(x => COMPLETION_ACTIVITIES.includes(x.Activity))?.length || 0;
    const completionRelevant =
      doc?.Placeholders?.length > 0 ? doc.Placeholders.filter(isCompletionRelevant) : [];
    const signersCount = completionRelevant?.length;
    const remainingSign = signersCount - auditTrailCount;
    if (remainingSign > 1 && doc?.NotifyOnSignatures) {
      const sender = doc.ExtUserPtr;
      const pdfName = doc.Name;
      const creatorName = doc.ExtUserPtr.Name;
      const creatorEmail = doc.ExtUserPtr.Email;
      const signerName = signUser.Name;
      const signerEmail = signUser.Email;
      const viewDocUrl = `${publicUrl}/recipientSignPdf/${doc.objectId}`;
      const subject = `Document "${pdfName}" has been signed by ${signerName}`;
      const body = renderDocumentEmail({
        context: brand,
        heading: `Document signed by ${signerName}`,
        contentHtml:
          `<div style='padding:20px;font-family:system-ui;font-size:14px'><p>Dear ${escapeHtml(creatorName)},</p><p>${escapeHtml(pdfName)} has been signed by ${escapeHtml(signerName)} "${escapeHtml(signerEmail)}" successfully</p>` +
          `<p><a href='${escapeHtml(viewDocUrl)}' target=_blank>View Document</a></p></div>`,
        senderEmail: creatorEmail,
      });

      const params = {
        extUserId: sender.objectId,
        from: brand.senderName,
        recipient: creatorEmail,
        subject: subject,
        pdfName: pdfName,
        html: body,
        mailProvider: mailProvider,
      };
      if (isSpanish()) Object.assign(params, signedNoticeMail({ brand, doc, signer: signUser, url: viewDocUrl }));
      await sendSystemMail({ params });
    }
  } catch (err) {
    console.log('err in sendnotifymail', err);
  }
}

// `sendCompletedMail` is used to send copy of completed document mail
async function sendCompletedMail(obj) {
  const url = obj.doc?.SignedUrl;
  const doc = obj.doc;
  const sender = obj.doc.ExtUserPtr;
  const pdfName = doc.Name;
  const brand = resolveBrandContext({});
  let signersMail;
  if (doc?.Signers?.length > 0) {
    const isOwnerExistsinSigners = doc?.Signers?.find(x => x.Email === sender.Email);
    signersMail = isOwnerExistsinSigners
      ? doc?.Signers?.map(x => x?.Email)?.join(',')
      : [...doc?.Signers?.map(x => x?.Email), sender.Email]?.join(',');
  } else {
    signersMail = sender.Email;
  }
  const recipient = signersMail;
  let subject = `Document "${pdfName}" has been signed by all parties`;
  let body = renderDocumentEmail({
    context: brand,
    heading: 'Document signed successfully',
    contentHtml: `<p style='padding:20px;font-family:system-ui;font-size:14px'>All parties have successfully signed the document <b>"${escapeHtml(pdfName)}"</b>. Kindly download the document from the attachment.</p>`,
    senderEmail: sender.Email,
  });
  let text;
  if (isSpanish()) ({ subject, html: body, text } = completedMail({ brand, doc }));

  if (obj?.isCustomMail) {
    text = undefined;
    const tenant = sender?.TenantId;
    if (tenant) {
      subject = tenant?.CompletionSubject ? tenant?.CompletionSubject : subject;
      body = tenant?.CompletionBody ? tenant?.CompletionBody : body;
    } else {
      const userId = sender?.CreatedBy?.objectId || sender?.UserId?.objectId;
      if (userId) {
        try {
          const tenantQuery = new Parse.Query('partners_Tenant');
          tenantQuery.equalTo('UserId', {
            __type: 'Pointer',
            className: '_User',
            objectId: userId,
          });
          const tenantRes = await tenantQuery.first({ useMasterKey: true });
          if (tenantRes) {
            const _tenantRes = JSON.parse(JSON.stringify(tenantRes));
            subject = _tenantRes?.CompletionSubject ? tenant?.CompletionSubject : subject;
            body = _tenantRes?.CompletionBody ? tenant?.CompletionBody : body;
          }
        } catch (err) {
          console.log('error in fetch tenant in signpdf', err.message);
        }
      }
    }
    const expireDate = doc.ExpiryDate.iso;
    const newDate = new Date(expireDate);
    const localExpireDate = newDate.toLocaleDateString('en-US', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });

    const variables = {
      document_title: pdfName,
      note: doc?.Note,
      sender_name: doc?.SenderName || sender.Name,
      sender_mail: doc?.SenderMail || sender.Email,
      sender_phone: sender?.Phone || '',
      receiver_name: sender.Name,
      receiver_email: sender.Email,
      receiver_phone: sender?.Phone || '',
      expiry_date: localExpireDate,
      company_name: sender.Company,
    };
    const replaceVar = replaceMailVaribles(subject, body, variables);
    subject = replaceVar.subject;
    body = replaceVar.body;
  }
  const Bcc = doc?.Bcc?.length > 0 ? doc.Bcc.map(x => x.Email) : [];
  const Cc = doc?.Cc?.length > 0 ? doc.Cc.map(x => x.Email) : [];
  const updatedBcc = doc?.SenderMail ? [...Bcc, doc?.SenderMail] : Bcc;
  const formatId = doc?.ExtUserPtr?.DownloadFilenameFormat;
  const filename = pdfName?.length > 100 ? pdfName?.slice(0, 100) : pdfName;
  const docName = buildDownloadFilename(formatId, {
    docName: filename,
    email: doc?.ExtUserPtr?.Email,
    isSigned: true,
  });
  const params = {
    extUserId: sender.objectId,
    url: url,
    from: doc?.SenderName || brand.senderName,
    replyto: doc?.SenderMail || doc?.ExtUserPtr?.Email || '',
    recipient: recipient,
    subject: subject,
    pdfName: pdfName,
    pdfBytes: obj.pdfBytes,
    html: body,
    ...(text ? { text, certificateName: 'constancia.pdf' } : {}),
    mailProvider: obj.mailProvider,
    bcc: updatedBcc?.length > 0 ? updatedBcc : '',
    cc: Cc?.length > 0 ? Cc : '',
    certificatePath: `./exports/signed_certificate_${doc.objectId}.pdf`,
    filename: docName,
  };
  try {
    const res = await sendMailWithAttachment(params);
    // console.log("res ", res)
    if (res?.status !== 'success') {
      unlinkFile(`./exports/signed_certificate_${doc.objectId}.pdf`);
    }
  } catch (err) {
    unlinkFile(`./exports/signed_certificate_${doc.objectId}.pdf`);
  }
}

// Fork change: builds, digitally signs and stores the completion certificate.
// Returns its bare URL and SHA-256. Runs before the signing call returns, so
// a document reported as completed always has its certificate.
async function buildCertificate(doc, p12Buffer, passphrase) {
  const certificate = await GenerateCertificate(doc);
  const certificatePdf = await PDFDocument.load(certificate);
  const p12 = new P12Signer(p12Buffer, { passphrase: passphrase || null });
  //  `pdflibAddPlaceholder` is used to add code of only digitial sign in certificate
  pdflibAddPlaceholder({
    pdfDoc: certificatePdf,
    reason: isSpanish() ? `Sellado digitalmente por ${eSignName}.` : `Digitally signed by ${eSignName}.`,
    location: 'n/a',
    name: eSignName,
    contactInfo: eSigncontact,
    signatureLength: 16000,
  });
  const withPlaceholder = Buffer.from(await certificatePdf.save());
  const signedCertificate = Buffer.from(await new SignPdf().sign(withPlaceholder, p12));
  const url = await storeFile('certificate.pdf', signedCertificate);
  return { url, sha256: sha256Hex(signedCertificate), bytes: signedCertificate };
}

/**
 * Finalises a fully signed document: flattens forms, adds the signature
 * placeholder and applies the platform's digital signature.
 */
async function processPdf(PdfBuffer, reason) {
  const pdfDoc = await PDFDocument.load(PdfBuffer, { updateMetadata: false });
  const form = pdfDoc.getForm();
  // Updates the field appearances to ensure visual changes are reflected.
  form.updateFieldAppearances();
  // Flattens the form, converting all form fields into non-editable, static content
  form.flatten();
  Placeholder({
    pdfDoc: pdfDoc,
    reason: isSpanish() ? `Sellado digitalmente por ${eSignName} para ${reason}` : `Digitally signed by ${eSignName} for ${reason}`,
    location: 'n/a',
    name: eSignName,
    contactInfo: eSigncontact,
    signatureLength: 16000,
  });
  const pdfWithPlaceholderBytes = await pdfDoc.save();
  return Buffer.from(pdfWithPlaceholderBytes);
}

const forbidden = message => new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, message);

/**
 * signPdf (fork behaviour)
 *
 * - The signer is the contact of this document that belongs to the
 *   authenticated session. `userId` in the request is never trusted: if
 *   present it must name that same contact.
 * - There is no unauthenticated path, whatever `IsEnableOTP` says.
 * - Declined, completed and expired documents are refused; a signer signs
 *   once; when the document is sent in order, the order is enforced.
 * - `pdfFile` is ignored. The signed document is composed by the server from
 *   the sealed original and the recorded signer inputs.
 *
 * @param docId     document being signed
 * @param signature base64 PNG of the signer's signature
 * @returns {status, data} where data is a short-lived URL of the current file
 */
async function PDF(req) {
  const docId = req.params.docId;
  if (typeof docId !== 'string' || !docId) {
    throw new Parse.Error(Parse.Error.INVALID_QUERY, 'docId is required.');
  }
  if (!req.user) {
    throw new Parse.Error(Parse.Error.INVALID_SESSION_TOKEN, 'User is not authenticated.');
  }
  try {
    return await withLock(`doc:${docId}`, () => signDocument(req, docId));
  } catch (err) {
    if (err instanceof ComposeError) {
      throw new Parse.Error(Parse.Error.VALIDATION_ERROR, err.message);
    }
    console.log('Err in signpdf', err?.code, err?.message);
    throw err;
  }
}

async function signDocument(req, docId) {
  const userIP = req.headers['x-real-ip'] || ''; // client IPaddress
  const isCustomMail = req.params.isCustomCompletionMail || false;
  const mailProvider = req.params.mailProvider || '';
  const publicUrl = req.headers.public_url;

  const docQuery = new Parse.Query('contracts_Document');
  docQuery.include('ExtUserPtr,Signers,ExtUserPtr.TenantId,Bcc,Cc,CreatedBy');
  docQuery.equalTo('objectId', docId);
  docQuery.notEqualTo('IsArchive', true);
  const resDoc = await docQuery.first({ useMasterKey: true });
  if (!resDoc) {
    throw new Parse.Error(Parse.Error.OBJECT_NOT_FOUND, 'Document not found.');
  }
  const _resDoc = resDoc.toJSON();
  if (_resDoc.IsDeclined === true) throw forbidden('This document was declined or revoked.');
  if (_resDoc.IsCompleted === true) throw forbidden('This document is already completed.');
  if (isExpired(_resDoc)) throw forbidden('This document has expired.');

  // The signer comes from the session.
  const signUser = findSignerForUser(_resDoc, req.user.id);
  if (!signUser) throw forbidden('The authenticated user is not a signer of this document.');
  await assertSessionForDocument(req, req.user, docId);
  if (req.params.userId && req.params.userId !== signUser.objectId) {
    throw forbidden('The authenticated user cannot sign for another signer.');
  }
  const placeholders = assertComposable(_resDoc.Placeholders);
  const myIdx = findPlaceholderIndex(placeholders, signUser.objectId);
  if (myIdx < 0) throw forbidden('No field of this document is assigned to this signer.');
  if (hasSigned(_resDoc.AuditTrail, signUser.objectId)) {
    throw new Parse.Error(Parse.Error.DUPLICATE_VALUE, 'This signer has already signed the document.');
  }
  if (_resDoc.SendinOrder === true) {
    const pendingId = findPendingPriorSigner(placeholders, myIdx, _resDoc.AuditTrail);
    if (pendingId) {
      throw forbidden(
        'Strict signing order is enabled — please wait for the previous signers to complete their action before signing.'
      );
    }
  }

  const signaturePng = decodeSignatureImage(req.params.signature);
  const originalBytes = await loadSealedOriginal(_resDoc);
  await saveSignerInput({
    docId,
    contactId: signUser.objectId,
    png: signaturePng,
    ip: userIP,
    userAgent: req.headers['user-agent'],
  });

  // Audit trail: this signer's entry becomes "Signed"; an earlier "Viewed"
  // timestamp of the same signer is kept.
  const signedOn = new Date().toISOString();
  const entry = {
    UserPtr: { __type: 'Pointer', className: 'contracts_Contactbook', objectId: signUser.objectId },
    Activity: 'Signed',
    ipAddress: userIP,
    SignedOn: signedOn,
    Signature: signaturePng.toString('base64'),
  };
  const auditTrail = Array.isArray(_resDoc.AuditTrail) ? JSON.parse(JSON.stringify(_resDoc.AuditTrail)) : [];
  const existingIndex = auditTrail.findIndex(
    x => x?.UserPtr?.objectId === signUser.objectId && x?.Activity !== 'Created'
  );
  if (existingIndex !== -1) auditTrail[existingIndex] = { ...auditTrail[existingIndex], ...entry };
  else auditTrail.push(entry);

  const signedIds = placeholders.map(placeholderSignerId).filter(id => hasSigned(auditTrail, id));
  const completionRelevant = placeholders.filter(isCompletionRelevant);
  const signedCount = auditTrail.filter(x => COMPLETION_ACTIVITIES.includes(x.Activity)).length;
  const isCompleted = completionRelevant.length > 0 && signedIds.length === completionRelevant.length && signedCount >= completionRelevant.length;

  // Compose from the sealed original and the recorded inputs only.
  const inputs = await loadSignerInputs(docId, signedIds);
  for (const id of signedIds) {
    if (!inputs.has(id)) throw new ComposeError('A recorded signer input is missing.');
  }
  let fileBytes = Buffer.from(await composeDocument({ originalBytes, placeholders, inputs, docId }));

  let pfxFile = process.env.PFX_BASE64;
  let passphrase = process.env.PASS_PHRASE;
  if (_resDoc?.ExtUserPtr?.TenantId?.PfxFile?.base64) {
    pfxFile = _resDoc?.ExtUserPtr?.TenantId?.PfxFile?.base64;
    passphrase = _resDoc?.ExtUserPtr?.TenantId?.PfxFile?.password;
  }
  const P12Buffer = Buffer.from(pfxFile || '', 'base64');
  let documentHash;
  if (isCompleted) {
    const signersName = _resDoc.Signers?.map(x => x.Name + ' <' + x.Email + '>');
    const reason =
      signersName && signersName.length > 0
        ? signersName.join(', ')
        : signUser.Name + ' <' + signUser.Email + '>';
    const p12Cert = new P12Signer(P12Buffer, { passphrase: passphrase || null });
    fileBytes = Buffer.from(await new SignPdf().sign(await processPdf(fileBytes, reason), p12Cert));
    documentHash = sha256Hex(fileBytes);
  }

  // below regex is used to replace all word with "_" except A to Z, a to z, numbers
  const docName = (_resDoc?.Name || 'document').replace(/[^a-zA-Z0-9._-]/g, '_').toLowerCase();
  const name = `signed_${docName.slice(0, 100)}.pdf`;
  const signedUrl = await storeFile(name, fileBytes);

  // Completion is one write: the certificate is built and stored first, then
  // the signed file, its hash, the audit trail, the completed flag and the
  // certificate are saved together. A failure before that save leaves the
  // document exactly as it was.
  const doc = { ..._resDoc, AuditTrail: auditTrail, SignedUrl: fileUrlWithToken(signedUrl, 300), completedAt: signedOn };
  let certificate;
  if (isCompleted) {
    doc.DocumentHash = documentHash;
    certificate = await buildCertificate(doc, P12Buffer, passphrase);
  }
  const update = new Parse.Object('contracts_Document');
  update.id = docId;
  update.set('SignedUrl', signedUrl);
  update.set('AuditTrail', auditTrail);
  update.set('IsCompleted', isCompleted);
  if (isCompleted) {
    update.set('DocumentHash', documentHash);
    update.set('CompletedAt', signedOn);
    update.set('CertificateUrl', certificate.url);
    update.set('CertificateSha256', certificate.sha256);
  }
  await update.save(null, { useMasterKey: true });
  saveFileUsage(fileBytes.length, signedUrl, _resDoc?.CreatedBy?.objectId);
  await emitEvent({ docId, type: 'signer.signed', subject: signUser.objectId, signerEmail: signUser.Email });

  if (isCompleted) {
    saveFileUsage(certificate.bytes.length, certificate.url, _resDoc?.CreatedBy?.objectId);
    await emitEvent({ docId, type: 'document.completed' });
    if (_resDoc.IsSendMail !== false) {
      // the completion mail attaches the certificate from the exports folder
      fs.writeFileSync(`./exports/signed_certificate_${docId}.pdf`, certificate.bytes);
      sendCompletedMail({ isCustomMail, doc, mailProvider, filename: name, pdfBytes: fileBytes });
    }
  } else {
    sendNotifyMail(_resDoc, signUser, mailProvider, publicUrl);
    if (_resDoc.MicrxnService === true && _resDoc.IsSendMail === true) {
      const nextId = placeholderSignerId(placeholders.find(p => !hasSigned(auditTrail, placeholderSignerId(p))));
      if (nextId) await enqueueInvitation({ docId, contactId: nextId });
    }
  }
  // The signer has acted: that session ends here. Completion ends them all.
  await destroySignerSessions(isCompleted ? { docId } : { docId, userId: req.user.id });
  // `completed` tells the signer's page which closing message to show: the
  // session no longer exists, so the page cannot ask.
  return { status: 'success', data: fileUrlWithToken(signedUrl), completed: isCompleted };
}
export default PDF;
