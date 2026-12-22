import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3";
import {
  buildCorsHeaders,
  checkRateLimit,
  getClientIp,
  jsonReply,
  stripControlChars,
} from "../_shared/security.ts";

const METHODS = "GET, POST, OPTIONS";
const reply = (request: Request, body: unknown, status = 200, extra: Record<string, string> = {}) =>
  jsonReply(request, METHODS, body, status, extra);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type ServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
};

let cachedSaToken: { token: string; expiresAt: number } | null = null;

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function getServiceAccount(): ServiceAccount | null {
  const raw = Deno.env.get("FIREBASE_SERVICE_ACCOUNT_JSON");
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ServiceAccount>;
    if (parsed.project_id && parsed.client_email && parsed.private_key) {
      return {
        project_id: parsed.project_id,
        client_email: parsed.client_email,
        private_key: parsed.private_key,
      };
    }
  } catch {
    // Ignore malformed secret
  }
  return null;
}

async function getFcmAccessToken(sa: ServiceAccount): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedSaToken && cachedSaToken.expiresAt - nowSec > 120) {
    return cachedSaToken.token;
  }

  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: nowSec,
    exp: nowSec + 3600,
  }));
  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput),
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(sigBuf))}`;

  const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  const tokenJson = await tokenResp.json().catch(() => ({})) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!tokenResp.ok || !tokenJson.access_token) {
    throw new Error("Could not mint FCM OAuth access token");
  }
  cachedSaToken = {
    token: tokenJson.access_token,
    expiresAt: nowSec + Number(tokenJson.expires_in || 3600),
  };
  return cachedSaToken.token;
}

async function sendFcmDataMessage(
  sa: ServiceAccount,
  fcmToken: string,
  dataPayload: Record<string, string>,
): Promise<{ ok: boolean; remove?: boolean }> {
  const accessToken = await getFcmAccessToken(sa);
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`;
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message: {
        token: fcmToken,
        android: {
          priority: "HIGH",
          direct_boot_ok: true,
          ttl: dataPayload.type === "call"
            ? "45s"
            : (dataPayload.type === "notify_now" || dataPayload.type === "notify_now_ack" ? "30s" : "86400s"),
        },
        data: dataPayload,
      },
    }),
  });
  if (resp.ok) return { ok: true };
  const errText = await resp.text().catch(() => "");
  const remove = resp.status === 404 || errText.includes("UNREGISTERED");
  return { ok: false, remove };
}

