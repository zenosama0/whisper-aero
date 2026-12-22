import { config, supabase } from './config.js?v=78';
import { getDeviceId } from './idb.js?v=78';
import {
  decryptAttachmentBytes,
  embedFileKeyTag,
  encryptAttachmentBytes,
  extractFileKeyTag,
} from './media-crypto.js?v=78';
import {
  hasNativeGalleryMedia,
  requestPeerMediaSync,
  resolveLocalMediaBlob,
  saveLocalMediaAndAck,
} from './media-sync.js?v=78';
import {
  canEncryptForPeer,
  decryptMessageText,
  encryptMessageText,
  isEncryptedText,
  prefetchPeerPublicKeys,
} from './e2ee.js?v=78';
import {
  MAX_MONTHLY_STREAK_RESTORES,
  getRestoresLeftThisMonth,
  getStreakRestoreRecord,
  isEventTriggersVisible,
  state,
} from './state.js?v=78';
import { downloadNativeFile } from './native.js?v=78';
import { formatFileSize, formatTime, initials, isUuid } from './utils.js?v=78';

function localDateKey(dateOrIso, offsetDays = 0) {
  const d = dateOrIso instanceof Date ? new Date(dateOrIso.getTime()) : new Date(dateOrIso);
  if (Number.isNaN(d.getTime())) return '';
  if (offsetDays) d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function computeStreakFromMaskMap(
  maskMap,
  nowDate = new Date(),
  { convId = null, restoredDays = null, restoresUsed = null } = {},
) {
  const mergedMap = { ...(maskMap && typeof maskMap === 'object' ? maskMap : {}) };
  const extraDays = Array.isArray(restoredDays)
    ? restoredDays
    : (convId ? getStreakRestoreRecord(convId).restoredDays : []);
  for (const dayKey of extraDays) {
    if (dayKey) mergedMap[dayKey] = (Number(mergedMap[dayKey]) || 0) | 4;
  }

  let streak = 0;
  let hasFreeze = false;
  let activeSinceFreeze = 0;
  let freezeSaved = false;
  let brokenStreak = null;

  for (let offset = -365; offset <= -1; offset++) {
    const k = localDateKey(nowDate, offset);
    const active = (Number(mergedMap[k]) || 0) > 0;
    if (active) {
      streak++;
      activeSinceFreeze++;
      if (!hasFreeze && activeSinceFreeze >= 7) {
        hasFreeze = true;
        activeSinceFreeze = 0;
      }
      if (streak >= 3) brokenStreak = null;
    } else if (streak > 0 && hasFreeze) {
      hasFreeze = false;
      activeSinceFreeze = 0;
      freezeSaved = true;
    } else {
      if (streak >= 3) {
        brokenStreak = { priorCount: streak, gapDays: [k], lastGapOffset: offset };
      } else if (brokenStreak) {
        brokenStreak.gapDays.push(k);
        brokenStreak.lastGapOffset = offset;
      }
      streak = 0;
      hasFreeze = false;
      activeSinceFreeze = 0;
      freezeSaved = false;
    }
  }

  const todayKey = localDateKey(nowDate, 0);
  const litToday = (Number(mergedMap[todayKey]) || 0) > 0;
  if (litToday) {
    streak++;
    if (streak >= 3) brokenStreak = null;
  }

  const isRestorable = Boolean(
    streak < 3
    && brokenStreak
    && brokenStreak.priorCount >= 3
    && brokenStreak.gapDays.length > 0
    && brokenStreak.gapDays.length <= 3
    && brokenStreak.lastGapOffset >= -3,
  );
  const restoresLeft = typeof restoresUsed === 'number' && !Number.isNaN(restoresUsed)
    ? Math.max(0, MAX_MONTHLY_STREAK_RESTORES - restoresUsed)
    : (convId ? getRestoresLeftThisMonth(convId, nowDate) : MAX_MONTHLY_STREAK_RESTORES);

  return {
    count: streak,
    lit: litToday && streak > 0,
    hasFreeze,
    freezeSaved,
    canRestore: Boolean(isRestorable && restoresLeft > 0),
    brokenCount: isRestorable ? brokenStreak.priorCount : 0,
    gapDays: isRestorable ? brokenStreak.gapDays : [],
    restoresLeft,
    restoresMax: MAX_MONTHLY_STREAK_RESTORES,
  };
}

export function computeStreakFromRows(rows, myUserId, nowDate = new Date()) {
  const maskMap = {};
  for (const r of rows || []) {
    if (r?.deleted_at || !r?.created_at || !r?.sender_id) continue;
    const k = localDateKey(r.created_at, 0);
    if (!k) continue;
    const bit = r.sender_id === myUserId ? 1 : 2;
    maskMap[k] = (maskMap[k] || 0) | bit;
  }
  return {
    ...computeStreakFromMaskMap(maskMap, nowDate),
    maskMap,
  };
}

export function recordStreakActivity(chat, senderId, createdAt, myUserId) {
  if (!chat || !senderId || !createdAt || !myUserId) return;
  const k = localDateKey(createdAt, 0);
  if (!k) return;
  if (!chat.streakDayMask || typeof chat.streakDayMask !== 'object') {
    chat.streakDayMask = {};
  }
  const bit = senderId === myUserId ? 1 : 2;
  chat.streakDayMask[k] = (Number(chat.streakDayMask[k]) || 0) | bit;
  chat.streak = computeStreakFromMaskMap(chat.streakDayMask, new Date(), {
    convId: chat.id,
    restoresUsed: typeof chat.restoresUsedThisMonth === 'number' ? chat.restoresUsedThisMonth : null,
  });
}

export async function syncLegacyStreakRestores(convId, gapDays, nowDate = new Date()) {
  if (!isUuid(convId) || !supabase) return null;
  const days = Array.isArray(gapDays) ? gapDays.filter(Boolean).slice(0, 3) : [];
  if (!days.length) return null;
  const d = nowDate instanceof Date ? nowDate : new Date(nowDate);
  const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  try {
    const { data, error } = await supabase.rpc('sync_legacy_streak_restores', {
      conv_id: convId,
      gap_days_in: days,
      month_key_in: monthKey,
    });
    if (error) return null;
    return data;
  } catch {
    return null;
  }
}

export async function loadUserThemesFromServer(userId) {
  if (!userId || !supabase) return [];
  const { data, error } = await supabase
    .from('user_chat_themes')
    .select('scope_key,theme_json,updated_at')
    .eq('user_id', userId);
  if (error) return [];
  return Array.isArray(data) ? data : [];
}

export async function saveUserThemeToServer(userId, scopeKey, themeJson) {
  if (!userId || !scopeKey || !supabase) return false;
  try {
    const { error } = await supabase.from('user_chat_themes').upsert(
      {
        user_id: userId,
        scope_key: String(scopeKey).slice(0, 80),
        theme_json: themeJson ?? {},
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,scope_key' },
    );
    return !error;
  } catch {
    return false;
  }
}

export async function restoreConversationStreak(convId, gapDays, nowDate = new Date()) {
  requireConversationId(convId);
  const days = Array.isArray(gapDays) ? gapDays.filter(Boolean).slice(0, 3) : [];
  if (!days.length) throw new Error('No missed days to restore.');
  const d = nowDate instanceof Date ? nowDate : new Date(nowDate);
  const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const { data, error } = await supabase.rpc('restore_conversation_streak', {
    conv_id: convId,
    gap_days_in: days,
    month_key_in: monthKey,
  });
  if (error) throw error;
  return {
    ok: Boolean(data?.ok ?? true),
    restoresUsed: Number(data?.restores_used ?? 0),
    restoresLeft: Number(data?.restores_left ?? 0),
  };
}

function requireConversationId(value) {
  if (!isUuid(value)) {
    throw new Error('This conversation is not ready yet. The recipient must accept the friend request first.');
  }
}

export async function getSignedAvatarUrl(avatarPath) {
  if (!avatarPath) return '';
  const cached = state.avatarUrlCache.get(avatarPath);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  const { data, error } = await supabase.storage.from('profile-avatars').createSignedUrl(avatarPath, 3600);
  if (error || !data?.signedUrl) return '';
  state.avatarUrlCache.set(avatarPath, { url: data.signedUrl, expiresAt: Date.now() + 50 * 60 * 1000 });
  return data.signedUrl;
}

export async function checkUsernameAvailable(username) {
  const clean = String(username || '').trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(clean)) return false;
  const { data, error } = await supabase.rpc('check_username_available', { candidate: clean });
  if (error) return true;
  return Boolean(data);
}

export async function signUp({ email, password, username, displayName }) {
  return supabase.auth.signUp({
    email,
    password,
    options: {
      data: { username: username.toLowerCase(), display_name: displayName },
      emailRedirectTo: `${window.location.origin}${window.location.pathname}`,
    },
  });
}

export async function signIn(email, password) {
  return supabase.auth.signInWithPassword({ email, password });
}

export async function signInWithGoogle() {
  return supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${window.location.origin}${window.location.pathname}`,
    },
  });
}

export async function signInWithGoogleIdToken(token, nonce) {
  return supabase.auth.signInWithIdToken({
    provider: 'google',
    token,
    nonce,
  });
}

export async function refreshSession() {
  return supabase.auth.refreshSession();
}

export async function getMfaStatus() {
  const [{ data: aal }, { data: factorsData, error: factorsError }] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ]);
  if (factorsError) throw factorsError;
  const verifiedTotp = (factorsData?.totp || []).filter((f) => f.status === 'verified');
  return {
    currentLevel: aal?.currentLevel || 'aal1',
    nextLevel: aal?.nextLevel || 'aal1',
    totpFactors: verifiedTotp,
    enabled: verifiedTotp.length > 0,
  };
}

export async function enrollTotp() {
  const { data: existing } = await supabase.auth.mfa.listFactors();
  for (const factor of existing?.all || []) {
    if (factor.factor_type === 'totp' && factor.status === 'unverified') {
      await supabase.auth.mfa.unenroll({ factorId: factor.id }).catch(() => {});
    }
  }
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: 'Whisper Authenticator',
  });
  if (error) throw error;
  return data;
}

export async function verifyTotp(factorId, code) {
  const cleanCode = String(code || '').replace(/\s+/g, '');
  const { data, error } = await supabase.auth.mfa.challengeAndVerify({
    factorId,
    code: cleanCode,
  });
  if (error) throw error;
  return data;
}

export async function unenrollTotp(factorId) {
  const { data, error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) throw error;
  return data;
}

async function callAuthRecovery(payload, { requireAuth = true } = {}) {
  const headers = {
    'Content-Type': 'application/json',
    apikey: config.supabaseAnonKey,
  };
  if (requireAuth) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error('Sign in again to continue.');
    headers.Authorization = `Bearer ${session.access_token}`;
  }
  const response = await fetch(`${config.supabaseUrl}/functions/v1/auth-recovery`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Recovery request failed.');
  return result;
}

export async function generateBackupCodes() {
  return callAuthRecovery({ action: 'generate-codes' });
}

export async function getBackupCodesStatus() {
  return callAuthRecovery({ action: 'codes-status' });
}

export async function consume2faBackupCode(code) {
  return callAuthRecovery({ action: 'consume-2fa-backup', code });
}

export async function resetPasswordWithBackupCode({ identifier, code, newPassword }) {
  return callAuthRecovery(
    { action: 'reset-password-with-code', identifier, code, newPassword },
    { requireAuth: false },
  );
}

export async function requestPasswordReset(email) {
  return supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}${window.location.pathname}`,
  });
}

