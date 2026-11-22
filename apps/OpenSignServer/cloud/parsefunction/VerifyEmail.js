import { verifyOtp } from '../../micrxn/otp.js';
import { normalizeEmail } from '../../micrxn/util.js';
import { ACCOUNT_SCOPE } from './SendMailOTPv1.js';

// Fork change: only the signed-in account's own e-mail can be verified, and
// the code goes through the hardened one-time-code store (single use).
export default async function VerifyEmail(request) {
  try {
    const user = request?.user;
    if (!user) {
      throw new Parse.Error(Parse.Error.INVALID_SESSION_TOKEN, 'User is not authenticated.');
    }
    const email = normalizeEmail(user.get('email'));
    if (request.params.email && normalizeEmail(request.params.email) !== email) {
      throw new Parse.Error(Parse.Error.INVALID_PARAMETER, 'Invalid email.');
    }
    if (user.get('emailVerified')) {
      return { message: 'Email is already verified.' };
    }
    if (!(await verifyOtp(email, ACCOUNT_SCOPE, request.params.otp))) {
      const error = new Error('OTP is invalid.');
      error.code = 400;
      throw error;
    }
    const userObject = Parse.User.createWithoutData(user.id);
    userObject.set('emailVerified', true);
    await userObject.save(null, { useMasterKey: true });
    return { message: 'Email is verified.' };
  } catch (err) {
    console.log('err ', err.code + ' ' + err.message);
    throw err;
  }
}
