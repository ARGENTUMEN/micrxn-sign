#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Verifies downloaded artefacts with poppler (pdfsig, pdftotext).
# Usage: 40-verify-pdfs.sh <evidence-dir>
E="${1:-/evidence}"; fail=0
SRC_TEXT='clause 1: the price is 100'
ok() { echo "   PASS $1"; }
ko() { echo "   FAIL $1"; fail=1; }
for doc in D1 X; do
  for kind in signed certificate; do
    f="$E/$doc-$kind.pdf"
    out="$(pdfsig -nocert "$f" 2>&1)"
    echo "--- pdfsig -nocert $doc-$kind.pdf (sha256 $(sha256sum "$f" | cut -d' ' -f1))"
    echo "$out" | grep -E 'Signature #|Signer Certificate Common Name|Signing Time|Signing Hash Algorithm|Signature Validation|Total document signed|Not total' | sed 's/^/     /'
    if echo "$out" | grep -q 'Signature Validation: Signature is Valid'; then ok "$doc-$kind: digital signature is valid"; else ko "$doc-$kind: digital signature is valid"; fi
  done
  text="$(pdftotext "$E/$doc-signed.pdf" - 2>/dev/null)"
  if echo "$text" | grep -q "$SRC_TEXT"; then ok "$doc-signed: contains the text of the sealed original"; else ko "$doc-signed: contains the text of the sealed original"; fi
  if echo "$text" | grep -q 'ALTERED'; then ko "$doc-signed: contains no substituted content"; else ok "$doc-signed: contains no substituted content"; fi
  cert="$(pdftotext "$E/$doc-certificate.pdf" - 2>/dev/null | tr -d '\n ')"
  orig="$(sha256sum "$E/source.pdf" | cut -d' ' -f1)"
  final="$(sha256sum "$E/$doc-signed.pdf" | cut -d' ' -f1)"
  if echo "$cert" | grep -q "$orig"; then ok "$doc-certificate: prints OriginalSha256 = sha256(source.pdf) $orig"; else ko "$doc-certificate: prints OriginalSha256 = sha256(source.pdf)"; fi
  if echo "$cert" | grep -q "$final"; then ok "$doc-certificate: prints DocumentHash = sha256(signed.pdf) $final"; else ko "$doc-certificate: prints DocumentHash = sha256(signed.pdf)"; fi
done
echo "== 40-verify-pdfs: $( [ $fail -eq 0 ] && echo all checks passed || echo FAILURES ) at $(date -u +%FT%TZ)"
exit $fail