export async function updatePassword(newPassword) {
  return supabase.auth.updateUser({ password: newPassword });
}

export async function signOut() {
  return supabase.auth.signOut();
}

export async function getSession() {
  return supabase.auth.getSession();
}

export async function setSessionTokens(accessToken, refreshToken) {
  if (!accessToken || !refreshToken) return { data: { session: null, user: null }, error: null };
  return supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
}

export function onAuthStateChange(callback) {
  return supabase.auth.onAuthStateChange(callback);
}

export async function getProfile(userId) {
  const { data, error } = await supabase
    .from('profiles')
    .select('id,username,display_name,about,avatar_path,last_seen_at')
    .eq('id', userId)
    .single();
  if (error) throw error;
  const avatar = await getSignedAvatarUrl(data.avatar_path);
  return { ...data, avatar };
}

export async function updateProfile({ displayName, about, file }) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Sign in again to update your profile.');
  const changes = { display_name: displayName, about };
  if (file) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error('Sign in again to update your profile.');
    const form = new FormData();
    form.set('file', file);
    const resp = await fetch(`${config.supabaseUrl}/functions/v1/profile-avatar`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: config.supabaseAnonKey,
      },
      body: form,
    });
    const result = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(result.error || 'Could not process profile photo.');
    if (result.avatar_path) changes.avatar_path = result.avatar_path;
  }
  const { error } = await supabase.from('profiles').update(changes).eq('id', user.id);
  if (error) throw error;
  return getProfile(user.id);
}

export async function touchLastSeen() {
  if (!state.user.id) return;
  await supabase.from('profiles').update({ last_seen_at: new Date().toISOString() }).eq('id', state.user.id);
}

export function mapAttachment(fileRow) {
  if (!fileRow) return null;
  return {
    id: fileRow.id,
    name: fileRow.file_name,
    type: fileRow.mime_type,
    sizeBytes: fileRow.size_bytes,
    size: formatFileSize(fileRow.size_bytes),
    isViewOnce: Boolean(fileRow.is_view_once),
    downloaded: Boolean(fileRow.downloaded_at),
  };
}

