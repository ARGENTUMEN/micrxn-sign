// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: class-level permissions are declared here, in code, and
// enforced at every start.
//
// Policy on drift: RESET to the declared value and log it. The alternative
// (refuse to start) would turn any stray change into an outage that needs
// manual database surgery; resetting gives a deterministic, safe end state
// on the very next start and the log line keeps the incident visible. If the
// reset itself fails, the process exits.
import { MongoClient } from 'mongodb';

const LOCKED = { find: {}, get: {}, count: {}, create: {}, update: {}, delete: {}, addField: {} };

// Classes owned by the fork: master key only.
const FORK_CLASSES = {
  micrxn_Otp: { Key: 'String', CodeHash: 'String', ExpiresAt: 'Date', Attempts: 'Number', LockedUntil: 'Date', WindowStart: 'Date', IssuedInWindow: 'Number' },
  micrxn_SignLink: { TokenHash: 'String', DocId: 'String', ContactId: 'String', Email: 'String', Nonce: 'String', ExpiresAt: 'Date' },
  micrxn_SignerInput: { DocId: 'String', ContactId: 'String', SignaturePng: 'String', SignatureSha256: 'String', Ip: 'String', UserAgent: 'String', RecordedAt: 'String' },
  micrxn_Idempotency: { KeyHash: 'String', BodySha256: 'String', DocId: 'String', State: 'String' },
  micrxn_Invitation: { DocId: 'String', ContactId: 'String', Status: 'String', Attempts: 'Number', Round: 'Number', NextAttemptAt: 'Date', LastAttemptAt: 'String', EnqueuedAt: 'String' },
  micrxn_Event: { EventId: 'String', DocId: 'String', Type: 'String', EventAt: 'String', RawBody: 'String', Attempts: 'Number', NextAttemptAt: 'Date', DeliveredAt: 'Date', GaveUpAt: 'Date', LastStatus: 'String' },
};

// Upstream classes the signing service relies on. Object ACLs decide who may
// read or write a given row; these class-level permissions close everything
// that must never be done by a client session at all: nobody but the server
// adds fields, and only authenticated sessions reach the classes.
const AUTHENTICATED = { requiresAuthentication: true };
const SESSION_CRUD = { find: AUTHENTICATED, get: AUTHENTICATED, count: AUTHENTICATED, create: AUTHENTICATED, update: AUTHENTICATED, delete: AUTHENTICATED, addField: {} };
const UPSTREAM_CLASSES = {
  contracts_Document: SESSION_CRUD,
  contracts_Contactbook: SESSION_CRUD,
  contracts_Users: { find: AUTHENTICATED, get: AUTHENTICATED, count: AUTHENTICATED, create: {}, update: AUTHENTICATED, delete: {}, addField: {} },
  partners_Tenant: { find: AUTHENTICATED, get: AUTHENTICATED, count: AUTHENTICATED, create: {}, update: AUTHENTICATED, delete: {}, addField: {} },
  contracts_Template: SESSION_CRUD,
  contracts_Signature: SESSION_CRUD,
  contracts_Organizations: { find: AUTHENTICATED, get: AUTHENTICATED, count: AUTHENTICATED, create: {}, update: AUTHENTICATED, delete: {}, addField: {} },
  contracts_Teams: { find: AUTHENTICATED, get: AUTHENTICATED, count: AUTHENTICATED, create: AUTHENTICATED, update: AUTHENTICATED, delete: {}, addField: {} },
  // No self-service sign-up over REST: users are created by server code only.
  _User: { find: AUTHENTICATED, get: AUTHENTICATED, count: AUTHENTICATED, create: {}, update: AUTHENTICATED, delete: {}, addField: {} },
  _Role: { find: AUTHENTICATED, get: AUTHENTICATED, count: AUTHENTICATED, create: {}, update: {}, delete: {}, addField: {} },
  defaultdata_Otp: LOCKED,
};
// Classes Parse Server manages itself and that are left as they are.
const PARSE_MANAGED = ['_Session', '_Installation', '_Product', '_PushStatus', '_JobStatus', '_JobSchedule', '_Hooks', '_GlobalConfig', '_Audience', '_Idempotency', '_GraphQLConfig', '_Join'];

const adders = { String: 'addString', Date: 'addDate', Number: 'addNumber' };
const OPERATIONS = ['find', 'get', 'count', 'create', 'update', 'delete', 'addField'];
const canonical = clp => JSON.stringify(OPERATIONS.map(op => [op, Object.entries(clp?.[op] || {}).sort()]));

async function enforce(name, declared, fields) {
  const schema = new Parse.Schema(name);
  let current = null;
  try {
    current = await schema.get();
  } catch (err) {
    current = null;
  }
  if (!current) {
    if (!fields) return 'absent';
    for (const [field, type] of Object.entries(fields)) schema[adders[type]](field);
    schema.setCLP(declared);
    await schema.save();
    return 'created';
  }
  if (canonical(current.classLevelPermissions) === canonical(declared)) return 'ok';
  schema.setCLP(declared);
  await schema.update();
  return 'reset';
}

export async function ensureSchemas() {
  const report = {};
  for (const [name, fields] of Object.entries(FORK_CLASSES)) report[name] = await enforce(name, LOCKED, fields);
  for (const [name, declared] of Object.entries(UPSTREAM_CLASSES)) report[name] = await enforce(name, declared, null);
  // Default deny: a class nobody declared here is closed to client sessions.
  const all = await Parse.Schema.all();
  for (const schema of all) {
    const name = schema.className;
    if (report[name] || PARSE_MANAGED.some(prefix => name === prefix || name.startsWith('_Join'))) continue;
    const outcome = await enforce(name, LOCKED, null);
    if (outcome === 'reset') console.error(`micrxn schema: undeclared class ${name} was closed to clients`);
    report[name] = outcome === 'reset' ? 'locked' : outcome;
  }
  for (const [name, outcome] of Object.entries(report)) {
    if (outcome === 'reset') {
      console.error(`micrxn schema drift: class-level permissions of ${name} differed from the declared ones and were reset`);
    }
  }
  return report;
}

// Uniqueness that must hold even with several server processes is enforced
// by MongoDB itself, not only by in-process locks.
const UNIQUE = { micrxn_Idempotency: 'KeyHash', micrxn_Event: 'EventId', micrxn_SignLink: 'TokenHash', micrxn_Otp: 'Key' };
export async function ensureUniqueIndexes() {
  const uri = process.env.DATABASE_URI || process.env.MONGODB_URI;
  const client = new MongoClient(uri);
  try {
    await client.connect();
    const db = client.db();
    for (const [collection, field] of Object.entries(UNIQUE)) {
      await db.collection(collection).createIndex({ [field]: 1 }, { unique: true, name: `micrxn_unique_${field}` });
    }
  } finally {
    await client.close();
  }
}
