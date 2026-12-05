#!/usr/bin/env bash
# Post-deploy settings for a hosted Supabase project, run by the deploy and
# staging workflows. Idempotent.
#
#   SUPABASE_ACCESS_TOKEN=... scripts/supabase-project-setup.sh <project-ref>
#
# 1. Exposes the gov schema through the REST API (the workspace reads it with
#    row-level security), keeping whatever schemas are already exposed.
# 2. Removes Edge Functions that belonged to the retired marketplace.
# 3. Empties and deletes the retired marketplace's storage buckets.
# 4. When SITE_URL is set, points Auth emails (confirm, reset) at it and allows
#    redirects back to it and to any EXTRA_REDIRECT_URLS (comma-separated).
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

# ── 3. Retired storage buckets ────────────────────────────────────────────────
# Deleting through the Storage API removes the stored files too, not just rows.
SERVICE_KEY=$(curl -fsS "${AUTH[@]}" "$API/api-keys?reveal=true" | jq -r '[.[] | select(.name == "service_role")][0].api_key // empty')
if [ -z "$SERVICE_KEY" ]; then
  echo "::warning::no service_role key returned; retired buckets left in place"
else
  echo "::add-mask::$SERVICE_KEY"
  STORAGE="https://$REF.supabase.co/storage/v1"
  SKEY=(-H "Authorization: Bearer $SERVICE_KEY" -H "apikey: $SERVICE_KEY")
  for b in vendor-documents engagement-files vendor-logos case-study-files buyer-documents; do
    code=$(curl -sS -o /dev/null -w '%{http_code}' "${SKEY[@]}" "$STORAGE/bucket/$b")
    if [ "$code" != 200 ]; then echo "retired bucket $b already gone"; continue; fi
    curl -fsS -X POST "${SKEY[@]}" "$STORAGE/bucket/$b/empty" >/dev/null
    # Emptying runs in the background; retry the delete until the bucket is empty.
    for i in 1 2 3 4 5 6 7 8 9 10; do
      code=$(curl -sS -o /dev/null -w '%{http_code}' -X DELETE "${SKEY[@]}" "$STORAGE/bucket/$b")
      [ "$code" = 200 ] && break
      sleep 3
    done
    if [ "$code" = 200 ]; then echo "removed retired bucket $b"; else echo "::warning::could not remove bucket $b (HTTP $code)"; fi
  done
fi

# ── 4. Auth site URL and redirect allow-list ─────────────────────────────────
if [ -n "${SITE_URL:-}" ]; then
  auth=$(curl -fsS "${AUTH[@]}" "$API/config/auth")
  body=$(jq -c --arg site "$SITE_URL" --arg extra "${EXTRA_REDIRECT_URLS:-}" '
    ([.uri_allow_list // "" | split(",")[] | gsub("^\\s+|\\s+$"; "") | select(. != "")]
      + [$site + "/**"]
      + [$extra | split(",")[] | gsub("^\\s+|\\s+$"; "") | select(. != "") | . + "/**"]) as $urls
    | {site_url: $site, uri_allow_list: ($urls | unique | join(","))}' <<<"$auth")
  curl -fsS -X PATCH "${AUTH[@]}" -H 'Content-Type: application/json' -d "$body" "$API/config/auth" >/dev/null
  echo "auth site URL set to $SITE_URL; redirects allowed: $(jq -r .uri_allow_list <<<"$body")"
fi
