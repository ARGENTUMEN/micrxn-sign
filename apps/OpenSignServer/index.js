import dotenv from 'dotenv';
dotenv.config({ quiet: true });
import express from 'express';
import cors from 'cors';
import { ParseServer } from 'parse-server';
import path from 'path';
const __dirname = path.resolve();
import http from 'http';
import formData from 'form-data';
import Mailgun from 'mailgun.js';
import { ApiPayloadConverter } from 'parse-server-api-mail-adapter';
import S3Adapter from '@parse/s3-files-adapter';
import FSFilesAdapter from '@parse/fs-files-adapter';
import { exec } from 'child_process';
import { createTransport } from 'nodemailer';
import { appName, cloudServerUrl, serverAppId, smtpenable, smtpsecure, useLocal } from './Utils.js';
import { resolveDeploymentBrand } from './utils/brandContext.js';
import { SSOAuth } from './auth/authadapter.js';
import runDbMigrations from './migrationdb/index.js';
import { fileGuard } from './micrxn/files.js';
import { config as micrxnConfig } from './micrxn/config.js';
import { ensureSchemas, ensureUniqueIndexes } from './micrxn/schema.js';
import { startEventWorker } from './micrxn/events.js';
import { startInvitationWorker } from './micrxn/invitations.js';
import { createServiceRouter } from './micrxn/serviceApi.js';
import { versionInfo } from './micrxn/version.js';
import { createPublicApp } from './micrxn/publicListener.js';
import { clientAddress } from './micrxn/net.js';
let fsAdapter;

if (useLocal !== 'true') {
  try {
    // const spacesEndpoint = new AWS.Endpoint(process.env.DO_ENDPOINT);
    const spacesEndpoint = process.env.DO_ENDPOINT?.includes('http')
      ? process.env.DO_ENDPOINT
      : `https://${process.env.DO_ENDPOINT}`; //"e.g https://blr1.digitaloceanspaces.com"
    const s3Options = {
      bucket: process.env.DO_SPACE,
      baseUrl: process.env.DO_BASEURL,
      fileAcl: 'none',
      region: process.env.DO_REGION,
      directAccess: true,
      preserveFileName: true,
      presignedUrl: true,
      presignedUrlExpires: 900,
      s3overrides: {
        credentials: {
          accessKeyId: process.env.DO_ACCESS_KEY_ID,
          secretAccessKey: process.env.DO_SECRET_ACCESS_KEY,
        },
        endpoint: spacesEndpoint,
        signatureVersion: 'v4',
      },
    };
    fsAdapter = new S3Adapter(s3Options);
  } catch (err) {
    console.log('Please provide AWS credintials in env file! Defaulting to local storage.');
    fsAdapter = new FSFilesAdapter({
      filesSubDirectory: 'files', // optional, defaults to ./files
    });
  }
} else {
  fsAdapter = new FSFilesAdapter({
    filesSubDirectory: 'files', // optional, defaults to ./files
  });
}

