import formData from 'form-data';
import Mailgun from 'mailgun.js';
import { smtpenable, smtpsecure, normalizeMailSubject, updateMailCount } from '../../Utils.js';
import { renderComplaintFooter, resolveBrandContext } from '../../utils/brandContext.js';
import { createTransport } from 'nodemailer';
import { requireAccount } from '../../micrxn/actors.js';
import { normalizeEmail, pointer } from '../../micrxn/util.js';
async function sendMailProvider(req) {
  const brand = resolveBrandContext({});
  const extUserId = req.params?.extUserId || '';
  const senderEmail = '';
  const reportMsg = renderComplaintFooter(brand, extUserId, senderEmail, req.params?.html);

  const mailgunApiKey = process.env.MAILGUN_API_KEY;
  let transporterSMTP;
  try {
    let mailgunClient;
    let mailgunDomain;
    if (smtpenable) {
      let transporterConfig = {
        host: process.env.SMTP_HOST,
        port: process.env.SMTP_PORT || 465,
        secure: smtpsecure,
      };

      // ✅ Add auth only if BOTH username & password exist
      const smtpUser = process.env.SMTP_USERNAME;
      const smtpPass = process.env.SMTP_PASS;

      if (smtpUser && smtpPass) {
        transporterConfig.auth = {
          user: process.env.SMTP_USERNAME ? process.env.SMTP_USERNAME : process.env.SMTP_USER_EMAIL,
          pass: smtpPass,
        };
      }
      transporterSMTP = createTransport(transporterConfig);
    } else {
      if (mailgunApiKey) {
        const mailgun = new Mailgun(formData);
        mailgunClient = mailgun.client({ username: 'api', key: mailgunApiKey });
        mailgunDomain = process.env.MAILGUN_DOMAIN;
      }
    }

    const from = req.params.from || '';
    const mailsender = smtpenable ? process.env.SMTP_USER_EMAIL : process.env.MAILGUN_SENDER;
    const replyto = req.params?.replyto || '';
    const messageParams = {
      from: from + ' <' + mailsender + '>',
      to: req.params.recipient,
      subject: normalizeMailSubject(req.params.subject),
      text: req.params.text || 'mail',
      html: req.params?.html ? req.params.html + reportMsg : '',
      bcc: req.params.bcc ? req.params.bcc : undefined,
      cc: req.params.cc ? req.params.cc : undefined,
      replyTo: replyto ? replyto : undefined,
    };

    if (transporterSMTP) {
      const res = await transporterSMTP.sendMail(messageParams);
      console.log('smtp transporter res: ', res?.response);
      if (!res.err) {
        if (extUserId) {
          await updateMailCount(extUserId);
        }
        return { status: 'success' };
      }
    } else {
      if (mailgunApiKey) {
        const res = await mailgunClient.messages.create(mailgunDomain, messageParams);
        console.log('mailgun res: ', res?.status);
        if (res.status === 200) {
          if (extUserId) {
            await updateMailCount(extUserId);
          }
          return { status: 'success' };
        }
      } else {
        return { status: 'error' };
      }
    }
  } catch (err) {
    console.log(`sendmailv3 Error: ${err}`);
    if (err) {
      return { status: 'error' };
    }
  } finally {
    if (transporterSMTP) {
      transporterSMTP?.close?.();
    }
  }
}

const addressList = value =>
  (Array.isArray(value) ? value : String(value || '').split(','))
    .map(normalizeEmail)
    .filter(Boolean);

// Fork change: mail is sent only for a registered account, and only to
// people who are signers of a document that account owns (or to itself).
async function assertAllowedRecipients(req) {
  const { user, account } = await requireAccount(req);
  const recipients = [
    ...addressList(req.params.recipient),
    ...addressList(req.params.cc),
    ...addressList(req.params.bcc),
  ];
  if (addressList(req.params.recipient).length === 0 || recipients.length > 50) {
    throw new Parse.Error(Parse.Error.INVALID_QUERY, 'Invalid recipients.');
  }
  const own = normalizeEmail(account.get('Email'));
  for (const email of new Set(recipients)) {
    if (email === own) continue;
    const contacts = new Parse.Query('contracts_Contactbook');
    contacts.equalTo('Email', email);
    contacts.equalTo('CreatedBy', pointer('_User', user.id));
    const docs = new Parse.Query('contracts_Document');
    docs.equalTo('CreatedBy', pointer('_User', user.id));
    docs.matchesQuery('Signers', contacts);
    if (req.params.docId) docs.equalTo('objectId', req.params.docId);
    if (!(await docs.first({ useMasterKey: true }))) {
      throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'Recipient is not a party of one of your documents.');
    }
  }
  req.params.extUserId = account.id;
}

async function sendmailv3(req) {
  await assertAllowedRecipients(req);
  const nonCustomMail = await sendMailProvider(req);
  return nonCustomMail;
}

export default sendmailv3;
