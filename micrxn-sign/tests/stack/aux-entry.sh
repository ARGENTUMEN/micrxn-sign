#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Runs inside the helper container: database, mail sink, reverse proxy and
# webhook listener as plain processes, so the whole test stack needs only
# three containers (server, client, helper).
set -u
mkdir -p /data/db /evidence/logs
# MongoDB with authentication. On an empty data directory the root user and
# the least-privilege application user are created through the localhost
# exception; nothing is reachable without credentials.
if [ "${FK_AUX_MODE:-full}" = "driver" ]; then
  # driver for a stack that brings its own database and proxy (docker compose)
  /aux/bin/mailpit --listen 0.0.0.0:8025 --smtp 0.0.0.0:1025 >/evidence/logs/mailpit.log 2>&1 &
  HOOK_LOG=/evidence/webhook.log node /tests/hook-listener.js >/evidence/logs/hook.log 2>&1 &
  exec sleep infinity
fi
/aux/bin/mongod --auth --dbpath /data/db --bind_ip_all --wiredTigerCacheSizeGB 0.25 --quiet >/evidence/logs/mongod.log 2>&1 &
if [ ! -f /data/db/.users-created ]; then
  for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do /aux/bin/mongosh --quiet --eval 'db.runCommand({ping:1}).ok' >/dev/null 2>&1 && break; sleep 2; done
  /aux/bin/mongosh --quiet admin --eval 'db.createUser({user:"root",pwd:process.env.MONGO_ROOT_PASSWORD,roles:["root"]})' >/dev/null 2>&1
  MONGO_INITDB_DATABASE=MicrxnSignTest /aux/bin/mongosh --quiet -u root -p "$MONGO_ROOT_PASSWORD" --authenticationDatabase admin --file /tests/stack/init-app-user.js >/evidence/logs/mongo-init.log 2>&1 && touch /data/db/.users-created
fi
/aux/bin/mailpit --listen 0.0.0.0:8025 --smtp 0.0.0.0:1025 >/evidence/logs/mailpit.log 2>&1 &
# the reverse proxy runs the Caddyfile shipped at the root of the repository
[ "${FK_PROXY:-caddy}" = caddy ] && /aux/bin/caddy run --config /shipped/Caddyfile --adapter caddyfile >/evidence/logs/caddy.log 2>&1 &
HOOK_LOG=/evidence/webhook.log node /tests/hook-listener.js >/evidence/logs/hook.log 2>&1 &
exec sleep infinity
