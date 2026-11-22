#!/bin/sh
# Starts the isolated test stack. Usage: up.sh <server-image> <client-image>
# No port is published; the network is internal. Secrets are read from the
# env file named by FK_ENV_FILE and are never printed.
#
#   FK_ENV_FILE      env file with the secrets listed in ../README.md
#   FK_EVIDENCE_DIR  host directory that receives logs and results
#   FK_AUX_BIN       host directory with mongod, mailpit and caddy binaries
#   FK_PW_MODULES    host node_modules directory that contains playwright
#   FK_PREFIX        container/network/volume name prefix (default msign-test)
set -eu
SERVER_IMAGE="$1"; CLIENT_IMAGE="$2"
ENV_FILE="${FK_ENV_FILE:?}"; EVIDENCE="${FK_EVIDENCE_DIR:?}"; AUX_BIN="${FK_AUX_BIN:?}"; PW_MODULES="${FK_PW_MODULES:?}"
P="${FK_PREFIX:-msign-test}"
TESTS="$(cd "$(dirname "$0")/.." && pwd)"
PW_IMAGE="${FK_PW_IMAGE:-mcr.microsoft.com/playwright:v1.49.1-noble}"
SOURCE_URL="${FK_SOURCE_CODE_URL:-https://github.com/ARGENTUMEN/micrxn-sign}"
BASE="http://$P-pw:3001"
mkdir -p "$EVIDENCE"
docker network inspect "$P-net" >/dev/null 2>&1 || docker network create --internal "$P-net" >/dev/null
docker run -d --name "$P-pw" --network "$P-net" --memory 3g --cpus 2 --env-file "$ENV_FILE" \
  -e NODE_PATH=/pwmods -e FK_BASE="$BASE" -e HOOK_FAIL_FIRST_TYPES=document.sent -e REACT_APP_SOURCE_CODE_URL="$SOURCE_URL" \
  -e FK_SERVER_HOST="$P-server" -e FK_CLIENT_HOST="$P-client" -e FK_INTERNAL="http://$P-server:8080" \
  -v "$TESTS":/tests:ro -v "$PW_MODULES":/pwmods:ro -v "$AUX_BIN":/aux/bin:ro \
  -v "$P-mongo-data":/data/db -v "$EVIDENCE":/evidence \
  "$PW_IMAGE" sh /tests/stack/aux-entry.sh >/dev/null
sleep 6
docker run -d --name "$P-server" --network "$P-net" --memory 1g --cpus 1 --env-file "$ENV_FILE" \
  -e APP_ID=opensign -e appName=open_sign_server -e PARSE_MOUNT=/app -e USE_LOCAL=true -e NODE_ENV=production \
  -e MONGODB_URI="mongodb://$P-pw:27017/MicrxnSignTest" \
  -e SMTP_ENABLE=true -e SMTP_HOST="$P-pw" -e SMTP_PORT=1025 -e SMTP_USER_EMAIL=mailer@example.test \
  -e PUBLIC_URL="$BASE" -e SERVER_URL="$BASE/api/app" -e MICRXN_PUBLIC_APP_URL="$BASE" \
  -e MICRXN_WEBHOOK_URL="http://$P-pw:9000/hook" -e MICRXN_SOURCE_CODE_URL="$SOURCE_URL" \
  -v "$P-files":/usr/src/app/files "$SERVER_IMAGE" >/dev/null
docker run -d --name "$P-client" --network "$P-net" --memory 512m --cpus 1 \
  -e REACT_APP_APPID=opensign -e REACT_APP_SOURCE_CODE_URL="$SOURCE_URL" -e NODE_ENV=production "$CLIENT_IMAGE" >/dev/null
echo "started at $(date -u +%FT%TZ)"
