const ALLOWED_ORIGIN_RE = /^(https:\/\/zenosama0\.github\.io|https:\/\/appassets\.androidplatform\.net|http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?)$/i;

export const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

export function buildCorsHeaders(request: Request, methods: string): Record<string, string> {
  const origin = (request.headers.get("Origin") || "").trim();
  const allowOrigin = origin && ALLOWED_ORIGIN_RE.test(origin)
    ? origin
    : "https://zenosama0.github.io";
  return {
    ...SECURITY_HEADERS,
    "Access-Control-Allow-Origin": allowOrigin,
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": methods,
  };
}

export function jsonReply(
  request: Request,
  methods: string,
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  const cors = buildCorsHeaders(request, methods);
  return new Response(body instanceof Blob ? body : JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      ...(body instanceof Blob ? {} : { "Content-Type": "application/json; charset=utf-8" }),
      ...extraHeaders,
    },
  });
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(
  key: string,
  maxHits: number,
  windowMs: number,
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
  }
  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= maxHits) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  existing.count++;
  return { allowed: true, retryAfterSec: 0 };
}

export function getClientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for") || request.headers.get("cf-connecting-ip") || "";
  return fwd.split(",")[0]?.trim().slice(0, 64) || "unknown";
}

export function stripControlChars(value: unknown, maxLen: number): string {
  return String(value ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}
