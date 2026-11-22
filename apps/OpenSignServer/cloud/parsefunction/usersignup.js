import axios from 'axios';
import { cloudServerUrl, serverAppId } from '../../Utils.js';
import { isPendingContactBookUser } from './ContactBookSignupOtp.js';
import { config } from '../../micrxn/config.js';
const serverUrl = cloudServerUrl; //process.env.SERVER_URL;
const APPID = serverAppId;
const masterKEY = process.env.MASTER_KEY;

async function saveUser(userDetails) {
  const normalizedEmail = normalizeEmail(userDetails.email.toLowerCase().replace(/\s/g, ''));
  const userQuery = new Parse.Query(Parse.User);
  userQuery.equalTo('username', userDetails.email);
  const userRes = await userQuery.first({ useMasterKey: true });

  if (userRes) {
    // Fork change: an existing user is never signed in without credentials.
    throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'This e-mail is already registered.');
  } else {
    const user = new Parse.User();
    user.set('username', userDetails.email);
    user.set('password', userDetails.password);
    user.set('email', userDetails?.email?.toLowerCase()?.replace(/\s/g, ''));
    user.set('normalizedEmail', normalizedEmail);

    if (userDetails?.phone) {
      user.set('phone', userDetails.phone);
    }
    user.set('name', userDetails.name);

    // Fork change: REST sign-up is closed at class level; the server creates
    // the user and then signs it in with the password it just set.
    await user.save(null, { useMasterKey: true });
    const res = await Parse.User.logIn(user.get('username'), userDetails.password);
    return { id: res.id, sessionToken: res.getSessionToken() };
  }
}
export default async function usersignup(request) {
  // Fork change: self-service registration is closed unless explicitly enabled.
  if (!config.allowPublicSignup()) {
    throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'Registration is closed on this instance.');
  }
  const userDetails = request.params.userDetails;
  const email = userDetails?.email?.toLowerCase()?.replace(/\s/g, '');
  let contactBookUser = request.user;
  if (!contactBookUser && email) {
    const userQuery = new Parse.Query(Parse.User);
    userQuery.equalTo('email', email);
    contactBookUser = await userQuery.first({ useMasterKey: true });
  }
  const isContactBookSignup = contactBookUser && (await isPendingContactBookUser(contactBookUser));
  if (isContactBookSignup) {
    const verifiedAt = request.user?.get('contactBookSignupOtpVerifiedAt');
    if (
      !request.user ||
      request.user.id !== contactBookUser.id ||
      !verifiedAt ||
      Date.now() - new Date(verifiedAt).getTime() > 15 * 60 * 1000 ||
      request.user.get('email') !== email
    ) {
      throw new Parse.Error(
        Parse.Error.OPERATION_FORBIDDEN,
        'Verify your email before completing registration.'
      );
    }
  }

  try {
    const user = await saveUser(userDetails);
    const extClass = userDetails.role.split('_')[0];

    const extQuery = new Parse.Query(extClass + '_Users');
    extQuery.equalTo('UserId', {
      __type: 'Pointer',
      className: '_User',
      objectId: user.id,
    });
    const extUser = await extQuery.first({ useMasterKey: true });
    if (extUser) {
      return { message: 'User already exist' };
    } else {
      // console.log("role ", role);
      const partnerCls = Parse.Object.extend('partners_Tenant');
      const partnerQuery = new partnerCls();
      partnerQuery.set('UserId', {
        __type: 'Pointer',
        className: '_User',
        objectId: user.id,
      });

      if (userDetails?.phone) {
        partnerQuery.set('ContactNumber', userDetails.phone);
      }
      partnerQuery.set('TenantName', userDetails.company);
      partnerQuery.set('EmailAddress', userDetails?.email?.toLowerCase()?.replace(/\s/g, ''));
      partnerQuery.set('IsActive', true);
      partnerQuery.set('CreatedBy', {
        __type: 'Pointer',
        className: '_User',
        objectId: user.id,
      });
      if (userDetails && userDetails.pincode) {
        partnerQuery.set('PinCode', userDetails.pincode);
      }
      if (userDetails && userDetails.country) {
        partnerQuery.set('Country', userDetails.country);
      }
      if (userDetails && userDetails.state) {
        partnerQuery.set('State', userDetails.state);
      }
      if (userDetails && userDetails.city) {
        partnerQuery.set('City', userDetails.city);
      }
      if (userDetails && userDetails.address) {
        partnerQuery.set('Address', userDetails.address);
      }
      const tenantRes = await partnerQuery.save(null, { useMasterKey: true });
      // console.log("tenantRes ", tenantRes);
      const extCls = Parse.Object.extend(extClass + '_Users');
      const newObj = new extCls();
      newObj.set('UserId', {
        __type: 'Pointer',
        className: '_User',
        objectId: user.id,
      });
      newObj.set('UserRole', userDetails.role);
      newObj.set('Email', userDetails?.email?.toLowerCase()?.replace(/\s/g, ''));
      newObj.set('Name', userDetails.name);
      if (userDetails?.phone) {
        newObj.set('Phone', userDetails?.phone);
      }
      newObj.set('TenantId', {
        __type: 'Pointer',
        className: 'partners_Tenant',
        objectId: tenantRes.id,
      });
      if (userDetails && userDetails.company) {
        newObj.set('Company', userDetails.company);
      }
      if (userDetails && userDetails.jobTitle) {
        newObj.set('JobTitle', userDetails.jobTitle);
      }
      if (userDetails && userDetails?.timezone) {
        newObj.set('Timezone', userDetails.timezone);
      }
      const extRes = await newObj.save(null, { useMasterKey: true });
      return { message: 'User sign up', sessionToken: user.sessionToken };
    }
  } catch (err) {
    console.log('Err ', err);
  }
}
