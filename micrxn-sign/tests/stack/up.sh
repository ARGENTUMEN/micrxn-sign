#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Starts the isolated test stack. Usage: up.sh <server-image> <client-image>
# No port is published; the network is internal. Secrets are read from the
# env file named by FK_ENV_FILE and are never printed.
#
#   FK_ENV_FILE      env file with the secrets listed in ../README.md
#   FK_EVIDENCE_DIR  host directory that receives logs and results
#   FK_AUX_BIN       host directory with mongod, mailpit and caddy binaries
#   FK_PW_MODULES    host node_modules directory that contains playwright
#   FK_PREFIX        container/network/volume name prefix (default msign-test)
#   FK_CPUS          CPU limit of each container (default 1)
#   FK_WEBHOOK_URL   where the server posts webhooks (default: the helper's
#                    listener); set it to wire a real consumer in
#   FK_LANGUAGE, FK_TIMEZONE  language and time zone of the signer texts
#                    (default: unset, the English behaviour); 95-es-signer.js
#                    needs FK_LANGUAGE=es
#   FK_OTP_TTL_SECONDS, FK_FILE_TOKEN_TTL_SECONDS   default 20
#   FK_PROXY         caddy (default) or nginx: the shipped nginx configuration,
#                    with plain HTTP on port 3001 instead of TLS, in a fourth
#                    container (FK_NGINX_IMAGE, default nginx:1.28)
#   FK_TRUSTED_PROXIES   MICRXN_TRUSTED_PROXIES of the server (default unset)
#   FK_RATE_LIMIT    per-address budget of the public listener (default 30)
set -eu
SERVER_IMAGE="$1"; CLIENT_IMAGE="$2"
ENV_FILE="${FK_ENV_FILE:?}"; EVIDENCE="${FK_EVIDENCE_DIR:?}"; AUX_BIN="${FK_AUX_BIN:?}"; PW_MODULES="${FK_PW_MODULES:?}"
P="${FK_PREFIX:-msign-test}"
CPUS="${FK_CPUS:-1}"
TESTS="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$TESTS/../.." && pwd)"
PW_IMAGE="${FK_PW_IMAGE:-mcr.microsoft.com/playwright:v1.49.1-noble}"
SOURCE_URL="${FK_SOURCE_CODE_URL:-https://github.com/ARGENTUMEN/micrxn-sign}"
BASE="http://$P-pw:3001"
mkdir -p "$EVIDENCE"
# A server that is given a webhook target and a weak secret must refuse to start.
PROBE="$(docker run --rm --name "$P-probe" --network none --memory 512m --cpus "$CPUS" -e MASTER_KEY=x -e MICRXN_WEBHOOK_URL=http://receiver.invalid/hook -e MICRXN_WEBHOOK_SECRET=too-short "$SERVER_IMAGE" sh -c 'timeout 40 node index.js; echo "exit=$?"' 2>&1 | tail -3)"
case "$PROBE" in *"MICRXN_WEBHOOK_SECRET must be at least 32"*"exit=1"*) echo "   PASS WEAK-WEBHOOK-SECRET the server refuses to start with a short webhook secret" | tee "$EVIDENCE/startup-checks.log";; *) echo "   FAIL WEAK-WEBHOOK-SECRET $(echo "$PROBE" | tr '\n' ' ' | cut -c1-120)" | tee "$EVIDENCE/startup-checks.log";; esac
# A build that does not know its commit says so, and refuses to start when told to.
V1="$(docker run --rm --name "$P-probe" --network none --memory 512m --cpus "$CPUS" -e MICRXN_SIGN_COMMIT= "$SERVER_IMAGE" node -e 'import("/usr/src/app/micrxn/version.js").then(m=>console.log(JSON.stringify(m.versionInfo())))' 2>&1 | tail -1)"
V2="$(docker run --rm --name "$P-probe" --network none --memory 512m --cpus "$CPUS" -e MASTER_KEY=x -e MICRXN_SIGN_COMMIT= -e MICRXN_REQUIRE_BUILD_COMMIT=true "$SERVER_IMAGE" sh -c 'timeout 40 node index.js; echo "exit=$?"' 2>&1 | tail -3)"
case "$V1" in *'"commit":null'*'"unidentifiedBuild":true'*) case "$V2" in *"refusing to start an unidentified build"*"exit=1"*) echo "   PASS UNIDENTIFIED-BUILD without a build commit the version reports commit null and unidentifiedBuild true, and MICRXN_REQUIRE_BUILD_COMMIT=true stops the start" | tee -a "$EVIDENCE/startup-checks.log";; *) echo "   FAIL UNIDENTIFIED-BUILD start not refused: $(echo "$V2" | tr '\n' ' ' | cut -c1-100)" | tee -a "$EVIDENCE/startup-checks.log";; esac;; *) echo "   FAIL UNIDENTIFIED-BUILD version says: $(echo "$V1" | cut -c1-140)" | tee -a "$EVIDENCE/startup-checks.log";; esac
docker network inspect "$P-net" >/dev/null 2>&1 || docker network create --internal "$P-net" >/dev/null
docker run -d --name "$P-pw" --network "$P-net" --memory "${FK_HELPER_MEMORY:-3g}" --shm-size 1g --cpus "$CPUS" --env-file "$ENV_FILE" \
  -e FK_PROXY="${FK_PROXY:-caddy}" -e NODE_PATH=/pwmods -e FK_BASE="$BASE" -e HOOK_FAIL_FIRST_TYPES=document.sent -e REACT_APP_SOURCE_CODE_URL="$SOURCE_URL" \
  -e HOST_URL="http://$P-pw:3001" -e MICRXN_SERVER_UPSTREAM="$P-server:8081" -e MICRXN_CLIENT_UPSTREAM="$P-client:3000" -e FK_PENDING_SECONDS=40 -e FK_OTP_TTL_SECONDS="${FK_OTP_TTL_SECONDS:-20}" -e FK_FILE_TOKEN_TTL_SECONDS="${FK_FILE_TOKEN_TTL_SECONDS:-20}" -e FK_INTERNAL="http://$P-server:8080" -e FK_PUBLIC_DIRECT="http://$P-server:8081" \
  -v "$TESTS":/tests:ro -v "$REPO/Caddyfile":/shipped/Caddyfile:ro -v "$REPO/micrxn-sign/tools":/tools:ro -v "$PW_MODULES":/pwmods:ro -v "$AUX_BIN":/aux/bin:ro \
  -v "$P-mongo-data":/data/db -v "$EVIDENCE":/evidence \
  "$PW_IMAGE" sh /tests/stack/aux-entry.sh >/dev/null
