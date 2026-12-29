# MICRXN Sign

This repository is a **modified version of OpenSign**
(https://github.com/OpenSignLabs/OpenSign).

- Base: upstream tag `v3.2.0`, commit `f430730903ce988d98fec1f407321cbefa2ed9e8`.
- Modified by: MICRXN Sign. Modifications dated 22 November 2026.
- Based on OpenSign (AGPL-3.0). Licence: GNU Affero General Public License
  v3.0, unchanged (see `LICENSE`). Upstream copyright and licence notices are
  kept as they were. "OpenSign" is the name of the upstream project; this
  modified version is presented under its own product name.
- Complete corresponding source: this repository,
  https://github.com/ARGENTUMEN/micrxn-sign. Every page of the web client,
  including the pages a signer sees, shows a "Source code" link to it
  The images record the commit they were built from (build argument
  `MICRXN_SIGN_COMMIT`, OCI label `org.opencontainers.image.revision`), the
  server publishes it at `GET <parse mount>/micrxn-sign/version` without
  authentication, and the link and the footer of every e-mail point at that
  exact commit.

The purpose of the modifications is to run the signing engine as an
independent service that a separate backend drives over HTTP.

## Summary of modifications

Server (`apps/OpenSignServer`):

1. **Signer bound to the session.** `signPdf`, `triggerevent`, `declinedoc`
   and `getDocument` derive the acting party from the authenticated session.
   Request fields such as `userId` or `contactId` are not trusted. There is no
   unauthenticated path, whatever `IsEnableOTP` says. Signing order is
   enforced; declined, completed and expired documents are refused; a signer
   signs once; signing is serialised per document.
2. **Document integrity.** The first save of a document with a stored file
   makes the server hash those bytes into `OriginalSha256`; the file and the
   hash are immutable afterwards. The signed document is composed by the
   server from that original plus the recorded signer inputs (a PNG signature
   per signer, drawn into the signature fields declared at creation). The PDF
   a browser sends to `signPdf` is ignored. The completion certificate prints
   the original hash next to the final document hash.
3. **Write protection.** Signers have read-only access to a document. Status,
   audit trail, hashes and certificate fields are written by the server only.
4. **One-time codes.** Six digits from the system CSPRNG, stored as a keyed
   hash, single use, expiry of at most ten minutes, attempt limit with
   lockout, issue rate limit, never logged. A code is bound to a signer and a
   document and is issued only through that signer's signing link.
5. **Signing links.** `/login/msl_<token>`: an unguessable token; only its
   hash is stored.
6. **Closed functions.** `addadmin` needs a bootstrap secret and stops after
   the first administrator; `usersignup` is closed by default; neither signs
   anyone in as an existing user. `sendmailv3`, `getsignedurl`, `fileupload`,
   `getcontact`, `gettenant`, `getUserId`, `updatecontacttour`, `recreatedoc`,
   `generatecertificate` and `linkcontacttodoc` check session and ownership.
   `newsletter` no longer calls a third-party host.
7. **Contacts.** Contact users get a random password nobody knows; `loginuser`
   signs in registered accounts only.
8. **Files.** A stored file is served only with a short-lived token bound to
   that file, signed with a key derived for that purpose.
9. **Master key.** Honoured only from `MICRXN_MASTER_KEY_IPS` (default
   loopback); no longer passed on a command line.
10. **Service API** under `/micrxn/v1` (bearer token): idempotent create,
    status snapshot, download of the signed PDF and of the certificate with
    their SHA-256, revoke, per-signer signing links.
11. **Webhooks** on state changes, signed with HMAC-SHA256, retried with
    backoff, with a stable `eventId`.
18. **Two listeners.** The INTERNAL listener (`PORT`, default 8080) carries
    the full Parse API, the service API, `/health` and the version endpoint and
    must never be published. The PUBLIC listener (`MICRXN_PUBLIC_PORT`,
    default 8081) serves only the routes listed in
    `apps/OpenSignServer/micrxn/publicRoutes.json` (what a signer's browser
    needs); everything else is 404 and master-key credentials are refused
    there. The shipped `Caddyfile` proxies `/api/*` to the public listener and
    `docker-compose.yml` publishes no server, database or client port.
19. **Database and permissions.** The shipped compose file runs MongoDB with
    authentication, no published port and an application user limited to its
    own database. Class-level permissions of the classes the service uses
    are declared in `micrxn/schema.js`, compared with the database at every
    start and reset to the declared values if they differ (logged).
20. **Completion is final.** The signed file, its hash, the audit trail and
    the certificate of a completed document cannot change, not even with the
    master key; downloads return the stored bytes.
12. **Removed:** `apps/OpenSignServer/cloud/customRoute` (excluded from the
    AGPL by the root `LICENSE` and without a licence of its own), its mount,
    the `senddeleterequest` function and the LibreOffice layer of the server
    image. DOCX conversion, encrypted-PDF upload and the self-service
    account-deletion pages are therefore not available.
13. **Removed:** the upstream GitHub workflow that published container images.

Client (`apps/OpenSign`):

14. The pdf.js worker, the PDF font (Liberation Sans, SIL OFL, from
    `pdfjs-dist`) and Bootstrap 4.0.0 CSS (MIT) are served by the application
    itself. Requests to unpkg.com, cdn.opensignlabs.com, cdn.jsdelivr.net,
    ipapi.co and lottie.host, and the default analytics tag ids, are gone.
15. "Source code" link on every page, pointing at the commit the server
    reports, with the line "Based on OpenSign (AGPL-3.0)".
17. Neutral product name (`REACT_APP_PRODUCT_NAME` / `MICRXN_PRODUCT_NAME`,
    default "MICRXN Sign") and a plain wordmark instead of the upstream name
    and logo, in the client, in e-mails and on the completion certificate.
16. Opaque signing-link tokens and six-digit codes in the guest login page.

New code lives in `apps/OpenSignServer/micrxn/`; the test suite in
`micrxn-sign/tests/`.

## Changes after the first published revision (40af768)

Security:

- Public listener: request bodies are capped before parsing (16 KB; 1 MB for
  `signPdf`), the `Authorization` header is refused (Parse Server accepts the
  master key as HTTP Basic credentials), file routes are exactly
  `<application id>/<file name>`, and `POST /logout` is allowlisted. The
  client no longer uploads the PDF it composed.
- The address used for rate limiting and for the audit trail is the TCP peer.
  `X-Forwarded-For` is read only when the peer is listed in
  `MICRXN_TRUSTED_PROXIES` (addresses or IPv4 CIDR ranges), from the right,
  skipping trusted hops. With the bundled proxy in front of the server, list
  the proxy's address there; with a second proxy in front of that one, also
  configure Caddy's `trusted_proxies`. Without this setting all signers
  behind one proxy share one rate-limit budget.
- Signer sessions: at most one hour (`MICRXN_SESSION_LENGTH_SECONDS`,
  300-3600; applies to every session), bound to the document they were
  issued for, destroyed after signing or declining and when the document is
  completed, revoked or expires.
- Signature images: PNG header checked before decoding (at most 1600x800 and
  one million pixels, 8-bit, not interlaced).
- One-time codes: asking for a new code does not reset the count of wrong
  guesses.
- `gettenant` / `getUserDetails` give a signer session nothing; a declined,
  revoked or expired document only tells a signer that it is closed.
- Service documents are saved with their access list; the signer roster
  (name, e-mail, order) is frozen on the document and reported by the
  snapshot; MongoDB unique indexes back idempotency keys, event ids, link
  tokens and code keys.
- Completion is a single write (certificate included). Missing webhook
  events are reconciled at start; a delivery that exhausts its attempts is
  logged (`micrxn webhook gave up ...`) and marked.
- Every class has declared class-level permissions or is closed to client
  sessions; REST sign-up is closed; permissions and indexes are applied
  before the listeners open.
- The server refuses to start with `MICRXN_WEBHOOK_URL` set and a
  `MICRXN_WEBHOOK_SECRET` shorter than 32 characters.
- Service API: the bearer token is checked before any body is read; bodies
  are capped (40 MB for create, 16 KB otherwise, `413 body_too_large`); no
  CORS allowance.
- Shipped `Caddyfile`: security headers (CSP, `frame-ancestors 'none'`,
  `nosniff`, `Referrer-Policy: no-referrer`, HSTS), body caps, upstreams
  overridable with `MICRXN_SERVER_UPSTREAM` / `MICRXN_CLIENT_UPSTREAM`.
- Shipped `docker-compose.yml`: builds this repository's images (tagged with
  `MICRXN_SIGN_COMMIT`), proxy and database pinned by digest, each container
  gets only its own variables (`server.env` for the server; see
  `server.env.example`).

