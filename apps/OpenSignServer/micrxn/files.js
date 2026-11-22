// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: stored-file access. A file is served only to a request
// that carries a short-lived token bound to that exact file name, or to the
// server itself.
import axios from 'axios';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { cloudServerUrl, serverAppId } from '../Utils.js';
import { config, deriveKey } from './config.js';
import { safeEqual } from './util.js';

// Known only to this process; lets the server read its own files over HTTP.
const internalSecret = randomBytes(32).toString('hex');
const INTERNAL_HEADER = 'x-micrxn-internal';
const tokenKey = () => deriveKey('file-token');

export function fileNameFromUrl(url) {
  if (!url || typeof url !== 'string') return '';
  let pathname;
  try {
    pathname = new URL(url).pathname;
  } catch (err) {
    pathname = url.split('?')[0];
  }
  if (!pathname.includes('/files/')) return '';
  const last = pathname.substring(pathname.lastIndexOf('/') + 1);
  try {
    return decodeURIComponent(last);
  } catch (err) {
    return last;
  }
}

export const bareFileUrl = url => (typeof url === 'string' ? url.split('?')[0] : url);

export function mintFileToken(fileName, ttlSeconds) {
  const ttl = Math.min(ttlSeconds || config.fileTokenTtlSeconds(), 300);
  return jwt.sign({ f: fileName }, tokenKey(), { algorithm: 'HS256', expiresIn: ttl });
}

export function verifyFileToken(token, fileName) {
  try {
    const decoded = jwt.verify(String(token || ''), tokenKey(), { algorithms: ['HS256'] });
    return Boolean(fileName) && decoded?.f === fileName;
  } catch (err) {
    return false;
  }
}

export function fileUrlWithToken(url, ttlSeconds) {
  const name = fileNameFromUrl(url);
  if (!name) return url;
  return `${bareFileUrl(url)}?token=${mintFileToken(name, ttlSeconds)}`;
}

// Express middleware in front of Parse Server's public /files route.
export function fileGuard(req, res, next) {
  const method = req.method.toUpperCase();
  if ((method !== 'GET' && method !== 'HEAD') || !req.path?.includes('/files/')) return next();
  if (safeEqual(req.headers[INTERNAL_HEADER] || '', internalSecret)) return next();
  const name = fileNameFromUrl(req.path);
  const token = req.headers['x-file-token'] || req.query?.token;
  if (name && typeof token === 'string' && verifyFileToken(token, name)) return next();
  return res.status(401).json({ message: 'unauthorized' });
}

export async function readStoredFile(url) {
  const name = fileNameFromUrl(url);
  if (!name) throw new Error('Not a stored file URL.');
  const res = await axios.get(`${cloudServerUrl}/files/${serverAppId}/${encodeURIComponent(name)}`, {
    responseType: 'arraybuffer',
    headers: { [INTERNAL_HEADER]: internalSecret },
    maxContentLength: 120 * 1024 * 1024,
  });
  return Buffer.from(res.data);
}

// Stores bytes and returns the bare (token-less) URL.
export async function storeFile(fileName, bytes, mimeType = 'application/pdf') {
  const res = await axios.post(`${cloudServerUrl}/files/${fileName}`, bytes, {
    headers: {
      'X-Parse-Application-Id': serverAppId,
      'X-Parse-Master-Key': process.env.MASTER_KEY,
      'Content-Type': mimeType,
    },
    maxBodyLength: 120 * 1024 * 1024,
  });
  if (!res?.data?.url) throw new Error('File could not be stored.');
  return bareFileUrl(res.data.url);
}
