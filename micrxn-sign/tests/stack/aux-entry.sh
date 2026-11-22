#!/bin/sh
# Runs inside the helper container: database, mail sink, reverse proxy and
# webhook listener as plain processes, so the whole test stack needs only
# three containers (server, client, helper).
set -u
mkdir -p /data/db /evidence/logs
/aux/bin/mongod --dbpath /data/db --bind_ip_all --wiredTigerCacheSizeGB 0.25 --quiet >/evidence/logs/mongod.log 2>&1 &
/aux/bin/mailpit --listen 0.0.0.0:8025 --smtp 0.0.0.0:1025 >/evidence/logs/mailpit.log 2>&1 &
/aux/bin/caddy run --config /tests/stack/Caddyfile --adapter caddyfile >/evidence/logs/caddy.log 2>&1 &
HOOK_LOG=/evidence/webhook.log node /tests/hook-listener.js >/evidence/logs/hook.log 2>&1 &
exec sleep infinity
