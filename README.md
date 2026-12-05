# DataShadow

A privacy-first personal finance app that demonstrates a zero trust personal data architecture (SNH-WD-03). It asks one question of every operation: what is the minimum the server actually needs?

**Live demo:** https://data-shadow-ijhh.onrender.com (free hosting: it sleeps when idle and can take about a minute to wake; use sample data only)

## Run it

Requires Node.js 24 or newer. No database server is needed (SQLite is built into Node).

```bash
npm install
npm run build
npm start          # http://localhost:8787
```

For development: `npm run dev`, then open http://localhost:5173. Offline reload works only in the production build, because the service worker is not registered in development.

### Docker and Postgres (optional)

```bash
POSTGRES_PASSWORD=choose-one docker compose up --build   # app + Postgres on http://localhost:8787
```

Without Docker, set `DATABASE_URL` to use your own Postgres; otherwise SQLite is used. To run the server tests against Postgres, set `TEST_DATABASE_URL` to an empty database. Scaling notes: [docs/SCALING.md](docs/SCALING.md).

### AI configuration (optional)

With nothing configured, server analysis uses fixed rules and the UI says no AI model was used. To use Claude, copy `.env.example` to `.env` and either run `ant auth login` and set `AI_PROVIDER=anthropic`, or set `ANTHROPIC_API_KEY`. The key stays on the server. API use is billed to your account.

### Tests

```bash
npm test                          # engine, finance logic and server API
npm run build && npm run e2e      # ten scenarios in a real browser (Edge; set BROWSER_CHANNEL=chrome for Chrome)
```

The tests run with the rules engine. The live Claude call is not covered by them.

## Three-minute demo

1. **Dashboard**: Load demo data (synthetic and labelled).
2. **Analytics**: weekly tobacco pattern, found on the device.
3. **Assistant**: ask a question (local), then "Get advice". Open "See details" for the exact request body.
4. Choose "Not now" (nothing is sent). In Settings reset advice to "Ask me next time", then Allow. Later requests need no question.
5. Turn off the network (DevTools, Network, Offline), add a transaction, queue an analysis, reconnect.
6. **Settings**: create an account, generate a recovery key, enable backup. Restore in a private window.
7. Click **🔒 Your data is protected** at the top and compare the Transmission Inspector with the browser's Network tab.

## Also included

- **Privacy receipt** under each piece of advice: what was sent, what was held back, and the size.
- **Second domain:** `src/health-example/` reuses the engine for health records (classify, decide, transform; no server endpoint). It is behind the lock button.

## For the user

- **First visit:** a welcome screen with sample data, import or manual entry.
- **Dashboard charts:** spending by category and money in against money out, with the figures written out.
- **Recovery key:** can be downloaded as a file.
- **Access:** keyboard focus ring, skip link, phone-width layout. Not tested with a screen reader.
- **What you could save:** a yearly estimate on the Dashboard, worked out on the device from stated assumptions.
- **Savings goal:** a monthly target with progress and what to trim (kept on this device, not in the backup).
- **Remembered corrections:** change a category once and records from the same merchant follow.

Why this matters and who it is for: [docs/PROBLEM.md](docs/PROBLEM.md).

## How the five challenges are solved

| Challenge | Component | What it does |
|---|---|---|
| 1. Classifying computation | `src/privacy-engine/classification.ts`, `src/finance/model.ts` | Extensible registry of data classes (4 levels) and rules. Each operation declares its inputs; input sensitivity and payload sensitivity are tracked separately. Unknown classes are treated as highly sensitive. |
| 2. Local vs remote | `src/privacy-engine/decision.ts` | Answers seven questions and returns local, remote, queue or blocked, with reasons. Local wins unless the device cannot do the task or you ask for the server's benefit. |
| 3. Transforming data | `src/finance/insight.ts`, `src/privacy-engine/transform.ts` | Aggregation, rounding, pseudonymised custom categories, withholding by policy, and local differential privacy for optional statistics. Typed questions are never sent. |
| 4. Restricted connectivity | `src/app/store.ts`, `public/sw.js` | IndexedDB is the source of truth; the app shell is cached; analyses queue and are re-checked against current consent before sending; sync resumes with conflict review. |
| 5. Reconstructing results | `src/finance/insight.ts`, `src/ui/Assistant.tsx` | The server answers about opaque refs (`p1`, `p2`). The ref-to-records map never leaves the device, which reattaches your transactions after validating the response. |

Details, data flow and trust assumptions are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
