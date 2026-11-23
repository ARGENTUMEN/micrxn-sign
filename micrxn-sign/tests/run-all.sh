#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Runs the whole suite against a started stack (see stack/up.sh).
# FK_PDF_IMAGE must name an image that has poppler-utils (pdfsig, pdftotext).
set -u
P="${FK_PREFIX:-msign-test}"; SRV="${FK_SERVER_CONTAINER:-$P-server}"; DRV="${FK_DRIVER_CONTAINER:-$P-pw}"; CLI="${FK_CLIENT_CONTAINER:-$P-client}"; EVIDENCE="${FK_EVIDENCE_DIR:?}"; HERE="$(cd "$(dirname "$0")" && pwd)"
rc=0
step() { echo "### $1 $(date -u +%FT%TZ)"; shift; "$@" 2>&1 | tee -a "$EVIDENCE/run.log"; }
step 00-bootstrap docker exec "$DRV" node /tests/00-bootstrap.js || rc=1
step 10-flow-ui docker exec "$DRV" node /tests/10-flow-ui.js || rc=1
step 20-negatives docker exec "$DRV" node /tests/20-negatives.js || rc=1
step 30-inside-server sh -c "docker exec -i $SRV node --input-type=module - < $HERE/30-inside-server.mjs" || rc=1
cat "$EVIDENCE/startup-checks.log" >> "$EVIDENCE/run.log" 2>/dev/null
step 81-unit-net sh -c "docker exec -i $SRV node --input-type=module - < $HERE/81-unit-net.mjs" || rc=1
step 80-review docker exec ${FK_BASELINE:+-e FK_BASELINE=1} "$DRV" node /tests/80-review.js || rc=1
step 90-integration docker exec "$DRV" node /tests/90-integration.js || rc=1
step 60-exposure docker exec "$DRV" node /tests/60-exposure.js || rc=1
step 50-webhooks docker exec "$DRV" node /tests/50-webhooks.js || rc=1
# one-time codes must not appear in the server log
codes="$(docker exec "$DRV" node -e 'console.log((require("/evidence/state.json").otpCodesSeen||[]).join(" "))')"
hits=0; for c in $codes; do n="$( { docker logs "$SRV" 2>&1; docker exec "$SRV" sh -c "cat /usr/src/app/logs/* 2>/dev/null"; } | grep -c -- "$c")"; hits=$((hits + n)); done
if [ -n "$codes" ] && [ "$hits" -eq 0 ]; then echo "   PASS OTP-LOG no mailed code appears in the server output or in Parse Server's logs/ directory" | tee -a "$EVIDENCE/run.log"; else echo "   FAIL OTP-LOG codes in server log: $hits" | tee -a "$EVIDENCE/run.log"; rc=1; fi
# signing-link tokens must not appear in any log
linkhits="$( { docker logs "$SRV" 2>&1; docker exec "$SRV" sh -c "cat /usr/src/app/logs/* 2>/dev/null"; docker logs "$CLI" 2>&1; docker exec "$DRV" sh -c "cat /evidence/logs/caddy.log /evidence/logs/hook.log /evidence/logs/mongod.log"; } | grep -c "msl_[A-Za-z0-9_-]\{43\}")"
if [ "$linkhits" -eq 0 ]; then echo "   PASS LINK-LOG no signing-link token appears in server output, Parse Server's logs/ directory, client, proxy, receiver or database logs" | tee -a "$EVIDENCE/run.log"; else echo "   FAIL LINK-LOG tokens in logs: $linkhits" | tee -a "$EVIDENCE/run.log"; rc=1; fi
step 70-restart sh "$HERE/70-restart.sh" || rc=1
if [ -n "${FK_PDF_IMAGE:-}" ]; then
  docker stop "$CLI" >/dev/null   # keep at most three containers running
  docker rm -f "$P-pdf" >/dev/null 2>&1
  step 40-verify-pdfs docker run --name "$P-pdf" --network none --memory 512m --cpus 1 -v "$EVIDENCE":/evidence:ro -v "$HERE":/tests:ro "$FK_PDF_IMAGE" sh /tests/40-verify-pdfs.sh /evidence || rc=1
fi
grep -c '   PASS' "$EVIDENCE/run.log" | sed 's/^/passed checks: /'; grep '   FAIL' "$EVIDENCE/run.log" | sed 's/^/FAILED: /'
exit $rc
