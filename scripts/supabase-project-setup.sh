#!/usr/bin/env bash
# Post-deploy settings for a hosted Supabase project, run by the deploy and
# staging workflows. Idempotent.
#
#   SUPABASE_ACCESS_TOKEN=... scripts/supabase-project-setup.sh <project-ref>
#
# 1. Exposes the gov schema through the REST API (the workspace reads it with
#    row-level security), keeping whatever schemas are already exposed.
# 2. Removes Edge Functions that belonged to the retired marketplace.
set -euo pipefail
REF="${1:?project ref required}"
API="https://api.supabase.com/v1/projects/$REF"
AUTH=(-H "Authorization: Bearer ${SUPABASE_ACCESS_TOKEN:?SUPABASE_ACCESS_TOKEN required}")

current=$(curl -fsS "${AUTH[@]}" "$API/postgrest" | jq -r '.db_schema')
if printf ',%s,' "${current// /}" | grep -q ',gov,'; then
  echo "gov schema already exposed ($current)"
else
  body=$(jq -nc --arg s "$current, gov" '{db_schema: $s}')
  curl -fsS -X PATCH "${AUTH[@]}" -H 'Content-Type: application/json' -d "$body" "$API/postgrest" >/dev/null
  echo "exposed gov schema (was: $current)"
fi

for fn in anthropic-generate cal-diy-webhook opensign-create-envelope opensign-webhook; do
  code=$(curl -sS -o /dev/null -w '%{http_code}' -X DELETE "${AUTH[@]}" "$API/functions/$fn")
  case "$code" in
    200|204) echo "removed retired function $fn" ;;
    404) echo "retired function $fn already gone" ;;
    *) echo "::warning::could not remove $fn (HTTP $code)" ;;
  esac
done
