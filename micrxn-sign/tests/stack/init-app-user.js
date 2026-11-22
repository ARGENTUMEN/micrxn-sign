// SPDX-License-Identifier: AGPL-3.0-only
// Fork addition: creates the application's database user on first start.
// It can read and write its own database and nothing else. The password
// comes from the environment (MONGO_APP_PASSWORD); it is not stored here.
const appDb = process.env.MONGO_APP_DATABASE || process.env.MONGO_INITDB_DATABASE || 'OpenSignDB';
const password = process.env.MONGO_APP_PASSWORD;
if (!password) throw new Error('MONGO_APP_PASSWORD is required');
db.getSiblingDB(appDb).createUser({
  user: process.env.MONGO_APP_USER || 'micrxn_sign_app',
  pwd: password,
  roles: [{ role: 'readWrite', db: appDb }],
});
