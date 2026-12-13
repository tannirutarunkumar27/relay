# Relay

**Your personal tickets for the real-world deadlines you can't miss.** Book a Tatkal ticket at 10:00, submit a form before the portal closes, pay a bill by Friday: each one is a ticket with a deadline, notes, a checklist, updates and a phase. When the time comes you see it at once, and if you let it pass it turns red as **Missed**.

## Live demo

**https://relay-tickets.vercel.app** (create an account on the login page; every account has its own private tickets)

## What it does
- **Tickets like Jira, but just yours:** key (`TKT-12`), title, notes, category, priority, link, deadline (date and time, India time by default), reminders, checklist, comments and a full activity trail. Edit or delete any ticket; delete has Undo.
- **Phases:** Open, In progress, Done, Closed. If the deadline passes while a ticket is still Open or In progress it becomes **Missed**, shown in red everywhere, until you finish it or set a new deadline.
- **Focus page:** your next deadline on a live departure-board countdown, then Missed, Today, Tomorrow, This week and Later, with a live "Now" line.
- **Quick add:** type "Book Tatkal AC tomorrow 10am" and the date, time and category are filled in. Templates for Tatkal AC (10:00), Tatkal Sleeper (11:00), forms and bills.
- **Alerts when it's time:** a "Due now" banner with sound, a tab title badge and browser notifications (while Relay is open). Optional **email reminders** (off by default) work even when it's closed.
- **Accounts:** open sign-up; admins can create users, reset passwords and switch accounts off, but never see anyone's tickets.
- Installable on your phone (PWA), dark mode, keyboard friendly (`n` for a new ticket).

## Stack
React 19 + Vite · Fastify (Node 22, TypeScript) · PostgreSQL · optional Redis · Vercel serverless or Docker/Kubernetes.

## Run it
```bash
npm install
export DATABASE_URL=postgres://postgres@localhost:5432/relay   # a local Postgres
npm run migrate -w apps/api
npm run create-user -w apps/api -- admin admin "Admin"          # prints a generated password once
npm run dev                                                     # api :4000, web :5173
npm test
```
Or `docker compose up --build` and open http://localhost:8080.

### Email reminders (optional)
Off by default and never required. To turn them on: set `RESEND_API_KEY` on the server, call `GET /api/v1/internal/remind` every minute with `Authorization: Bearer $CRON_SECRET` (compose and Kubernetes do this for you; on Supabase use `pg_cron` + `pg_net`), then each person switches "Email reminders" on in Settings and adds an address. With a free Resend account and no verified domain, mail can only go to the Resend account owner's address.

### Phone notifications (optional)
Web push, best-effort. Generate keys once with `npx web-push generate-vapid-keys`, then set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (secret) and `VAPID_SUBJECT` (your app URL) on the server. Each person turns it on in Settings, then Alerts. On iPhone the app must first be added to the Home Screen. Battery savers can delay pushes, so for something like Tatkal also set a phone alarm. The same every-minute reminder job sends them.

### Appearance and categories
Settings has Light / Dark / Match phone, 4 light and 3 dark backgrounds (Paper, Mist, Sand, Mint, Slate, Midnight, Black), 6 accents and a high-contrast switch. New devices start in Light. Colours live in `apps/web/src/lib/themes.ts`; `npm run themes` (part of the web build) regenerates the CSS and fails if any pair misses WCAG AA contrast. Categories are per user (create inline while adding a ticket, or manage them in Settings).

## How the demo is deployed
`deploy/` holds three small files. Vercel's build clones this repo, builds the web app and bundles the API into one serverless function (Build Output API). The function migrates the database on start. The database is Supabase Postgres; Redis is disabled (`REDIS_URL=none`, in-memory fallback).

## API (v1, JSON, Bearer token)
`POST /auth/register|login` · `GET|PATCH /me` · `POST /me/password` · `GET|POST /tickets` · `GET /tickets/summary` · `GET|PATCH|DELETE /tickets/:id` · `POST /tickets/:id/restore|snooze|comments|checklist` · `PATCH|DELETE /tickets/:id/checklist/:itemId` · `GET|POST /admin/users` · `PATCH /admin/users/:id` · `POST /admin/users/:id/reset-password` · `GET /internal/remind` (secret) · `GET /healthz /readyz /metrics`.
Edits carry the ticket `version`; a stale write gets `409` instead of overwriting. Errors look like `{ "error": "code", "message": "…" }`.

## Repo layout
```
apps/api   Fastify API, SQL migrations, tests
apps/web   React app (design tokens → components → pages)
deploy     Vercel build files     infra  nginx + Kubernetes     docs  design notes
```
The earlier multi-tenant team version (projects, sprints, SLAs, automations) is kept under the branch `team-edition`.
