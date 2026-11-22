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
`MICRXN_PUBLIC_RATE_LIMIT`, `MICRXN_PUBLIC_RATE_WINDOW_SECONDS`, `MICRXN_SIGN_COMMIT` (set by
the image build) (server); `REACT_APP_SOURCE_CODE_URL`,
`REACT_APP_PRODUCT_NAME` (client).

Build: `docker build --build-arg MICRXN_SIGN_COMMIT=$(git rev-parse HEAD) -f apps/OpenSignServer/Dockerhubfile .`
(and the same with `apps/OpenSign/Dockerhubfile`).
Compose: `MONGO_ROOT_PASSWORD`, `MONGO_APP_PASSWORD`.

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
