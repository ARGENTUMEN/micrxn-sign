import { getAccount } from '../../micrxn/actors.js';

// Fork change: password login is for registered accounts only. A signer
// contact (a user without an account) can never obtain a session here; such
// a session, if the password happened to match, is revoked immediately.
export default async function loginUser(request) {
  const username = request.params.email;
  const password = request.params.password;

  if (username && password) {
    try {
      // Pass the username and password to logIn function
      const user = await Parse.User.logIn(username, password);
      if (!user) {
        throw new Parse.Error(Parse.Error.OBJECT_NOT_FOUND, 'user not found.');
      }
      if (!(await getAccount(user.id))) {
        const sessions = new Parse.Query(Parse.Session);
        sessions.equalTo('sessionToken', user.getSessionToken());
        const session = await sessions.first({ useMasterKey: true });
        if (session) await session.destroy({ useMasterKey: true });
        throw new Parse.Error(Parse.Error.OBJECT_NOT_FOUND, 'Invalid username/password.');
      }
      return { ...user.toJSON() };
    } catch (err) {
      console.log('err in login user', err?.code, err?.message);
      throw err;
    }
  } else {
    throw new Parse.Error(Parse.Error.PASSWORD_MISSING, 'username/password is missing.');
  }
}
