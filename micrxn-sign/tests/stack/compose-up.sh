#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Runs the SHIPPED docker-compose.yml and Caddyfile as a test stack (with
# compose.test.yml: no published ports, internal network) plus one driver
# container (mail sink, webhook listener, tests).
#
#   FK_ENV_FILE       secrets (names in ../README.md); values are never printed
#   FK_EVIDENCE_DIR   host directory for logs and results
#   FK_AUX_BIN        host directory with the mailpit binary
#   FK_PW_MODULES     host node_modules with playwright
#   FK_PROJECT        compose project name (default msign-compose)
#   FK_IMAGE_TAG      tag of the images to run
#   FK_SERVER_IMAGE_NAME / FK_CLIENT_IMAGE_NAME   image repositories (optional)
# The two generated files (.env and server.env at the repository root) hold
# secrets, are ignored by git and are removed by compose-down.sh.
set -eu
ENV_FILE="${FK_ENV_FILE:?}"; EVIDENCE="${FK_EVIDENCE_DIR:?}"; AUX_BIN="${FK_AUX_BIN:?}"; PW_MODULES="${FK_PW_MODULES:?}"; TAG="${FK_IMAGE_TAG:?}"
PRJ="${FK_PROJECT:-msign-compose}"
TESTS="$(cd "$(dirname "$0")/.." && pwd)"; REPO="$(cd "$TESTS/../.." && pwd)"
PW_IMAGE="${FK_PW_IMAGE:-mcr.microsoft.com/playwright:v1.49.1-noble}"
val() { sed -n "s/^$1=//p" "$ENV_FILE"; }
mkdir -p "$EVIDENCE"
umask 077
{
  echo "MICRXN_SIGN_COMMIT=$TAG"
  [ -n "${FK_SERVER_IMAGE_NAME:-}" ] && echo "MICRXN_SIGN_SERVER_IMAGE=$FK_SERVER_IMAGE_NAME"
  [ -n "${FK_CLIENT_IMAGE_NAME:-}" ] && echo "MICRXN_SIGN_CLIENT_IMAGE=$FK_CLIENT_IMAGE_NAME"
  echo "HOST_URL=http://caddy:3001"
  echo "MONGO_ROOT_PASSWORD=$(val MONGO_ROOT_PASSWORD)"
  echo "MONGO_APP_PASSWORD=$(val MONGO_APP_PASSWORD)"
} > "$REPO/.env"
{
  for k in MASTER_KEY PFX_BASE64 PASS_PHRASE MICRXN_SECRET_KEY MICRXN_SERVICE_TOKEN MICRXN_BOOTSTRAP_SECRET MICRXN_WEBHOOK_SECRET; do echo "$k=$(val $k)"; done
  echo "APP_ID=opensign"; echo "appName=open_sign_server"; echo "PARSE_MOUNT=/app"
  echo "SMTP_ENABLE=true"; echo "SMTP_HOST=$PRJ-driver"; echo "SMTP_PORT=1025"; echo "SMTP_USER_EMAIL=mailer@example.test"
  echo "MICRXN_WEBHOOK_URL=http://$PRJ-driver:9000/hook"
  echo "MICRXN_SOURCE_CODE_URL=https://github.com/ARGENTUMEN/micrxn-sign"
  # the bundled proxy is the one trusted hop: its X-Forwarded-For names the client
  echo "MICRXN_TRUSTED_PROXIES=${FK_PROXY_ADDRESS:-10.213.77.10}"
  # test timings and the test-only fault hook
  echo "MICRXN_TEST_FAULTS=true"; echo "MICRXN_IDEMPOTENCY_PENDING_SECONDS=40"; echo "MICRXN_RESEND_MIN_SECONDS=10"
  echo "MICRXN_OTP_TTL_SECONDS=20"; echo "MICRXN_FILE_TOKEN_TTL_SECONDS=20"; echo "MICRXN_WEBHOOK_BACKOFF_SECONDS=2,2,2,2,2,2,2,2,2"
} > "$REPO/server.env"
C="docker compose -p $PRJ --project-directory $REPO -f $REPO/docker-compose.yml -f $TESTS/stack/compose.test.yml"
$C up -d --no-build mongo >/dev/null 2>&1
docker run -d --name "$PRJ-driver" --network "${PRJ}_app-network" --memory 3g --cpus 0.5 --env-file "$ENV_FILE" \
  -e FK_AUX_MODE=driver -e NODE_PATH=/pwmods -e FK_BASE=http://caddy:3001 -e FK_INTERNAL=http://server:8080 -e FK_PUBLIC_DIRECT=http://server:8081 \
  -e HOOK_FAIL_FIRST_TYPES=document.sent -e REACT_APP_SOURCE_CODE_URL=https://github.com/ARGENTUMEN/micrxn-sign \
  -e FK_PENDING_SECONDS=40 -e FK_OTP_TTL_SECONDS=20 -e FK_FILE_TOKEN_TTL_SECONDS=20 \
  -v "$TESTS":/tests:ro -v "$PW_MODULES":/pwmods:ro -v "$AUX_BIN":/aux/bin:ro -v "$EVIDENCE":/evidence \
  "$PW_IMAGE" sh /tests/stack/aux-entry.sh >/dev/null
sleep 20
$C up -d --no-build >/dev/null 2>&1
$C ps --format "{{.Name}} | {{.Image}} | {{.Status}} | ports={{.Ports}}"
echo "compose stack started at $(date -u +%FT%TZ); run the suite with FK_SERVER_CONTAINER=$PRJ-server-1 FK_CLIENT_CONTAINER=$PRJ-client-1 FK_DRIVER_CONTAINER=$PRJ-driver FK_MONGO_CONTAINER=$PRJ-mongo-1 FK_MONGOSH=mongosh FK_DB_NAME=OpenSignDB"
