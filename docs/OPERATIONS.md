# Operations and troubleshooting

This document covers the Supabase access model, account administration, deployment details, and safe end-to-end testing for the Campus Energy Monitor.

## Application flow

1. `index.html` loads the Supabase JavaScript SDK, `config.js`, and the four files under `js/`.
2. `js/supabaseClient.js` creates the browser client when a URL and publishable/anon key are configured. Without them, the dashboard uses local preview data.
3. `js/auth.js` restores and verifies the current Supabase Auth session. It protects `#/manage` and `#/settings`; the overview is public.
4. `js/app.js` fetches public campus data, renders the dashboard, and wires forms, navigation, filters, report history, CSV export, and Realtime subscriptions.
5. Postgres grants and RLS remain the authority for reads and writes. Hiding a route or button is not a substitute for an RLS policy.

## File analysis and private Supabase history

The dashboard can analyze CSV, TSV, JSON, and Excel/ODS files in the browser. Select a building summary file, a campus monthly summary file, or both. The importer converts delimited text, JSON object arrays, and spreadsheet worksheets into CSV-shaped data in memory, then detects supported column headers. It validates numeric values, duplicate rows, and month names. A monthly annual report must include all 12 months. When both report types are selected, it compares annual building consumption against the sum of monthly campus consumption, considering a difference of at most 1 kWh a match, and reports larger mismatches rather than changing the data.

When signed in, each successful import is automatically inserted into `public.energy_data_imports`. The original file is not stored; the normalized report and source filenames are. Each row is an immutable history entry, private to its owner under RLS. The dashboard loads the latest report on sign-in and lets the owner select from the 50 most recent imports. Run `supabase/migrations/202612070001_energy_data_imports.sql` on existing projects, or use `supabase/setup_all.sql` for a new/rebuilt database. If the user imports while signed out, the report remains in page memory and saves after sign-in.

The current REVA files have annual building totals and monthly campus totals, but no year, daily readings, or per-building monthly readings. The report keeps those source resolutions separate rather than inventing finer-grained values. The dashboard displays a monthly trend graph; **Download Data (CSV)** exports both report sections. **Return to app data** restores the configured preview or Supabase data. Excel/ODS reading relies on the SheetJS CDN library; files themselves remain in the browser.

## Database objects

| Object | Purpose |
| --- | --- |
| `public.profiles` | Auth user profile and server-managed `member`/`admin` role |
| `public.buildings` | Public campus buildings and user-owned custom buildings |
| `public.energy_readings` | Public campus baseline and private user readings |
| `public.campus_settings` | Global default and per-user tariff/CO₂ settings |
| `public.energy_tips` | Public energy-saving tips, writable by admins |
| `public.energy_data_imports` | Immutable imported report history, private to the importing user |
| `public.monthly_building_summary` | Security-invoker reporting view |
| `private.is_admin()` | Internal RLS helper |
| `private.handle_new_user()` | Creates a profile after an Auth user is created |
| `private.set_updated_at()` | Maintains `updated_at` fields |

The initial migration enables RLS, defines the policies, and assigns the Data API grants. The optimization migration adds supporting indexes and unique constraints used by atomic upserts. The imported-reports migration creates the private history table. Keep the migration order in the README.

## Account administration

### Create a member account

1. Open Supabase **Authentication → Users → Add user**.
2. Create the user and set a password, or send an invitation if the project is configured for it.
3. If email confirmation is enabled, confirm the account before password sign-in.
4. The database trigger creates the corresponding `public.profiles` row.

The application does not provide self-registration. For a strict invitation-only deployment, disable new user sign-ups in the Supabase Auth project settings as well; client-side restrictions alone do not turn off the Auth API's registration endpoint.

### Promote a trusted administrator

Run this in Supabase SQL Editor as the project owner. Substitute the administrator's email:

```sql
update public.profiles
set role = 'admin'
where email = 'admin@campus.edu';
```

Verify that exactly one intended profile was updated. Do not grant users permission to update their own `role`.

## Local and hosted URLs

