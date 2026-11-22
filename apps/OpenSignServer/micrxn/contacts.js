// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: contacts created on behalf of an account owner.
import { normalizeEmail, pointer, randomUnusablePassword } from './util.js';

// Finds or creates the login-less user that backs a signer contact.
async function ensureContactUser({ email, name }) {
  const query = new Parse.Query(Parse.User);
  query.equalTo('username', email);
  const existing = await query.first({ useMasterKey: true });
  if (existing) return existing;
  const user = new Parse.User();
  user.set('username', email);
  user.set('email', email);
  user.set('name', name);
  user.set('password', randomUnusablePassword());
  return user.save(null, { useMasterKey: true });
}

// Finds or creates the owner's contact for an e-mail address.
export async function ensureContact({ ownerUserId, tenantId, email: rawEmail, name }) {
  const email = normalizeEmail(rawEmail);
  const owner = pointer('_User', ownerUserId);
  const query = new Parse.Query('contracts_Contactbook');
  query.equalTo('CreatedBy', owner);
  query.equalTo('Email', email);
  query.notEqualTo('IsDeleted', true);
  const found = await query.first({ useMasterKey: true });
  if (found?.get('UserId')) return found;
  const user = await ensureContactUser({ email, name });
  const contact = found || new Parse.Object('contracts_Contactbook');
  contact.set('Name', name);
  contact.set('Email', email);
  contact.set('UserRole', 'contracts_Guest');
  contact.set('IsDeleted', false);
  contact.set('CreatedBy', owner);
  contact.set('UserId', pointer('_User', user.id));
  if (tenantId) contact.set('TenantId', pointer('partners_Tenant', tenantId));
  const acl = new Parse.ACL();
  acl.setReadAccess(ownerUserId, true);
  acl.setWriteAccess(ownerUserId, true);
  acl.setReadAccess(user.id, true);
  contact.setACL(acl);
  return contact.save(null, { useMasterKey: true });
}
