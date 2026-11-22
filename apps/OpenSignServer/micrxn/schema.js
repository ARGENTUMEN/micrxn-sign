// MICRXN Sign fork: classes owned by the fork. Every one of them is readable
// and writable with the master key only (empty class-level permissions).
const LOCKED = { find: {}, get: {}, count: {}, create: {}, update: {}, delete: {}, addField: {} };

const CLASSES = {
  micrxn_Otp: { Key: 'String', CodeHash: 'String', ExpiresAt: 'Date', Attempts: 'Number', LockedUntil: 'Date', WindowStart: 'Date', IssuedInWindow: 'Number' },
  micrxn_SignLink: { TokenHash: 'String', DocId: 'String', ContactId: 'String', Email: 'String', Nonce: 'String', ExpiresAt: 'Date' },
  micrxn_SignerInput: { DocId: 'String', ContactId: 'String', SignaturePng: 'String', SignatureSha256: 'String', Ip: 'String', UserAgent: 'String', RecordedAt: 'String' },
  micrxn_Idempotency: { KeyHash: 'String', BodySha256: 'String', DocId: 'String', State: 'String' },
  micrxn_Event: { EventId: 'String', DocId: 'String', Type: 'String', EventAt: 'String', RawBody: 'String', Attempts: 'Number', NextAttemptAt: 'Date', DeliveredAt: 'Date', LastStatus: 'String' },
};

const adders = { String: 'addString', Date: 'addDate', Number: 'addNumber' };

export async function ensureSchemas() {
  for (const [name, fields] of Object.entries(CLASSES)) {
    const schema = new Parse.Schema(name);
    let exists = true;
    try {
      await schema.get();
    } catch (err) {
      exists = false;
    }
    if (!exists) {
      for (const [field, type] of Object.entries(fields)) schema[adders[type]](field);
      schema.setCLP(LOCKED);
      await schema.save();
    } else {
      schema.setCLP(LOCKED);
      await schema.update();
    }
  }
  // The legacy one-time-code class is no longer used; lock it if it exists.
  try {
    const legacy = new Parse.Schema('defaultdata_Otp');
    await legacy.get();
    legacy.setCLP(LOCKED);
    await legacy.update();
  } catch (err) {
    // class does not exist: nothing to lock
  }
}
