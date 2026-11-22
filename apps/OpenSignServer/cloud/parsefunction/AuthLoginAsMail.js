import axios from 'axios';
import { cloudServerUrl, serverAppId } from '../../Utils.js';
import { config } from '../../micrxn/config.js';
import { bindSignerSession, getAccount } from '../../micrxn/actors.js';
import { resolveSignLink } from '../../micrxn/links.js';
import { verifyOtp } from '../../micrxn/otp.js';
import { normalizeEmail } from '../../micrxn/util.js';

// Fork change: signs a signer in with a one-time code.
// - The code is bound to (e-mail, document) and checked by micrxn/otp.js:
//   hashed at rest, single use, expiring, attempt-limited.
// - The session is created for the contact user that is a signer of that
//   document, never for "whoever has this e-mail".
// - Registered accounts cannot be entered this way.
// Every failure returns the same answer.
async function AuthLoginAsMail(request) {
  const INVALID = 'Invalid Otp';
  try {
    const email = normalizeEmail(request.params.email);
    const otp = request.params.otp;
    let docId = typeof request.params.docId === 'string' ? request.params.docId : '';
    const link = request.params.token ? await resolveSignLink(request.params.token) : null;
    if (request.params.token) {
      if (!link || link.email !== email || (docId && docId !== link.docId)) return INVALID;
      docId = link.docId;
    } else if (!config.allowLegacySignLinks()) {
      return INVALID;
    }
    if (!email || !docId) return INVALID;
    if (!(await verifyOtp(email, docId, otp))) return INVALID;

    const docQuery = new Parse.Query('contracts_Document');
    docQuery.include('Signers');
    docQuery.equalTo('objectId', docId);
    const doc = (await docQuery.first({ useMasterKey: true }))?.toJSON();
    const signer = doc?.Signers?.find(s => normalizeEmail(s?.Email) === email);
    const userId = signer?.UserId?.objectId;
    if (!userId || (link && link.contactId !== signer.objectId)) return INVALID;
    if (await getAccount(userId)) return INVALID;

    const res = await axios({
      method: 'POST',
      url: `${cloudServerUrl}/loginAs`,
      headers: {
        'Content-Type': 'application/json;charset=utf-8',
        'X-Parse-Application-Id': serverAppId,
        'X-Parse-Master-Key': process.env.MASTER_KEY,
      },
      params: { userId },
    });
    const result = res.data;
    if (!result?.sessionToken) return INVALID;
    // the session is good for this document only, and for a short time
    await bindSignerSession(result.sessionToken, { docId, contactId: signer.objectId });
    if (!result.emailVerified) {
      const user = Parse.User.createWithoutData(userId);
      user.set('emailVerified', true);
      await user.save(null, { useMasterKey: true });
    }
    return result;
  } catch (err) {
    console.log('err in Auth', err?.message);
    return INVALID;
  }
}
export default AuthLoginAsMail;
