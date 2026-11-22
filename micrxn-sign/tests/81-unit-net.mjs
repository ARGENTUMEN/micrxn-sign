// SPDX-License-Identifier: AGPL-3.0-only
// Runs inside the server container: the address used for rate limiting and
// audit, for a direct client, a forging client and a trusted proxy chain.
const { clientAddress } = await import('/usr/src/app/micrxn/net.js');
const req = (peer, xff) => ({ socket: { remoteAddress: peer }, headers: xff ? { 'x-forwarded-for': xff } : {} });
const cases = [
  ['no trusted proxy: the peer, header ignored', clientAddress(req('198.51.100.7', '203.0.113.9'), []), '198.51.100.7'],
  ['no trusted proxy: IPv4-mapped peer is normalised', clientAddress(req('::ffff:198.51.100.7'), []), '198.51.100.7'],
  ['trusted proxy by CIDR: the address it reports', clientAddress(req('10.0.0.5', '203.0.113.9'), ['10.0.0.0/8']), '203.0.113.9'],
  ['trusted proxy appending to a forged header: rightmost untrusted wins', clientAddress(req('10.0.0.5', '1.2.3.4, 203.0.113.9'), ['10.0.0.0/8']), '203.0.113.9'],
  ['two trusted hops', clientAddress(req('10.0.0.5', '1.2.3.4, 203.0.113.9, 10.0.0.9'), ['10.0.0.0/8']), '203.0.113.9'],
  ['peer not trusted although it sends the header', clientAddress(req('198.51.100.7', '10.0.0.9'), ['10.0.0.0/8']), '198.51.100.7'],
  ['trusted proxy without the header: the proxy itself', clientAddress(req('10.0.0.5'), ['10.0.0.5']), '10.0.0.5'],
  ['trusted proxy, garbage in the header: the proxy itself', clientAddress(req('10.0.0.5', 'not-an-address'), ['10.0.0.5']), '10.0.0.5'],
];
let failed = 0;
for (const [name, got, want] of cases) { const ok = got === want; if (!ok) failed++; console.log(`   ${ok ? 'PASS' : 'FAIL'} NET ${name} :: ${got}`); }
process.exit(failed ? 1 : 0);
