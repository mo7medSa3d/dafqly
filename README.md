# Dafqly

Dafqly is a multi-tenant, Arabic-first (RTL) B2B accounts receivable and collections SaaS platform. It combines PostgreSQL Row-Level Security (RLS) ledgers, automated WhatsApp/SMS reminder workflows, Paymob payment links, customer payment portals, cheque tracking, and an approval-gated AI copilot.

## Requirements

- **Node.js** 22+
- **pnpm** 10+ (`pnpm@10.34.9` via Corepack)
- **PostgreSQL** 16
- **Redis** 7
- **S3-compatible storage** (MinIO provided for local development)

## Setup

```bash
git clone <repo-url> dafqly
cd dafqly
cp .env.example .env
# Set POSTGRES_PASSWORD, MINIO_ROOT_PASSWORD, SESSION_SECRET, and PHONE_HASH_PEPPER in .env
docker compose up -d
pnpm install
pnpm db:migrate
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | Runtime environment (`development`, `test`, `production`) |
| `APP_URL` | `http://localhost:3000` | Public base URL for auth callbacks, links, and webhooks |
| `DEFAULT_TIMEZONE` | `Africa/Cairo` | Default tenant timezone for quiet hours and schedules |
| `DEFAULT_LOCALE` | `ar` | Default UI locale (`ar` / `en`) |
| `SESSION_SECRET` | *(required)* | 32+ char secret for session signing |
| `PHONE_HASH_PEPPER` | *(required)* | 32+ char HMAC pepper for `debtors.phone_hash` |
| `DATABASE_URL` | `postgres://tahseel:tahseel@localhost:5432/tahseel` | Owner DB connection (migrations and platform jobs) |
| `APP_DATABASE_URL` | `postgres://tahseel_app:tahseel_app_dev@localhost:5432/tahseel` | RLS-enforced application DB connection |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection for BullMQ queues |
| `S3_ENDPOINT` / `S3_BUCKET` | `http://localhost:9000` / `tahseel-files` | S3-compatible storage endpoint and bucket |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | `minioadmin` / `minioadmin` | Object storage credentials (`S3_FORCE_PATH_STYLE=true` for MinIO) |
| `DRY_RUN_MESSAGING` | `true` | Render messages without calling external WhatsApp/SMS APIs |
| `WHATSAPP_*` / `SMS_*` | *(empty)* | Meta WhatsApp Cloud API credentials and SMS fallback |
| `PAYMOB_*` | `PAYMOB_ALLOW_FAKE=false` | Paymob keys, integration ID, and HMAC-SHA512 webhook secret |
| `AI_PROVIDER` / `AI_MODEL` | `gemini` / `gemini-3.1-flash-lite` | LLM provider (`gemini`, `anthropic`, or OpenRouter) and model |
| `LLM_MONTHLY_BUDGET_USD` | `50` | Platform monthly AI spend ceiling (`LLM_PER_TENANT_DAILY_BUDGET_USD=2`) |
| `SENTRY_DSN` / `LOG_LEVEL` | *(empty)* / `info` | Error tracking DSN and structured log level |

See `.env.example` for the full list of variables and local Mailpit SMTP defaults.

## Run

```bash
# Development (run web and worker in separate terminals)
pnpm dev
pnpm worker

# Production build and start
pnpm build && pnpm start
```

## Test

```bash
pnpm lint       # ESLint, brand-token check, secrets scan, i18n parity
pnpm typecheck  # TypeScript check across all workspaces
pnpm test       # Unit and integration tests
pnpm test:e2e   # Migrates, resets demo seed, and runs Playwright E2E suite
```

## Deploy

- **Containers**: Build and run the `web` and `worker` Docker targets (`docker build --target web` and `docker build --target worker`) against managed PostgreSQL 16, Redis 7, and S3-compatible storage.
- **Health checks**: Use `/healthz` for liveness probes and `/readyz` for readiness probes (verifies database and Redis connectivity).
- **Backups & recovery**: Run `scripts/backup.sh` for scheduled PostgreSQL dumps and `scripts/restore.sh` to restore from backup archives.
- **Operations & security**: Follow [docs/RUNBOOK.md](docs/RUNBOOK.md) for deployment, provider cutover, and incident procedures, and [docs/SECURITY.md](docs/SECURITY.md) for security controls and release checklists.
