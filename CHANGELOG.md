# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0-rc.1] - 2026-12-04

### Added
- Multi-stage production `Dockerfile` (`web` standalone Next.js target with `/healthz` healthcheck and `worker` target for `@tahseel/worker`) running under a non-root `nodejs` user, plus `.dockerignore`.
- Public landing page and legal routes (privacy policy and terms of service).
- Onboarding currency selection so new workspaces configure their default currency during initial setup.
- Inline confirmation dialogs for destructive and sensitive workflow actions.

### Changed
- Enabled `output: "standalone"` in `apps/web/next.config.ts` for lean container builds.
- Pinned local infrastructure images in `docker-compose.yml` (`minio/minio`, `minio/mc`, `axllent/mailpit`) to explicit version tags while preserving loopback bindings and required password guards.
- Hardened `.env.example` with missing compose/auth variables (`POSTGRES_PASSWORD`, `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `EMAIL_VERIFICATION_ENABLED=0`), cleared placeholder API key values, updated `EMAIL_FROM` to `"Dafqly <no-reply@localhost>"`, and removed stale documentation references.
- Applied production hardening across environment validation, security headers, and runtime configuration.

### Fixed
- Standardized ISO 4217 currency handling and formatting across invoices, statements, and onboarding flows.

## [0.9.0] - 2026-11-01

### Added
- Initial feature-complete Dafqly workspace (`@tahseel/web`, `@tahseel/worker`, and shared `@tahseel/*` packages) with multi-tenant PostgreSQL RLS, Better Auth, BullMQ reminders, Paymob payment links, WhatsApp Cloud API integration, and Arabic/English localization.
