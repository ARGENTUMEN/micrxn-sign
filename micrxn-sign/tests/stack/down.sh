#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Stops the test stack; containers and volumes are kept.
P="${FK_PREFIX:-msign-test}"
docker stop "$P-client" "$P-server" "$P-pw" 2>/dev/null
echo "stopped at $(date -u +%FT%TZ)"