let transporterMail;
let mailgunClient;
let mailgunDomain;
let isMailAdapter = false;
if (smtpenable) {
  try {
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
    transporterMail = createTransport(transporterConfig);
    await transporterMail.verify();
    isMailAdapter = true;
  } catch (err) {
    isMailAdapter = false;
    console.log(`Please provide valid SMTP credentials: ${err}`);
  }
} else if (process.env.MAILGUN_API_KEY) {
  try {
    const mailgun = new Mailgun(formData);
    mailgunClient = mailgun.client({
      username: 'api',
      key: process.env.MAILGUN_API_KEY,
    });
    mailgunDomain = process.env.MAILGUN_DOMAIN;
    isMailAdapter = true;
  } catch (error) {
    isMailAdapter = false;
    console.log('Please provide valid Mailgun credentials');
  }
}
const mailsender = smtpenable ? process.env.SMTP_USER_EMAIL : process.env.MAILGUN_SENDER;
const deploymentSenderName = resolveDeploymentBrand().senderName;
export const config = {
  databaseURI:
    process.env.DATABASE_URI || process.env.MONGODB_URI || 'mongodb://localhost:27017/dev',
  cloud: function () {
    import('./cloud/main.js');
  },
  appId: serverAppId,
  logLevel: ['error'],
  maxLimit: 500,
  maxUploadSize: '100mb',
  masterKey: process.env.MASTER_KEY, //Add your master key here. Keep it secret!
  // Fork change: the master key is honoured only from the listed addresses
  // (MICRXN_MASTER_KEY_IPS, default loopback).
  masterKeyIps: micrxnConfig.masterKeyIps(),
  // Fork change: sessions last at most an hour (MICRXN_SESSION_LENGTH_SECONDS).
  sessionLength: micrxnConfig.sessionLengthSeconds(),
  expireInactiveSessions: true,
  serverURL: cloudServerUrl, // Don't forget to change to https if needed
  verifyUserEmails: false,
  publicServerURL: process.env.SERVER_URL || cloudServerUrl,
  // Your apps name. This will appear in the subject and body of the emails that are sent.
  appName: appName,
  allowClientClassCreation: false,
  allowExpiredAuthDataToken: false,
  enableInsecureAuthAdapters: false,
  databaseOptions: { allowPublicExplain: false },
  encodeParseObjectInCloudFunction: true,
  ...(isMailAdapter === true
    ? {
        emailAdapter: {
          module: 'parse-server-api-mail-adapter',
          options: {
            // The email address from which emails are sent.
            sender: deploymentSenderName + ' <' + mailsender + '>',
            // The email templates.
            templates: {
              // The template used by Parse Server to send an email for password
              // reset; this is a reserved template name.
              passwordResetEmail: {
                subjectPath: './files/password_reset_email_subject.txt',
                textPath: './files/password_reset_email.txt',
                htmlPath: './files/password_reset_email.html',
              },
              // The template used by Parse Server to send an email for email
              // address verification; this is a reserved template name.
              verificationEmail: {
                subjectPath: './files/verification_email_subject.txt',
                textPath: './files/verification_email.txt',
                htmlPath: './files/verification_email.html',
              },
            },
            apiCallback: async ({ payload, locale }) => {
              if (mailgunClient) {
                const mailgunPayload = ApiPayloadConverter.mailgun(payload);
                await mailgunClient.messages.create(mailgunDomain, mailgunPayload);
              } else if (transporterMail) await transporterMail.sendMail(payload);
            },
          },
        },
      }
    : {}),
  filesAdapter: fsAdapter,
  auth: { google: { clientId: process.env.GOOGLE_CLIENT_ID }, sso: SSOAuth },
  // for fix Adapter prototype don't match expected prototype
  push: { queueOptions: { disablePushWorker: true } },
};
// Client-keys like the javascript key or the .NET key are not necessary with parse-server
// If you wish you require them, you can set them as options in the initialization above:
// javascriptKey, restAPIKey, dotNetKey, clientKey

if (process.env.MICRXN_TEST_FAULTS === 'true') {
  console.error('WARNING: MICRXN_TEST_FAULTS=true - test fault hooks are ENABLED. Never set this in production.');
}
// Fork addition: a build that cannot name its source commit says so loudly,
// and refuses to start when MICRXN_REQUIRE_BUILD_COMMIT=true.
if (!versionInfo().commit) {
  console.error('WARNING: this build does not know its source commit (MICRXN_SIGN_COMMIT was not set at build time); the version endpoint reports unidentifiedBuild.');
  if ((process.env.MICRXN_REQUIRE_BUILD_COMMIT || '').toLowerCase() === 'true') {
    console.error('MICRXN_REQUIRE_BUILD_COMMIT=true: refusing to start an unidentified build.');
    process.exit(1);
  }
}
// Fork addition: refuse to start with a webhook target and a weak secret.
if (micrxnConfig.webhookUrl() && micrxnConfig.webhookSecret().length < 32) {
  console.error('MICRXN_WEBHOOK_SECRET must be at least 32 characters when MICRXN_WEBHOOK_URL is set.');
  process.exit(1);
}

export const app = express();
// Fork change: the service API is mounted first, so its bearer check runs
// before any body is parsed and it never gets the wildcard CORS headers.
app.use('/micrxn/v1', createServiceRouter());
app.use(cors());
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ limit: '100mb', extended: true }));
app.use(function (req, res, next) {
  req.headers['x-real-ip'] = getUserIP(req);
  // Fork change: links in mail are built from configuration, never from the
  // Host header of a request.
  let publicUrl = micrxnConfig.publicAppUrl() || 'https://localhost';
  req.headers['public_url'] = publicUrl;
  next();
});
// Fork change: the address recorded in audit trails comes from the TCP peer,
// or from X-Forwarded-For only when the peer is a configured trusted proxy
// (MICRXN_TRUSTED_PROXIES). See micrxn/net.js.
function getUserIP(request) {
  if (micrxnConfig.trustCfConnectingIp()) {
    const cloudflareIp = request.headers['cf-connecting-ip'];
    if (typeof cloudflareIp === 'string' && cloudflareIp.trim()) return cloudflareIp.trim();
  }
  return clientAddress(request);
}

