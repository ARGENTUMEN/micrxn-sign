#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Stops the compose test stack (containers and volumes are kept) and removes
# the two generated files that hold secrets.
PRJ="${FK_PROJECT:-msign-compose}"
TESTS="$(cd "$(dirname "$0")/.." && pwd)"; REPO="$(cd "$TESTS/../.." && pwd)"
docker stop "$PRJ-driver" >/dev/null 2>&1
docker compose -p "$PRJ" --project-directory "$REPO" -f "$REPO/docker-compose.yml" -f "$TESTS/stack/compose.test.yml" stop >/dev/null 2>&1
rm -f "$REPO/.env" "$REPO/server.env"
echo "stopped at $(date -u +%FT%TZ)"
