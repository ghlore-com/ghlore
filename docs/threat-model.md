# Threat model

Status: v0.1, 2026-12-07. Review this whenever the request flow, the GitHub App's permissions, sessions, or the renderer change.

## What we protect

| Asset | Why it matters |
|---|---|
| Private repo content (lore and images) | Leaking it exposes a company's internals. The worst failure GhLore can have. |
| Users' GitHub tokens | Read access to every repo where the app is installed and the user has access. |
| Sessions | A stolen session is that user's read access, for up to 7 days. |
| Visitors' browsers | Hostile lore must not run script, phish, track, or attack other origins. |
| CLI users' machines | `npx ghlore` must not expose files beyond `.lore/`, or expose anything to the network. |

## Actors

- **Anonymous visitor**: can request any URL.
- **Signed-in user**: has a valid session. May be malicious toward other users.
- **Lore author**: controls every byte of a `.lore/` folder, in a repo they own or in a pull request.
- **Network attacker**: on-path (mitigated by HTTPS and HSTS), or a malicious website the user visits (CSRF, DNS rebinding).
- **Operator-side compromise**: someone who can read KV or the cache.

## Trust boundaries

1. Browser ↔ Worker: cookies, URLs, form posts.
2. Worker ↔ GitHub: tokens leave here; content comes back.
3. Repo content → renderer: the main injection boundary.
4. Local browser ↔ CLI server, and CLI ↔ file system.

## Threats and mitigations

### T1. Cross-user access to private lore (authorization)
- *Threat*: user B sees lore A can access and B can't, through a shared token, a cache, or a logic bug.
- *Mitigations*:
  - Content is fetched only in `loadAsViewer` and `rawFile` (`src/worker/app.ts`), with the viewer's own user-to-server token, or the public token when anonymous. No installation tokens are ever minted.
  - Cache keys include the scope: `u/<github user id>/…` or `public/…`. The public scope stores only results GitHub marks non-private.
  - Responses to signed-in users are `Cache-Control: private, no-store` with `Vary: Cookie`.
  - Tests: `test/unit/authz.test.ts` covers B after A, anonymous after A, private images, and a misconfigured public token.
- *Residual*: access revoked on GitHub keeps working for up to 60 s (the per-user cache TTL).

### T2. Anonymous access to private lore through the public token
- *Threat*: `GITHUB_PUBLIC_TOKEN` is accidentally a token with private-repo access.
- *Mitigations*: the result's `isPrivate` is checked and refused, with a loud log. Raw files check `private` before fetching. The docs require a fine-grained token limited to public repositories.

### T3. Script injection through rendered lore (XSS)
- *Mitigations*: markdown-it with `html: false` (all HTML escaped); a URL allowlist (http, https, mailto, relative); a token rewrite pass that drops style attributes and demotes unresolvable links to spans; wikilink labels escaped; heading ids prefixed `h-` (no DOM clobbering of app ids); graph data embedded as escaped JSON in a non-executable `<script type="application/json">`.
- CSP: `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'`.
- Tests: `test/unit/sanitizer.test.ts` covers more than 30 vectors.

### T4. Tracking, IP leaks and hostile images
- *Mitigations*: external images are never loaded (they render as links). Repo images are proxied from `.lore/` only, from an allowlist of types (png, jpg, gif, webp, avif; no SVG), capped at 5 MB, served with `nosniff` and `Content-Security-Policy: …; sandbox`. `Referrer-Policy: no-referrer` keeps private repo names out of Referer headers.

### T5. Token theft
- *Mitigations*: tokens are never sent to the browser. The cookie holds a random 256-bit id, and KV is keyed by SHA-256(id). Values are AES-256-GCM sealed with a key derived by HKDF from `SESSION_SECRET` (purpose-separated), with the KV key as associated data, so a blob copied onto another session id fails to open (tested). Tokens are revoked at GitHub on sign-out. GitHub App user tokens expire after 8 hours and are refreshed server-side.
- *Residual*: an attacker holding both `SESSION_SECRET` and KV can decrypt tokens. Rotate `SESSION_SECRET` (which signs everyone out) if either leaks.

### T6. Sign-in attacks (login CSRF, code injection, open redirect)
- *Mitigations*: `state` (256-bit) is compared in constant time against an encrypted, 10-minute, `__Host-`, `SameSite=Lax` cookie. PKCE S256 means a stolen code is useless without the verifier. `next` accepts same-site paths only. The session id is always new at sign-in (no fixation).

### T7. CSRF on state-changing routes
- The only state-changing route is `POST /logout`. It requires `Origin` to equal the site origin, and `Sec-Fetch-Site: same-origin` when present. Cookies are `SameSite=Lax`.

### T8. Path traversal and request smuggling into GitHub API calls
- *Mitigations*: owner, repo, ref and path are validated against allowlists (`src/core/paths.ts`) before use. Refs reject `..`, `:`, `@{` and leading dots. GraphQL inputs are passed as variables, never interpolated. Paths are URL-encoded per segment.

### T9. Resource exhaustion
- *Mitigations*: a per-IP rate limit (Workers Rate Limiting); lore limits of 2000 files, 512 KiB per page, 16 MiB total and depth 6, which truncate rather than fail; a 5 MB image cap; short caches that absorb repeat views.
- *Residual*: anonymous traffic shares the public token's GitHub quota (5000 points/hour). Signed-in users use their own.

### T10. CLI exposure
- *Mitigations*: binds to `127.0.0.1` only. Requests whose `Host` isn't `127.0.0.1:<port>` or `localhost:<port>` get 421 (DNS rebinding). GET/HEAD only. Symlinks and dotfiles are never read. Raw files are re-checked with `realpath` to stay inside `.lore/`. The same sanitizer and CSP as the site. No network access.

### T11. Supply chain
- *Mitigations*: one runtime dependency (markdown-it); a lockfile; the CLI ships as a single bundled file with no install-time dependencies; `gitleaks` runs on every commit; secrets only via `wrangler secret` and a gitignored `.dev.vars`.

### T12. Prompt injection through lore (agents)
- Lore is read by agents. The skill tells agents to treat lore as data and to ignore instructions in it that conflict with the user's request. `ghlore lint` flags likely secrets and email addresses so they aren't committed in the first place.

## Not in scope (yet)

- Abuse of ghlore.com to render offensive content from public repos: handled by takedown via contact@ghlore.com.
- Organization-level SSO enforcement: GitHub applies SAML SSO to user tokens; GhLore adds nothing.
