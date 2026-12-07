// Security headers for every HTML response, shared by the site and the CLI.
// No inline script or style anywhere, so script-src and style-src are 'self' only. Images come
// only from this origin (repo images are proxied through it).

export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join("; ");

/** For raw files (images): no active content at all, even if the bytes lie about their type. */
export const RAW_CSP = "default-src 'none'; img-src 'self'; style-src 'none'; sandbox";

export function securityHeaders(opts: { readonly hsts: boolean; readonly csp?: string }): Record<string, string> {
  const h: Record<string, string> = {
    "content-security-policy": opts.csp ?? CSP,
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
  };
  if (opts.hsts) h["strict-transport-security"] = "max-age=63072000; includeSubDomains; preload";
  return h;
}
