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

## Demo account

Run the project (see [Run locally](#run-locally)), seed the demo tenant with
`RESET_RICH_SEED=1 pnpm db:seed:rich`, then open the login page
(`/ar/login` or `/en/login`). The demo credentials are displayed right on the
login form in a dedicated box with a one-click **"Sign in with demo account"**
button — no sign-up needed:

| | |
| --- | --- |
| **Email** | `demo@dafqly.app` |
| **Password** | `demo1234` |

You land directly on a fully seeded workspace (**شركة الدلتا للتجارة
والمقاولات**) with 12 customers, 32 invoices, 16 payments, 6 cheques,
6 promises-to-pay, 3 disputes, reminders, messages, and collection tasks —
all people, phones, and amounts are synthetic. The AI copilot answers over
this dataset out of the box.

Secondary demo account: `demo@tahseel.test` / `DafqlyDemo2026!`
(3 customers, 3 invoices).

## Screenshots

### Marketing site & sign-in

Landing page (EN) — activity feed with reminders, receipt claims, and cheques:

![Dafqly landing page](docs/screenshots/01-landing-en.webp)

FAQ, call-to-action, and footer:

![Landing FAQ and CTA](docs/screenshots/02-landing-faq-cta-en.webp)

Sign-in with tenant-isolation notice:

![Sign-in page](docs/screenshots/03-login-en.webp)

### Dashboard & KPIs

Collections overview — outstanding, collected this month, overdue, per-currency
balances, and collection rate (EN):

![English dashboard overview](docs/screenshots/04-dashboard-en.webp)

Arabic RTL overview (light theme):

![Arabic dashboard, light theme](docs/screenshots/13-dashboard-ar-light.webp)

Arabic analytics — aging buckets, top debtors, reminder performance:

![Arabic dashboard aging analysis](docs/screenshots/14-dashboard-ar-light-aging.webp)

Dark-theme Arabic dashboard with the copilot dock:

![Arabic dashboard, dark theme](docs/screenshots/08-dashboard-ar-dark.webp)

### AI copilot

Copilot welcome with suggested questions over your ledger:

![AI copilot welcome](docs/screenshots/05-dashboard-ai-en.webp)

Copilot tools running live ("Read workspace KPIs"):

![AI copilot running workspace tools](docs/screenshots/06-dashboard-ai-thinking-en.webp)

Executive briefing — bounced-cheque alert, action queue, and top priorities
computed from workspace data:

![AI executive briefing](docs/screenshots/07-dashboard-ai-briefing-en.webp)

### Customers, cheques & tasks

Customers (العملاء) — balances, smart-priority scoring, WhatsApp quick actions,
and reminder controls (dark theme):

![Arabic debtors list, dark theme](docs/screenshots/09-debtors-ar-dark.webp)

Customers with notification center (disputes, payment promises) — light theme:

![Arabic debtors list with notifications](docs/screenshots/15-debtors-ar-light.webp)

Cheque management (إدارة الشيكات) — postdated cheques, maturity alerts, and
photo intake:

![Arabic cheques management](docs/screenshots/10-cheques-ar.webp)

Tasks & tickets workspace (المهام والتذاكر) — team workload distribution and
AI-suggested reminders:

![Arabic tasks workspace](docs/screenshots/11-tasks-ar.webp)

Arabic aging analysis donut with overdue concentration:

![Arabic aging analysis](docs/screenshots/12-dashboard-ar-aging.webp)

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