export async function loadInboxSummary(userId) {
  let { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token || session.user?.id !== userId) {
    const refreshed = await supabase.auth.refreshSession().catch(() => null);
    session = refreshed?.data?.session || null;
  }
  if (!session?.access_token || session.user?.id !== userId) {
    const err = new Error('Session not ready');
    err.status = 401;
    throw err;
  }

  const { data: ownMemberships, error: memberError } = await supabase
    .from('conversation_members')
    .select('conversation_id,last_read_at,is_favorite,is_muted')
    .eq('user_id', userId);
  if (memberError) throw memberError;

  const ownMap = new Map((ownMemberships || []).map((row) => [row.conversation_id, row]));
  const conversationIds = [...ownMap.keys()];
  let chats = [];

  if (conversationIds.length) {
    const [{ data: memberships, error: allMembersError }, { data: convMetaRows }] = await Promise.all([
      supabase
        .from('conversation_members')
        .select('conversation_id,user_id,last_read_at')
        .in('conversation_id', conversationIds),
      supabase
        .from('conversations')
        .select('id,is_group,title,created_by,pinned_message_id,disappear_seconds')
        .in('id', conversationIds),
    ]);
    if (allMembersError) throw allMembersError;
    const convMetaMap = new Map((convMetaRows || []).map((c) => [c.id, c]));

    const peerIds = [...new Set((memberships || []).map((r) => r.user_id).filter((id) => id !== userId))];
    const { data: peers, error: profilesError } = peerIds.length
      ? await supabase.from('profiles').select('id,username,display_name,about,avatar_path,last_seen_at').in('id', peerIds)
      : { data: [], error: null };
    if (profilesError) throw profilesError;

    const peerMap = new Map((peers || []).map((p) => [p.id, p]));
    const [avatarEntries] = await Promise.all([
      Promise.all((peers || []).map(async (peer) => [peer.id, await getSignedAvatarUrl(peer.avatar_path)])),
      prefetchPeerPublicKeys(peerIds),
    ]);
    const peerAvatarMap = new Map(avatarEntries);

    const convPeerMap = new Map();
    for (const row of memberships || []) {
      if (row.user_id !== userId && !convPeerMap.has(row.conversation_id)) {
        convPeerMap.set(row.conversation_id, row.user_id);
      }
    }

    const now = new Date();
    const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const tzOffsetMinutes = -now.getTimezoneOffset();
    const [overviewRes, streakRpcRes, streakMetaRes] = await Promise.all([
      Promise.resolve(supabase.rpc('get_inbox_overview')).catch(() => ({ data: null, error: true })),
      Promise.resolve(
        supabase.rpc('get_conversation_streak_days', {
          conv_ids: conversationIds,
          tz_offset_minutes: tzOffsetMinutes,
        }),
      ).catch(() => ({ data: null, error: true })),
      Promise.resolve(
        supabase.rpc('get_conversation_streak_meta', {
          conv_ids: conversationIds,
          month_key_in: currentMonthKey,
        }),
      ).catch(() => ({ data: null, error: true })),
    ]);

    let recentRows = [];
    const useOverviewRpc = !overviewRes?.error && Array.isArray(overviewRes?.data);
    if (useOverviewRpc) {
      recentRows = overviewRes.data
        .filter((r) => r?.latest_id)
        .map((r) => ({
          id: r.latest_id,
          conversation_id: r.conversation_id,
          sender_id: r.latest_sender_id,
          body: r.latest_body,
          attachment_id: r.latest_attachment_id,
          deleted_at: r.latest_deleted_at,
          created_at: r.latest_created_at,
          unread_count: Number(r.unread_count || 0),
        }));
    } else {
      const { data: legacyRows, error: msgError } = await supabase
        .from('messages')
        .select('id,conversation_id,sender_id,body,attachment_id,deleted_at,created_at')
        .in('conversation_id', conversationIds)
        .order('created_at', { ascending: false })
        .limit(300);
      if (msgError) throw msgError;
      recentRows = legacyRows || [];
    }

    const streakMetaByConv = new Map();
    if (!streakMetaRes?.error && Array.isArray(streakMetaRes?.data)) {
      for (const sm of streakMetaRes.data) {
        if (!sm?.conversation_id) continue;
        streakMetaByConv.set(sm.conversation_id, {
          restoresUsed: Number(sm.restores_used || 0),
          totalMessages: Number(sm.total_messages || 0),
        });
      }
    }

    const streakMaskByConv = new Map();
    if (!streakRpcRes?.error && Array.isArray(streakRpcRes?.data)) {
      for (const sr of streakRpcRes.data) {
        if (!sr?.conversation_id || !sr?.day_key) continue;
        const map = streakMaskByConv.get(sr.conversation_id) || {};
        map[sr.day_key] = (Number(map[sr.day_key]) || 0) | Number(sr.mask || 1);
        streakMaskByConv.set(sr.conversation_id, map);
      }
      // Promote any legacy local-only restored days to server-side conversation_streak_restores
      for (const convId of conversationIds) {
        const localRec = getStreakRestoreRecord(convId);
        if (!localRec?.restoredDays?.length) continue;
        const map = streakMaskByConv.get(convId) || {};
        const missing = localRec.restoredDays.filter((dk) => ((Number(map[dk]) || 0) & 4) === 0);
        if (missing.length) {
          void syncLegacyStreakRestores(convId, missing, now);
        }
      }
    } else {
      const { data: fallbackRows } = await supabase
        .from('messages')
        .select('conversation_id,sender_id,created_at')
        .in('conversation_id', conversationIds)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(1000);
      for (const sr of fallbackRows || []) {
        const k = localDateKey(sr.created_at, 0);
        if (!k) continue;
        const map = streakMaskByConv.get(sr.conversation_id) || {};
        map[k] = (Number(map[k]) || 0) | (sr.sender_id === userId ? 1 : 2);
        streakMaskByConv.set(sr.conversation_id, map);
      }
    }

    const attachmentIds = [...new Set((recentRows || []).map((m) => m.attachment_id).filter(Boolean))];
    const { data: attachments, error: attError } = attachmentIds.length
      ? await supabase.from('attachments').select('id,file_name,mime_type,size_bytes,is_view_once,downloaded_at').in('id', attachmentIds)
      : { data: [], error: null };
    if (attError) throw attError;
    const attachmentMap = new Map((attachments || []).map((a) => [a.id, a]));

    const latestByConv = new Map();
    const unreadByConv = new Map();

    // If get_inbox_overview returned a soft-deleted Notify control message as latest, swap in the real latest message.
    const dirtyConvIds = [...new Set(
      (recentRows || [])
        .filter((m) => isNotifyControlBody(m.body))
        .map((m) => m.conversation_id)
        .filter(Boolean),
    )];
    let filteredRows = (recentRows || []).filter((m) => !isNotifyControlBody(m.body));
    if (dirtyConvIds.length) {
      const cleanRepl = [];
      await Promise.all(dirtyConvIds.map(async (cid) => {
        const { data: realRows } = await supabase
          .from('messages')
          .select('id,conversation_id,sender_id,body,attachment_id,deleted_at,created_at')
          .eq('conversation_id', cid)
          .not('body', 'like', '⟦W_NOTIFY_%')
          .order('created_at', { ascending: false })
          .limit(1);
        const orig = (recentRows || []).find((r) => r.conversation_id === cid);
        if (realRows?.[0]) {
          cleanRepl.push({ ...realRows[0], unread_count: Number(orig?.unread_count || 0) });
        } else if (orig) {
          unreadByConv.set(cid, Number(orig.unread_count || 0));
        }
      }));
      filteredRows = [...filteredRows, ...cleanRepl];
    }

    for (const m of filteredRows) {
      const own = ownMap.get(m.conversation_id);
      if (!latestByConv.has(m.conversation_id)) {
        const file = m.attachment_id ? attachmentMap.get(m.attachment_id) : null;
        const peerId = convPeerMap.get(m.conversation_id) || '';
        const rawText = m.deleted_at
          ? 'Message deleted'
          : await decryptMessageText(m.conversation_id, peerId, m.body || '');
        const { cleanText: text } = m.deleted_at
          ? { cleanText: rawText }
          : extractFileKeyTag(rawText);
        latestByConv.set(m.conversation_id, {
          id: m.id,
          from: m.sender_id === userId ? 'me' : 'them',
          text,
          deletedAt: m.deleted_at,
          createdAt: m.created_at,
          time: formatTime(m.created_at),
          file: m.deleted_at ? null : mapAttachment(file),
        });
      }
      if (useOverviewRpc) {
        unreadByConv.set(m.conversation_id, Number(m.unread_count || 0));
      } else if (
        m.sender_id !== userId
        && !m.deleted_at
        && own?.last_read_at
        && new Date(m.created_at) > new Date(own.last_read_at)
      ) {
        unreadByConv.set(m.conversation_id, (unreadByConv.get(m.conversation_id) || 0) + 1);
      }
    }

    const membersByConv = new Map();
    for (const row of memberships || []) {
      const arr = membersByConv.get(row.conversation_id) || [];
      arr.push(row);
      membersByConv.set(row.conversation_id, arr);
    }

    chats = conversationIds
      .map((convId) => {
        const meta = convMetaMap.get(convId) || {};
        const convMembers = membersByConv.get(convId) || [];
        const otherRows = convMembers.filter((r) => r.user_id !== userId);
        const own = ownMap.get(convId);
        if (meta.is_group) {
          const members = otherRows
            .map((r) => {
              const p = peerMap.get(r.user_id);
              return p ? { id: p.id, name: p.display_name, username: p.username, avatar: peerAvatarMap.get(p.id) || '' } : null;
            })
            .filter(Boolean);
          const groupTitle = String(meta.title || 'Group chat').trim() || 'Group chat';
          const maskMap = streakMaskByConv.get(convId) || {};
          const metaStats = streakMetaByConv.get(convId) || null;
          const restoresUsed = metaStats ? metaStats.restoresUsed : null;
          const streakRes = computeStreakFromMaskMap(maskMap, now, { convId, restoresUsed });
          return {
            id: convId,
            isGroup: true,
            peerId: members[0]?.id || '',
            memberIds: members.map((m) => m.id),
            members,
            name: groupTitle,
            username: `${members.length + 1} members`,
            about: `Group · ${members.length + 1} members`,
            avatar: '',
            avatarPath: '',
            initial: initials(groupTitle),
            color: '#d8e9e4',
            lastSeenAt: null,
            lastReadAt: own?.last_read_at || null,
            peerLastReadAt: null,
            pinnedMessageId: meta.pinned_message_id || null,
            disappearSeconds: Number(meta.disappear_seconds || 0),
            favorite: Boolean(own?.is_favorite),
            muted: Boolean(own?.is_muted),
            unread: unreadByConv.get(convId) || 0,
            totalMessages: metaStats ? metaStats.totalMessages : 0,
            restoresUsedThisMonth: typeof restoresUsed === 'number' ? restoresUsed : undefined,
            streak: streakRes,
            streakDayMask: maskMap,
            latestMessage: latestByConv.get(convId) || null,
            messages: [],
            hasMore: true,
            loadingMore: false,
            loaded: false,
            sharedMedia: [],
          };
        }
        const row = otherRows[0];
        if (!row) return null;
        const peer = peerMap.get(row.user_id);
        if (!peer) return null;
        const maskMap = streakMaskByConv.get(convId) || {};
        const metaStats = streakMetaByConv.get(convId) || null;
        const restoresUsed = metaStats ? metaStats.restoresUsed : null;
        const streakRes = computeStreakFromMaskMap(maskMap, now, { convId, restoresUsed });
        return {
          id: convId,
          isGroup: false,
          peerId: peer.id,
          memberIds: [peer.id],
          members: [],
          name: peer.display_name,
          username: peer.username,
          about: peer.about || '',
          avatar: peerAvatarMap.get(peer.id) || '',
          avatarPath: peer.avatar_path || '',
          initial: initials(peer.display_name),
          color: '#dce8e2',
          lastSeenAt: peer.last_seen_at,
          lastReadAt: own?.last_read_at || null,
          peerLastReadAt: row.last_read_at || null,
          pinnedMessageId: meta.pinned_message_id || null,
          disappearSeconds: Number(meta.disappear_seconds || 0),
          favorite: Boolean(own?.is_favorite),
          muted: Boolean(own?.is_muted),
          unread: unreadByConv.get(convId) || 0,
          totalMessages: metaStats ? metaStats.totalMessages : 0,
          restoresUsedThisMonth: typeof restoresUsed === 'number' ? restoresUsed : undefined,
          streak: streakRes,
          streakDayMask: maskMap,
          latestMessage: latestByConv.get(convId) || null,
          messages: [],
          hasMore: true,
          loadingMore: false,
          loaded: false,
          sharedMedia: [],
        };
      })
      .filter(Boolean);
  }

  const [{ data: incomingRows, error: inErr }, { data: outgoingRows, error: outErr }] = await Promise.all([
    supabase
      .from('contact_requests')
      .select('id,sender_id,created_at')
      .eq('receiver_id', userId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false }),
    supabase
      .from('contact_requests')
      .select('id,receiver_id,created_at')
      .eq('sender_id', userId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false }),
  ]);
  if (inErr) throw inErr;
  if (outErr) throw outErr;

  const requestUserIds = [
    ...new Set([
      ...(incomingRows || []).map((r) => r.sender_id),
      ...(outgoingRows || []).map((r) => r.receiver_id),
    ]),
  ];
  const { data: reqProfiles, error: reqProfErr } = requestUserIds.length
    ? await supabase.from('profiles').select('id,username,display_name,about,avatar_path').in('id', requestUserIds)
    : { data: [], error: null };
  if (reqProfErr) throw reqProfErr;

  const reqAvatarEntries = await Promise.all(
    (reqProfiles || []).map(async (p) => [p.id, await getSignedAvatarUrl(p.avatar_path)]),
  );
  const reqAvatarMap = new Map(reqAvatarEntries);
  const reqProfileMap = new Map((reqProfiles || []).map((p) => [p.id, p]));

  const incomingRequests = (incomingRows || [])
    .map((r) => {
      const p = reqProfileMap.get(r.sender_id);
      if (!p) return null;
      return {
        id: r.id,
        peerId: p.id,
        name: p.display_name,
        username: p.username,
        about: p.about || '',
        avatar: reqAvatarMap.get(p.id) || '',
        initial: initials(p.display_name),
        color: '#dce8e2',
        text: 'Would like to connect with you.',
        createdAt: r.created_at,
      };
    })
    .filter(Boolean);

  const outgoingRequests = (outgoingRows || [])
    .map((r) => {
      const p = reqProfileMap.get(r.receiver_id);
      if (!p) return null;
      return {
        id: r.id,
        peerId: p.id,
        name: p.display_name,
        username: p.username,
        about: p.about || '',
        avatar: reqAvatarMap.get(p.id) || '',
        initial: initials(p.display_name),
        color: '#dce8e2',
        text: 'Request pending acceptance',
        createdAt: r.created_at,
      };
    })
    .filter(Boolean);

  return { chats, incomingRequests, outgoingRequests };
}