Webhook receivers: verify the signature, reject a delivery whose `t` is more
than 5 minutes from your clock, and de-duplicate on `eventId`. The body is a
hint; read the status snapshot.

The file token is still carried in file URLs (the PDF viewer and the
download page load files by URL). It lives 120 s by default, is bound to one
file, and the proxy sends `Referrer-Policy: no-referrer`.

Databases that existed before this fork: run
`micrxn-sign/tools/reset-contact-passwords.mjs` once (upstream created signer
contacts with their e-mail as password).

Functions that stay callable without a session on the INTERNAL listener, by
design of the upstream login page: `checkadminexist`, `getlogobydomain`.
`updatetourstatus` needs a session and writes the caller's own record.

Licensing notes:

- Files added by the fork carry `SPDX-License-Identifier: AGPL-3.0-only`
  (the root `LICENSE` is version 3 of the AGPL; upstream does not state "or
  any later version" for the project).
- `apps/OpenSignServer/package.json` still declares `"license": "MIT"`. That
  is an upstream inconsistency with the root `LICENSE` and with the root
  `package.json` (`AGPL-3.0`); it is left unchanged and recorded here. The
  code is distributed under the AGPL as the root `LICENSE` says.
- The built client serves the licence texts of bundled third-party assets
  under `/vendor/`: Liberation Sans (SIL OFL 1.1), pdf.js (Apache-2.0),
  Bootstrap (MIT).
- The admin client still contains calls to endpoints removed with
  `customRoute` (`/docxtopdf` in `pages/Form.jsx`, `/decryptpdf` in
  `constant/Utils.js`, `/deleteuser` and the delete-account dialog in
  `pages/UserList.jsx`, `pages/UserProfile.jsx`,
  `primitives/DeleteUserModal.jsx`). They fail with 404; nothing in the
  signing flow uses them.

## Changes after the second published revision (2fda398)

All additive for a consumer of the service API unless marked CHANGED.

- `GET /micrxn/v1/documents?idempotencyKey=<key>`: `200 {"state":"completed", ...snapshot}`,
  `200 {"state":"pending"}` (a create with that key did not finish and may
  still be in flight) or `404 not_found`. Exact key only; there is no listing.
- A create that died half-way is completed from its saved document on the
  next create with that key or on the lookup. If no document was saved, the
  key is released after `MICRXN_IDEMPOTENCY_PENDING_SECONDS` (default 30);
  until then a retry answers `409 idempotency_in_progress`.
- Snapshot: `signingOrder: "sequential"` (signers act strictly one after
  another, in `order`), and per signer
  `invitation: {status: "pending"|"sent"|"failed", lastAttemptAt, attempts}`
  or `null` when no invitation mail was queued for that signer.
- Invitation mails are queued in the database and retried with the webhook
  backoff. Giving up sets `failed` and raises the webhook
  `signer.invitation_failed` (with `signerEmail`).
- `POST /micrxn/v1/documents/{id}/signers/{order}/resend`: queues the
  invitation again for the signer whose turn it is and returns the snapshot.
  `409 not_signers_turn`, `409 document_closed`, `404 not_found`,
  `429 resend_rate_limited` (inside `MICRXN_RESEND_MIN_SECONDS`, default 60).
  It also works for documents created with `sendEmail: false`.
- Create: a field's `page` may be the string `"last"`.
- CHANGED: signer `order` values must be exactly 1..n. Bodies with gaps
  (for example orders 1 and 3, or 2 and 3) were accepted and renumbered;
  they are now `400 invalid_signers`. Bodies that omit `order` or use 1..n
  in any array position behave as before.
- CHANGED: a field outside its page, or on a page that does not exist, is
  `400 invalid_signers`; it was `422 unprocessable_document`. The page is
  the visible page (crop box, equal to the media box unless the PDF crops).
- `document.sent` is announced after the create response has been written
  (if the process dies in between, the event is recorded at the next start).
  Webhooks stay hints: read the snapshot.
- Version endpoint: `unidentifiedBuild` (boolean). A build without
  `MICRXN_SIGN_COMMIT` reports `commit: null`, `unidentifiedBuild: true`,
  warns at start, and does not start when `MICRXN_REQUIRE_BUILD_COMMIT=true`.
- Documents whose deadline passed while the server was down are marked at
  start (`document.expired`, status `EXPIRED`, link no longer resolves).
- `docker-compose.yml`: the server waits for a healthy database.
- `MICRXN_TEST_FAULTS=true` enables a fault hook used only by the tests (a
  request header can then make the server exit at a named point). Never set
  it in production; without it the header is ignored.

## Changes after the third published revision (7522f06), 29 December 2026

The signer's experience, in Spanish (Mexico) when configured. The service API,
its answers and the webhooks do not change.

- `MICRXN_LANGUAGE` (`es` or `en`; recommended `es`). Unset, the e-mails, the
  completion certificate and the margin text of the signed PDF keep their
  English wording. With `es`: invitation, one-time code, completion notice,
  forwarded copy, and the notices to the sender, all with a plain-text part and
  the source link; and a "Constancia de firma" (`micrxn/constancia.js`) that
  states what the service recorded, that it is not an official certification,
  and that it takes no position on legal effect.
- `MICRXN_TIMEZONE` (IANA name, e.g. `America/Mexico_City`): zone of the dates
  in the Spanish texts, always printed with its offset. Unset: the owner's
  zone, else UTC.
- `REACT_APP_DEFAULT_LANGUAGE` (client, read at start): language the pages open
  in, whatever the browser's language; a choice made in the selector wins.
  Unset, the browser's language is used as before. `docker-compose.yml` sets
  both from `MICRXN_LANGUAGE` in `.env`.
- FIXED: a signer who had just signed saw "user does not exist" and an error
  page, because the page kept using the session the server had just ended. The
  signer now gets a closing page. `signPdf` additionally returns `completed`.
- FIXED: the completion e-mail attached an empty PDF when the server could not
  reach its own public address (usual behind an existing proxy). The bytes that
  were just sealed are attached directly.
- Signer pages: full-page messages for a cancelled, declined, expired or
  unavailable document, a link that does not work and an ended session; "not
  your turn yet" (reading is possible, signing is not offered; the server
  enforces the order as before); the code step survives a reload; text labels
  instead of the icons of a font that is not shipped; controls of at least
  44 px; pages can be enlarged; the drawing survives a change of screen height.
