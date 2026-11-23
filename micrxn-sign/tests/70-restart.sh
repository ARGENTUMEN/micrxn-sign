#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Restart tests (run on the Docker host against a started stack):
#  1. webhook durability: a delivery queued while the receiver is down is
#     still delivered, once, after the server container is restarted;
#  2. permissions drift: class-level permissions changed directly in MongoDB
#     are detected and reset to the declared ones at start.
set -u
P="${FK_PREFIX:-msign-test}"; rc=0
SRV="${FK_SERVER_CONTAINER:-$P-server}"; DRV="${FK_DRIVER_CONTAINER:-$P-pw}"
MONGO_CONTAINER="${FK_MONGO_CONTAINER:-$DRV}"; MONGOSH="${FK_MONGOSH:-/aux/bin/mongosh}"; DBNAME="${FK_DB_NAME:-MicrxnSignTest}"
wait_ready() { j=0; until docker logs --since "$1" "$SRV" 2>&1 | grep -q "micrxn schemas ready"; do j=$((j+1)); [ $j -gt 90 ] && break; sleep 3; done; }
say() { echo "   $1"; }
docker exec "$DRV" pkill -f hook-listener.js
docker exec "$DRV" node /tests/71-enqueue.js || rc=1
sleep 4
docker exec -e DBNAME="$DBNAME" -e MONGOSH="$MONGOSH" "$MONGO_CONTAINER" sh -c '$MONGOSH --quiet -u root -p "${MONGO_ROOT_PASSWORD:-$MONGO_INITDB_ROOT_PASSWORD}" --authenticationDatabase admin "$DBNAME" --eval "printjson(db.getCollection(\"_SCHEMA\").updateOne({_id:\"micrxn_Otp\"},{\$set:{\"_metadata.class_permissions.find\":{\"*\":true},\"_metadata.class_permissions.get\":{\"*\":true}}}).modifiedCount)"' | sed 's/^/   tampered micrxn_Otp permissions in MongoDB, modified documents: /'
T0="$(date -u +%FT%TZ)"
docker restart "$SRV" >/dev/null
docker exec -d -e HOOK_FAIL_FIRST_TYPES= "$DRV" sh -c 'HOOK_LOG=/evidence/webhook.log node /tests/hook-listener.js >>/evidence/logs/hook.log 2>&1'
say "receiver started again at $(date -u +%FT%TZ), while the server is still starting"
docker exec "$DRV" node -e 'const fs=require("fs");const p="/evidence/state.json";const s=JSON.parse(fs.readFileSync(p));s.restartedAt=new Date().toISOString();fs.writeFileSync(p,JSON.stringify(s,null,1))'
i=0; until docker logs --since "$T0" "$SRV" 2>&1 | grep -q "micrxn schemas ready"; do i=$((i+1)); [ $i -gt 90 ] && break; sleep 3; done
say "server restarted at $T0, ready after about $((i*3)) s"
if docker logs --since "$T0" "$SRV" 2>&1 | grep -q "micrxn schema drift: class-level permissions of micrxn_Otp"; then say "PASS CLP-DRIFT the tampered permissions were detected at start and reset"; else say "FAIL CLP-DRIFT drift not reported"; rc=1; fi
anon="$(docker exec "$SRV" sh -c 'curl -s -H "X-Parse-Application-Id: ${APP_ID:-opensign}" "http://localhost:8080/app/classes/micrxn_Otp?limit=1"')"
case "$anon" in *'"code":119'*) say "PASS CLP-RESET after the restart the class is closed to clients again: $anon";; *) say "FAIL CLP-RESET $(echo "$anon" | cut -c1-80)"; rc=1;; esac
docker exec "$DRV" node /tests/72-after-restart.js || rc=1

# 3. the original bytes on disk are changed after creation: signing is refused
docker exec "$DRV" node /tests/73-tamper.js prepare || rc=1
NAME="$(docker exec "$DRV" node -e 'console.log(require("/evidence/state.json").tamperFile)')"
docker exec "$SRV" sh -c "f=\$(find /usr/src/app/files -type f -name '$NAME' | head -1); [ -n \"\$f\" ] && printf X >> \"\$f\" && echo '   appended one byte to the stored original'" || { say "FAIL TAMPER-PREP stored file not found"; rc=1; }
docker exec "$DRV" node /tests/73-tamper.js check || rc=1

