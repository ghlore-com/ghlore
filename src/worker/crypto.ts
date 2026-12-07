// Small Web Crypto helpers: random tokens, hashing, PKCE, and AES-GCM sealing of server-side data.
// Keys are derived with HKDF from SESSION_SECRET, one per purpose, so a ciphertext made for one
// purpose (a session) can never be opened as another (an OAuth state cookie).

const enc = new TextEncoder();
const dec = new TextDecoder();

export function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function sha256Hex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** PKCE S256 code challenge for a verifier. */
export async function pkceChallenge(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verifier))));
}

/** Constant-time string comparison (for state and other secrets). */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export type Purpose = "session" | "oauth-state";

/** Seals JSON-able data with AES-256-GCM. `aad` binds the ciphertext to its context (e.g. the key). */
export class Sealer {
  private readonly keys = new Map<Purpose, Promise<CryptoKey>>();

  constructor(private readonly secret: string) {
    if (secret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  }

  private key(purpose: Purpose): Promise<CryptoKey> {
    let k = this.keys.get(purpose);
    if (!k) {
      k = crypto.subtle
        .importKey("raw", enc.encode(this.secret), "HKDF", false, ["deriveKey"])
        .then((base) =>
          crypto.subtle.deriveKey(
            { name: "HKDF", hash: "SHA-256", salt: enc.encode("ghlore/v1"), info: enc.encode(purpose) },
            base,
            { name: "AES-GCM", length: 256 },
            false,
            ["encrypt", "decrypt"],
          ),
        );
      this.keys.set(purpose, k);
    }
    return k;
  }

  async seal(purpose: Purpose, aad: string, value: unknown): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: enc.encode(aad) },
        await this.key(purpose),
        enc.encode(JSON.stringify(value)),
      ),
    );
    const out = new Uint8Array(iv.length + ct.length);
    out.set(iv);
    out.set(ct, iv.length);
    return base64url(out);
  }

  /** Null when the data was tampered with, sealed for another purpose/aad, or is malformed. */
  async open(purpose: Purpose, aad: string, sealed: string): Promise<unknown> {
    const bytes = fromBase64url(sealed);
    if (!bytes || bytes.length < 13 + 16) return null;
    try {
      const pt = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: enc.encode(aad) },
        await this.key(purpose),
        bytes.slice(12),
      );
      return JSON.parse(dec.decode(pt)) as unknown;
    } catch {
      return null;
    }
  }
}
