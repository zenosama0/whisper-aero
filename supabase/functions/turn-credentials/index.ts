import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildCorsHeaders, checkRateLimit, jsonReply } from "../_shared/security.ts";

const FALLBACK_ICE_SERVERS = [
  { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];

let meteredCache: { iceServers: unknown[]; expiresAt: number } | null = null;

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: buildCorsHeaders(request, "GET, POST, OPTIONS") });
  }
  if (request.method !== "GET" && request.method !== "POST") {
    return jsonReply(request, "GET, POST, OPTIONS", { error: "Method not allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const authHeader = request.headers.get("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return jsonReply(request, "GET, POST, OPTIONS", { error: "Authentication required" }, 401);
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: userData, error: authErr } = await authClient.auth.getUser(token);
  if (authErr || !userData?.user?.id) {
    return jsonReply(request, "GET, POST, OPTIONS", { error: "Invalid session" }, 401);
  }

  const rl = checkRateLimit(`turn:${userData.user.id}`, 30, 60_000);
  if (!rl.allowed) {
    return jsonReply(
      request,
      "GET, POST, OPTIONS",
      { error: "Too many requests" },
      429,
      { "Retry-After": String(rl.retryAfterSec) },
    );
  }

  // 1. Optional Cloudflare Realtime TURN
  const cfTokenId = (Deno.env.get("CF_TURN_TOKEN_ID") ?? "").trim();
  const cfApiToken = (Deno.env.get("CF_TURN_API_TOKEN") ?? "").trim();
  if (cfTokenId && cfApiToken) {
    try {
      const cfResp = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfTokenId)}/credentials/generate`,
        {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${cfApiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ ttl: 86400 }),
        },
      );
      if (cfResp.ok) {
        const cfJson = await cfResp.json();
        const cfServers = Array.isArray(cfJson?.iceServers)
          ? cfJson.iceServers
          : cfJson?.iceServers
            ? [cfJson.iceServers]
            : [];
        if (cfServers.length) {
          return jsonReply(request, "GET, POST, OPTIONS", {
            iceServers: [...FALLBACK_ICE_SERVERS, ...cfServers],
            hasTurn: true,
            provider: "cloudflare",
            ttl: 86400,
          });
        }
      }
    } catch {
      // Fall through to Metered / STUN
    }
  }

  // 2. Metered Global TURN Relay (server-side API key, cached in Edge isolate)
  const meteredDomain = (Deno.env.get("METERED_DOMAIN") ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const meteredApiKey = (Deno.env.get("METERED_API_KEY") ?? "").trim();
  if (meteredDomain && meteredApiKey) {
    if (meteredCache && meteredCache.expiresAt > Date.now()) {
      return jsonReply(request, "GET, POST, OPTIONS", {
        iceServers: meteredCache.iceServers,
        hasTurn: true,
        provider: "metered",
        ttl: 3600,
      });
    }
    try {
      const mResp = await fetch(
        `https://${meteredDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredApiKey)}`,
      );
      if (mResp.ok) {
        const mJson = await mResp.json();
        if (Array.isArray(mJson) && mJson.length) {
          const merged = [...FALLBACK_ICE_SERVERS, ...mJson];
          meteredCache = { iceServers: merged, expiresAt: Date.now() + 10 * 60_000 };
          return jsonReply(request, "GET, POST, OPTIONS", {
            iceServers: merged,
            hasTurn: true,
            provider: "metered",
            ttl: 3600,
          });
        }
      }
    } catch {
      // Fall through to STUN
    }
  }

  return jsonReply(request, "GET, POST, OPTIONS", {
    iceServers: FALLBACK_ICE_SERVERS,
    hasTurn: false,
    provider: "stun-fallback",
    ttl: 3600,
  });
});
