#!/usr/bin/env bash
# Run the gov backend's database tests against plain PostgreSQL.
#
# Creates a throwaway database, loads supabase/tests/supabase_shim.sql (the
# Supabase roles, auth.users and auth.uid()), applies every gov migration in
# order, then runs each supabase/tests/*.test.sql file.
#
# Connection comes from the usual libpq variables (PGHOST, PGPORT, PGUSER,
# PGPASSWORD). The database user must be able to create databases.
set -euo pipefail
cd "$(dirname "$0")/.."

DB="gov_test_$$"
psql -v ON_ERROR_STOP=1 -q -d postgres -c "create database $DB"
trap 'psql -q -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true' EXIT

psql -v ON_ERROR_STOP=1 -q -d "$DB" -f supabase/tests/supabase_shim.sql
for m in supabase/migrations/*_gov_*.sql; do
  echo "migration: $m"
  psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$m"
done
for t in supabase/tests/*.test.sql; do
  echo "tests: $t"
  psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$t" 2>&1 | grep -E '^(psql:|NOTICE:  ok|All |ERROR)' | sed 's/^NOTICE:  //'
  test "${PIPESTATUS[0]}" -eq 0
done
