# Deploying EverLeafDB to Vercel

The app is the Next.js project in `frontend/`. It needs a hosted PostgreSQL with **PostGIS** and **pgvector**.
Neon (free tier, 0.5 GB) works well and can be added from the Vercel Marketplace.

## 1. Database

1. In Vercel: **Storage → Create Database → Neon** (or create a project at neon.tech). Pick **PostgreSQL 18**
   if offered, and a region near your users (Singapore/Mumbai for Bengaluru).
2. Copy two connection strings from Neon: the **direct** one (host without `-pooler`) and the **pooled** one
   (host with `-pooler`).
3. Copy the local database over (run from `frontend/`; your local PostgreSQL must be running):

   ```powershell
   $env:TARGET_DATABASE_URL = "<direct connection string>"
   node scripts/db/push-to-cloud.mjs
   ```

   This enables the extensions, creates the `everleaf_app` role used by row-level security, copies all data,
   shrinks photos to fit the free tier, and rebuilds a 15,000-row planner benchmark corpus.
   At the end it prints local and cloud row counts side by side, and checks that row-level security
   shows 0 trees when no one is signed in. Your local database is only read, never changed.

## 2. Secrets

Pick a new staff password (the site is public, so do not reuse the development one) and run:

```powershell
node scripts/hash-password.mjs "<new staff password>"
```

It prints `EVERLEAF_STAFF_PASSWORD_HASH`, `EVERLEAF_AUTH_SECRET` and `CRON_SECRET`.

## 3. Vercel project

1. **Add New → Project**, import the GitHub repo, and set **Root Directory = `frontend`**. The framework is detected as Next.js.
2. **Environment Variables** (Production and Preview):

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | Neon **pooled** connection string |
   | `EVERLEAF_STAFF_PASSWORD_HASH` | from step 2 |
   | `EVERLEAF_AUTH_SECRET` | from step 2 |
   | `CRON_SECRET` | from step 2 |
   | `GEMINI_API_KEY` | your Gemini key (similarity search and photo analysis) |

   If you created the database through the Vercel Marketplace, `DATABASE_URL` is already set to the pooled URL.
3. Deploy. `vercel.json` adds an hourly schedule that refreshes the ward-health view and escalates overdue reports.

## 4. On the phone

Open the deployment URL, then **Add to Home Screen** (Safari share menu / Chrome menu) to get an app icon.
Citizens can report without signing in. Staff sign in under **Authority & Admin** with the new password.
Photos taken on the phone keep their GPS location: large photos are shrunk in the browser before upload,
and their EXIF location is sent along.

## Notes

- Sign-in cookies are `Secure` in production, so use the `https://` URL.
- The free tier suspends the database when idle, so the first request after a while takes a second or two.
- The Query Planner page shows the benchmark runs copied from local (50k-row corpus). A new run from the
  page uses the 15k cloud corpus, so expect different absolute timings.
