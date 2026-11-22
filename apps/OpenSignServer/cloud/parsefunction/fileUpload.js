import { requireAccount } from '../../micrxn/actors.js';
import { fileNameFromUrl, fileUrlWithToken } from '../../micrxn/files.js';

// Fork change: only a registered account can obtain a short-lived link, and
// only for a stored file of this server.
export default async function fileUpload(request) {
  await requireAccount(request);
  const url = request.params.url;
  if (!fileNameFromUrl(url)) {
    throw new Parse.Error(Parse.Error.INVALID_QUERY, 'Not a stored file URL.');
  }
  return { url: fileUrlWithToken(url) };
}
