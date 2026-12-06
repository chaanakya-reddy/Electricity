# Electricity — Campus Energy Monitor

Full-stack campus electricity consumption visualizer built from the **CampusEnergy** frontend, connected to **Supabase** (Postgres, Row Level Security, Auth, Realtime, and Edge Functions).

## Project Structure

- `index.html`, `styles.css`, `config.js` — Frontend UI & Supabase configuration
- `js/supabaseClient.js` — Supabase Data API queries, mutations, Realtime subscriptions, and local preview fallback
- `js/auth.js` — Supabase Auth session management & protected route guards (`#/manage`, `#/settings`)
- `js/app.js` — Hash router, KPI/table/insights dashboard, CSV export, and CRUD views
- `supabase/migrations/202612050001_initial_schema.sql` — Postgres schema, triggers, least-privilege grants, and RLS policies
- `supabase/seed.sql` — Seeds the 5 campus buildings, 12 months of 2026 electricity readings, default settings, and energy tips
- `supabase/functions/energy-api/index.ts` — Optional Supabase Edge Function backend API (`/health`, `/summary`, `/readings`)

## Setup

### 1. Create and configure Supabase
1. Create a project at [supabase.com](https://supabase.com/dashboard).
2. In **SQL Editor**, run **`supabase/setup_all.sql`** to create the schema, security policies, indexes, and sample data.
   - Alternatively, run `supabase/migrations/202612050001_initial_schema.sql`, then `supabase/migrations/202612050002_optimize_indexes_and_upserts.sql`, then `supabase/seed.sql` in that order.

### 2. Enable authentication
1. In Supabase Dashboard, go to **Authentication → Providers → Email** and ensure Email is enabled.
2. Create authorized users in **Authentication → Users → Add user**. Set a password for each user. Self-registration is disabled in this app, so only created users can sign in.

### 3. Connect and open the website
1. In Supabase Dashboard, go to **Project Settings → API** and copy the **Project URL** and **Publishable / anon key**.
2. Set them in `config.js`, or enter them using **Connect Supabase** in the app.
3. Serve the project over HTTP (for example, open it with VS Code Live Server) and visit the resulting `http://localhost:...` URL. Public campus data is visible without signing in; sign in to manage data and settings.
4. For passwordless sign-in, add your local website URL and deployed website URL under **Authentication → URL Configuration → Redirect URLs** in the Supabase Dashboard. Magic links do not work when the page is opened as a `file://` URL.

The publishable/anon key is intended for browser use and is protected by the database grants and RLS policies below. Never put a Supabase `service_role` key, database password, or other private credential in `config.js` or commit it to Git.

## Security & RLS Architecture

- **Row Level Security (RLS)** is enabled on all `public` tables (`profiles`, `buildings`, `energy_readings`, `campus_settings`, `energy_tips`).
- **Least-Privilege Grants**: `anon` only has `SELECT` on public data; `authenticated` users can only `INSERT`/`UPDATE`/`DELETE` their own rows (`(select auth.uid()) = owner_id / recorded_by`).
- **Role Protection**: `profiles.role` cannot be modified by users (`GRANT UPDATE (display_name) ON public.profiles TO authenticated`), preventing self-promotion to `admin`.
- **Private Schema Helpers**: `private.is_admin()`, `private.handle_new_user()`, and `private.set_updated_at()` live in a non-exposed `private` schema.
- **Security Invoker View**: `public.monthly_building_summary` uses `WITH (security_invoker = true)` so Postgres enforces the caller's RLS policies.

### Optional: Promote a User to Campus Admin
Run in Supabase **SQL Editor** (replace the email):
```sql
update public.profiles
set role = 'admin'
where email = 'admin@campus.edu';
```

### Optional: Deploy the Edge Function Backend
```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase functions deploy energy-api
```