// Fork change: stored files are served only with a short-lived token bound
// to the requested file (query `token` or header `X-File-Token`).
app.use(fileGuard);

// Serve static assets from the /public folder
app.use('/public', express.static(path.join(__dirname, '/public')));

// Serve the Parse API on the /parse URL prefix
if (!process.env.TESTING) {
  const mountPath = process.env.PARSE_MOUNT || '/app';
  // Fork addition: public statement of the exact source this server runs.
  app.get(`${mountPath}/micrxn-sign/version`, (req, res) => res.json(versionInfo()));
  try {
    const server = new ParseServer(config);
    await server.start();
    app.use(mountPath, server.app);
  } catch (err) {
    console.log(err);
    process.exit();
  }
}

// Fork addition: liveness probe (internal listener only).
app.get('/health', (req, res) => res.json({ status: 'ok' }));

// Parse Server plays nicely with the rest of your web routes
app.get('/', function (req, res) {
  res.status(200).send('opensign-server is running !!!');
});

if (!process.env.TESTING) {
  const port = process.env.PORT || 8080;
  const httpServer = http.createServer(app);
  // Set the Keep-Alive and headers timeout to 100 seconds
  httpServer.keepAliveTimeout = 100000; // in milliseconds
  httpServer.headersTimeout = 100000; // in milliseconds
  try {
    await runDbMigrations();
  } catch (error) {
    // Don't let a migration failure prevent the server from listening,
    // otherwise the platform's readiness probe never succeeds and the deploy is killed.
    console.error('Database migration failed:', error);
  }
  // Fork addition: two listeners. `port` (PORT, default 8080) is the INTERNAL
  // listener with the full API, the service API, health and version; it must
  // never be published. MICRXN_PUBLIC_PORT (default 8081) is the PUBLIC
  // listener: only the allowlisted signer routes, everything else is 404.
  const publicPort = Number.parseInt(process.env.MICRXN_PUBLIC_PORT || '8081', 10);
  const publicServer = http.createServer(createPublicApp(app, process.env.PARSE_MOUNT || '/app'));
  publicServer.keepAliveTimeout = 100000;
  publicServer.headersTimeout = 100000;
  publicServer.listen(publicPort, '0.0.0.0', function () {
    console.log('micrxn public listener running on port ' + publicPort + '.');
  });
  // Fork change: declared permissions and unique indexes are enforced before
  // either listener accepts a connection.
  try {
    await Promise.race([
      (async () => {
        await ensureSchemas();
        await ensureUniqueIndexes();
      })(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 30000)),
    ]);
    console.log('micrxn schemas enforced before listening');
  } catch (err) {
    console.error(`micrxn schema setup before listening did not finish (${err?.message}); it runs again right after start`);
  }
  httpServer.listen(port, '0.0.0.0', function () {
    console.log('opensign-server running on port ' + port + '.');
    // Fork change: the fork's own classes must be locked to the master key
    // before the server is of any use; a failure here stops the process.
    ensureSchemas()
      .then(() => ensureUniqueIndexes())
      .then(() => {
        console.log('micrxn schemas ready');
        startEventWorker();
        startInvitationWorker();
      })
      .catch(err => {
        console.error('micrxn schema setup failed:', err?.message);
        process.exit(1);
      });
    // Fork change: the master key reaches the migration tool through its
    // environment, not through the command line (visible in the process list).
    const migrate = 'npx parse-dbtool migrate';
    const migrateEnv = {
      ...process.env,
      APPLICATION_ID: serverAppId,
      SERVER_URL: cloudServerUrl,
      MASTER_KEY: process.env.MASTER_KEY,
    };
    exec(migrate, { env: migrateEnv }, (error, stdout, stderr) => {
      // Fork addition: upstream migrations may set their own permissions; the
      // declared ones are enforced again as soon as they are done.
      ensureSchemas()
        .then(() => console.log('micrxn schemas enforced after migrations'))
        .catch(err => {
          console.error('micrxn schema enforcement failed:', err?.message);
          process.exit(1);
        });
      if (error) {
        console.error(`Error: ${error.message}`);
        return;
      }

      if (stderr) {
        console.error(`Error: ${stderr}`);
        return;
      }
      console.log(`Command output: ${stdout}`);
    });
  });
}
