import { getAccount, requireUser } from '../../micrxn/actors.js';

async function getTenantByUserId(userId, contactId, excludeCounts = false) {
  try {
    if (contactId) {
      const contactquery = new Parse.Query('contracts_Contactbook');
      contactquery.equalTo('objectId', contactId);
      const contactuser = await contactquery.first({ useMasterKey: true });
      if (contactuser) {
        const tenantId = contactuser?.get('TenantId')?.id;
        if (tenantId) {
          const tenantCreditsQuery = new Parse.Query('partners_Tenant');
          tenantCreditsQuery.equalTo('objectId', tenantId);
          tenantCreditsQuery.exclude('FileAdapters,PfxFile,ContactNumber,SmtpConfig');
          if (excludeCounts) {
            tenantCreditsQuery.exclude('DocumentCount,TemplateCount');
          }
          const res = await tenantCreditsQuery.first({ useMasterKey: true });
          return res;
        } else {
          return {};
        }
      } else {
        return {};
      }
    } else {
      const query = new Parse.Query('contracts_Users');
      query.equalTo('UserId', { __type: 'Pointer', className: '_User', objectId: userId });
      const extuser = await query.first({ useMasterKey: true });
      if (extuser) {
        const tenantId = extuser?.get('TenantId')?.id || '';
        const user = extuser?.get('CreatedBy')?.id || userId;
        const tenantQuery = new Parse.Query('partners_Tenant');
        if (tenantId) {
          tenantQuery.equalTo('objectId', tenantId);
        } else {
          tenantQuery.equalTo('UserId', {
            __type: 'Pointer',
            className: '_User',
            objectId: user,
          });
        }
        tenantQuery.exclude('FileAdapters,PfxFile,SmtpConfig');
        if (excludeCounts) {
          tenantQuery.exclude('DocumentCount,TemplateCount');
        }
        const res = await tenantQuery.first({ useMasterKey: true });
        return res;
      } else {
        return {};
      }
    }
  } catch (err) {
    console.log('err in getTenant ', err);
    return 'user does not exist!';
  }
}
// Fork change: an authenticated session is required.
export default async function getTenant(request) {
  const user = await requireUser(request);
  // Fork change: a signer contact gets nothing about any tenant (the signing
  // page works without it); an account can read its own tenant only.
  if (!(await getAccount(user.id))) return {};
  if (request.params.userId && request.params.userId !== user.id) return {};
  if (request.params.contactId) {
    const own = new Parse.Query('contracts_Contactbook');
    own.equalTo('objectId', request.params.contactId);
    own.equalTo('CreatedBy', { __type: 'Pointer', className: '_User', objectId: user.id });
    if (!(await own.first({ useMasterKey: true }))) return {};
  }
  const userId = request.params.userId || '';
  const contactId = request.params.contactId || '';
  const excludeCounts = request.params.excludeCounts === true;

  if (userId || contactId) {
    return await getTenantByUserId(userId, contactId, excludeCounts);
  } else {
    return {};
  }
}
