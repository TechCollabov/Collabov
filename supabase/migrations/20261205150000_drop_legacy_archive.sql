-- The retired marketplace's data is no longer needed. Nothing outside
-- legacy_archive depends on it (checked on production before this ran).
-- Its storage buckets are emptied and removed by scripts/supabase-project-setup.sh
-- through the Storage API, which also deletes the files themselves.
drop schema if exists legacy_archive cascade;
