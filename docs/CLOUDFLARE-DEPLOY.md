# Deploying the Dafqly demo on Cloudflare

Dafqly is a serverful Node app (Next.js server + BullMQ worker + PostgreSQL +
Redis). It does **not** run natively on Cloudflare Pages/Workers: the worker
needs long-lived TCP connections to Redis, password hashing uses native
`argon2`, and the DB layer speaks the Postgres wire protocol. Porting to
Workers (Hyperdrive + Durable Objects + KV queues) is a rewrite, not a config
change.

The demo therefore runs on the developer's machine and is published through a
**Cloudflare Tunnel** — clients get a real `https://*.trycloudflare.com` (or
your own domain) URL, TLS included, with zero code changes.

## 1. Quick tunnel (no account, instant)

```bash
# app must already be running (pnpm dev on :3001)
cloudflared tunnel --url http://127.0.0.1:3001
# → prints https://<random-words>.trycloudflare.com
```

Then restart the web app so auth trusts the tunnel origin:

```bash
URL=https://<your-tunnel-host>.trycloudflare.com
APP_URL=$URL BETTER_AUTH_URL=$URL \
TRUSTED_ORIGINS="$URL,http://localhost:3001" \
pnpm --filter @tahseel/web exec next dev -p 3001 -H 127.0.0.1
```

Verify from anywhere:

```bash
curl $URL/readyz                                   # {"status":"ready"}
curl -H "Origin: $URL" -H 'Content-Type: application/json' \
  -d '{"email":"demo@dafqly.app","password":"demo1234"}' \
  $URL/api/auth/sign-in/email                      # 200 + token
```

Trade-offs: the URL changes on every tunnel restart, and the demo is only up
while this machine + Docker (Postgres/Redis) + web + worker are running.
A harness/server restart kills the background processes — relaunch web,
worker, and tunnel.

## 2. Named tunnel (stable domain, recommended for a portfolio)

One-time, interactive (browser) login by the domain owner:

```bash
cloudflared tunnel login
cloudflared tunnel create dafqly-demo
cloudflared tunnel route dns dafqly-demo demo.<your-domain>
```

Create `~/.cloudflared/config.yml`:

```yaml
tunnel: dafqly-demo
credentials-file: ~/.cloudflared/<tunnel-id>.json
ingress:
  - hostname: demo.<your-domain>
    service: http://127.0.0.1:3001
  - service: http_status:404
```

Run it (and point `APP_URL`/`BETTER_AUTH_URL`/`TRUSTED_ORIGINS` at
`https://demo.<your-domain>` as in step 1):

```bash
cloudflared tunnel run dafqly-demo
```

## 3. Always-on alternatives

- **VPS + Docker**: build the `web`/`worker` targets, point a Cloudflare DNS
  record (proxied) at the host, and terminate TLS via the tunnel or a reverse
  proxy. Managed Postgres/Redis (or the compose services) complete the stack.
- **Workers Containers / Pages**: only after replacing BullMQ→queues,
  `postgres.js`→Hyperdrive, and native `argon2`→WebCrypto. Not on the demo
  roadmap.

## Demo account reminders

- Login page shows `demo@dafqly.app` / `demo1234` (rich synthetic tenant).
  Change with `NEXT_PUBLIC_DEMO_EMAIL` / `NEXT_PUBLIC_DEMO_PASSWORD` +
  `pnpm db:seed:rich` (`RESET_RICH_SEED=1`).
- Keep `DRY_RUN_MESSAGING=true` and `PAYMOB_ALLOW_FAKE=true` on the public
  demo so nothing real is sent or charged.
