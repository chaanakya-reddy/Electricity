-- Store private, immutable imported university energy report snapshots.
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