- `resolvesignlink` adds `closed` (`REVOKED`, `DECLINED` or `UNAVAILABLE`) for
  the holder of a valid link when the document is closed: no code is mailed for
  such a document, and the page used to wait for one. `getDocument` adds
  `DeclineKind` to its answer for a closed document. Wrong, expired and locked
  codes still get one identical answer.
- The address of the signed file is no longer put in the URL of the closing
  page.
- `micrxn-sign/nginx/`: configuration for an existing nginx in place of the
  bundled Caddy, and `docker-compose.nginx.yml`.

## Service API

Base path `/micrxn/v1` on the server's INTERNAL listener (it is not
reachable through the public listener or the bundled reverse proxy). Header on every request:
`Authorization: Bearer <MICRXN_SERVICE_TOKEN>`. Errors are
`{"error":{"code","message"}}`.

| Method and path | Purpose |
|---|---|
| `POST /documents` | create and send; header `Idempotency-Key` is required |
| `GET /documents/{id}` | status snapshot |
| `GET /documents/{id}/signed.pdf` | signed PDF bytes; header `X-Micrxn-Sha256` |
| `GET /documents/{id}/certificate.pdf` | certificate bytes; header `X-Micrxn-Sha256` |
| `POST /documents/{id}/revoke` | revoke; body `{"reason"}` |
| `GET /documents?idempotencyKey={key}` | find the document of a create by its exact key |
| `POST /documents/{id}/signers/{order}/resend` | queue the invitation mail again for the signer whose turn it is |
| `GET /ping` | token check |

