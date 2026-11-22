import { requireUser } from '../../micrxn/actors.js';

// Fork change: a contact is returned only to the account that created it or
// to the user it belongs to.
export default async function getContact(request) {
  const contactId = request.params.contactId;
  const user = await requireUser(request);
  try {
    const contactCls = new Parse.Query('contracts_Contactbook');
    const contactRes = await contactCls.get(contactId, { useMasterKey: true });
    const allowed =
      contactRes.get('CreatedBy')?.id === user.id || contactRes.get('UserId')?.id === user.id;
    if (!allowed) {
      throw new Parse.Error(Parse.Error.OBJECT_NOT_FOUND, 'Object not found.');
    }
    return contactRes;
  } catch (err) {
    console.log('Err in contracts_Contactbook class ', err?.message);
    throw err;
  }
}
