// SPDX-License-Identifier: AGPL-3.0-only
// Part of 70-restart.sh: creates a document while the webhook receiver is down.
'use strict';
const L = require('./lib.js');
(async () => {
  const d = await L.createDoc('R durable webhook');
  L.save({ durableDoc: d.id, durableAt: new Date().toISOString() });
  console.log(`created ${d.id} with the receiver down at ${new Date().toISOString()}`);
})().catch(e => { console.error(e); process.exit(2); });
