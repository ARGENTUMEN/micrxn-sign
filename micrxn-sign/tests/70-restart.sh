#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Restart tests (run on the Docker host against a started stack):
#  1. webhook durability: a delivery queued while the receiver is down is
#     still delivered, once, after the server container is restarted;
#  2. permissions drift: class-level permissions changed directly in MongoDB
#     are detected and reset to the declared ones at start.
set -u
P="${FK_PREFIX:-msign-test}"; rc=0
say() { echo "   $1"; }
docker exec "$P-pw" pkill -f hook-listener.js
docker exec "$P-pw" node /tests/71-enqueue.js || rc=1
sleep 4
docker exec "$P-pw" sh -c '/aux/bin/mongosh --quiet -u root -p "$MONGO_ROOT_PASSWORD" --authenticationDatabase admin MicrxnSignTest --eval "printjson(db.getCollection(\"_SCHEMA\").updateOne({_id:\"micrxn_Otp\"},{\$set:{\"_metadata.class_permissions.find\":{\"*\":true},\"_metadata.class_permissions.get\":{\"*\":true}}}).modifiedCount)"' | sed 's/^/   tampered micrxn_Otp permissions in MongoDB, modified documents: /'
T0="$(date -u +%FT%TZ)"
docker restart "$P-server" >/dev/null
docker exec -d -e HOOK_FAIL_FIRST_TYPES= "$P-pw" sh -c 'HOOK_LOG=/evidence/webhook.log node /tests/hook-listener.js >>/evidence/logs/hook.log 2>&1'
say "receiver started again at $(date -u +%FT%TZ), while the server is still starting"
docker exec "$P-pw" node -e 'const fs=require("fs");const p="/evidence/state.json";const s=JSON.parse(fs.readFileSync(p));s.restartedAt=new Date().toISOString();fs.writeFileSync(p,JSON.stringify(s,null,1))'
i=0; until docker logs --since "$T0" "$P-server" 2>&1 | grep -q "micrxn schemas ready"; do i=$((i+1)); [ $i -gt 90 ] && break; sleep 3; done
say "server restarted at $T0, ready after about $((i*3)) s"
if docker logs --since "$T0" "$P-server" 2>&1 | grep -q "micrxn schema drift: class-level permissions of micrxn_Otp"; then say "PASS CLP-DRIFT the tampered permissions were detected at start and reset"; else say "FAIL CLP-DRIFT drift not reported"; rc=1; fi
anon="$(docker exec "$P-server" sh -c 'curl -s -H "X-Parse-Application-Id: ${APP_ID:-opensign}" "http://localhost:8080/app/classes/micrxn_Otp?limit=1"')"
case "$anon" in *'"code":119'*) say "PASS CLP-RESET after the restart the class is closed to clients again: $anon";; *) say "FAIL CLP-RESET $(echo "$anon" | cut -c1-80)"; rc=1;; esac
docker exec "$P-pw" node /tests/72-after-restart.js || rc=1
exit $rc
