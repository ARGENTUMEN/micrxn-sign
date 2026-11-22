import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl as presign } from '@aws-sdk/s3-request-presigner';
import { useLocal } from '../../Utils.js';
import dotenv from 'dotenv';
import {
  assertSessionForDocument,
  findSignerForUser,
  isOwner,
  requireAccount,
  requireUser,
} from '../../micrxn/actors.js';
import { fileNameFromUrl, fileUrlWithToken } from '../../micrxn/files.js';
dotenv.config({ quiet: true });

function extractKeyFromUrl(url) {
  // Create a new URL object
  const parsedUrl = new URL(url);
  // Get the pathname of the URL
  const pathname = parsedUrl.pathname; // e.g. /mybucket/path/to/file.pdf (depends on baseUrl style)
  // Extract the filename from the pathname
  const filename = pathname.substring(pathname.lastIndexOf('/') + 1);
  return filename;
}

function makeEndpoint(endpoint) {
  if (!endpoint) return '';

  if (endpoint.startsWith('http://') || endpoint.startsWith('https://')) {
    return endpoint;
  }

  return `https://${endpoint}`;
}

function makeS3Client() {
  const accessKeyId = process.env.DO_ACCESS_KEY_ID;

  const secretAccessKey = process.env.DO_SECRET_ACCESS_KEY;

  const region = process.env.DO_REGION;

  const endpoint = makeEndpoint(process.env.DO_ENDPOINT);

  return new S3Client({
    region,
    endpoint, // endpoint should be Url e.g. https://blr1.digitaloceanspaces.com)
    credentials: { accessKeyId, secretAccessKey },
  });
}

export default async function getPresignedUrl(url) {
  if (url?.includes('/files/')) {
    return presignedlocalUrl(url);
  } else {
    const client = makeS3Client();

    const bucket = process.env.DO_SPACE;

    const key = extractKeyFromUrl(url);

    const command = new GetObjectCommand({ Bucket: bucket, Key: key });
    // Expires: 160 seconds
    const expiresIn = 160;

    // presignedGETURL return presignedUrl with expires time
    const presignedGETURL = await presign(client, command, { expiresIn });
    return presignedGETURL;
  }
}

const fileKeyOf = url => fileNameFromUrl(url) || (typeof url === 'string' && url ? extractKeyFromUrl(url) : '');

async function signStoredUrl(url) {
  if (fileNameFromUrl(url)) return fileUrlWithToken(url);
  if (useLocal !== 'true') return getPresignedUrl(url);
  return url;
}

// Fork change: a link is issued only to an authenticated party.
// - With docId: the caller must be the owner or a signer of that document
//   and the URL must be one of that document's own files.
// - With templateId: the caller must be the owner of the template.
// - Without either: registered accounts only (never a signer contact).
export async function getSignedUrl(request) {
  try {
    const user = await requireUser(request);
    const docId = request.params.docId || '';
    const templateId = request.params.templateId || '';
    const url = request.params.url;
    if (typeof url !== 'string' || !url) {
      throw new Parse.Error(Parse.Error.INVALID_QUERY, 'url is required.');
    }
    if (docId || templateId) {
      const query = new Parse.Query(docId ? 'contracts_Document' : 'contracts_Template');
      query.equalTo('objectId', docId ? docId : templateId);
      query.include('Signers');
      query.notEqualTo('IsArchive', true);
      const res = await query.first({ useMasterKey: true });
      if (!res) throw new Parse.Error(Parse.Error.OBJECT_NOT_FOUND, 'Document not found.');
      const json = res.toJSON();
      const isParty = isOwner(json, user.id) || Boolean(docId && findSignerForUser(json, user.id));
      const requested = fileKeyOf(url);
      const ownFiles = [json.URL, json.SignedUrl, json.CertificateUrl].map(fileKeyOf).filter(Boolean);
      if (!isParty || !requested || !ownFiles.includes(requested)) {
        throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'You do not have access to this file.');
      }
      if (docId && !isOwner(json, user.id)) await assertSessionForDocument(request, user, docId);
      return await signStoredUrl(url);
    }
    await requireAccount(request);
    return await signStoredUrl(url);
  } catch (err) {
    console.log('error in getsignedurl', err?.code, err?.message);
    const code = err.code || 400;
    const msg = err.message;
    const error = new Parse.Error(code, msg);
    throw error;
  }
}

// Fork change: file links carry a short-lived token bound to the file name,
// signed with a key derived for that purpose (see micrxn/files.js).
export function getSignedLocalUrl(fileUrl, expirationTimeInSeconds) {
  return fileUrlWithToken(fileUrl, expirationTimeInSeconds);
}

export function presignedlocalUrl(signedUrl, expirationTimeInSeconds) {
  if (signedUrl?.includes('/files/')) {
    return fileUrlWithToken(signedUrl, expirationTimeInSeconds);
  }
  return signedUrl;
}
