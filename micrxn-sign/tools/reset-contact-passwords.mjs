// SPDX-License-Identifier: AGPL-3.0-only
// One-off migration for databases that existed before this fork.
//
// Upstream created every signer contact with its e-mail address as password.
// This script gives every user that is NOT a registered account (no
// contracts_Users row) a random password nobody knows and ends its sessions.
// Run it once inside the server container, where the master key is honoured:
//
//   docker exec -i <server> node --input-type=module - < micrxn-sign/tools/reset-contact-passwords.mjs
//
// It is idempotent. Nothing is printed except counts.
import { randomBytes } from 'node:crypto';
const base = `http://localhost:${process.env.PORT || 8080}${process.env.PARSE_MOUNT || '/app'}`;
const H = { 'X-Parse-Application-Id': process.env.APP_ID || 'opensign', 'X-Parse-Master-Key': process.env.MASTER_KEY, 'Content-Type': 'application/json' };
const api = async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${method} ${path.split('?')[0]} -> ${r.status}`);
  return r.json();
};
let reset = 0, accounts = 0, sessions = 0, skip = 0;
for (;;) {
  const page = await api('GET', `/users?limit=200&skip=${skip}&keys=objectId&order=createdAt`);
  if (page.results.length === 0) break;
  skip += page.results.length;
  for (const user of page.results) {
    const where = encodeURIComponent(JSON.stringify({ UserId: { __type: 'Pointer', className: '_User', objectId: user.objectId } }));
    const account = await api('GET', `/classes/contracts_Users?limit=1&keys=objectId&where=${where}`);
    if (account.results.length > 0) { accounts += 1; continue; }
    await api('PUT', `/users/${user.objectId}`, { password: randomBytes(48).toString('base64url') });
    const sw = encodeURIComponent(JSON.stringify({ user: { __type: 'Pointer', className: '_User', objectId: user.objectId } }));
    const open = await api('GET', `/sessions?limit=1000&keys=objectId&where=${sw}`);
    for (const s of open.results) { await api('DELETE', `/sessions/${s.objectId}`); sessions += 1; }
    reset += 1;
  }
}
console.log(JSON.stringify({ contactPasswordsReset: reset, accountsLeftAlone: accounts, sessionsEnded: sessions }));
