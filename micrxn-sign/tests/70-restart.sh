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

# 3. the original bytes on disk are changed after creation: signing is refused
docker exec "$P-pw" node /tests/73-tamper.js prepare || rc=1
NAME="$(docker exec "$P-pw" node -e 'console.log(require("/evidence/state.json").tamperFile)')"
docker exec "$P-server" sh -c "f=\$(find /usr/src/app/files -type f -name '$NAME' | head -1); [ -n \"\$f\" ] && printf X >> \"\$f\" && echo '   appended one byte to the stored original'" || { say "FAIL TAMPER-PREP stored file not found"; rc=1; }
docker exec "$P-pw" node /tests/73-tamper.js check || rc=1

# 4. a webhook that can never be delivered is given up loudly, not silently
docker exec "$P-pw" pkill -f hook-listener.js
docker exec "$P-pw" node /tests/73-tamper.js enqueue || rc=1
GDOC="$(docker exec "$P-pw" node -e 'console.log(require("/evidence/state.json").giveUpDoc)')"
sleep "${FK_GIVEUP_WAIT:-70}"
if docker logs --since "$T0" "$P-server" 2>&1 | grep -q "micrxn webhook gave up after .* $GDOC"; then say "PASS WEBHOOK-GIVEUP the server logged that it gave up on the undeliverable event of $GDOC"; else say "FAIL WEBHOOK-GIVEUP no give-up line for $GDOC"; rc=1; fi
docker exec -d -e HOOK_FAIL_FIRST_TYPES= "$P-pw" sh -c 'HOOK_LOG=/evidence/webhook.log node /tests/hook-listener.js >>/evidence/logs/hook.log 2>&1'

# 5. one-off migration for databases older than the fork: contacts whose password is their e-mail
docker exec -i "$P-server" node --input-type=module - <<'EOF' || rc=1
const base = 'http://localhost:8080/app';
const H = { 'X-Parse-Application-Id': process.env.APP_ID || 'opensign', 'X-Parse-Master-Key': process.env.MASTER_KEY, 'Content-Type': 'application/json' };
const mail = `legacy.${Date.now()}@example.test`;
const made = await fetch(`${base}/users`, { method: 'POST', headers: H, body: JSON.stringify({ username: mail, email: mail, password: mail }) });
const login = () => fetch(`${base}/login?username=${encodeURIComponent(mail)}&password=${encodeURIComponent(mail)}`, { headers: { 'X-Parse-Application-Id': H['X-Parse-Application-Id'] } }).then(r => r.status);
console.log(`   legacy-style contact created (${made.status}); login with password = e-mail before the migration: ${await login()}`);
globalThis.legacyMail = mail;
await import('node:fs').then(fs => fs.writeFileSync('/tmp/legacy-mail', mail));
EOF
docker exec -i "$P-server" node --input-type=module - < "$(dirname "$0")/../tools/reset-contact-passwords.mjs" | sed 's/^/   migration: /' || rc=1
AFTER="$(docker exec "$P-server" sh -c 'm=$(cat /tmp/legacy-mail); curl -s -o /dev/null -w "%{http_code}" -H "X-Parse-Application-Id: ${APP_ID:-opensign}" "http://localhost:8080/app/login?username=$m&password=$m"')"
if [ "$AFTER" != "200" ]; then say "PASS LEGACY-CONTACTS after the migration that login answers $AFTER"; else say "FAIL LEGACY-CONTACTS login still works"; rc=1; fi
ADMIN="$(docker exec "$P-pw" node -e 'const L=require("/tests/lib.js");L.adminLogin().then(u=>console.log(u&&u.sessionToken?"ok":"broken"))' 2>/dev/null | tail -1)"
if [ "$ADMIN" = "ok" ]; then say "PASS LEGACY-CONTROL the administrator account still signs in after the migration"; else say "FAIL LEGACY-CONTROL administrator login broken"; rc=1; fi
exit $rc
