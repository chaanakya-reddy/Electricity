# Electricity — Campus Energy Monitor

A browser-based campus electricity dashboard built with HTML, CSS, and vanilla JavaScript. Supabase provides Postgres storage, authentication, row-level security, and Realtime updates. The public dashboard can be viewed without signing in; managing readings and account settings requires an authorized account.

## Features

- Annual electricity totals, monthly trends, building comparisons, cost estimates, CO₂ estimates, and energy-saving tips.
- Filters by building and year, plus CSV export.
- CSV, TSV, JSON, and spreadsheet analysis for university building summaries and monthly campus totals, with private Supabase report history and graph/export.
- User-scoped meter readings, custom buildings, tariff/CO₂ preferences, and profile display name.
- Live updates through Supabase Realtime.
- Local preview data when Supabase is not configured.
- Optional Supabase Edge Function for health checks, analytics, and protected reading operations.

## Quick start

### 1. Set up the database

1. Create a project at [supabase.com](https://supabase.com/dashboard).
2. Open **SQL Editor** and run [`supabase/setup_all.sql`](./supabase/setup_all.sql). It creates the tables, indexes, triggers, grants, RLS policies, sample buildings/readings/settings/tips, and PostgREST schema refresh.

Alternatively, run these scripts in order:

1. [`supabase/migrations/202612050001_initial_schema.sql`](./supabase/migrations/202612050001_initial_schema.sql)
2. [`supabase/migrations/202612050002_optimize_indexes_and_upserts.sql`](./supabase/migrations/202612050002_optimize_indexes_and_upserts.sql)
3. [`supabase/migrations/202612070001_energy_data_imports.sql`](./supabase/migrations/202612070001_energy_data_imports.sql)
4. [`supabase/seed.sql`](./supabase/seed.sql)

The sample readings cover **2026 only**. Selecting 2025 will show zero until you add 2025 data.

### 2. Configure Supabase Auth

1. In the Supabase Dashboard, enable **Authentication → Providers → Email**.
2. Create each authorized account under **Authentication → Users → Add user**, and set or send the user a password.
3. This website has no sign-up form. If accounts must only be admin-created, also disable public sign-ups in the Supabase Auth settings; hiding sign-up in the UI alone does not disable Supabase's sign-up API.
4. For magic links, configure **Authentication → URL Configuration** with the local and deployed website URLs in the redirect allow list. Magic links require an `http://` or `https://` site; they do not work from a `file://` URL.

### 3. Connect the frontend

1. In Supabase **Project Settings → API**, copy the Project URL and the **publishable** key (or legacy `anon` key).
2. Either put those values in `config.js` or open the site and choose **Connection settings** in the footer.
3. Serve the project over HTTP, such as with the VS Code Live Server extension, and open the URL it provides. Opening `index.html` directly also works for password sign-in, but not for magic links.

Example `config.js` shape:

```js
window.CAMPUS_ENERGY_CONFIG = {
  SUPABASE_URL: "https://<project-ref>.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "<publishable-or-anon-key>"
};
```

The publishable/anon key is designed to be included in a browser app; database grants and RLS restrict its access. **Never** put a `service_role` key, database password, personal access token, or other private credential in `config.js` or Git.

## Run and deploy

There is no build step or package install for the static frontend. Open the repository root with a local static web server, or deploy the root directory to any static host.

### GitHub Pages

1. In the GitHub repository, open **Settings → Pages**.
2. Choose deployment from the `main` branch and the repository root, then save.
3. Add the resulting GitHub Pages URL to Supabase **Authentication → URL Configuration → Redirect URLs** if using magic links.
4. Verify that `config.js` contains only the Supabase URL and publishable/anon key, never a secret key.

### Optional Edge Function

The frontend works without deploying the Edge Function. To deploy it with the Supabase CLI:

```sh
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase functions deploy energy-api
```

The function is configured with gateway JWT verification disabled so public health/summary requests can reach it. Reading mutations still verify the caller's bearer token and rely on database RLS. Do not remove those checks or replace the user-scoped client with a service-role client.

Endpoints:

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/functions/v1/energy-api/health` | Public | Check the function and database connection |
| `GET` | `/functions/v1/energy-api/summary?year=2026` | Public or signed-in | Aggregate building and monthly usage |
| `POST` | `/functions/v1/energy-api/readings` | Signed-in bearer token | Insert or update the caller's reading |
| `DELETE` | `/functions/v1/energy-api/readings/{id}` | Signed-in bearer token | Delete a reading allowed by RLS |

## Project layout

| Path | Purpose |
| --- | --- |
| `index.html` | Dashboard, sign-in, management, settings, and connection modal |
| `styles.css` | Responsive visual styling |
| `config.js` | Public Supabase URL and publishable/anon key |
| `js/app.js` | Hash routing, rendering, filters, import history, CSV export, and form handlers |
| `js/importData.js` | Local file conversion, parsing, and validation for university energy reports |
| `js/auth.js` | Supabase Auth session lifecycle and route protection |
| `js/supabaseClient.js` | Supabase data access, Realtime, validation, and preview data |
| `supabase/setup_all.sql` | One-script schema, security, indexes, and sample data setup |
| `supabase/migrations/` | Ordered schema and optimization migrations |
| `supabase/seed.sql` | Idempotent sample data and repair for default tip text encoding |
| `supabase/functions/energy-api/index.ts` | Optional Deno/Supabase Edge Function |
| [`docs/OPERATIONS.md`](./docs/OPERATIONS.md) | Detailed access model, operations, test checklist, and troubleshooting |

## Data access and roles

- `anon` can read only public buildings, readings, global settings, tips, and the reporting view.
- Authenticated members can read public data and their own rows. Their data overrides the public baseline for the same building/month in their view.
- Members can create and manage their own buildings, readings, settings, and display name, subject to RLS.
- Imported energy reports are private to the importing account and appear in that account's saved report history.
- Admins can manage shared baseline data and other users' data. Only a trusted project owner should promote an account to admin.
- Profile roles cannot be changed through the normal profile update API.

For the full table and policy details, see [`docs/OPERATIONS.md`](./docs/OPERATIONS.md) and the SQL migration files.

## Analyze university data files

On the dashboard, choose **Analyze files** and select supported CSV, TSV, JSON, or Excel/ODS files. The importer recognizes building annual totals and campus monthly totals from their headers; spreadsheet worksheets and JSON object arrays are converted in memory to CSV-shaped data. It requires one reading per month for a monthly annual report and checks whether both annual totals agree within 1 kWh. After parsing, the report is automatically saved to the signed-in user's private Supabase history. The original files stay in the browser; normalized report data and source filenames are saved. Export with **Download Data (CSV)** or load earlier reports from **Your saved report history**. Excel/ODS parsing uses the SheetJS browser library loaded from its CDN.

Run the new migration (or rerun `supabase/setup_all.sql`) before importing into an existing Supabase project. Sign in before importing for immediate saving; if signed out, the report remains on screen and is saved after sign-in. The report keeps the two source resolutions separate: building annual totals and campus-wide monthly totals. It does not invent daily or per-building monthly readings. Since the current REVA files do not include a year, the imported report labels the year as unspecified. Use **Return to app data** to leave the imported report and return to the dashboard's configured data source.

## Troubleshooting

| Symptom | Likely cause and action |
| --- | --- |
| `permission denied for table buildings` | The database setup/grants were not applied. Run `supabase/setup_all.sql` in the correct Supabase project. |
| `Invalid email or password` | Confirm the user exists under **Authentication → Users**, has a password, and has verified their email if email confirmation is enabled. |
| Magic link reports an invalid redirect | Serve the page over HTTP/HTTPS and add its exact URL to Supabase **Redirect URLs**. |
| Dashboard shows no readings for 2025 | The included seed data is for 2026 only. Add readings for 2025 if required. |
| Site is in preview mode | Check the URL/key in `config.js` or open **Connection settings** in the footer. Use only a publishable/anon key. |
| Settings or Manage redirects to sign-in | The session has expired or the user is not signed in. Sign in with an authorized account. |

If existing default energy tips show garbled characters, run [`supabase/seed.sql`](./supabase/seed.sql) again; its repair only updates the known seeded tips.

## Verification

Run the CSV importer tests with Node.js using `node --test tests/importData.test.js`. A browser smoke-test checklist is documented in [`docs/OPERATIONS.md`](./docs/OPERATIONS.md). Test create/update/delete workflows against a development Supabase project or test account, not production data.

## License

No license file is currently included. Add a `LICENSE` file before redistributing this project if you intend to grant reuse rights.


## Contributors
- **P Chaanakya Chowhan Reddy** ([@chaanakya-reddy](https://github.com/chaanakya-reddy))
- **Pavan**
- **Prajwal**
- **Murali**
- **Rizwan**