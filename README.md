# Dafqly — دفـقلي

**Arabic-first (RTL) B2B accounts-receivable & collections SaaS.** Dafqly helps
finance teams track outstanding invoices, send automated WhatsApp/SMS payment
reminders, collect through Paymob payment links, follow postdated cheques,
answer customer disputes, and work a daily collection queue — with strict
per-tenant data isolation (PostgreSQL Row-Level Security) and an
approval-gated AI copilot that drafts, prioritizes, and explains, but never
sends or books anything without a human clicking approve.

> إدارة تحصيل عربية أولًا: فواتير، تذكيرات واتساب مؤتمتة، شيكات آجلة،
> روابط دفع إلكترونية، ومساعد ذكي يراجع قبل أي إجراء.

---

## Live demo

| | |
| --- | --- |
| **Demo URL** | https://peripherals-stopping-massachusetts-dates.trycloudflare.com |
| **Email** | `demo@dafqly.app` |
| **Password** | `demo1234` |

Open the login page (`/ar/login` or `/en/login`) — the demo credentials are
shown in a dedicated box with a one-click **"Sign in with demo account"**
button. No sign-up needed: you land directly on a fully seeded workspace
(**شركة الدلتا للتجارة والمقاولات**) with 12 customers, 32 invoices, 16
payments, 6 cheques, 6 promises-to-pay, 3 disputes, reminders, messages, and
collection tasks. All people, phones, and amounts are synthetic.

Secondary demo account: `demo@tahseel.test` / `DafqlyDemo2026!`
(3 customers, 3 invoices). Public customer statement:
`/s/rich-statement-demo-2026-token-0001`.

> The demo runs behind a Cloudflare Tunnel on the developer's machine, so the
> URL above is live while that machine is on, and a fresh URL is issued on
> every tunnel restart. See [`docs/CLOUDFLARE-DEPLOY.md`](docs/CLOUDFLARE-DEPLOY.md)
> for the quick-tunnel command and the named-tunnel (stable domain) setup.

## Screenshots

Marketing landing (EN):

![Dafqly landing page](docs/screenshots/01-landing-en.png)

Dashboard with the AI copilot open — executive briefing over live ledger data:

![Dashboard with AI copilot](docs/screenshots/05-dashboard-ai-en.png)

Copilot answering from the workspace (bounced-cheque alert, action queue):

![AI briefing on the dashboard](docs/screenshots/07-dashboard-ai-briefing-en.png)

Arabic RTL workspace — aging analysis and top debtors:

![Arabic dashboard](docs/screenshots/12-dashboard-ar.png)

Customers (العملاء) in Arabic, with notifications and smart-priority filters:

![Arabic debtors list](docs/screenshots/15-debtors-ar.png)

More captures live in [`docs/screenshots/`](docs/screenshots/).

## Features

- **Ledger core** — multi-currency invoices (kept separate per currency),
  payments & allocations, partial payments, refunds, promises-to-pay,
  disputes, and an audit log. Streaming-safe rounding done in minor units.
- **Automated reminders** — WhatsApp Cloud API + SMS fallback on schedules
  with quiet hours, Friday-morning skip, per-tenant tone, and idempotent
  delivery (`DRY_RUN_MESSAGING` renders without sending).
- **Paymob collection links** — invoices get hosted payment links; webhook
  HMAC-SHA512 verification, replay protection, and fake-mode for demos.
- **Customer portal & public statements** — tokenized statement links where
  clients view balances, claim payments, upload transfer receipts, and
  promise to pay.
- **Postdated cheques** — maturity tracking, upcoming-cheque alerts, and
  bounce handling wired into the copilot briefing.
- **Smart Scan (OCR)** — photograph a paper ledger/receipt and get draft
  rows to confirm before anything is booked.
- **Approval-gated AI copilot** — daily briefing, smart drafts, "ask AI"
  over your ledger, optimal-reminder scheduling, liquidity & risk analysis,
  and settlement plans. Actions require approval; model calls run behind
  per-tenant and platform monthly budgets.
- **Multi-tenancy done properly** — PostgreSQL RLS with an app role that
  cannot bypass tenant isolation, tenant-scoped sessions, and rate limits.
- **Arabic-first UX** — full RTL with Eastern-Arabic numerals option,
  `Africa/Cairo` defaults, next-intl parity enforced in CI lint.

## Tech stack

