// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: the PUBLIC listener.
//
// Parse Server exposes a large generic REST API. Only the handful of routes
// a signer's browser needs are reachable here (see publicRoutes.json);
// everything else answers 404. A request can never carry master-key
// credentials through this listener, whatever MICRXN_MASTER_KEY_IPS says.
// The full API stays on the INTERNAL listener, which must not be published.
import express from 'express';
import fs from 'node:fs';
import { config } from './config.js';
import { clientAddress } from './net.js';

const routes = JSON.parse(fs.readFileSync(new URL('./publicRoutes.json', import.meta.url), 'utf8'));
// `authorization` is refused outright: Parse Server also accepts the master
// key as HTTP Basic credentials, and no signer route needs that header.
const FORBIDDEN_HEADERS = ['authorization', 'x-parse-master-key', 'x-parse-maintenance-key', 'x-micrxn-internal', 'x-micrxn-bootstrap', 'x-http-method-override'];
const FORBIDDEN_BODY_KEYS = ['_MasterKey', '_MaintenanceKey', '_masterKey', 'bootstrapSecret'];
// exactly <application id>/<file name>, nothing deeper
const SAFE_SEGMENT = /^[A-Za-z0-9._@~-]+\/[A-Za-z0-9._@~-]+$/;

const notFound = res => res.status(404).json({ error: 'not found' });
const tooLarge = res => res.status(413).json({ error: 'request body too large' });
// Unauthenticated callers reach these routes, so bodies are capped before
// anything is buffered or parsed. Only signPdf carries a payload of any size
// (the signature image, at most 512 KB before base64).
const DEFAULT_MAX_BODY_BYTES = 16 * 1024;
// An oversized body is never buffered or parsed. A little of it is read and
// thrown away so that an ordinary client can read the 413; a sender that
// keeps going is cut off.
const DISCARD_AT_MOST = 4 * 1024 * 1024;
function refuseLarge(req, res) {
  let seen = 0;
  req.on('data', chunk => {
    seen += chunk.length;
    if (seen > DISCARD_AT_MOST) req.destroy();
  });
  req.on('end', () => tooLarge(res));
  req.resume();
}
const parsers = new Map();
function parserFor(limit) {
  if (!parsers.has(limit)) parsers.set(limit, express.json({ type: () => true, limit }));
  return parsers.get(limit);
}

// Per-address budget for the routes an attacker would hammer: link-token
// resolution and one-time-code request/verification. This is in addition to
// the per-code attempt lockout. Fixed window, in memory (single process).
const hits = new Map();
function overBudget(req) {
  const address = clientAddress(req);
  const now = Date.now();
  const windowMs = config.publicRateWindowSeconds() * 1000;
  let entry = hits.get(address);
  if (!entry || now - entry.start >= windowMs) {
    entry = { start: now, count: 0 };
    hits.set(address, entry);
  }
  entry.count += 1;
  if (hits.size > 50000) {
    for (const [key, value] of hits) if (now - value.start >= windowMs) hits.delete(key);
  }
  return entry.count > config.publicRateLimit();
}

export function createPublicApp(innerApp, mountPath) {
  const mount = mountPath.replace(/\/+$/, '');
  const exact = new Map(routes.exact.map(r => [`${r.method} ${mount}${r.path}`, r]));
  const prefixes = routes.prefix.map(r => ({ ...r, full: `${mount}${r.path}` }));
  const knownPaths = new Set(routes.exact.map(r => `${mount}${r.path}`));

  const match = (method, path) => {
    const hit = exact.get(`${method} ${path}`);
    if (hit) return hit;
    return prefixes.find(p => p.method === method && path.startsWith(p.full) && SAFE_SEGMENT.test(path.slice(p.full.length))) || null;
  };

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const raw = req.originalUrl.split('?')[0];
    // no dot segments, doubled slashes, encoded separators or backslashes
    if (raw !== req.path || /\/\.{1,2}(\/|$)|\/\/|%2f|%5c|%2e|\\/i.test(raw)) return notFound(res);
    for (const header of FORBIDDEN_HEADERS) {
      if (req.headers[header] !== undefined) return notFound(res);
    }
    if (req.method === 'OPTIONS') {
      const preflightOk = knownPaths.has(req.path) || prefixes.some(p => req.path.startsWith(p.full));
      return preflightOk ? next() : notFound(res);
    }
    const route = match(req.method, req.path);
    if (!route) return notFound(res);
    if (route.rateLimited && overBudget(req)) {
      res.set('Retry-After', String(config.publicRateWindowSeconds()));
      return res.status(429).json({ error: 'too many requests' });
    }
    const cap = route.maxBodyBytes || DEFAULT_MAX_BODY_BYTES;
    const declared = Number.parseInt(req.headers['content-length'] || '0', 10);
    if (Number.isFinite(declared) && declared > cap) return refuseLarge(req, res);
    req.micrxnPublicRoute = route;
    return next();
  });
  // The browser SDK posts JSON as text/plain, so the body is parsed whatever
  // its content type; it is inspected before Parse Server ever sees it.
  app.use((req, res, next) =>
    parserFor(req.micrxnPublicRoute?.maxBodyBytes || DEFAULT_MAX_BODY_BYTES)(req, res, next)
  );
  app.use((err, req, res, next) => {
    if (!err) return next();
    return err.type === 'entity.too.large' ? tooLarge(res) : res.status(400).json({ error: 'invalid body' });
  });
  app.use((req, res, next) => {
    const route = req.micrxnPublicRoute;
    const body = req.body;
    if (route && body && typeof body === 'object') {
      if (Array.isArray(body) || FORBIDDEN_BODY_KEYS.some(key => Object.hasOwn(body, key))) return notFound(res);
      if (Object.hasOwn(body, '_method') && body._method !== route.bodyMethod) return notFound(res);
      if (route.bodyMethod && body._method !== route.bodyMethod) return notFound(res);
    }
    return next();
  });
  app.use((req, res) => innerApp(req, res));
  return app;
}

export const publicRoutes = routes;
