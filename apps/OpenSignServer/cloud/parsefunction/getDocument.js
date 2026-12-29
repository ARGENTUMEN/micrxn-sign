import { projectDocumentResponse } from './getDocumentResponse.js';
import {
  assertSessionForDocument,
  findSignerForUser,
  isExpired,
  isOwner,
  requireUser,
} from '../../micrxn/actors.js';

// Fork change: the document is returned only to an authenticated party of
// that document (its owner or one of its signers), whatever `IsEnableOTP`
// says. There is no unauthenticated path.
export default async function getDocument(request) {
  const docId = request.params.docId;
  const include = request?.params?.include || '';
  const denied = { error: "You don't have access of this document!" };
  if (!docId || typeof docId !== 'string') {
    return { error: 'Please pass required parameters!' };
  }
  let user;
  try {
    user = await requireUser(request);
  } catch (err) {
    return denied;
  }
  try {
    const query = new Parse.Query('contracts_Document');
    query.equalTo('objectId', docId);
    query.include('ExtUserPtr');
    query.include('ExtUserPtr.TenantId');
    query.include('CreatedBy');
    query.include('Signers');
    query.include('AuditTrail.UserPtr');
    query.include('Placeholders');
    query.include('DeclineBy');
    query.notEqualTo('IsArchive', true);
    const requestedIncludes = String(include)
      .split(',')
      .map(field => field.trim())
      .filter(field => field === 'Bcc' || field === 'Cc');
    for (const field of requestedIncludes) {
      query.include(field);
    }
    const res = await query.first({ useMasterKey: true });
    if (!res) {
      return { error: "document deleted or you don't have access." };
    }
    const json = JSON.parse(JSON.stringify(res));
    const acl = res.getACL();
    const allowed =
      isOwner(json, user.id) ||
      Boolean(findSignerForUser(json, user.id)) ||
      Boolean(acl && acl.getReadAccess(user.id));
    if (!allowed) return denied;
    if (!isOwner(json, user.id)) {
      try {
        await assertSessionForDocument(request, user, docId);
      } catch (err) {
        return denied;
      }
    }
    // Fork change: once a document is declined, revoked or expired, a signer
    // only learns that fact; content and files stay with the owner.
    if (!isOwner(json, user.id) && json.IsCompleted !== true && (json.IsDeclined === true || isExpired(json))) {
      return {
        objectId: json.objectId,
        Name: json.Name,
        IsCompleted: false,
        IsDeclined: json.IsDeclined === true,
        DeclineKind: json.IsDeclined === true ? json.DeclineKind || '' : '',
        DeclineReason: json.DeclineReason || '',
        ExpiryDate: json.ExpiryDate,
        Signers: [],
        Placeholders: [],
        AuditTrail: [],
        closed: true,
      };
    }
    return projectDocumentResponse(json, include);
  } catch (err) {
    console.log('err in getDocument', err?.message);
    return denied;
  }
}
