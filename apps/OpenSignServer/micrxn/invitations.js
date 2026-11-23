// SPDX-License-Identifier: AGPL-3.0-only
// MICRXN Sign fork: invitation e-mails.
import { sendSigningInvitation } from './invite.js';
import { signLinksForDocument } from './links.js';

export async function enqueueInvitation({ docId, contactId }) {
  const link = (await signLinksForDocument(docId)).find(l => l.contactId === contactId);
  if (link) sendSigningInvitation({ docId, contactId, url: link.url }).catch(() => {});
}
export async function invitationsForDocument() {
  return new Map();
}
