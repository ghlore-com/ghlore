# Deploying ghlore.com

This is everything the operator does by hand. Secrets are typed into `wrangler secret put` or `.dev.vars` (gitignored). They are never committed and never pasted anywhere else.

## 1. Create the GitHub App

Go to GitHub → the `ghlore-com` organization → Settings → Developer settings → GitHub Apps → **New GitHub App**.

| Setting | Value |
|---|---|
| GitHub App name | `GhLore` (if taken, `GhLore Reader`). The URL slug becomes `GITHUB_APP_SLUG`. |
| Homepage URL | `https://ghlore.com` |
| Callback URLs | `https://ghlore.com/-/auth/callback`, and for local dev also `http://localhost:5173/-/auth/callback` |
| Expire user authorization tokens | **On** (8-hour tokens with refresh) |
| Request user authorization (OAuth) during installation | **Off** (sign-in is its own step, so it always carries our `state` and PKCE) |
| Enable Device Flow | Off |
| Setup URL (optional) | `https://ghlore.com/-/installed`, with "Redirect on update" **on** |
| Webhook → Active | **Off** (GhLore uses no webhooks) |
| Repository permissions | **Contents: Read-only**, **Metadata: Read-only** (mandatory). Everything else: No access. |
| Organization / Account permissions | None |
| Where can this GitHub App be installed? | Any account |

Then, on the app's page:
- Copy the **Client ID** (not secret) into `GITHUB_CLIENT_ID`, and the slug into `GITHUB_APP_SLUG`, under `env.production.vars` in `wrangler.jsonc`.
- **Generate a client secret** and put it straight into Cloudflare: `npx wrangler secret put GITHUB_CLIENT_SECRET --env production`.
- **Don't generate a private key.** GhLore never mints installation tokens (see `.lore/decisions/0001-render-with-the-viewers-own-token.md`).

## 2. Create the public read token

Anonymous visitors' lore is read with a token that can see **public repositories only**.

1. Ideally on a dedicated machine account, go to Settings → Developer settings → Fine-grained tokens → **Generate new token**.
2. Repository access: **Public Repositories (read-only)**. No other permissions. Pick an expiry and put a calendar reminder on it.
3. `npx wrangler secret put GITHUB_PUBLIC_TOKEN --env production`.

Never use a classic token or one with private-repo access. The Worker refuses private results from this token anyway, but don't rely on that.

## 3. Cloudflare

1. Add the `ghlore.com` zone to Cloudflare, if it isn't there already, and point the registrar's nameservers at it.
2. `npx wrangler kv namespace create SESSIONS --env production`, then paste the id into `env.production.kv_namespaces` in `wrangler.jsonc`.
3. `openssl rand -base64 48 | npx wrangler secret put SESSION_SECRET --env production`.
4. Uncomment the `routes` custom-domain line in `wrangler.jsonc` (move it under `env.production`).
5. `npm run deploy` (typecheck, tests, production build, `wrangler deploy`).
6. Check: `https://ghlore.com/` loads with no CSP errors in the console, and `https://ghlore.com/ghlore-com/ghlore` renders this repo's lore.
7. Optional: in the zone, turn on "Always Use HTTPS" and HSTS (the Worker already sends HSTS), and submit to the HSTS preload list once you're sure.

## 4. Email (contact@ghlore.com)

Cloudflare Email Routing: zone → Email → Email Routing → enable, then add a rule `contact@ghlore.com` → a verified destination address, or a Worker if you want to process mail. Not needed for the site to work, but SECURITY.md and security.txt point there.

## 5. Publish the CLI to npm

1. `npm run check`, then `npm pack --dry-run` and confirm the tarball holds only `dist/cli/`, `skills/`, `docs/spec.md`, `LICENSE` and `README.md`.
2. Ideally from an npm account or org for the project: `npm publish --access public` (with provenance via CI once the repo has it: `npm publish --provenance`).

## Local development with real GitHub

```bash
cp .dev.vars.example .dev.vars   # fill in a dev token, client ID/secret and session secret
npm run dev
```

Use the same GitHub App (it has the localhost callback) or a separate dev app.
