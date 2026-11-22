import { requireAccount } from '../../micrxn/actors.js';

// Fork change: user ids are looked up for registered accounts only.
async function getUserId(request) {
  if (!request.master) await requireAccount(request);
  try {
    const username = request.params.username;
    const email = request.params.email;
    const query = new Parse.Query(Parse.User);
    if (username) {
      query.equalTo('username', username);
    } else {
      query.equalTo('email', email);
    }
    const user = await query.first({ useMasterKey: true });
    return { id: user.id };
  } catch (err) {
    console.log('err', err);
    return err;
  }
}
export default getUserId;