- Use a local HTTP server or HTTPS host. `file://` can load the page and supports password sign-in, but cannot be used as a magic-link redirect.
- In Supabase **Authentication → URL Configuration**, set the site's primary URL and add every local/hosted app URL that may be used for authentication redirects.
- For GitHub Pages, the project URL usually has the form `https://<owner>.github.io/<repository>/`. Add the exact deployed URL to the redirect allow list.
- The footer's **Connection settings** button opens the project URL/key modal. The setup banner also offers connection when no project is configured.

## Safe browser smoke-test checklist

Run read-only checks against production. Use a development project/test account for any step that creates, changes, or deletes data.

### Public dashboard

- Open `#/overview` while signed out.
- Confirm buildings, monthly rows, totals, tips, and insights load.
- Change the building filter and verify the monthly total changes.
- Change year and confirm data availability. Seed data includes 2026 only.
- Generate a CSV and verify it contains the selected year's monthly data.
- Check that the dashboard remains usable on a narrow/mobile viewport.

### Authentication and protected routes

- Open `#/manage` and `#/settings` signed out; both should redirect to sign-in.
- Sign in using a provisioned, verified account; verify the session survives a reload.
- Confirm Manage and Settings become available only after sign-in.
- Sign out and confirm protected routes redirect again.
- Test magic-link delivery only on HTTP/HTTPS with the URL allow list configured.
- Do not use shared or production credentials in logs, screenshots, issue reports, or chat.

### Authorized write flows (development project only)

- Create a custom building and verify it appears after a refresh.
- Create a reading, edit it, reload, and confirm the saved values.
- Delete the test reading/building and verify it is gone. Check any dependent readings before deleting a building.
- Save tariff/CO₂ preferences and a profile display name, reload, and verify persistence.
- Test the admin-only baseline editing and admin role workflows with a dedicated test admin.
- Import supported sample files while signed in; verify one private history entry is created and reload/select it.
- Import while signed out, then sign in and verify the pending report saves. Confirm a different account cannot see the first account's report.

### Edge Function (if deployed)

- `GET /health` should return `{ "ok": true, ... }`.
- `GET /summary?year=2026` should return monthly totals and building totals.
- `POST /readings` and `DELETE /readings/{id}` must reject requests without a valid user bearer token.
- Test mutation endpoints only with a development account and disposable test rows.

## Edge Function authentication notes

`supabase/config.toml` sets `verify_jwt = false` for `energy-api`, allowing public health and summary requests through the gateway. The function itself must continue to verify a bearer token for `POST /readings` and `DELETE /readings/{id}`. It uses the caller's token and anon key so Postgres RLS applies. Never use a service-role key in the browser or replace this with a service-role client unless the endpoint is redesigned and separately secured.

## Troubleshooting

### Permission denied on public tables

1. Confirm the frontend URL/key point to the intended Supabase project.
2. Run `supabase/setup_all.sql`, or apply all three migrations in README order.
3. Confirm the `anon` grants and public-read RLS policies exist.
4. Reload the page after PostgREST refreshes its schema cache.

### Sign-in reports invalid credentials

- Confirm the account exists under **Authentication → Users**.
- Confirm the user is using the password set for that account.
- If email confirmation is enabled, confirm the email first.
- The app has no registration form; a campus administrator must create accounts.

### Magic link does not arrive or redirect

- Use the exact authorized user email.
- Check the Auth email provider and SMTP/email delivery settings.
- Serve the app over HTTP/HTTPS; local file URLs are not valid redirect URLs.
- Add the full local/deployed URL in **Authentication → URL Configuration → Redirect URLs**.

### Data reads correctly but writes fail

- Check the user's session is active.
- Confirm the target rows are visible to that user under RLS.
- A member may only write rows allowed by their policies. Only an admin may modify shared baseline rows or admin-managed tips.
- Check Supabase Logs for Postgres policy, constraint, or schema-cache errors.
- If an imported report cannot be saved or its history cannot load, apply `supabase/migrations/202612070001_energy_data_imports.sql` (or rerun `supabase/setup_all.sql`) and retry.

### Garbled default energy tips

Re-run `supabase/seed.sql`. Its repair updates seeded defaults by their known sort order and description while leaving unrelated tips untouched.

### CSV appears not to download

Allow downloads for the site in the browser. The app creates a CSV Blob in the browser; it does not send the export to Supabase.
