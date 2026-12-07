---
title: Render with the viewer's own token
type: decision
status: accepted
tags: [security, github]
created: 2026-12-07
updated: 2026-12-07
sources: [src/worker/app.ts]
---

# Render with the viewer's own token

Signed-in visitors' lore is fetched with their own GitHub App user-to-server token, on every request. GitHub then decides what they can see, and the app never holds a credential that could show one user another user's repo.

## Context
Private repos need a GitHub App installation. The obvious design (mint an installation token and serve whoever asks) makes the app responsible for re-implementing GitHub's permission checks per request, and one bug leaks private code across users.

## Options considered
1. Installation token plus our own permission check: rejected, because it is easy to get wrong and leaks on any bug.
2. **User-to-server token per request**: GitHub enforces repo access, intersected with where the app is installed.
3. Mirror content into storage: rejected, because it stores private code.

## Decision
Option 2. Anonymous visitors use a public-only token, and results GitHub marks private are refused even then (defence in depth). Caches are scoped per user.

## Consequences
- Each user spends their own API quota; anonymous traffic shares the public token's.
- Losing access takes effect within the cache TTL (60 s).

## Timeline
- 2026-12-07: Accepted.