sleep "${FK_HELPER_WAIT:-25}"
if [ "${FK_PROXY:-caddy}" = nginx ]; then
  # the shipped file; only the addresses, the TLS lines and the log directory change
  sed -e "s/127.0.0.1:18081/$P-server:8081/" -e "s/127.0.0.1:13000/$P-client:3000/" -e "s/listen 443 ssl;/listen 3001;/" \
    -e '/listen \[::\]/d' -e '/http2 on;/d' -e '/^ *ssl_/d' -e "s/sign\.example\.org/$P-pw/g" -e 's#/var/log/nginx/#/evidence/logs/#' \
    "$REPO/micrxn-sign/nginx/sign.example.org.conf" > "$EVIDENCE/nginx-test.conf"
fi
docker run -d --name "$P-server" --network "$P-net" --memory 1g --cpus "$CPUS" --env-file "$ENV_FILE" \
  -e APP_ID=opensign -e appName=open_sign_server -e PARSE_MOUNT=/app -e USE_LOCAL=true -e NODE_ENV=production \
  -e MONGODB_URI="mongodb://micrxn_sign_app:$(sed -n 's/^MONGO_APP_PASSWORD=//p' "$ENV_FILE")@$P-pw:27017/MicrxnSignTest?authSource=MicrxnSignTest" \
  -e SMTP_ENABLE=true -e SMTP_HOST="$P-pw" -e SMTP_PORT=1025 -e SMTP_USER_EMAIL=mailer@example.test \
  -e PUBLIC_URL="$BASE" -e SERVER_URL="$BASE/api/app" -e MICRXN_PUBLIC_APP_URL="$BASE" \
  -e MONGO_ROOT_PASSWORD= -e TEST_ADMIN_PASSWORD= \
  -e MICRXN_TEST_FAULTS=true -e MICRXN_IDEMPOTENCY_PENDING_SECONDS=40 -e MICRXN_RESEND_MIN_SECONDS=10 -e MICRXN_OTP_TTL_SECONDS="${FK_OTP_TTL_SECONDS:-20}" -e MICRXN_FILE_TOKEN_TTL_SECONDS="${FK_FILE_TOKEN_TTL_SECONDS:-20}" -e MICRXN_PUBLIC_RATE_LIMIT="${FK_RATE_LIMIT:-30}" -e MICRXN_TRUSTED_PROXIES="${FK_TRUSTED_PROXIES:-}" -e MICRXN_LANGUAGE="${FK_LANGUAGE:-}" -e MICRXN_TIMEZONE="${FK_TIMEZONE:-}" -e MICRXN_WEBHOOK_BACKOFF_SECONDS=2,2,2,2,2,2,2,2,2 \
  -e MICRXN_WEBHOOK_URL="${FK_WEBHOOK_URL:-http://$P-pw:9000/hook}" -e MICRXN_SOURCE_CODE_URL="$SOURCE_URL" \
  -v "$P-files":/usr/src/app/files "$SERVER_IMAGE" >/dev/null
docker run -d --name "$P-client" --network "$P-net" --memory 512m --cpus "$CPUS" \
  -e REACT_APP_APPID=opensign -e REACT_APP_SOURCE_CODE_URL="$SOURCE_URL" -e REACT_APP_DEFAULT_LANGUAGE="${FK_LANGUAGE:-}" -e NODE_ENV=production "$CLIENT_IMAGE" >/dev/null
if [ "${FK_PROXY:-caddy}" = nginx ]; then
  : > "$EVIDENCE/logs/caddy.log"   # run-all.sh scans this name for link tokens
  sleep 2
  docker run -d --name "$P-nginx" --network "container:$P-pw" --memory 256m -v "$EVIDENCE/nginx-test.conf":/etc/nginx/conf.d/default.conf:ro -v "$EVIDENCE/logs":/evidence/logs "${FK_NGINX_IMAGE:-nginx:1.28}" >/dev/null
fi
echo "started at $(date -u +%FT%TZ)"
