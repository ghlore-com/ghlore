// Server-side sessions. The browser holds only a random session id in an HttpOnly cookie; the
// GitHub tokens live in KV, sealed with AES-GCM under a key derived from SESSION_SECRET and bound
// (as associated data) to the hashed session id, so a stolen KV value cannot be replayed under
// another session. Tokens are never sent to the browser.

import { randomToken, sha256Hex, type Sealer } from "./crypto";
import type { Clock, GitHubOAuth, GitHubUser, KeyValue, TokenSet } from "./ports";

export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
/** Refresh a little before GitHub's expiry, to avoid using a token mid-expiry. */
const REFRESH_SKEW_MS = 5 * 60 * 1000;

interface Stored {
  readonly uid: number;
  readonly login: string;
  readonly at: string;
  readonly atExp: number | null;
  readonly rt: string | null;
  readonly rtExp: number | null;
  readonly created: number;
}

export interface Session {
  readonly userId: number;
  readonly login: string;
  /** The user's own GitHub token. Server-side only. */
  readonly token: string;
}

function isStored(v: unknown): v is Stored {
  const o = v as Partial<Stored> | null;
  return (
    !!o &&
    typeof o.uid === "number" &&
    typeof o.login === "string" &&
    typeof o.at === "string" &&
    typeof o.created === "number" &&
    (o.atExp === null || typeof o.atExp === "number") &&
    (o.rt === null || typeof o.rt === "string") &&
    (o.rtExp === null || typeof o.rtExp === "number")
  );
}

export class Sessions {
  constructor(
    private readonly kv: KeyValue,
    private readonly sealer: Sealer,
    private readonly clock: Clock,
    private readonly oauth: GitHubOAuth,
  ) {}

  private async kvKey(sid: string): Promise<string> {
    return `s:${await sha256Hex(sid)}`;
  }

  private async write(key: string, data: Stored): Promise<void> {
    const ttl = Math.max(60, Math.floor((data.created + SESSION_TTL_SECONDS * 1000 - this.clock.now()) / 1000));
    await this.kv.put(key, await this.sealer.seal("session", key, data), { expirationTtl: ttl });
  }

  /** A brand-new session (never reuses an id: no fixation). Returns the cookie value. */
  async create(user: GitHubUser, tokens: TokenSet): Promise<string> {
    const sid = randomToken(32);
    await this.write(await this.kvKey(sid), {
      uid: user.id,
      login: user.login,
      at: tokens.accessToken,
      atExp: tokens.accessExpiresAt,
      rt: tokens.refreshToken,
      rtExp: tokens.refreshExpiresAt,
      created: this.clock.now(),
    });
    return sid;
  }

  /** The session for a cookie value, refreshing an expired token; null if absent/invalid/expired. */
  async load(sid: string | null): Promise<Session | null> {
    if (!sid || !/^[A-Za-z0-9_-]{43}$/.test(sid)) return null;
    const key = await this.kvKey(sid);
    const raw = await this.kv.get(key);
    if (!raw) return null;
    const data = await this.sealer.open("session", key, raw);
    if (!isStored(data)) return null;
    const now = this.clock.now();
    if (now > data.created + SESSION_TTL_SECONDS * 1000) {
      await this.kv.delete(key);
      return null;
    }
    if (data.atExp !== null && now > data.atExp - REFRESH_SKEW_MS) {
      if (!data.rt || (data.rtExp !== null && now > data.rtExp)) {
        await this.kv.delete(key);
        return null;
      }
      const r = await this.oauth.refresh(data.rt);
      if (!r.ok) {
        await this.kv.delete(key);
        return null;
      }
      const next: Stored = {
        ...data,
        at: r.value.accessToken,
        atExp: r.value.accessExpiresAt,
        rt: r.value.refreshToken ?? data.rt,
        rtExp: r.value.refreshExpiresAt ?? data.rtExp,
      };
      await this.write(key, next);
      return { userId: next.uid, login: next.login, token: next.at };
    }
    return { userId: data.uid, login: data.login, token: data.at };
  }

  /** Deletes the session and returns its token (for revocation), if there was one. */
  async destroy(sid: string | null): Promise<string | null> {
    if (!sid || !/^[A-Za-z0-9_-]{43}$/.test(sid)) return null;
    const key = await this.kvKey(sid);
    const raw = await this.kv.get(key);
    await this.kv.delete(key);
    if (!raw) return null;
    const data = await this.sealer.open("session", key, raw);
    return isStored(data) ? data.at : null;
  }
}