async function getOrCreateVapidKeys(admin: ReturnType<typeof createClient>) {
  const { data: existing } = await admin
    .from("vapid_keyring")
    .select("public_key,private_key")
    .eq("id", 1)
    .maybeSingle();

  if (existing?.public_key && existing?.private_key) {
    return { publicKey: existing.public_key, privateKey: existing.private_key };
  }

  const generated = webpush.generateVAPIDKeys();
  await admin
    .from("vapid_keyring")
    .upsert({ id: 1, public_key: generated.publicKey, private_key: generated.privateKey }, { onConflict: "id" });

  const { data: saved } = await admin
    .from("vapid_keyring")
    .select("public_key,private_key")
    .eq("id", 1)
    .single();

  return { publicKey: saved.public_key, privateKey: saved.private_key };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: buildCorsHeaders(request, METHODS) });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    return reply(request, { error: "Push service is not configured." }, 500);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (request.method === "GET") {
    const rl = checkRateLimit(`push:get:${getClientIp(request)}`, 30, 60_000);
    if (!rl.allowed) {
      return reply(request, { error: "Too many requests." }, 429, { "Retry-After": String(rl.retryAfterSec) });
    }
    const action = new URL(request.url).searchParams.get("action") || "vapid-public-key";
    if (action !== "vapid-public-key") return reply(request, { error: "Unknown action." }, 400);
    const keys = await getOrCreateVapidKeys(admin);
    return reply(request, { publicKey: keys.publicKey });
  }

  if (request.method !== "POST") return reply(request, { error: "Method not allowed." }, 405);

  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  if (!token) return reply(request, { error: "Sign in required." }, 401);

  const { data: authData, error: authError } = await admin.auth.getUser(token);
  const user = authData.user;
  if (authError || !user) return reply(request, { error: "Session expired." }, 401);

  const rl = checkRateLimit(`push:post:${user.id}`, 60, 60_000);
  if (!rl.allowed) {
    return reply(request, { error: "Rate limit exceeded. Slow down." }, 429, { "Retry-After": String(rl.retryAfterSec) });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return reply(request, { error: "Invalid request body." }, 400);
  }

  const action = String(body.action || "");

  if (action === "subscribe") {
    const subscription = body.subscription as { endpoint?: string; keys?: unknown } | undefined;
    if (!subscription?.endpoint || !subscription?.keys || subscription.endpoint.length > 1000) {
      return reply(request, { error: "Invalid push subscription." }, 400);
    }
    const { error } = await admin
      .from("push_subscriptions")
      .upsert(
        { user_id: user.id, endpoint: subscription.endpoint, subscription },
        { onConflict: "endpoint" },
      );
    if (error) return reply(request, { error: "Could not save subscription." }, 500);
    return reply(request, { subscribed: true });
  }

  if (action === "unsubscribe") {
    const endpoint = String(body.endpoint || "").slice(0, 1000);
    if (!endpoint) return reply(request, { error: "Endpoint required." }, 400);
    await admin.from("push_subscriptions").delete().eq("user_id", user.id).eq("endpoint", endpoint);
    return reply(request, { unsubscribed: true });
  }

  if (action === "subscribe_fcm") {
    const fcmToken = String(body.token || "").trim();
    if (!fcmToken || fcmToken.length < 16 || fcmToken.length > 512) {
      return reply(request, { error: "Valid FCM token required." }, 400);
    }
    const endpoint = `fcm:${fcmToken}`;
    const { error } = await admin
      .from("push_subscriptions")
      .upsert(
        {
          user_id: user.id,
          endpoint,
          subscription: { type: "fcm", token: fcmToken, platform: "android" },
        },
        { onConflict: "endpoint" },
      );
    if (error) return reply(request, { error: "Could not save device token." }, 500);
    return reply(request, { subscribed: true, platform: "android" });
  }

  if (action === "unsubscribe_fcm") {
    const fcmToken = String(body.token || "").trim().slice(0, 512);
    if (!fcmToken) return reply(request, { error: "Token required." }, 400);
    await admin.from("push_subscriptions").delete().eq("user_id", user.id).eq("endpoint", `fcm:${fcmToken}`);
    return reply(request, { unsubscribed: true });
  }

  if (action === "notify") {
    const conversationId = String(body.conversationId || "");
    const targetUserId = String(body.targetUserId || "");
    const title = stripControlChars(body.title || "Whisper", 80) || "Whisper";
    const msgBody = stripControlChars(body.body || "You have a new notification.", 200) || "New notification";
    const tag = stripControlChars(body.tag || "whisper", 64) || "whisper";
    const kind = stripControlChars(body.kind || (tag.startsWith("whisper-call") ? "call" : "message"), 24);
    const messageId = stripControlChars(body.messageId || "", 64);

    let recipientIds: string[] = [];

    if (UUID_RE.test(conversationId)) {
      const { data: members } = await admin
        .from("conversation_members")
        .select("user_id,is_muted")
        .eq("conversation_id", conversationId);

      const isMember = (members || []).some((m) => m.user_id === user.id);
      if (!isMember) return reply(request, { error: "Not a conversation member." }, 403);
      recipientIds = (members || [])
        .filter((m) => m.user_id !== user.id && (kind === "call" || !m.is_muted))
        .map((m) => m.user_id);
    } else if (UUID_RE.test(targetUserId)) {
      if (targetUserId === user.id) {
        return reply(request, { error: "Cannot notify yourself." }, 400);
      }
      const { data: blocked } = await admin
        .from("blocked_users")
        .select("blocker_id")
        .or(`and(blocker_id.eq.${user.id},blocked_id.eq.${targetUserId}),and(blocker_id.eq.${targetUserId},blocked_id.eq.${user.id})`)
        .limit(1)
        .maybeSingle();
      if (blocked) {
        return reply(request, { error: "Cannot notify this user." }, 403);
      }
      const { data: rel } = await admin
        .from("contact_requests")
        .select("id")
        .in("status", ["pending", "accepted"])
        .or(`and(sender_id.eq.${user.id},receiver_id.eq.${targetUserId}),and(sender_id.eq.${targetUserId},receiver_id.eq.${user.id})`)
        .limit(1)
        .maybeSingle();
      if (!rel) {
        return reply(request, { error: "You can only notify contacts or pending requests." }, 403);
      }
      recipientIds = [targetUserId];
    } else {
      return reply(request, { error: "Target conversation or user required." }, 400);
    }

    if (!recipientIds.length) return reply(request, { sent: 0 });

    const { data: subs } = await admin
      .from("push_subscriptions")
      .select("id,endpoint,subscription")
      .in("user_id", recipientIds);

    if (!subs?.length) return reply(request, { sent: 0 });

    const hasWebPush = subs.some((r) => (r.subscription as { type?: string } | null)?.type !== "fcm");
    if (hasWebPush) {
      const keys = await getOrCreateVapidKeys(admin);
      webpush.setVapidDetails(
        "mailto:whisper-aero@users.noreply.github.com",
        keys.publicKey,
        keys.privateKey,
      );
    }

    let senderIcon = "";
    let senderDisplay = title;
    const { data: senderProfile } = await admin
      .from("profiles")
      .select("display_name,username,avatar_path")
      .eq("id", user.id)
      .maybeSingle();

    if (senderProfile?.display_name || senderProfile?.username) {
      senderDisplay = senderProfile.display_name || senderProfile.username || title;
    }
    if (senderProfile?.avatar_path) {
      const { data: signed } = await admin.storage
        .from("profile-avatars")
        .createSignedUrl(senderProfile.avatar_path, 86400);
      if (signed?.signedUrl) senderIcon = signed.signedUrl;
    }

    const chatIdParam = UUID_RE.test(conversationId) ? conversationId : "";
    const targetUrl = chatIdParam ? `./?chat=${chatIdParam}` : "./";
    const payload = JSON.stringify({
      title,
      body: msgBody,
      tag,
      kind,
      icon: senderIcon,
      conversationId: chatIdParam,
      url: targetUrl,
      messageId,
    });
    const sa = getServiceAccount();
    let sent = 0;

    await Promise.all(
      subs.map(async (row) => {
        const subObj = row.subscription as { type?: string; token?: string } | null;
        if (subObj?.type === "fcm" && subObj?.token) {
          if (!sa) return;
          try {
            const res = await sendFcmDataMessage(sa, subObj.token, {
              type: kind,
              conversationId: chatIdParam,
              title,
              senderName: senderDisplay,
              body: msgBody,
              icon: senderIcon,
              tag,
              messageId,
              sentAt: String(Date.now()),
            });
            if (res.ok) sent++;
            else if (res.remove) {
              await admin.from("push_subscriptions").delete().eq("id", row.id);
            }
          } catch {
            // Keep going for other subscriptions
          }
          return;
        }
        try {
          await webpush.sendNotification(row.subscription, payload);
          sent++;
        } catch (err: unknown) {
          const status = (err as { statusCode?: number })?.statusCode;
          if (status === 404 || status === 410) {
            await admin.from("push_subscriptions").delete().eq("id", row.id);
          }
        }
      }),
    );

    return reply(request, { sent });
  }

  if (action === "notify_now") {
    const conversationId = String(body.conversationId || "");
    const pingId = stripControlChars(body.pingId || "", 64).trim();
    const fallbackTitle = stripControlChars(body.title || "Whisper", 80) || "Whisper";
    const rawDuration = Number(body.durationSec || 5);
    const durationSec = [5, 10, 30, 60].includes(rawDuration) ? rawDuration : 5;
    if (!UUID_RE.test(conversationId) || !pingId) {
      return reply(request, { error: "Valid conversationId and pingId required." }, 400);
    }
    const rlNow = checkRateLimit(`notify_now:${user.id}:${conversationId}`, 4, 60_000);
    if (!rlNow.allowed) {
      return reply(request, { error: "Please wait before alerting again." }, 429, { "Retry-After": String(rlNow.retryAfterSec) });
    }
    const { data: members } = await admin
      .from("conversation_members")
      .select("user_id")
      .eq("conversation_id", conversationId);

    const isMember = (members || []).some((m) => m.user_id === user.id);
    if (!isMember) return reply(request, { error: "Not a conversation member." }, 403);
    const recipientIds = (members || []).filter((m) => m.user_id !== user.id).map((m) => m.user_id);
    if (!recipientIds.length) return reply(request, { sent: 0, fcmSent: 0 });

    const { data: subs } = await admin
      .from("push_subscriptions")
      .select("id,subscription")
      .in("user_id", recipientIds);

    const { data: senderProfile } = await admin
      .from("profiles")
      .select("display_name,username")
      .eq("id", user.id)
      .maybeSingle();
    const senderDisplay = senderProfile?.display_name || senderProfile?.username || fallbackTitle;

    const sa = getServiceAccount();
    let sent = 0;
    let fcmSent = 0;

    if (sa && subs?.length) {
      await Promise.all(
        subs.map(async (row) => {
          const subObj = row.subscription as { type?: string; token?: string } | null;
          if (subObj?.type !== "fcm" || !subObj?.token) return;
          try {
            const res = await sendFcmDataMessage(sa, subObj.token, {
              type: "notify_now",
              conversationId,
              senderId: user.id,
              senderName: senderDisplay,
              pingId,
              durationSec: String(durationSec),
              sentAt: String(Date.now()),
            });
            if (res.ok) {
              sent++;
              fcmSent++;
            } else if (res.remove) {
              await admin.from("push_subscriptions").delete().eq("id", row.id);
            }
          } catch {
            // Keep going for other devices
          }
        }),
      );
    }

    return reply(request, { sent, fcmSent });
  }

  if (action === "notify_now_ack") {
    const conversationId = String(body.conversationId || "");
    const targetUserId = String(body.targetUserId || "");
    const pingId = stripControlChars(body.pingId || "", 64).trim();
    const rawMode = String(body.mode || "sound");
    const mode = rawMode === "vibrate" || rawMode === "silent" ? rawMode : "sound";
    const rawStatus = String(body.status || "started");
    const status = rawStatus === "ended" || rawStatus === "dismissed" ? rawStatus : "started";
    const parsedDur = Math.round(Number(body.durationSec || 5));
    const durationSec = Math.max(5, Math.min(60, Number.isFinite(parsedDur) ? parsedDur : 5));
    if (!UUID_RE.test(conversationId) || !UUID_RE.test(targetUserId) || !pingId) {
      return reply(request, { error: "Valid conversationId, targetUserId, and pingId required." }, 400);
    }
    const { data: members } = await admin
      .from("conversation_members")
      .select("user_id")
      .eq("conversation_id", conversationId)
      .in("user_id", [user.id, targetUserId]);

    const memberIds = new Set((members || []).map((m) => m.user_id));
    if (!memberIds.has(user.id) || !memberIds.has(targetUserId)) {
      return reply(request, { error: "Not a conversation member." }, 403);
    }

    const { data: recvProfile } = await admin
      .from("profiles")
      .select("display_name,username")
      .eq("id", user.id)
      .maybeSingle();
    const receiverName = recvProfile?.display_name || recvProfile?.username || "Contact";

    await fetch(`${supabaseUrl}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: [{
          topic: `whisper-notify-ack-${targetUserId}`,
          event: "notify_now_ack",
          payload: {
            pingId,
            conversationId,
            receiverId: user.id,
            receiverName,
            mode,
            status,
            durationSec,
          },
        }],
      }),
    }).catch(() => {});

    const sa = getServiceAccount();
    if (sa) {
      const { data: subs } = await admin
        .from("push_subscriptions")
        .select("id,subscription")
        .eq("user_id", targetUserId);
      if (subs?.length) {
        await Promise.all(
          subs.map(async (row) => {
            const subObj = row.subscription as { type?: string; token?: string } | null;
            if (subObj?.type !== "fcm" || !subObj?.token) return;
            try {
              const res = await sendFcmDataMessage(sa, subObj.token, {
                type: "notify_now_ack",
                conversationId,
                pingId,
                receiverName,
                mode,
                status,
                durationSec: String(durationSec),
                sentAt: String(Date.now()),
              });
              if (!res.ok && res.remove) {
                await admin.from("push_subscriptions").delete().eq("id", row.id);
              }
            } catch {
              // Best-effort
            }
          }),
        );
      }
    }

    return reply(request, { acked: true });
  }

  return reply(request, { error: "Unknown action." }, 400);
});
