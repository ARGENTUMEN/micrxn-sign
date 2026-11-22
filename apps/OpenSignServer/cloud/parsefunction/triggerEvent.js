import {
  assertSessionForDocument,
  findSignerForUser,
  isExpired,
  requireUser,
} from '../../micrxn/actors.js';
import { emitEvent } from '../../micrxn/events.js';
import { withLock } from '../../micrxn/util.js';

// Fork change: a "viewed" event is recorded only for the signer that the
// authenticated session belongs to. `contactId` from the request is not
// trusted, and a view never downgrades or rewrites a signature entry.
export default async function triggerEvent(request) {
  const event = request.params.event;
  const docId = request.params?.body?.objectId;
  const ipAddress = request.headers['x-real-ip'] || '';
  let user;
  try {
    user = await requireUser(request);
  } catch (err) {
    return { message: 'User not found!' };
  }
  if (event !== 'viewed' || typeof docId !== 'string' || !docId) {
    return { message: 'event called!' };
  }
  try {
    await withLock(`doc:${docId}`, async () => {
      const docQuery = new Parse.Query('contracts_Document');
      docQuery.include('Signers');
      docQuery.equalTo('objectId', docId);
      const docRes = await docQuery.first({ useMasterKey: true });
      if (!docRes) return;
      const doc = docRes.toJSON();
      const signer = findSignerForUser(doc, user.id);
      if (!signer) return; // the owner, or someone who is not a party
      await assertSessionForDocument(request, user, docId);
      if (request.params.contactId && request.params.contactId !== signer.objectId) {
        throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'Signer mismatch.');
      }
      if (doc.IsCompleted === true || doc.IsDeclined === true || isExpired(doc)) return;
      const auditTrail = Array.isArray(doc.AuditTrail) ? JSON.parse(JSON.stringify(doc.AuditTrail)) : [];
      const index = auditTrail.findIndex(x => x?.UserPtr?.objectId === signer.objectId);
      if (index !== -1 && auditTrail[index]?.ViewedOn) return; // first view is the one recorded
      const date = new Date().toISOString();
      if (index !== -1) {
        auditTrail[index] = { ...auditTrail[index], ViewedOn: date };
      } else {
        auditTrail.push({
          UserPtr: { __type: 'Pointer', className: 'contracts_Contactbook', objectId: signer.objectId },
          Activity: 'Viewed',
          ipAddress,
          ViewedOn: date,
        });
      }
      const updateDoc = new Parse.Object('contracts_Document');
      updateDoc.id = docId;
      updateDoc.set('AuditTrail', auditTrail);
      await updateDoc.save(null, { useMasterKey: true });
      await emitEvent({ docId, type: 'signer.viewed', subject: signer.objectId, signerEmail: signer.Email });
    });
    return { message: 'event called!' };
  } catch (err) {
    console.log(`triggerEvent error: `, err?.message || 'Something went wrong!');
    return { message: 'Something went wrong!' };
  }
}