# 4. a webhook that can never be delivered is given up loudly, not silently
docker exec "$DRV" pkill -f hook-listener.js
docker exec "$DRV" node /tests/73-tamper.js enqueue || rc=1
GDOC="$(docker exec "$DRV" node -e 'console.log(require("/evidence/state.json").giveUpDoc)')"
sleep "${FK_GIVEUP_WAIT:-70}"
if docker logs --since "$T0" "$SRV" 2>&1 | grep -q "micrxn webhook gave up after .* $GDOC"; then say "PASS WEBHOOK-GIVEUP the server logged that it gave up on the undeliverable event of $GDOC"; else say "FAIL WEBHOOK-GIVEUP no give-up line for $GDOC"; rc=1; fi
docker exec -d -e HOOK_FAIL_FIRST_TYPES= "$DRV" sh -c 'HOOK_LOG=/evidence/webhook.log node /tests/hook-listener.js >>/evidence/logs/hook.log 2>&1'

# 5. one-off migration for databases older than the fork: contacts whose password is their e-mail
docker exec -i "$SRV" node --input-type=module - <<'EOF' || rc=1
const base = 'http://localhost:8080/app';
const H = { 'X-Parse-Application-Id': process.env.APP_ID || 'opensign', 'X-Parse-Master-Key': process.env.MASTER_KEY, 'Content-Type': 'application/json' };
const mail = `legacy.${Date.now()}@example.test`;
const made = await fetch(`${base}/users`, { method: 'POST', headers: H, body: JSON.stringify({ username: mail, email: mail, password: mail }) });
const login = () => fetch(`${base}/login?username=${encodeURIComponent(mail)}&password=${encodeURIComponent(mail)}`, { headers: { 'X-Parse-Application-Id': H['X-Parse-Application-Id'] } }).then(r => r.status);
console.log(`   legacy-style contact created (${made.status}); login with password = e-mail before the migration: ${await login()}`);
globalThis.legacyMail = mail;
await import('node:fs').then(fs => fs.writeFileSync('/tmp/legacy-mail', mail));
EOF
docker exec -i "$SRV" node --input-type=module - < "$(dirname "$0")/../tools/reset-contact-passwords.mjs" | sed 's/^/   migration: /' || rc=1
AFTER="$(docker exec "$SRV" sh -c 'm=$(cat /tmp/legacy-mail); curl -s -o /dev/null -w "%{http_code}" -H "X-Parse-Application-Id: ${APP_ID:-opensign}" "http://localhost:8080/app/login?username=$m&password=$m"')"
if [ "$AFTER" != "200" ]; then say "PASS LEGACY-CONTACTS after the migration that login answers $AFTER"; else say "FAIL LEGACY-CONTACTS login still works"; rc=1; fi
ADMIN="$(docker exec "$DRV" node -e 'const L=require("/tests/lib.js");L.adminLogin().then(u=>console.log(u&&u.sessionToken?"ok":"broken"))' 2>/dev/null | tail -1)"
if [ "$ADMIN" = "ok" ]; then say "PASS LEGACY-CONTROL the administrator account still signs in after the migration"; else say "FAIL LEGACY-CONTROL administrator login broken"; rc=1; fi
# 6. the server dies in the middle of a create (test-only fault hook)
for point in after before; do
  docker exec "$DRV" node /tests/74-faults.js "crash-$point" || rc=1
  sleep 3
  TS="$(date -u +%FT%TZ)"
  if [ "$(docker inspect -f '{{.State.Running}}' "$SRV")" = "false" ]; then say "the server process exited ($(docker inspect -f '{{.State.ExitCode}}' "$SRV")); starting it again"; else say "FAIL CRASH-$point the server did not exit"; rc=1; fi
  docker start "$SRV" >/dev/null; wait_ready "$TS"
  docker exec "$DRV" node /tests/74-faults.js "check-$point" || rc=1
done

# 7. an invitation that cannot be sent: retried, reported, then resent
docker exec "$DRV" pkill -f "mailpit"
docker exec "$DRV" node /tests/74-faults.js invite-create || rc=1
sleep "${FK_GIVEUP_WAIT:-70}"
docker exec "$DRV" node /tests/74-faults.js invite-check || rc=1
docker exec -d "$DRV" sh -c '/aux/bin/mailpit --listen 0.0.0.0:8025 --smtp 0.0.0.0:1025 >>/evidence/logs/mailpit.log 2>&1'
sleep 5
docker exec "$DRV" node /tests/74-faults.js invite-resend || rc=1

# 8. a deadline passes while the server is stopped
docker exec "$DRV" node /tests/74-faults.js expiry-create || rc=1
docker stop "$SRV" >/dev/null
sleep 14
TS="$(date -u +%FT%TZ)"
docker exec "$DRV" node /tests/74-faults.js mark restartedForExpiryAt
docker start "$SRV" >/dev/null; wait_ready "$TS"
docker exec "$DRV" node /tests/74-faults.js expiry-check || rc=1
exit $rc
