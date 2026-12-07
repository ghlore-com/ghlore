# Security policy

GhLore renders content from other people's repositories and, for signed-in users, from private repositories. Security is the first requirement, not a feature.

## Reporting a vulnerability

Email **contact@ghlore.com** with "security" in the subject, or use GitHub's [private vulnerability reporting](https://github.com/ghlore-com/ghlore/security/advisories/new). Please don't open a public issue. We aim to acknowledge reports within 3 days and to fix critical issues within 14.

In scope: ghlore.com, the `ghlore` npm package, and this repository. Especially:
- any way to read lore from a private repo you can't access on GitHub;
- script execution, or loading third-party content, through rendered `.lore/` content;
- token or session disclosure, session fixation, CSRF, open redirects;
- path traversal or symlink escapes in the CLI, and access to the CLI server from other origins or hosts.

Out of scope: rate limiting, missing best-practice headers without a demonstrated impact, and social engineering. Please don't test against other people's repos or accounts, and don't run automated scanners against ghlore.com at volume.

## How GhLore protects you

The design and its reasoning are in [docs/threat-model.md](docs/threat-model.md). In short:

- **Lore is untrusted input.** Raw HTML is never rendered. Links are limited to http(s), mailto and relative URLs. Images load only from the repo's own `.lore/` folder, through ghlore.com, never as SVG and never from third-party hosts. Pages carry no inline script or style, under a strict Content Security Policy (`default-src 'none'; script-src 'self'; style-src 'self'; frame-ancestors 'none'`), plus HSTS, `nosniff`, `Referrer-Policy: no-referrer` and COOP/CORP.
- **GitHub decides who sees what.** Signed-in visitors' content is fetched with their own GitHub user token on every request. GhLore never uses an installation token or another user's token to serve content. Anonymous visitors use a token that can see public repos only, and anything GitHub marks private is refused even then.
- **Minimal permissions.** The GitHub App requests read-only Contents and Metadata and no webhooks.
- **Tokens never reach the browser.** Your browser holds only a random session id in an `HttpOnly; Secure; SameSite=Lax` `__Host-` cookie. Tokens are sealed with AES-256-GCM in server-side storage, bound to the session, and revoked at GitHub when you sign out. Sessions last at most 7 days.
- **Sign-in** uses the OAuth authorization-code flow with `state` and PKCE (S256), an encrypted 10-minute state cookie, and same-site-only redirects. Sign-out is POST-only, with an Origin check.
- **No content storage.** Lore is cached for at most 60 seconds per user, or 120 seconds for public repos, and is never written to a database.
- **The CLI** binds to 127.0.0.1 only, rejects unexpected `Host` headers (DNS rebinding), never follows symlinks, makes no network requests, and is read-only.
- **Supply chain.** One runtime dependency (markdown-it, bundled into the CLI), a committed lockfile, and secrets only via `wrangler secret`. `gitleaks` runs before every commit.

## Supported versions

Only the latest release of the CLI and the live site are supported.
