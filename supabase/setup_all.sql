  -- ============================================================================
  -- CampusEnergy (Smart Energy Monitor) - Initial Supabase Schema & RLS
  -- Follows Supabase Postgres & Security Best Practices:
  --   * Non-exposed `private` schema for helper functions & triggers
  --   * Explicit grants & RLS enabled on every table in `public`
  --   * `(select auth.uid())` wrapped subqueries for RLS plan caching
  --   * `TO anon` / `TO authenticated` instead of deprecated `auth.role()`
  --   * Both USING and WITH CHECK on UPDATE policies
  --   * Column-level GRANT on `profiles` to prevent self-role escalation
  --   * `WITH (security_invoker = true)` on views
  -- ============================================================================

  -- 1. Private schema for internal functions (never exposed via PostgREST)
  create schema if not exists private;
  revoke all on schema private from public, anon, authenticated;

  -- 2. Shared updated_at trigger function
  create or replace function private.set_updated_at()
  returns trigger
  language plpgsql
  set search_path = ''
  as $$
  begin
    new.updated_at = now();
    return new;
  end;
  $$;

  -- 3. User profiles table (stores display info and server-controlled role)
  create table if not exists public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    email text not null,
    display_name text,
    role text not null default 'member' check (role in ('member', 'admin')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );

  drop trigger if exists profiles_set_updated_at on public.profiles;
  create trigger profiles_set_updated_at
    before update on public.profiles
    for each row
    execute function private.set_updated_at();

  -- Automatically create a profile row whenever a user signs up in Supabase Auth
  create or replace function private.handle_new_user()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $$
  begin
    insert into public.profiles (id, email, display_name, role)
    values (
      new.id,
      coalesce(new.email, ''),
      coalesce(new.raw_user_meta_data ->> 'display_name', split_part(coalesce(new.email, 'User'), '@', 1)),
      'member'
    )
    on conflict (id) do nothing;
    return new;
  end;
  $$;

  drop trigger if exists on_auth_user_created on auth.users;
  create trigger on_auth_user_created
    after insert on auth.users
    for each row
    execute function private.handle_new_user();

  -- Backfill profiles for any auth.users created before this migration ran
  insert into public.profiles (id, email, display_name, role)
  select
    u.id,
    coalesce(u.email, ''),
    coalesce(u.raw_user_meta_data ->> 'display_name', split_part(coalesce(u.email, 'User'), '@', 1)),
    'member'
  from auth.users u
  on conflict (id) do nothing;

  -- Admin check helper in private schema (cannot be called directly via Data API)
  create or replace function private.is_admin()
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
  as $$
    select exists (
      select 1
      from public.profiles
      where id = (select auth.uid())
        and role = 'admin'
    );
  $$;

  -- Allow authenticated/anon roles to evaluate RLS policies that call private.is_admin(),
  -- while keeping `private` schema unexposed to PostgREST.
  grant usage on schema private to authenticated, anon;
  grant execute on function private.is_admin() to authenticated, anon;

  -- 4. Campus buildings table
  create table if not exists public.buildings (
    id bigint generated always as identity primary key,
    slug text not null unique,
    name text not null,
    category text not null default 'Campus Facility',
    floor_area_sqm numeric(10, 2) check (floor_area_sqm is null or floor_area_sqm > 0),
    owner_id uuid references auth.users (id) on delete cascade,
    is_public boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );

  create index if not exists buildings_owner_id_idx on public.buildings (owner_id);
  create index if not exists buildings_is_public_idx on public.buildings (is_public);

  drop trigger if exists buildings_set_updated_at on public.buildings;
  create trigger buildings_set_updated_at
    before update on public.buildings
    for each row
    execute function private.set_updated_at();

  -- 5. Monthly electricity readings table
  create table if not exists public.energy_readings (
    id bigint generated always as identity primary key,
    building_id bigint not null references public.buildings (id) on delete cascade,
    reading_year smallint not null default 2026 check (reading_year between 2000 and 2100),
    month_num smallint not null check (month_num between 1 and 12),
    month_name text not null,
    kwh numeric(12, 2) not null check (kwh >= 0),
    notes text,
    recorded_by uuid references auth.users (id) on delete cascade,
    is_public boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );

  create index if not exists energy_readings_building_id_idx on public.energy_readings (building_id);
  create index if not exists energy_readings_recorded_by_idx on public.energy_readings (recorded_by);
  create index if not exists energy_readings_year_month_idx on public.energy_readings (reading_year, month_num);

  -- Ensure one campus baseline reading per (building, year, month) and one per-user reading per (building, year, month, recorded_by)
  create unique index if not exists energy_readings_public_unique_idx
    on public.energy_readings (building_id, reading_year, month_num)
    where recorded_by is null;

  create unique index if not exists energy_readings_user_unique_idx
    on public.energy_readings (building_id, reading_year, month_num, recorded_by)
    where recorded_by is not null;

  drop trigger if exists energy_readings_set_updated_at on public.energy_readings;
  create trigger energy_readings_set_updated_at
    before update on public.energy_readings
    for each row
    execute function private.set_updated_at();

  -- 6. Campus tariff & sustainability settings
  create table if not exists public.campus_settings (
    id bigint generated always as identity primary key,
    owner_id uuid references auth.users (id) on delete cascade,
    campus_name text not null default 'CampusEnergy',
    tariff_per_kwh numeric(10, 2) not null default 8.00 check (tariff_per_kwh >= 0),
    co2_factor_kg_per_kwh numeric(6, 4) not null default 0.8200 check (co2_factor_kg_per_kwh >= 0),
    currency_code text not null default 'INR',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  );

  create unique index if not exists campus_settings_global_unique_idx
    on public.campus_settings ((1))
    where owner_id is null;

  create unique index if not exists campus_settings_owner_unique_idx
    on public.campus_settings (owner_id)
    where owner_id is not null;

  drop trigger if exists campus_settings_set_updated_at on public.campus_settings;
  create trigger campus_settings_set_updated_at
    before update on public.campus_settings
    for each row
    execute function private.set_updated_at();

  -- 7. Energy saving tips (publicly readable, admin-managed)
  create table if not exists public.energy_tips (
    id bigint generated always as identity primary key,
    icon text not null default '⚡',
    title text not null,
    description text not null,
    sort_order smallint not null default 0,
    created_at timestamptz not null default now()
  );

  -- 8. Reporting view with security_invoker = true (respects caller's RLS!)
  create or replace view public.monthly_building_summary
  with (security_invoker = true) as
  select
    er.id,
    er.reading_year,
    er.month_num,
    er.month_name,
    er.kwh,
    er.notes,
    er.recorded_by,
    er.is_public,
    b.id as building_id,
    b.slug as building_slug,
    b.name as building_name,
    b.category as building_category,
    er.updated_at
  from public.energy_readings er
  join public.buildings b on b.id = er.building_id;

  -- ============================================================================
  -- Explicit Least-Privilege Grants for Supabase Data API roles (Authorized Only)
  -- ============================================================================
  grant usage on schema public to authenticated, anon;

  -- Revoke broad defaults first
  revoke all on all tables in schema public from public, anon, authenticated;
  revoke all on all sequences in schema public from public, anon, authenticated;

  -- Public campus data is readable without a Supabase Auth session.
  grant select on public.buildings to anon;
  grant select on public.energy_readings to anon;
  grant select on public.campus_settings to anon;
  grant select on public.energy_tips to anon;
  grant select on public.monthly_building_summary to anon;

  -- profiles: authenticated users can read own profile and update only display_name
  grant select on public.profiles to authenticated;
  grant update (display_name) on public.profiles to authenticated;

  -- buildings
  grant select, insert, update, delete on public.buildings to authenticated;

  -- energy_readings
  grant select, insert, update, delete on public.energy_readings to authenticated;

  -- campus_settings
  grant select, insert, update, delete on public.campus_settings to authenticated;

  -- energy_tips
  grant select, insert, update, delete on public.energy_tips to authenticated;

  -- view
  grant select on public.monthly_building_summary to authenticated;

  -- sequences for identity columns
  grant usage on all sequences in schema public to authenticated;

  -- ============================================================================
  -- Row Level Security (RLS) Policies
  -- ============================================================================

  -- profiles
  alter table public.profiles enable row level security;

  drop policy if exists "profiles_select_own_or_admin" on public.profiles;
  create policy "profiles_select_own_or_admin"
    on public.profiles for select
    to authenticated
    using ((select auth.uid()) = id or (select private.is_admin()));

  drop policy if exists "profiles_update_own" on public.profiles;
  create policy "profiles_update_own"
    on public.profiles for update
    to authenticated
    using ((select auth.uid()) = id)
    with check ((select auth.uid()) = id);

  -- buildings
  alter table public.buildings enable row level security;

  drop policy if exists "buildings_select_public_anon" on public.buildings;
  create policy "buildings_select_public_anon"
    on public.buildings for select
    to anon
    using (is_public = true);

  drop policy if exists "buildings_select_public_or_own" on public.buildings;
  create policy "buildings_select_public_or_own"
    on public.buildings for select
    to authenticated
    using (
      is_public = true
      or (select auth.uid()) = owner_id
      or (select private.is_admin())
    );

  drop policy if exists "buildings_insert_own_or_admin" on public.buildings;
  create policy "buildings_insert_own_or_admin"
    on public.buildings for insert
    to authenticated
    with check (
      ((select auth.uid()) = owner_id and is_public = false)
      or (select private.is_admin())
    );

  drop policy if exists "buildings_update_own_or_admin" on public.buildings;
  create policy "buildings_update_own_or_admin"
    on public.buildings for update
    to authenticated
    using ((select auth.uid()) = owner_id or (select private.is_admin()))
    with check (
      ((select auth.uid()) = owner_id and is_public = false)
      or (select private.is_admin())
    );

  drop policy if exists "buildings_delete_own_or_admin" on public.buildings;
  create policy "buildings_delete_own_or_admin"
    on public.buildings for delete
    to authenticated
    using ((select auth.uid()) = owner_id or (select private.is_admin()));

  -- energy_readings
  alter table public.energy_readings enable row level security;

  drop policy if exists "readings_select_public_anon" on public.energy_readings;
  create policy "readings_select_public_anon"
    on public.energy_readings for select
    to anon
    using (is_public = true);

  drop policy if exists "readings_select_public_or_own" on public.energy_readings;
  create policy "readings_select_public_or_own"
    on public.energy_readings for select
    to authenticated
    using (
      is_public = true
      or (select auth.uid()) = recorded_by
      or (select private.is_admin())
    );

  drop policy if exists "readings_insert_own_or_admin" on public.energy_readings;
  create policy "readings_insert_own_or_admin"
    on public.energy_readings for insert
    to authenticated
    with check (
      ((select auth.uid()) = recorded_by and is_public = false)
      or (select private.is_admin())
    );

  drop policy if exists "readings_update_own_or_admin" on public.energy_readings;
  create policy "readings_update_own_or_admin"
    on public.energy_readings for update
    to authenticated
    using ((select auth.uid()) = recorded_by or (select private.is_admin()))
    with check (
      ((select auth.uid()) = recorded_by and is_public = false)
      or (select private.is_admin())
    );

  drop policy if exists "readings_delete_own_or_admin" on public.energy_readings;
  create policy "readings_delete_own_or_admin"
    on public.energy_readings for delete
    to authenticated
    using ((select auth.uid()) = recorded_by or (select private.is_admin()));

  -- campus_settings
  alter table public.campus_settings enable row level security;

  drop policy if exists "settings_select_global_anon" on public.campus_settings;
  create policy "settings_select_global_anon"
    on public.campus_settings for select
    to anon
    using (owner_id is null);

  drop policy if exists "settings_select_global_or_own" on public.campus_settings;
  create policy "settings_select_global_or_own"
    on public.campus_settings for select
    to authenticated
    using (
      owner_id is null
      or (select auth.uid()) = owner_id
      or (select private.is_admin())
    );

  drop policy if exists "settings_insert_own_or_admin" on public.campus_settings;
  create policy "settings_insert_own_or_admin"
    on public.campus_settings for insert
    to authenticated
    with check (
      (select auth.uid()) = owner_id
      or (select private.is_admin())
    );

  drop policy if exists "settings_update_own_or_admin" on public.campus_settings;
  create policy "settings_update_own_or_admin"
    on public.campus_settings for update
    to authenticated
    using ((select auth.uid()) = owner_id or (select private.is_admin()))
    with check ((select auth.uid()) = owner_id or (select private.is_admin()));

  drop policy if exists "settings_delete_own_or_admin" on public.campus_settings;
  create policy "settings_delete_own_or_admin"
    on public.campus_settings for delete
    to authenticated
    using ((select auth.uid()) = owner_id or (select private.is_admin()));

  -- energy_tips
  alter table public.energy_tips enable row level security;

  drop policy if exists "tips_select_all" on public.energy_tips;
  create policy "tips_select_all"
    on public.energy_tips for select
    to authenticated, anon
    using (true);

  drop policy if exists "tips_admin_write" on public.energy_tips;
  create policy "tips_admin_write"
    on public.energy_tips for all
    to authenticated
    using ((select private.is_admin()))
    with check ((select private.is_admin()));

  -- Enable Realtime on energy_readings and buildings (if publication exists and not already added)
  do $$
  begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'energy_readings'
      ) then
        alter publication supabase_realtime add table public.energy_readings;
      end if;
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'buildings'
      ) then
        alter publication supabase_realtime add table public.buildings;
      end if;
    end if;
  end;
  $$;

  -- Refresh PostgREST schema cache immediately
  notify pgrst, 'reload schema';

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

  -- ============================================================================
  -- CampusEnergy - Seed Data (Idempotent)
  -- Populates default campus settings, 5 buildings, 12 months of 2026 data,
  -- and 6 energy-saving tips matching the CampusEnergy frontend.
  -- ============================================================================

  -- 1. Global campus settings (owner_id IS NULL)
  insert into public.campus_settings (owner_id, campus_name, tariff_per_kwh, co2_factor_kg_per_kwh, currency_code)
  values (null, 'CampusEnergy', 8.00, 0.8200, 'INR')
  on conflict do nothing;

  -- 2. Campus buildings
  insert into public.buildings (slug, name, category, floor_area_sqm, owner_id, is_public)
  values
    ('library',   'Library',        'Academic Support', 4200,  null, true),
    ('hostel',    'Hostel',         'Residential',      12500, null, true),
    ('academic',  'Academic Block', 'Academic',         9800,  null, true),
    ('cafeteria', 'Cafeteria',      'Dining & Commons', 2100,  null, true),
    ('labs',      'Labs',           'Research & Labs',  5400,  null, true)
  on conflict (slug) do update
  set
    name = excluded.name,
    category = excluded.category,
    floor_area_sqm = excluded.floor_area_sqm,
    is_public = true;

  -- 3. Monthly electricity consumption readings (Year 2026)
  with seed_rows (slug, month_num, month_name, kwh) as (
    values
      ('library', 1,  'January',   8000),  ('hostel', 1,  'January',   27000), ('academic', 1,  'January',   23000), ('cafeteria', 1,  'January',   6000), ('labs', 1,  'January',   16000),
      ('library', 2,  'February',  8500),  ('hostel', 2,  'February',  30000), ('academic', 2,  'February',  25000), ('cafeteria', 2,  'February',  6500), ('labs', 2,  'February',  18000),
      ('library', 3,  'March',     9000),  ('hostel', 3,  'March',     34000), ('academic', 3,  'March',     29000), ('cafeteria', 3,  'March',     7000), ('labs', 3,  'March',     23000),
      ('library', 4,  'April',     9500),  ('hostel', 4,  'April',     40000), ('academic', 4,  'April',     34000), ('cafeteria', 4,  'April',     7500), ('labs', 4,  'April',     27000),
      ('library', 5,  'May',       11000), ('hostel', 5,  'May',       48000), ('academic', 5,  'May',       41000), ('cafeteria', 5,  'May',       9000), ('labs', 5,  'May',       33000),
      ('library', 6,  'June',      10000), ('hostel', 6,  'June',      44000), ('academic', 6,  'June',      38000), ('cafeteria', 6,  'June',      8500), ('labs', 6,  'June',      29500),
      ('library', 7,  'July',      9500),  ('hostel', 7,  'July',      39000), ('academic', 7,  'July',      33000), ('cafeteria', 7,  'July',      7500), ('labs', 7,  'July',      27500),
      ('library', 8,  'August',    9000),  ('hostel', 8,  'August',    36000), ('academic', 8,  'August',    31000), ('cafeteria', 8,  'August',    7000), ('labs', 8,  'August',    21500),
      ('library', 9,  'September', 8500),  ('hostel', 9,  'September', 33000), ('academic', 9,  'September', 29000), ('cafeteria', 9,  'September', 6500), ('labs', 9,  'September', 19000),
      ('library', 10, 'October',   8500),  ('hostel', 10, 'October',   30000), ('academic', 10, 'October',   27000), ('cafeteria', 10, 'October',   6500), ('labs', 10, 'October',   20000),
      ('library', 11, 'November',  9000),  ('hostel', 11, 'November',  27000), ('academic', 11, 'November',  24000), ('cafeteria', 11, 'November',  7000), ('labs', 11, 'November',  21000),
      ('library', 12, 'December',  8500),  ('hostel', 12, 'December',  26000), ('academic', 12, 'December',  25000), ('cafeteria', 12, 'December',  6500), ('labs', 12, 'December',  15000)
  )
  insert into public.energy_readings (building_id, reading_year, month_num, month_name, kwh, recorded_by, is_public)
  select
    b.id,
    2026,
    sr.month_num,
    sr.month_name,
    sr.kwh,
    null,
    true
  from seed_rows sr
  join public.buildings b on b.slug = sr.slug
  on conflict do nothing;

  -- 4. Energy saving tips (insert only if table is empty)
  insert into public.energy_tips (icon, title, description, sort_order)
  select v.icon, v.title, v.description, v.sort_order
  from (
    values
      ('⚡', 'Switch off idle lights and fans', 'Turn off electrical appliances when leaving a room.', 1),
      ('♧',  'Use LED lighting',                'Replace conventional bulbs with energy-efficient LEDs.', 2),
      ('❄',  'Set AC to 24–25°C',               'Choose a comfortable and energy-conscious temperature.', 3),
      ('↯',  'Unplug idle chargers',            'Disconnect chargers and devices when not in use.', 4),
      ('☀',  'Use natural daylight',            'Make use of sunlight instead of unnecessary lighting.', 5),
      ('◷',  'Schedule lab shutdown',           'Switch off laboratory equipment after working hours.', 6)
  ) as v(icon, title, description, sort_order)
  where not exists (select 1 from public.energy_tips);

  -- Repair default tip labels if an earlier SQL run stored text with bad encoding.
  update public.energy_tips as tip
  set icon = seeded.icon, title = seeded.title
  from (
    values
      ('⚡', 'Switch off idle lights and fans', 'Turn off electrical appliances when leaving a room.', 1),
      ('♧', 'Use LED lighting', 'Replace conventional bulbs with energy-efficient LEDs.', 2),
      ('❄', 'Set AC to 24–25°C', 'Choose a comfortable and energy-conscious temperature.', 3),
      ('↯', 'Unplug idle chargers', 'Disconnect chargers and devices when not in use.', 4),
      ('☀', 'Use natural daylight', 'Make use of sunlight instead of unnecessary lighting.', 5),
      ('◷', 'Schedule lab shutdown', 'Switch off laboratory equipment after working hours.', 6)
  ) as seeded(icon, title, description, sort_order)
  where tip.sort_order = seeded.sort_order
    and tip.description = seeded.description;

  -- Private immutable report snapshots for uploaded energy data.
  create table if not exists public.energy_data_imports (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null references auth.users (id) on delete cascade,
    source_files text[] not null default array[]::text[],
    reading_year smallint check (reading_year is null or reading_year between 2000 and 2100),
    report_data jsonb not null check (jsonb_typeof(report_data) = 'object'),
    created_at timestamptz not null default now()
  );

  create index if not exists energy_data_imports_owner_created_idx
    on public.energy_data_imports (owner_id, created_at desc);

  alter table public.energy_data_imports enable row level security;

  revoke all on table public.energy_data_imports from public, anon, authenticated;
  grant select, insert on table public.energy_data_imports to authenticated;

  drop policy if exists "energy_imports_select_own" on public.energy_data_imports;
  create policy "energy_imports_select_own"
    on public.energy_data_imports for select
    to authenticated
    using ((select auth.uid()) = owner_id);

  drop policy if exists "energy_imports_insert_own" on public.energy_data_imports;
  create policy "energy_imports_insert_own"
    on public.energy_data_imports for insert
    to authenticated
    with check ((select auth.uid()) = owner_id);

  notify pgrst, 'reload schema';