export async function hydrateMessages(rows, userId) {
  if (!rows?.length) return [];
  const messageIds = rows.map((m) => m.id);
  const attachmentIds = [...new Set(rows.map((m) => m.attachment_id).filter(Boolean))];
  const replyIds = [...new Set(rows.map((m) => m.reply_to_id).filter(Boolean))];
  const missingReplyIds = replyIds.filter((id) => !messageIds.includes(id));

  const [{ data: reactions, error: reactErr }, { data: attachments, error: attErr }, { data: extraReplies }] =
    await Promise.all([
      supabase.from('message_reactions').select('message_id,user_id,emoji').in('message_id', messageIds),
      attachmentIds.length
        ? supabase.from('attachments').select('id,file_name,mime_type,size_bytes,is_view_once,downloaded_at').in('id', attachmentIds)
        : Promise.resolve({ data: [], error: null }),
      missingReplyIds.length
        ? supabase.from('messages').select('id,sender_id,body,attachment_id,deleted_at').in('id', missingReplyIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

  if (reactErr) throw reactErr;
  if (attErr) throw attErr;

  const attachmentMap = new Map((attachments || []).map((a) => [a.id, a]));
  const allById = new Map();
  for (const r of rows) allById.set(r.id, r);
  for (const r of extraReplies || []) allById.set(r.id, r);

  const convMemberNameMap = new Map();
  for (const c of state.chats || []) {
    if (c.isGroup && Array.isArray(c.members)) {
      for (const mem of c.members) convMemberNameMap.set(mem.id, mem.name || mem.username || 'Member');
    } else if (c.peerId) {
      convMemberNameMap.set(c.peerId, c.name || c.username || 'Contact');
    }
  }
  const convPeerMap = new Map((state.chats || []).map((c) => [c.id, c.peerId]));
  const missingConvIds = [...new Set(rows.map((m) => m.conversation_id).filter((id) => id && !convPeerMap.has(id)))];
  if (missingConvIds.length) {
    const { data: extraMembers } = await supabase
      .from('conversation_members')
      .select('conversation_id,user_id')
      .in('conversation_id', missingConvIds)
      .neq('user_id', userId);
    for (const em of extraMembers || []) {
      if (!convPeerMap.has(em.conversation_id)) convPeerMap.set(em.conversation_id, em.user_id);
    }
  }
  await prefetchPeerPublicKeys([...convPeerMap.values()]);

  return Promise.all(rows.map(async (m) => {
    const groupedReactions = new Map();
    for (const reaction of (reactions || []).filter((r) => r.message_id === m.id)) {
      const item = groupedReactions.get(reaction.emoji) || { emoji: reaction.emoji, count: 0, mine: false };
      item.count++;
      item.mine ||= reaction.user_id === userId;
      groupedReactions.set(reaction.emoji, item);
    }
    const att = m.attachment_id ? attachmentMap.get(m.attachment_id) : null;
    const replySrc = m.reply_to_id ? allById.get(m.reply_to_id) : null;
    const peerId = convPeerMap.get(m.conversation_id) || '';
    const [rawPlainText, rawPlainReplyText] = await Promise.all([
      m.deleted_at ? Promise.resolve('') : decryptMessageText(m.conversation_id, peerId, m.body || ''),
      replySrc && !replySrc.deleted_at && replySrc.body
        ? decryptMessageText(m.conversation_id, peerId, replySrc.body)
        : Promise.resolve(''),
    ]);
    const { cleanText: plainText, fileKeyMeta } = m.deleted_at
      ? { cleanText: '', fileKeyMeta: null }
      : extractFileKeyTag(rawPlainText);
    const { cleanText: plainReplyText } = extractFileKeyTag(rawPlainReplyText);
    const mappedFile = m.deleted_at ? null : mapAttachment(att);
    if (mappedFile && fileKeyMeta) {
      if (!state.fileKeyMetaMap) state.fileKeyMetaMap = new Map();
      state.fileKeyMetaMap.set(mappedFile.id, {
        fileKeyMeta,
        conversationId: m.conversation_id,
        fileName: mappedFile.name,
        mimeType: mappedFile.type,
      });
    }
    return {
      id: m.id,
      conversationId: m.conversation_id,
      senderId: m.sender_id,
      senderName: m.sender_id === userId ? 'You' : (convMemberNameMap.get(m.sender_id) || 'Member'),
      from: m.sender_id === userId ? 'me' : 'them',
      text: plainText,
      fileKeyMeta,
      createdAt: m.created_at,
      time: formatTime(m.created_at),
      editedAt: m.edited_at || null,
      deletedAt: m.deleted_at || null,
      replyToId: m.reply_to_id || null,
      replyPreview: replySrc
        ? {
            id: replySrc.id,
            senderId: replySrc.sender_id,
            text: replySrc.deleted_at
              ? 'Message deleted'
              : (plainReplyText || 'Attachment'),
          }
        : null,
      reactions: [...groupedReactions.values()],
      file: m.deleted_at ? null : mapAttachment(att),
      pending: false,
    };
  }));
}

export async function loadMessages(conversationId, userId, { before = null, limit = 50, includeEventTriggers } = {}) {
  const keepTriggers = includeEventTriggers ?? isEventTriggersVisible();
  let req = supabase
    .from('messages')
    .select('id,conversation_id,sender_id,body,attachment_id,reply_to_id,edited_at,deleted_at,created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (!keepTriggers) req = req.not('body', 'like', '⟦W_NOTIFY_%');
  if (before) req = req.lt('created_at', before);
  const { data: rows, error } = await req;
  if (error) throw error;
  const visibleRows = keepTriggers ? (rows || []) : (rows || []).filter((r) => !isNotifyControlBody(r.body));
  const chronological = [...visibleRows].reverse();
  const messages = await hydrateMessages(chronological, userId);
  return { messages, hasMore: (rows || []).length === limit };
}

export async function loadSharedMedia(conversationId) {
  const { data, error } = await supabase
    .from('attachments')
    .select('id,file_name,mime_type,size_bytes,is_view_once,downloaded_at,created_at')
    .eq('conversation_id', conversationId)
    .eq('is_view_once', false)
    .is('downloaded_at', null)
    .order('created_at', { ascending: false })
    .limit(30);
  if (error) return [];
  return (data || [])
    .filter((a) => a.mime_type?.startsWith('image/') || a.mime_type?.startsWith('video/'))
    .map(mapAttachment);
}

export async function searchPeople(searchText) {
  const term = String(searchText || '').trim().replace(/^@/, '');
  if (term.length < 2) return [];
  const { data, error } = await supabase.rpc('search_people', { search_text: term });
  if (error) throw error;
  return Promise.all(
    (data || []).map(async (person) => {
      const avatar = await getSignedAvatarUrl(person.avatar_path);
      return {
        id: person.id,
        username: person.username,
        name: person.display_name,
        about: person.about || '',
        avatar,
        initial: initials(person.display_name),
        color: '#dce8e2',
        relationship: person.relationship_status,
        requestId: person.request_id,
        conversationId: person.conversation_id,
      };
    }),
  );
}

export async function sendFriendRequest(targetUserId) {
  if (!isUuid(targetUserId)) {
    throw new Error('Choose a person from the search results, then send the friend request.');
  }
  const { data, error } = await supabase.rpc('send_friend_request', { target_user: targetUserId });
  if (error) throw error;
  return data;
}

export async function acceptContactRequest(requestId) {
  if (!isUuid(requestId)) throw new Error('This request is invalid. Refresh your requests and try again.');
  const { data, error } = await supabase.rpc('accept_contact_request', { request_id: requestId });
  if (error) throw error;
  return data;
}

export async function declineContactRequest(requestId) {
  if (!isUuid(requestId)) throw new Error('This request is invalid. Refresh your requests and try again.');
  const { error } = await supabase.rpc('decline_contact_request', { request_id: requestId });
  if (error) throw error;
}

export async function cancelFriendRequest(requestId) {
  if (!isUuid(requestId)) throw new Error('This request is invalid.');
  const { error } = await supabase.rpc('cancel_friend_request', { request_id: requestId });
  if (error) throw error;
}

export async function removeFriend(peerId) {
  if (!isUuid(peerId)) throw new Error('Invalid contact.');
  const { error } = await supabase.rpc('remove_friend', { peer_id: peerId });
  if (error) throw error;
}

export async function blockUser(peerId) {
  if (!isUuid(peerId)) throw new Error('Invalid user.');
  const { error } = await supabase.rpc('block_user', { peer_id: peerId });
  if (error) throw error;
}

export async function sendMessage({ conversationId, body, replyToId = null, peerId = '', memberIds = null }) {
  requireConversationId(conversationId);
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!user) throw new Error('Sign in again to send a message.');
  const target = Array.isArray(memberIds) && memberIds.length ? memberIds : peerId;
  const { body: wireBody, encrypted } = await encryptMessageText(conversationId, target, body);
  const payload = { conversation_id: conversationId, sender_id: user.id, body: wireBody };
  if (isUuid(replyToId)) payload.reply_to_id = replyToId;
  const { data, error } = await supabase
    .from('messages')
    .insert(payload)
    .select('id,conversation_id,sender_id,body,attachment_id,reply_to_id,edited_at,deleted_at,created_at')
    .single();
  if (error) throw error;
  return { ...data, body, encrypted };
}

export async function editMessage(messageId, body, { conversationId = '', peerId = '', memberIds = null } = {}) {
  if (!isUuid(messageId)) throw new Error('Invalid message.');
  const trimmed = String(body || '').trim();
  if (!trimmed) throw new Error('Message cannot be empty.');
  const target = Array.isArray(memberIds) && memberIds.length ? memberIds : peerId;
  const { body: wireBody } = conversationId && target
    ? await encryptMessageText(conversationId, target, trimmed)
    : { body: trimmed };
  const { data, error } = await supabase
    .from('messages')
    .update({ body: wireBody, edited_at: new Date().toISOString() })
    .eq('id', messageId)
    .select('id,body,edited_at')
    .single();
  if (error) throw error;
  return { ...data, body: trimmed };
}

export async function encryptLegacyMessagesForUser(userId, chats) {
  if (!userId || !chats?.length) return { encryptedCount: 0, skippedChats: 0 };
  await prefetchPeerPublicKeys(chats.map((c) => c.peerId).filter(Boolean));
  let encryptedCount = 0;
  let skippedChats = 0;

  for (const chat of chats) {
    if (!chat?.id || !chat?.peerId || !canEncryptForPeer(chat.peerId)) {
      skippedChats++;
      continue;
    }
    const { data: rows, error } = await supabase
      .from('messages')
      .select('id,body')
      .eq('conversation_id', chat.id)
      .eq('sender_id', userId)
      .is('deleted_at', null)
      .neq('body', '')
      .limit(500);
    if (error || !rows?.length) continue;

    for (const row of rows) {
      if (!row.body || isEncryptedText(row.body)) continue;
      const { body: cipherBody, encrypted } = await encryptMessageText(chat.id, chat.peerId, row.body);
      if (!encrypted) continue;
      const { error: upErr } = await supabase
        .from('messages')
        .update({ body: cipherBody })
        .eq('id', row.id)
        .eq('sender_id', userId);
      if (!upErr) encryptedCount++;
    }
  }
  return { encryptedCount, skippedChats };
}

export async function deleteMessage(messageId) {
  if (!isUuid(messageId)) throw new Error('Invalid message.');
  const { data, error } = await supabase
    .from('messages')
    .update({ body: '', deleted_at: new Date().toISOString() })
    .eq('id', messageId)
    .select('id,deleted_at')
    .single();
  if (error) throw error;
  return data;
}

export async function toggleReaction(messageId, emoji, mine) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Sign in again to react.');
  if (mine) {
    const { error } = await supabase
      .from('message_reactions')
      .delete()
      .eq('message_id', messageId)
      .eq('user_id', user.id)
      .eq('emoji', emoji);
    if (error) throw error;
  } else {
    const { error } = await supabase
      .from('message_reactions')
      .insert({ message_id: messageId, user_id: user.id, emoji });
    if (error) throw error;
  }
}

export async function markConversationRead(conversationId, userId) {
  if (!isUuid(conversationId) || !userId) return;
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('conversation_members')
    .update({ last_read_at: now })
    .eq('conversation_id', conversationId)
    .eq('user_id', userId);
  if (!error) return now;
  return null;
}

export async function setConversationFavorite(conversationId, userId, isFavorite) {
  requireConversationId(conversationId);
  const { error } = await supabase
    .from('conversation_members')
    .update({ is_favorite: Boolean(isFavorite) })
    .eq('conversation_id', conversationId)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function createGroupConversation(title, memberIds) {
  const { data, error } = await supabase.rpc('create_group_conversation', {
    group_title: String(title || '').trim(),
    member_ids: memberIds || [],
  });
  if (error) throw error;
  return data;
}

export async function setConversationPinnedMessage(conversationId, messageId) {
  requireConversationId(conversationId);
  const { error } = await supabase
    .from('conversations')
    .update({ pinned_message_id: messageId || null })
    .eq('id', conversationId);
  if (error) throw error;
}

export async function setConversationDisappearSeconds(conversationId, seconds) {
  requireConversationId(conversationId);
  const { error } = await supabase
    .from('conversations')
    .update({ disappear_seconds: Math.max(0, Number(seconds) || 0) })
    .eq('id', conversationId);
  if (error) throw error;
}

export async function setConversationMuted(conversationId, userId, isMuted) {
  requireConversationId(conversationId);
  const { error } = await supabase
    .from('conversation_members')
    .update({ is_muted: Boolean(isMuted) })
    .eq('conversation_id', conversationId)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function sendAttachment({ conversationId, file, caption = '', replyToId = null, viewOnce = false, peerId = '', memberIds = null }) {
  requireConversationId(conversationId);
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Sign in again to send a file.');

  const plainBuf = await file.arrayBuffer();
  const enc = await encryptAttachmentBytes(plainBuf);
  const wireFile = new File([enc.cipherBytes], file.name || 'attachment', {
    type: file.type || 'application/octet-stream',
  });
  const taggedCaption = embedFileKeyTag(caption, {
    keyB64: enc.keyB64,
    ivB64: enc.ivB64,
    sha256: enc.sha256,
    mime: file.type || 'application/octet-stream',
    name: file.name || 'attachment',
  });

  const form = new FormData();
  form.set('conversationId', conversationId);
  form.set('file', wireFile);
  form.set('sha256', enc.sha256);
  form.set('encAlgo', 'AES-256-GCM');
  form.set('deviceId', getDeviceId());

  const targetPeer = Array.isArray(memberIds) && memberIds.length ? memberIds : peerId;
  const { body: wireCaption } = targetPeer
    ? await encryptMessageText(conversationId, targetPeer, taggedCaption)
    : { body: taggedCaption };
  form.set('caption', wireCaption);

  if (isUuid(replyToId)) form.set('replyToId', replyToId);
  form.set('viewOnce', viewOnce ? 'true' : 'false');

  const response = await fetch(`${config.supabaseUrl}/functions/v1/attachments`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      apikey: config.supabaseAnonKey,
    },
    body: form,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'The attachment could not be sent.');

  if (result?.id && !viewOnce) {
    if (!state.fileKeyMetaMap) state.fileKeyMetaMap = new Map();
    state.fileKeyMetaMap.set(result.id, {
      fileKeyMeta: {
        keyB64: enc.keyB64,
        ivB64: enc.ivB64,
        sha256: enc.sha256,
        mime: file.type || 'application/octet-stream',
        name: file.name || 'attachment',
      },
      conversationId,
      fileName: file.name || 'attachment',
      mimeType: file.type || 'application/octet-stream',
    });
    const plainBlob = new Blob([plainBuf], { type: file.type || 'application/octet-stream' });
    void saveLocalMediaAndAck({
      attachmentId: result.id,
      conversationId,
      blob: plainBlob,
      fileName: file.name || 'attachment',
      mimeType: file.type || 'application/octet-stream',
      sha256: enc.sha256,
      skipServerAck: true,
    });
  }
  return result;
}

const inflightAttachmentBlobs = new Map();

export async function resolveAttachmentBlob(attachmentId) {
  if (!isUuid(attachmentId)) return null;
  if (inflightAttachmentBlobs.has(attachmentId)) {
    return inflightAttachmentBlobs.get(attachmentId);
  }

  const task = (async () => {
    const metaEntry = state.fileKeyMetaMap?.get(attachmentId) || null;
    const fileKeyMeta = metaEntry?.fileKeyMeta || null;
    const conversationId = metaEntry?.conversationId || '';
    const fileName = metaEntry?.fileName || fileKeyMeta?.name || 'attachment';
    const mimeType = metaEntry?.mimeType || fileKeyMeta?.mime || 'application/octet-stream';

    // 1. Try local device gallery / IndexedDB first
    const localBlob = await resolveLocalMediaBlob(attachmentId, fileKeyMeta?.sha256 || '');
    if (localBlob) return localBlob;

    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return null;

    const endpoint = `${config.supabaseUrl}/functions/v1/attachments?id=${encodeURIComponent(attachmentId)}`;
    const response = await fetch(endpoint, {
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: config.supabaseAnonKey,
      },
    });

    if (response.status === 410) {
      const errJson = await response.json().catch(() => ({}));
      if (errJson?.purged) {
        return requestPeerMediaSync({
          attachmentId,
          conversationId: errJson.conversationId || conversationId,
          expectedSha256: fileKeyMeta?.sha256 || errJson.sha256 || '',
          fileName,
          mimeType,
        });
      }
      return null;
    }

    if (!response.ok) return null;
    const rawBuf = await response.arrayBuffer();
    let finalBlob;
    if (fileKeyMeta?.keyB64 && fileKeyMeta?.ivB64) {
      const plainBytes = await decryptAttachmentBytes(
        rawBuf,
        fileKeyMeta.keyB64,
        fileKeyMeta.ivB64,
        fileKeyMeta.sha256 || '',
      );
      finalBlob = new Blob([plainBytes], { type: mimeType });
    } else {
      finalBlob = new Blob([rawBuf], {
        type: response.headers.get('Content-Type') || mimeType,
      });
    }

    await saveLocalMediaAndAck({
      attachmentId,
      conversationId,
      blob: finalBlob,
      fileName,
      mimeType: finalBlob.type || mimeType,
      sha256: fileKeyMeta?.sha256 || '',
    });
    return finalBlob;
  })();

  inflightAttachmentBlobs.set(attachmentId, task);
  try {
    return await task;
  } finally {
    inflightAttachmentBlobs.delete(attachmentId);
  }
}

export async function getAttachmentUrl(attachmentId) {
  if (!isUuid(attachmentId)) return '';
  const cached = state.mediaUrlCache.get(attachmentId);
  if (cached && cached.expiresAt > Date.now()) return cached.url;

  try {
    const blob = await resolveAttachmentBlob(attachmentId);
    if (blob) {
      const url = URL.createObjectURL(blob);
      state.mediaUrlCache.set(attachmentId, { url, expiresAt: Date.now() + 50 * 60 * 1000 });
      return url;
    }
  } catch {
    // Fall back to signed URL for legacy unencrypted attachments
  }

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return '';
  const endpoint = `${config.supabaseUrl}/functions/v1/attachments?id=${encodeURIComponent(attachmentId)}&mode=url`;
  const response = await fetch(endpoint, {
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      apikey: config.supabaseAnonKey,
    },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.url) return '';
  state.mediaUrlCache.set(attachmentId, { url: result.url, expiresAt: Date.now() + 50 * 60 * 1000 });
  return result.url;
}

export async function downloadAttachment(attachmentId, fileName, mimeType = '') {
  const isNativeGallery = typeof window !== 'undefined' && Boolean(window.WhisperNative?.saveMediaToGallery);
  if (isNativeGallery && (await hasNativeGalleryMedia(attachmentId))) {
    return 'already_saved';
  }

  const blob = await resolveAttachmentBlob(attachmentId).catch(() => null);
  if (blob) {
    if (isNativeGallery) {
      if (await hasNativeGalleryMedia(attachmentId)) {
        return 'native';
      }
      await saveLocalMediaAndAck({
        attachmentId,
        conversationId: state.fileKeyMetaMap?.get(attachmentId)?.conversationId || '',
        blob,
        fileName: fileName || 'attachment',
        mimeType: mimeType || blob.type || 'application/octet-stream',
        skipServerAck: true,
      });
      return 'native';
    }
    const link = document.createElement('a');
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    link.download = fileName || 'attachment';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
    return 'blob';
  }

  if (typeof window !== 'undefined' && window.WhisperNative) {
    const signedUrl = await getAttachmentUrl(attachmentId);
    if (signedUrl && signedUrl.startsWith('https://')) {
      const cleanName = String(fileName || 'voice-message.webm').trim() || 'voice-message.webm';
      if (downloadNativeFile(signedUrl, cleanName, mimeType)) {
        return 'native';
      }
    }
  }
  throw new Error('The file could not be downloaded.');
}

export async function fetchViewOnceBlob(attachmentId) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Sign in again to view this media.');
  const endpoint = `${config.supabaseUrl}/functions/v1/attachments?id=${encodeURIComponent(attachmentId)}`;
  const response = await fetch(endpoint, {
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      apikey: config.supabaseAnonKey,
    },
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || 'This view-once media is no longer available.');
  }
  const blob = await response.blob();
  return { blob, mimeType: response.headers.get('Content-Type') || blob.type };
}

