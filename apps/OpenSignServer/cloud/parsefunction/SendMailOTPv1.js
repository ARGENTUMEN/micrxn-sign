import { smtpenable, updateMailCount } from '../../Utils.js';
import {
  escapeHtml,
  renderEmailHeading,
  renderSourceFooter,
  resolveBrandContext,
} from '../../utils/brandContext.js';
import { config } from '../../micrxn/config.js';
import { isExpired } from '../../micrxn/actors.js';
import { resolveSignLink } from '../../micrxn/links.js';
import { isSpanish } from '../../micrxn/locale.js';
import { codeMail } from '../../micrxn/mailEs.js';
import { issueOtp } from '../../micrxn/otp.js';
import { normalizeEmail } from '../../micrxn/util.js';

// Scope used for codes that verify the e-mail of a signed-in account.
export const ACCOUNT_SCOPE = 'account-email';

async function mailCode(recipient, code, doc) {
  const brand = resolveBrandContext({});
  const AppName = brand.productName;
  const mailsender = smtpenable ? process.env.SMTP_USER_EMAIL : process.env.MAILGUN_SENDER;
  if (isSpanish()) {
    const mail = codeMail({ brand, doc, code, ttlSeconds: config.otpTtlSeconds() });
    await Parse.Cloud.sendEmail({ sender: brand.senderName + ' <' + mailsender + '>', recipient, ...mail });
    return;
  }
  await Parse.Cloud.sendEmail({
    sender: brand.senderName + ' <' + mailsender + '>',
    recipient: recipient,
    subject: `Your ${AppName} OTP`,
    text: 'otp email',
    html:
      `<html><head><meta http-equiv='Content-Type' content='text/html;charset=UTF-8' /></head><body><div style='background-color:#f5f5f5;padding:20px'><div style='background-color:white;'>${renderEmailHeading(brand, 'OTP Verification')}<div style='padding:20px;'><p style='font-family:system-ui;font-size:14px;'>Your OTP for ${escapeHtml(AppName)} verification is:</p><p style='text-decoration:none;font-weight:bolder;color:blue;font-size:45px;margin:20px;'>` +
      code +
      `</p></div></div>${renderSourceFooter()}</div></body></html>`,
  });
}

// Fork change: a code is issued only
//  (a) to a signer of the given document, identified by the signing-link
//      token (or, when legacy links are enabled, by e-mail + document id), or
//  (b) to the signed-in account itself, to verify its own e-mail.
// The code is a 6-digit CSPRNG value that is never logged. The answer is the
// same whether or not a code was sent.
async function sendMailOTPv1(request) {
  const SENT = 'Otp send';
  try {
    const email = normalizeEmail(request.params.email);
    if (!email) return 'Please Enter valid email';
    let scope = '';
    let ownerExtId;
    let mailedDoc;
    if (request.params.token || request.params.docId) {
      let docId = typeof request.params.docId === 'string' ? request.params.docId : '';
      if (request.params.token) {
        const link = await resolveSignLink(request.params.token);
        if (!link || link.email !== email || (docId && docId !== link.docId)) return SENT;
        docId = link.docId;
      } else if (!config.allowLegacySignLinks()) {
        return SENT;
      }
      const query = new Parse.Query('contracts_Document');
      query.include('Signers,ExtUserPtr');
      query.equalTo('objectId', docId);
      query.notEqualTo('IsArchive', true);
      const doc = (await query.first({ useMasterKey: true }))?.toJSON();
      const isSigner = doc?.Signers?.some(s => normalizeEmail(s?.Email) === email);
      if (!doc || !isSigner || doc.IsDeclined === true || isExpired(doc)) return SENT;
      scope = docId;
      mailedDoc = doc;
      ownerExtId = doc?.ExtUserPtr?.objectId;
    } else if (request.user && normalizeEmail(request.user.get('email')) === email) {
      scope = ACCOUNT_SCOPE;
    } else {
      return SENT;
    }
    const issued = await issueOtp(email, scope);
    if (!issued.code) return SENT;
    try {
      await mailCode(email, issued.code, mailedDoc);
      if (ownerExtId) updateMailCount(ownerExtId);
    } catch (err) {
      console.log('error in send OTP mail', err?.message);
    }
    return SENT;
  } catch (err) {
    console.log('err in sendMailOTPv1', err?.message);
    return SENT;
  }
}
export default sendMailOTPv1;
