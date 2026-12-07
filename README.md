# VFC Manager

Telegram Mini App + Telegram bot webhook + Cloudflare Worker + D1.

## Included

- `public/index.html` — mobile-first Telegram Mini App UI.
- `src/worker.js` — Worker API, Telegram Web App initData verification, webhook, D1 access.
- `schema.sql` — database schema.
- `wrangler.toml` — Worker, static assets and D1 binding configuration.

## Deploy on Cloudflare

1. Create a D1 database named `vfc-manager`.
2. Copy its database ID into `wrangler.toml` instead of `REPLACE_WITH_D1_DATABASE_ID`.
3. Run `npx wrangler d1 execute vfc-manager --remote --file=./schema.sql`.
4. Add Worker secrets:
   - `BOT_TOKEN`: Telegram bot token.
   - `ADMIN_IDS`: comma-separated Telegram numeric IDs of league owners.
   - `MINI_APP_URL`: deployed Worker URL, for example `https://vfc-manager.<subdomain>.workers.dev`.
5. Deploy with `npx wrangler deploy`.
6. Set the Telegram webhook to `https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<WORKER_URL>/telegram/webhook`.
7. Set the Mini App URL in BotFather and make sure it matches `MINI_APP_URL`.

## Local development

```bash
npm install --save-dev wrangler
npx wrangler dev
```

The Mini App API requires valid Telegram Web App `initData`. Opening the page directly in a normal browser will not authenticate.

## Important MVP notes

This repository is a functional starter implementation, not a finished production league platform. The current version includes Telegram authentication, player profile, fighter selection, tournament and bout listing, strategy/plan intake storage, daily reward, training balance deductions, basic owner tools, and an admin inbox.

Still required before a public launch: complete bout assignment and notification workflows, simulator-only result approval with audit reasons, deterministic combat engine and reproducible seed log, channel card scheduler/live publishing, reaction mini-game anti-cheat, shop/collection screens, full settings UI, rate limiting, robust input validation, and automated tests.

Weight-management submissions are stored as player-provided text for organizer review only. The app does not generate weight-cut, dehydration, dieting, or rapid-weight-loss instructions or evaluate them as a performance strategy. Do not use the platform to encourage unsafe weight manipulation.

## Security

- Never commit bot tokens, API keys, or D1 credentials.
- Configure `BOT_TOKEN` and `ADMIN_IDS` as Worker secrets/variables.
- The owner role is derived from `ADMIN_IDS`, not from a client-side field.
- Before production, add Telegram webhook secret-token verification, API rate limits, stricter per-route authorization, and an explicit simulator assignment workflow.