export async function createCallInvite(conversationId) {
  requireConversationId(conversationId);
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!user) throw new Error('Sign in again to send a call notification.');
  const { error } = await supabase.from('call_invites').insert({ conversation_id: conversationId, caller_id: user.id });
  if (error) throw error;
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

export async function getVapidPublicKey() {
  const res = await fetch(`${config.supabaseUrl}/functions/v1/push?action=vapid-public-key`, {
    headers: { apikey: config.supabaseAnonKey },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.publicKey) throw new Error(data.error || 'Could not load push key.');
  return data.publicKey;
}

export async function registerWebPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) return false;

  const reg = await navigator.serviceWorker.ready;
  let subscription = await reg.pushManager.getSubscription();
  if (!subscription) {
    const publicKey = await getVapidPublicKey();
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }

  const res = await fetch(`${config.supabaseUrl}/functions/v1/push`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ action: 'subscribe', subscription: subscription.toJSON() }),
  });
  return res.ok;
}

export async function triggerPushNotification({ conversationId = '', targetUserId = '', title = 'Whisper', body = '', tag = 'whisper', kind = '', messageId = '' }) {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return;
    await fetch(`${config.supabaseUrl}/functions/v1/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: config.supabaseAnonKey,
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ action: 'notify', conversationId, targetUserId, title, body, tag, kind, messageId }),
    });
  } catch {
    // Background push is best-effort and must not block foreground messaging.
  }
}

export const NOTIFY_NOW_PREFIX = '⟦W_NOTIFY_NOW⟧|';
export const NOTIFY_ACK_PREFIX = '⟦W_NOTIFY_ACK⟧|';

export function isNotifyControlBody(raw) {
  const clean = String(raw || '').trim();
  return clean.startsWith(NOTIFY_NOW_PREFIX) || clean.startsWith(NOTIFY_ACK_PREFIX);
}

export function parseNotifyNowBody(raw) {
  const clean = String(raw || '').trim();
  if (!clean.startsWith(NOTIFY_NOW_PREFIX)) return null;
  const parts = clean.slice(NOTIFY_NOW_PREFIX.length).split('|');
  if (parts.length < 2) return null;
  const dur = Math.max(5, Math.min(60, Math.round(Number(parts[0] || 5)) || 5));
  const pingId = String(parts[1] || '').trim();
  if (!pingId) return null;
  let meta = null;
  if (parts.length > 2) {
    const rawMeta = parts.slice(2).join('|').trim();
    if (rawMeta.startsWith('{')) {
      try { meta = JSON.parse(rawMeta); } catch {}
    }
  }
  return { durationSec: dur, pingId, meta };
}

export function parseNotifyAckBody(raw) {
  const clean = String(raw || '').trim();
  if (!clean.startsWith(NOTIFY_ACK_PREFIX)) return null;
  const parts = clean.slice(NOTIFY_ACK_PREFIX.length).split('|');
  if (parts.length < 4) return null;
  const status = parts[0] === 'ended' || parts[0] === 'dismissed' ? parts[0] : 'started';
  const mode = parts[1] === 'vibrate' || parts[1] === 'silent' ? parts[1] : 'sound';
  const durationSec = Math.max(5, Math.min(60, Math.round(Number(parts[2] || 5)) || 5));
  const pingId = String(parts[3] || '').trim();
  if (!pingId) return null;
  let diag = null;
  if (parts.length > 4) {
    const rawDiag = parts.slice(4).join('|').trim();
    if (rawDiag.startsWith('{')) {
      try { diag = JSON.parse(rawDiag); } catch {}
    }
  }
  return { status, mode, durationSec, pingId, diag };
}

export function buildNotifyAckBody(status, mode, durationSec, pingId, diag = null) {
  const safeStatus = status === 'ended' || status === 'dismissed' ? status : 'started';
  const safeMode = mode === 'vibrate' || mode === 'silent' ? mode : 'sound';
  const safeDur = Math.max(5, Math.min(60, Math.round(Number(durationSec || 5)) || 5));
  const base = `${NOTIFY_ACK_PREFIX}${safeStatus}|${safeMode}|${safeDur}|${pingId}`;
  if (diag && typeof diag === 'object') {
    try { return `${base}|${JSON.stringify(diag)}`; } catch {}
  }
  return base;
}

export async function sendNotifyControlMessage(
  conversationId,
  wireBody,
  { title = 'Whisper', tag = 'whisper-notify', kind = 'notify_now' } = {},
) {
  requireConversationId(conversationId);
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return { error: 'Sign in required.' };
  const { data, error } = await supabase
    .from('messages')
    .insert({ conversation_id: conversationId, sender_id: user.id, body: wireBody })
    .select('id')
    .single();
  if (error) return { error: error.message || 'Could not send alert.' };
  void triggerPushNotification({
    conversationId,
    title,
    body: wireBody,
    tag,
    kind,
  });
  return { ok: true, id: data?.id || null };
}

export async function triggerNotifyNow(conversationId, pingId, title = 'Whisper', durationSec = 5, senderMeta = null) {
  const safeDur = [5, 10, 30, 60].includes(Number(durationSec)) ? Number(durationSec) : 5;
  let wireBody = `${NOTIFY_NOW_PREFIX}${safeDur}|${pingId}`;
  if (senderMeta && typeof senderMeta === 'object') {
    try { wireBody += `|${JSON.stringify(senderMeta)}`; } catch {}
  }
  return sendNotifyControlMessage(conversationId, wireBody, {
    title,
    tag: `whisper-notify-${pingId}`,
    kind: 'call',
  });
}

const LINK_PREVIEW_LS_KEY = 'whisper-link-previews-v1';
const linkPreviewMem = new Map();
const linkPreviewInflight = new Map();

function loadLinkPreviewStore() {
  try {
    const raw = JSON.parse(localStorage.getItem(LINK_PREVIEW_LS_KEY) || '{}');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  } catch {}
  return {};
}

function saveLinkPreviewStore(url, preview) {
  try {
    const store = loadLinkPreviewStore();
    store[url] = { preview, expiresAt: Date.now() + 24 * 60 * 60 * 1000 };
    const entries = Object.entries(store)
      .sort((a, b) => (b[1]?.expiresAt || 0) - (a[1]?.expiresAt || 0))
      .slice(0, 80);
    localStorage.setItem(LINK_PREVIEW_LS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {}
}

export async function fetchLinkPreview(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(url)) return null;

  const memHit = linkPreviewMem.get(url);
  if (memHit && memHit.expiresAt > Date.now()) return memHit.preview;

  const stored = loadLinkPreviewStore()[url];
  if (stored && stored.expiresAt > Date.now()) {
    linkPreviewMem.set(url, stored);
    return stored.preview;
  }

  if (linkPreviewInflight.has(url)) return linkPreviewInflight.get(url);

  const p = (async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return null;
      const endpoint = `${config.supabaseUrl}/functions/v1/link-preview?url=${encodeURIComponent(url)}`;
      const resp = await fetch(endpoint, {
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          apikey: config.supabaseAnonKey,
        },
      });
      if (!resp.ok) {
        linkPreviewMem.set(url, { preview: null, expiresAt: Date.now() + 10 * 60 * 1000 });
        return null;
      }
      const data = await resp.json().catch(() => ({}));
      const preview = data?.preview || null;
      const ttl = preview ? 24 * 60 * 60 * 1000 : 10 * 60 * 1000;
      linkPreviewMem.set(url, { preview, expiresAt: Date.now() + ttl });
      if (preview) saveLinkPreviewStore(url, preview);
      return preview;
    } catch {
      linkPreviewMem.set(url, { preview: null, expiresAt: Date.now() + 10 * 60 * 1000 });
      return null;
    } finally {
      linkPreviewInflight.delete(url);
    }
  })();

  linkPreviewInflight.set(url, p);
  return p;
}

const PET_CACHE_LS_KEY = 'whisper-streak-pets-v1';

export function DEFAULT_PET_STATE(conversationId = '') {
  const nowIso = new Date().toISOString();
  return {
    conversation_id: String(conversationId || ''),
    pet_type: 'ember_sprite',
    pet_name: 'Ember Sprite',
    color_variant: 'classic',
    accessory: 'none',
    backdrop: 'hearth',
    hunger: 82,
    cleanliness: 86,
    energy: 88,
    care_xp: 0,
    is_sleeping: false,
    is_paused: false,
    is_removed: false,
    notify_care: true,
    last_action: 'idle',
    last_action_by: null,
    last_action_by_name: '',
    last_action_at: nowIso,
    stats_updated_at: nowIso,
    updated_at: nowIso,
  };
}

function clampStat(n, fallback = 80) {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(100, Math.round(v)));
}

export function computeEffectivePetStats(pet, nowMs = Date.now()) {
  const base = pet || DEFAULT_PET_STATE();
  const h0 = clampStat(base.hunger, 82);
  const c0 = clampStat(base.cleanliness, 86);
  const e0 = clampStat(base.energy, 88);
  if (base.is_paused || base.is_removed) {
    return { hunger: h0, cleanliness: c0, energy: e0 };
  }
  const updatedMs = Date.parse(base.stats_updated_at || base.updated_at || '') || nowMs;
  const elapsedHrs = Math.max(0, Math.min(72, (nowMs - updatedMs) / 3600000));
  const hungerDecay = base.is_sleeping ? 1.8 : 3.5;
  const cleanDecay = 2.5;
  const energyDelta = base.is_sleeping ? 18 : -3.0;
  return {
    hunger: clampStat(h0 - elapsedHrs * hungerDecay, h0),
    cleanliness: clampStat(c0 - elapsedHrs * cleanDecay, c0),
    energy: clampStat(e0 + elapsedHrs * energyDelta, e0),
  };
}

export function computePetStage(streakCount = 0, careXp = 0) {
  const s = Number(streakCount || 0);
  const xp = Number(careXp || 0);
  if (s >= 30 || xp >= 300) return 3;
  if (s >= 14 || xp >= 120) return 2;
  return 1;
}

function loadPetCacheMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(PET_CACHE_LS_KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

export function getCachedPetState(conversationId) {
  if (!conversationId) return DEFAULT_PET_STATE('');
  const map = loadPetCacheMap();
  const hit = map[conversationId];
  return hit ? { ...DEFAULT_PET_STATE(conversationId), ...hit, conversation_id: conversationId } : DEFAULT_PET_STATE(conversationId);
}

export function saveCachedPetState(conversationId, pet) {
  if (!conversationId || !pet) return;
  try {
    const map = loadPetCacheMap();
    map[conversationId] = { ...DEFAULT_PET_STATE(conversationId), ...pet, conversation_id: conversationId };
    localStorage.setItem(PET_CACHE_LS_KEY, JSON.stringify(map));
  } catch {}
}

export async function fetchConversationPet(conversationId) {
  const fallback = getCachedPetState(conversationId);
  if (!conversationId || !supabase) return fallback;
  try {
    const { data, error } = await supabase
      .from('conversation_streak_pets')
      .select('*')
      .eq('conversation_id', conversationId)
      .maybeSingle();
    if (error || !data) return fallback;
    const merged = { ...DEFAULT_PET_STATE(conversationId), ...data };
    saveCachedPetState(conversationId, merged);
    return merged;
  } catch {
    return fallback;
  }
}

export async function saveConversationPet(conversationId, patch = {}) {
  if (!conversationId) return DEFAULT_PET_STATE('');
  const cur = getCachedPetState(conversationId);
  const eff = computeEffectivePetStats(cur);
  const nowIso = new Date().toISOString();
  const next = {
    ...cur,
    hunger: eff.hunger,
    cleanliness: eff.cleanliness,
    energy: eff.energy,
    ...patch,
    conversation_id: conversationId,
    stats_updated_at: nowIso,
    updated_at: nowIso,
  };
  next.hunger = clampStat(next.hunger, eff.hunger);
  next.cleanliness = clampStat(next.cleanliness, eff.cleanliness);
  next.energy = clampStat(next.energy, eff.energy);
  next.care_xp = Math.max(0, Math.round(Number(next.care_xp || 0)));
  saveCachedPetState(conversationId, next);

  if (!supabase) return next;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return next;
    const { data, error } = await supabase
      .from('conversation_streak_pets')
      .upsert(next, { onConflict: 'conversation_id' })
      .select()
      .single();
    if (!error && data) {
      const synced = { ...next, ...data };
      saveCachedPetState(conversationId, synced);
      return synced;
    }
  } catch {}
  return next;
}
