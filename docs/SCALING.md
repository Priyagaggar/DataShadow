# How DataShadow scales

## Why it starts in a good place

Totals, trends, recurring-purchase detection, savings estimates, categorising and import all run in the user's browser. Adding a user adds almost nothing to server work for these. The server is only asked to:

| Request | Server work |
|---|---|
| Sign up, sign in | A deliberately slow password hash. This is the heaviest routine cost. |
| Backup and sync | Store and return one encrypted blob per user. The server cannot read or search it. |
| Advice | Validate a small summary and answer it. Nothing is stored. |
| Community statistics | Insert four numbers; read averages. |

## What is in place

- **Two databases behind one interface** (`server/store.ts`): SQLite with nothing to install, or Postgres when `DATABASE_URL` is set. The server tests pass on both.
- **Safe simultaneous saves:** the version check and the write are one statement, so two devices or two server instances cannot overwrite each other silently.
- **Container:** `Dockerfile`, and `compose.yaml` to run the app with Postgres.
- **Reusable engine:** `src/privacy-engine/` imports nothing from the finance app; `src/health-example/` uses it for a second domain.

## What would break first, and the fix

| Limit | Why | Next step |
|---|---|---|
| Rate limits are per server instance | Counters are in memory | Move them to a shared store such as Redis |
| Sync sends the whole vault | One encrypted blob per user, up to the 3 MB request limit | Split by month and sync only changed parts |
| Password hashing under load | CPU-bound by design | Add instances behind a load balancer |
| Expired sessions and old counters accumulate | No cleanup job | Scheduled cleanup |
| Community averages are computed on each read | Scans all reports | Keep running totals |
| Advice with an AI model | Cost and delay grow with each request | Job queue and per-user quotas |
| Schema changes | Tables are only created, never migrated | Add versioned migrations |

## Not measured

No load test has been run, so this document makes no claim about how many users one instance can serve. A demo runs on a free Render instance, which is not a measure of capacity.
