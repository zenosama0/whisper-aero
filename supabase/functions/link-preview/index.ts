import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  buildCorsHeaders,
  checkRateLimit,
  getClientIp,
  jsonReply,
  stripControlChars,
} from "../_shared/security.ts";

const METHODS = "GET, POST, OPTIONS";
const CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE = 300;
const previewCache = new Map<string, { expiresAt: number; data: Record<string, string> | null }>();

function reply(request: Request, body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return jsonReply(request, METHODS, body, status, extraHeaders);
}

function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h.includes(":")) return true; // Reject raw IPv6 literals
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function extractMeta(html: string, keys: string[]): string {
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const key of keys) {
    const target = key.toLowerCase();
    for (const tag of metaTags) {
      const propMatch = tag.match(/(?:property|name)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const propVal = (propMatch?.[1] || propMatch?.[2] || propMatch?.[3] || "").toLowerCase().trim();
      if (propVal !== target) continue;
      const contentMatch = tag.match(/content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const rawContent = contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? "";
      if (rawContent.trim()) return decodeHtmlEntities(rawContent.trim());
    }
  }
  return "";
}

function extractTitleTag(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m?.[1] ? decodeHtmlEntities(m[1].trim()) : "";
}

function safeResolveImage(rawImg: string, baseUrl: string): string {
  if (!rawImg) return "";
  try {
    const resolved = new URL(rawImg, baseUrl);
    if (resolved.protocol !== "https:" || isBlockedHost(resolved.hostname)) return "";
    return resolved.toString().slice(0, 1000);
  } catch {
    return "";
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: buildCorsHeaders(request, METHODS) });
  }
  if (request.method !== "GET" && request.method !== "POST") {
    return reply(request, { error: "Method not allowed." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (!supabaseUrl || !serviceKey || !anonKey) {
    return reply(request, { error: "Server configuration missing." }, 500);
  }

  const authHeader = request.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return reply(request, { error: "Missing authorization." }, 401);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: { user }, error: authError } = await userClient.auth.getUser(token);
  if (authError || !user) {
    return reply(request, { error: "Invalid session." }, 401);
  }

  const rl = checkRateLimit(`lp:${user.id}:${getClientIp(request)}`, 40, 60_000);
  if (!rl.allowed) {
    return reply(
      request,
      { error: "Too many preview requests." },
      429,
      { "Retry-After": String(rl.retryAfterSec) },
    );
  }

  let rawUrl = "";
  if (request.method === "GET") {
    rawUrl = new URL(request.url).searchParams.get("url") || "";
  } else {
    try {
      const body = await request.json();
      rawUrl = String(body?.url || "");
    } catch {
      rawUrl = "";
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return reply(request, { error: "Invalid URL." }, 400);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return reply(request, { error: "Unsupported protocol." }, 400);
  }
  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
    return reply(request, { error: "Unsupported port." }, 400);
  }
  if (isBlockedHost(parsed.hostname)) {
    return reply(request, { error: "Host not allowed." }, 400);
  }

  const cacheKey = parsed.toString();
  const cached = previewCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return reply(request, { preview: cached.data });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4000);
  try {
    const resp = await fetch(cacheKey, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "WhisperLinkPreview/1.0 (+https://zenosama0.github.io/whisper-aero/)",
        "Accept": "text/html,application/xhtml+xml",
      },
    });
    clearTimeout(timeoutId);

    if (!resp.ok) {
      previewCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, data: null });
      return reply(request, { preview: null });
    }

    const finalUrl = resp.url || cacheKey;
    const finalParsed = new URL(finalUrl);
    if (isBlockedHost(finalParsed.hostname)) {
      return reply(request, { preview: null });
    }

    const ct = (resp.headers.get("content-type") || "").toLowerCase();
    if (!ct.includes("text/html") && !ct.includes("application/xhtml+xml")) {
      previewCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, data: null });
      return reply(request, { preview: null });
    }

    const reader = resp.body?.getReader();
    let html = "";
    if (reader) {
      const decoder = new TextDecoder();
      let total = 0;
      while (total < 131072) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        html += decoder.decode(value, { stream: true });
      }
      html += decoder.decode();
      await reader.cancel().catch(() => {});
    } else {
      html = (await resp.text()).slice(0, 131072);
    }

    const title = stripControlChars(
      extractMeta(html, ["og:title", "twitter:title"]) || extractTitleTag(html),
      160,
    );
    const description = stripControlChars(
      extractMeta(html, ["og:description", "twitter:description", "description"]),
      280,
    );
    const image = safeResolveImage(
      extractMeta(html, ["og:image", "og:image:secure_url", "twitter:image", "twitter:image:src"]),
      finalUrl,
    );
    const siteName = stripControlChars(
      extractMeta(html, ["og:site_name"]) || finalParsed.hostname.replace(/^www\./i, ""),
      60,
    );

    const preview = (title || description || image)
      ? {
          url: finalUrl,
          title,
          description,
          image,
          siteName,
          domain: finalParsed.hostname.replace(/^www\./i, ""),
        }
      : null;

    if (previewCache.size >= MAX_CACHE) {
      const oldestKey = previewCache.keys().next().value;
      if (oldestKey) previewCache.delete(oldestKey);
    }
    previewCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: preview });
    return reply(request, { preview });
  } catch {
    clearTimeout(timeoutId);
    previewCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, data: null });
    return reply(request, { preview: null });
  }
});
