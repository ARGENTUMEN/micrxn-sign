# Test suite of the fork

Rerunnable checks for the hardening in this fork. Secrets come from the
environment (an env file passed to the containers); none are stored here.

| Script | What it does |
|---|---|
| `stack/up.sh <server-image> <client-image>` | starts three containers on an internal network with no published ports: server, client and a helper that runs MongoDB, a mail sink, a reverse proxy, the webhook listener and the tests |
| `00-bootstrap.js` | first administrator through the bootstrap secret; `addadmin`, `usersignup`, service token and master-key address checks |
| `10-flow-ui.js` | honest flow: idempotent create through the service API, two signers sign in the web UI with a headless browser (no route interception), status and downloads |
| `20-negatives.js` | every negative case with its positive control |
| `30-inside-server.mjs` | run with `docker exec` inside the server: storage-level checks |
| `40-verify-pdfs.sh` | `pdfsig` / `pdftotext` checks of the downloaded files |
| `60-exposure.js` | public listener: non-allowlisted routes are 404 (with internal positive controls), no master key, full signer journey |
| `70-restart.sh` (+ `71`, `72`, `73`) | webhook delivery survives a server restart; permissions tampered in MongoDB are reset at start; original modified on disk; webhook give-up; legacy-contact migration |
| `80-review.js`, `81-unit-net.mjs` | session scope and lifetime, image limits, code budgets, lookups, closed documents, roster, idempotency races, concurrent signing, service API front door, mail content; client-address logic |
| `50-webhooks.js` | signature, shape, uniqueness and redelivery of webhooks |
| `run-all.sh` | runs everything above in order against a started stack |
| `90-integration.js`, `74-faults.js` | lookup by idempotency key, ordering, field placement, invitation status and resend; crash during create, mail sink down, deadline passing while stopped |
| `stack/compose-up.sh`, `stack/compose-down.sh`, `stack/compose.test.yml` | run the shipped `docker-compose.yml` and `Caddyfile` as the test stack (no published ports) with one driver container; `run-all.sh` then takes the container names from `FK_SERVER_CONTAINER`, `FK_CLIENT_CONTAINER`, `FK_DRIVER_CONTAINER`, `FK_MONGO_CONTAINER`, `FK_MONGOSH`, `FK_DB_NAME` |
| `95-es-signer.js <chromium\|webkit> <width> [signed] [ends] [codes]` | the signer's journey in Spanish in a real browser, with screenshots; needs a stack started with `FK_LANGUAGE=es` (not part of `run-all.sh`, which checks the unconfigured behaviour) |
| `96-nginx.js` | the shipped nginx configuration in a real nginx; needs `FK_PROXY=nginx` and `publicRoutes.json` copied to the evidence directory |
| `97-default-texts.js` | prints the e-mails and certificate text of one journey with the variable parts masked, to compare two builds |
| `stack/down.sh` | stops the containers (kept, not removed) |

Environment names used: `MASTER_KEY`, `PASS_PHRASE`, `PFX_BASE64`,
`TEST_ADMIN_PASSWORD`, `MICRXN_SERVICE_TOKEN`, `MICRXN_BOOTSTRAP_SECRET`,
`MICRXN_WEBHOOK_SECRET`, `MICRXN_SECRET_KEY`, `MONGO_ROOT_PASSWORD`,
`MONGO_APP_PASSWORD`; stack settings `FK_ENV_FILE`,
`FK_EVIDENCE_DIR`, `FK_AUX_BIN`, `FK_PW_MODULES`, `FK_PREFIX`, `FK_PDF_IMAGE`,
`FK_SOURCE_CODE_URL`, `FK_CPUS`.

The helper container needs `mongod`, `mongosh`, `mailpit` and `caddy` binaries in
`/aux/bin` and the `playwright` and `pdf-lib` packages on `NODE_PATH`.