| Layer | Choice |
| --- | --- |
| Web | Next.js 15 (App Router), React 19, Tailwind, tRPC, better-auth |
| Worker | Node + BullMQ (reminder engine, nightly maintenance) |
| Data | PostgreSQL 16 (RLS), Drizzle ORM, Redis 7 |
| Storage / mail | S3-compatible (MinIO local), SMTP (Mailpit local) |
| Payments / messaging | Paymob, Meta WhatsApp Cloud API, SMS providers |
| AI | OpenRouter / Gemini / Anthropic behind a provider abstraction |
| Monorepo | pnpm workspaces (`apps/web`, `apps/worker`, `packages/*`) |

## Run locally

Requirements: **Node.js 22+**, **pnpm 10+** (Corepack pins 10.34.9),
**Docker** (Postgres 16, Redis 7, MinIO, Mailpit).

```bash
git clone https://github.com/mo7medSa3d/dafqly.git
cd dafqly
cp .env.example .env
# Set POSTGRES_PASSWORD, MINIO_ROOT_PASSWORD, SESSION_SECRET (32+ chars),
# and PHONE_HASH_PEPPER (32+ chars) in .env
docker compose up -d
pnpm install
pnpm db:migrate

# Rich synthetic demo tenant (12 debtors / 32 invoices / …)
# Login shown on the login page: demo@dafqly.app / demo1234
RESET_RICH_SEED=1 pnpm db:seed:rich

# Terminal 1 — web (http://localhost:3000)
pnpm dev
# Terminal 2 — reminder worker
pnpm worker
```

Production: `pnpm build && pnpm start`. Health endpoints: `/healthz`
(liveness) and `/readyz` (DB + Redis readiness).

## Configuration (highlights)

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_URL` | `http://localhost:3000` | Public base URL (auth, webhooks, links) |
| `TRUSTED_ORIGINS` | — | Extra comma-separated allowed origins (e.g. tunnel hosts) |
| `SESSION_SECRET` / `PHONE_HASH_PEPPER` | *(required)* | 32+ char signing secret / HMAC pepper |
| `DATABASE_URL` / `APP_DATABASE_URL` | `postgres://…@localhost:5432/tahseel` | Owner (migrations) / RLS app role |
| `REDIS_URL` | `redis://localhost:6379` | BullMQ queues |
| `DRY_RUN_MESSAGING` | `true` | Render reminders without calling WhatsApp/SMS |
| `PAYMOB_ALLOW_FAKE` | demo-friendly | Simulated Paymob links when keys are absent |
| `AI_PROVIDER` / `AI_MODEL` | `openrouter` / … | Copilot provider + model (`OPENROUTER_API_KEY`, `GEMINI_API_KEY`, Anthropic…) |
| `NEXT_PUBLIC_DEMO_EMAIL` / `NEXT_PUBLIC_DEMO_PASSWORD` | `demo@dafqly.app` / `demo1234` | Demo credentials displayed on the login page |

See `.env.example` for the full list.

## Test

```bash
pnpm lint       # ESLint + brand-token check + secrets scan + i18n parity
pnpm typecheck  # TypeScript across all workspaces
pnpm test       # Unit + integration tests
pnpm test:e2e   # Migrate + demo seed + Playwright suite
```

## Deploy

- **Cloudflare (current demo)** — the live demo is exposed through a
  Cloudflare Tunnel; steps and the named-tunnel upgrade path are in
  [`docs/CLOUDFLARE-DEPLOY.md`](docs/CLOUDFLARE-DEPLOY.md).
- **Containers** — `docker build --target web` / `--target worker` against
  managed PostgreSQL 16, Redis 7, and S3-compatible storage. Runbook:
  [`docs/RUNBOOK.md`](docs/RUNBOOK.md), security model: [`docs/SECURITY.md`](docs/SECURITY.md).

## Project layout

```
apps/web        Next.js app (pages, API, tRPC, auth)
apps/worker     BullMQ reminder/maintenance worker
packages/core   env config, shared domain primitives
packages/db     Drizzle schema, migrations, seeds (demo/rich/stress)
packages/providers  WhatsApp/SMS/Paymob/AI provider adapters
packages/reminders  scheduling & reminder engine
packages/brand  brand tokens (name, colors, fonts)
packages/templates  message templates (ar/en)
docs/screenshots  portfolio captures
```
