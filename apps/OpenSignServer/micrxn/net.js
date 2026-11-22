// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: which address a request really comes from.
//
// By default the answer is the TCP peer and X-Forwarded-For is ignored: the
// header is whatever the client wrote unless a proxy we trust overwrote it.
// MICRXN_TRUSTED_PROXIES lists the addresses or IPv4 CIDR ranges of the
// reverse proxies in front of the server. Only when the peer is one of them
// is X-Forwarded-For read, from the right, skipping trusted hops: the first
// address that is not a trusted proxy is the client.
import { isIP } from 'node:net';
import { config } from './config.js';

const norm = value => String(value || '').trim().replace(/^::ffff:/i, '');
const toInt = ip => ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;

function inCidr(address, cidr) {
  const [range, bitsText] = cidr.split('/');
  const bits = Number(bitsText);
  if (isIP(address) !== 4 || isIP(range) !== 4 || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (toInt(address) & mask) === (toInt(range) & mask);
}

export function isTrustedProxy(address, list = config.trustedProxies()) {
  const a = norm(address);
  return Boolean(a) && list.some(entry => (entry.includes('/') ? inCidr(a, entry) : norm(entry) === a));
}

export function clientAddress(req, list = config.trustedProxies()) {
  const peer = norm(req?.socket?.remoteAddress);
  if (!isTrustedProxy(peer, list)) return peer || 'unknown';
  const chain = String(req.headers?.['x-forwarded-for'] || '').split(',').map(norm).filter(Boolean);
  for (let i = chain.length - 1; i >= 0; i--) {
    if (!isTrustedProxy(chain[i], list)) return isIP(chain[i]) ? chain[i] : peer;
  }
  return peer;
}