Create body:

```json
{
  "title": "string, 1-250",
  "note": "optional string, up to 200",
  "pdfBase64": "the PDF, standard base64, up to 25 MB",
  "signers": [
    { "email": "a@example.org", "name": "A", "order": 1,
      "fields": [ { "page": 1, "x": 72, "y": 500, "width": 150, "height": 60 } ] }
  ],
  "expiresAt": "optional ISO-8601 timestamp in the future",
  "expiresInDays": 15,
  "sendEmail": false
}
```

Field coordinates are PDF points measured from the top-left corner of the
page. `201` for a new document; `200` with `"idempotentReplay": true` when
the same key is sent again with the same body; `409 idempotency_key_reuse`
when the same key comes with a different body.

Snapshot (also the response of create and revoke):

```json
{
  "providerDocumentId": "string",
  "title": "string",
  "status": "SENT | VIEWED | PARTIALLY_SIGNED | COMPLETED | DECLINED | REVOKED | EXPIRED",
  "originalSha256": "hex",
  "signedPdfSha256": "hex or null",
  "certificateSha256": "hex or null",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "expiresAt": "…", "completedAt": null, "declinedAt": null, "revokedAt": null,
  "reason": null,
  "signers": [
    { "email": "…", "name": "…", "order": 1,
      "status": "PENDING | VIEWED | SIGNED | DECLINED",
      "viewedAt": null, "signedAt": null, "signingUrl": "https://…/login/msl_…" }
  ]
}
```

