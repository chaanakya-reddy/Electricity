-- ============================================================================
-- CampusEnergy - Postgres Query, Index & Upsert Optimization Migration
-- Applies Supabase Postgres Best Practices:
--   * Partial index on `profiles` for fast `private.is_admin()` checks
--   * Partial covering indexes (`INCLUDE`) on `buildings`, `energy_readings`, `energy_tips`
--   * Composite `(recorded_by, reading_year, month_num)` matching RLS + WHERE + ORDER BY
--   * `UNIQUE NULLS NOT DISTINCT` enabling atomic `INSERT ... ON CONFLICT` upserts
--   * `ANALYZE` to refresh planner statistics & reload PostgREST schema cache
-- ============================================================================

-- 1. Partial index for admin RLS lookup (`private.is_admin()`)
create index if not exists profiles_admin_id_idx
  on public.profiles (id)
  where role = 'admin';

revoke execute on function private.is_admin() from public, anon;

-- 2. Partial covering indexes on `buildings` (matches RLS + ORDER BY id)
drop index if exists public.buildings_is_public_idx;
drop index if exists public.buildings_owner_id_idx;

create index if not exists buildings_public_id_idx
  on public.buildings (id)
  include (slug, name, category, floor_area_sqm)
  where is_public = true;

create index if not exists buildings_owner_id_idx
  on public.buildings (owner_id, id)
  include (slug, name, category, floor_area_sqm, is_public)
  where owner_id is not null;

-- 3. Composite partial covering indexes on `energy_readings`
--    Matches: RLS (`is_public = true` or `recorded_by = auth.uid()`),
--             `WHERE reading_year = ?`, and `ORDER BY month_num`
drop index if exists public.energy_readings_recorded_by_idx;
drop index if exists public.energy_readings_year_month_idx;

create index if not exists energy_readings_building_id_idx
  on public.energy_readings (building_id);

create index if not exists energy_readings_public_year_month_idx
  on public.energy_readings (reading_year, month_num, building_id)
  include (month_name, kwh, notes)
  where is_public = true;

create index if not exists energy_readings_user_year_month_idx
  on public.energy_readings (recorded_by, reading_year, month_num)
  include (building_id, month_name, kwh, notes, is_public)
  where recorded_by is not null;

-- 4. Covering sort index on `energy_tips` (eliminates heap fetch + sort)
create index if not exists energy_tips_sort_order_idx
  on public.energy_tips (sort_order, id)
  include (icon, title, description);

-- 5. Atomic UPSERT constraints (`UNIQUE NULLS NOT DISTINCT`, Postgres 15+)
drop index if exists public.energy_readings_public_unique_idx;
drop index if exists public.energy_readings_user_unique_idx;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'energy_readings_scope_unique'
      and conrelid = 'public.energy_readings'::regclass
  ) then
    alter table public.energy_readings
      add constraint energy_readings_scope_unique
      unique nulls not distinct (building_id, reading_year, month_num, recorded_by);
  end if;
end;
$$;

drop index if exists public.campus_settings_global_unique_idx;
drop index if exists public.campus_settings_owner_unique_idx;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'campus_settings_owner_unique'
      and conrelid = 'public.campus_settings'::regclass
  ) then
    alter table public.campus_settings
      add constraint campus_settings_owner_unique
      unique nulls not distinct (owner_id);
  end if;
end;
$$;

-- 6. Update planner statistics & reload PostgREST schema cache
analyze public.profiles;
analyze public.buildings;
analyze public.energy_readings;
analyze public.campus_settings;
analyze public.energy_tips;

notify pgrst, 'reload schema';
