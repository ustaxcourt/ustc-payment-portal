#!/usr/bin/env bash

set -euo pipefail

# Every ID here must have an entry in docs/dependency-caveats.md
ACCEPTED_ADVISORIES="GHSA-37g9-w4hg-h9qr GHSA-qxr8-q827-836c GHSA-g3hv-75wg-m249 GHSA-c859-jr93-m5j4 GHSA-wp8c-jm64-5g84"

# Runtime dependencies remain a hard gate.
npm audit --omit=dev --audit-level=high --package-lock-only

audit_json=$(mktemp)

npm audit --package-lock-only --json > "$audit_json" || true

jq -e '.vulnerabilities' "$audit_json" > /dev/null || {
  cat "$audit_json"
  exit 1
}

unaccepted=$(jq -r --arg accepted "$ACCEPTED_ADVISORIES" '
  ($accepted | split(" ")) as $ok
  | [.vulnerabilities[].via[] | objects
     | select(.severity == "high" or .severity == "critical")
     | .url | split("/") | last]
  | unique
  | map(select(. as $id | $ok | index($id) | not))
  | .[]
' "$audit_json")

if [ -n "$unaccepted" ]; then
  echo "Unaccepted high/critical advisories:"
  echo "$unaccepted"
  exit 1
fi