`REVOKED` is set by the owner or the service; `DECLINED` by a signer.

Webhook: `POST` to `MICRXN_WEBHOOK_URL`, body
`{"eventId","providerDocumentId","eventAt","type"}` (plus `signerEmail` for
signer events), header
`X-Micrxn-Sign-Signature: t=<unix ms>,v1=<hex HMAC-SHA256(secret, t + "." + rawBody)>`.
Types: `document.sent`, `signer.viewed`, `signer.signed`,
`document.completed`, `document.declined`, `document.revoked`,
`document.expired`. A redelivery carries the same `eventId` and body. The
body is a hint; read the status snapshot for the truth.

## Environment variables added

`MICRXN_SERVICE_TOKEN`, `MICRXN_SERVICE_OWNER_EMAIL`, `MICRXN_BOOTSTRAP_SECRET`,
`MICRXN_SECRET_KEY`, `MICRXN_PUBLIC_APP_URL`, `MICRXN_WEBHOOK_URL`,
`MICRXN_WEBHOOK_SECRET`, `MICRXN_MASTER_KEY_IPS`, `MICRXN_ALLOW_PUBLIC_SIGNUP`,
`MICRXN_ALLOW_LEGACY_SIGN_LINKS`, `MICRXN_TRUST_CF_CONNECTING_IP`,
`MICRXN_OTP_TTL_SECONDS`, `MICRXN_OTP_MAX_ATTEMPTS`, `MICRXN_OTP_LOCK_SECONDS`,
`MICRXN_OTP_MAX_ISSUES_PER_WINDOW`, `MICRXN_FILE_TOKEN_TTL_SECONDS`,
`MICRXN_PRODUCT_NAME`, `MICRXN_SOURCE_CODE_URL`, `MICRXN_PUBLIC_PORT`,
`MICRXN_PUBLIC_RATE_LIMIT`, `MICRXN_PUBLIC_RATE_WINDOW_SECONDS`,
`MICRXN_TRUSTED_PROXIES`, `MICRXN_SESSION_LENGTH_SECONDS`,
`MICRXN_WEBHOOK_BACKOFF_SECONDS`, `MICRXN_IDEMPOTENCY_PENDING_SECONDS`,
`MICRXN_RESEND_MIN_SECONDS`, `MICRXN_REQUIRE_BUILD_COMMIT`,
`MICRXN_LANGUAGE`, `MICRXN_TIMEZONE`,
`MICRXN_TEST_FAULTS` (tests only), `MICRXN_SIGN_COMMIT` (set by
the image build) (server); `REACT_APP_SOURCE_CODE_URL`,
`REACT_APP_PRODUCT_NAME`, `REACT_APP_DEFAULT_LANGUAGE` (client).

Build: `docker build --build-arg MICRXN_SIGN_COMMIT=$(git rev-parse HEAD) -f apps/OpenSignServer/Dockerhubfile .`
(and the same with `apps/OpenSign/Dockerhubfile`).
Compose: `MONGO_ROOT_PASSWORD`, `MONGO_APP_PASSWORD`, `MICRXN_SIGN_COMMIT`,
`MICRXN_SIGN_SERVER_IMAGE`, `MICRXN_SIGN_CLIENT_IMAGE`, `HOST_URL`; proxy:
`MICRXN_SERVER_UPSTREAM`, `MICRXN_CLIENT_UPSTREAM`; with
`docker-compose.nginx.yml`: `MICRXN_SUBNET`, `MICRXN_GATEWAY`.

Unknown fields in the create body are rejected (`400 unknown_field`); the
webhook target is taken from the environment only. Signing links expire
with the document. On the public listener, link resolution and one-time-code
request/verification share a per-address budget (`429` once spent).

## Known limits

- Only signature fields are composed. Documents with other field types,
  prefill fields or rotated pages are refused at signing; "sign yourself"
  documents (no signers) cannot be signed.
- Locks and idempotency are per process: run one server instance.
- Sealing and file tokens are implemented for local file storage.
- The administration UI needs the full API, so it works only against the
  internal listener (for example through a private proxy); the public
  listener is for signers.
- The bootstrap of the first administrator is an API call
  (`addadmin` with `bootstrapSecret`); the upstream set-up page does not send it.
