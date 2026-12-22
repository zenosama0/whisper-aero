import { config, configured, supabase } from './config.js?v=76';
import * as api from './api.js?v=76';
import {
  loadChatHistoryIdb,
  loadInboxIdb,
  migrateLegacyLocalStorageToIdb,
  saveChatHistoryIdb,
  saveInboxIdb,
} from './idb.js?v=76';
import { initMediaSync, stopMediaSync } from './media-sync.js?v=76';
import {
  enqueueOutboxItem,
  flushOutbox,
  isRetryableNetworkError,
} from './outbox.js?v=76';
import {
  canEncryptForPeer,
  getE2eeStatus,
  initE2eeForUser,
  lockE2eeInMemory,
  prefetchPeerPublicKeys,
} from './e2ee.js?v=76';
import { compressMediaFile } from './compression.js?v=76';
import { STICKER_TAG, WHISPER_STICKERS } from './stickers.js?v=76';
import { createVoiceWaveformSampler, formatVoiceMetaCaption } from './voice.js?v=76';
import { replaceEmojiShortcodes, searchEmojis } from './emoji.js?v=76';
import {
  isHeicFile,
  isImageFile,
  isVideoFile,
  normalizeUploadFile,
} from './media.js?v=76';
import {
  clearNativeSession,
  consumeNativePendingCameraPhoto,
  getNativeAppVersion,
  getNativeStoredSession,
  isBubbleWindow,
  isNativeAndroid,
  isNativeApp,
  isNativeWindows,
  openNativeChatBubble,
  pushNativeChatShortcuts,
  sendNativeNotification,
  setNativeActiveChat,
  startNativeAppUpdate,
  startNativeGoogleSignIn,
  syncNativeSession,
  syncNativeTheme,
  showNativeNotifyAckToast,
  triggerNativeCallAlarm,
  triggerNativeNotifyNowAlert,
  triggerNativeStreakReminderTest,
} from './native.js?v=76';
import { getRealtimeStatus, joinConversationTyping, sendTypingSignal, startRealtime, stopRealtime } from './realtime.js?v=76';
import {
  DISAPPEAR_OPTIONS,
  formatDisappearLabel,
  getChatDisappearSeconds,
  getDueScheduledMessages,
  getScheduledMessages,
  hasAppLockPin,
  openExportChatModal,
  openImportChatModal,
  openScheduleMessageModal,
  openStarredMessagesModal,
  removeScheduledMessage,
  setLocalDisappearSeconds,
  showAppLockOverlay,
} from './features.js?v=76';
import {
  acceptLiveCall,
  declineIncomingCall,
  initWebRtcSignaling,
  isInLiveCall,
  setCallEventRecorder,
  signalCallReady,
  signalCallRinging,
  startLiveCall,
} from './webrtc.js?v=76';
import {
  applyServerThemesSnapshot,
  applyStreakRestore,
  getActiveChat,
  getChat,
  getCustomThemeById,
  getDisplayName,
  getEffectiveChatTheme,
  hydrateThemesFromIdb,
  isEventTriggersVisible,
  isFlagEnabled,
  isThemeDark,
  resetState,
  setChatDraft,
  setServerThemeSyncHandler,
  state,
  syncAppPrefsToServer,
  upsertMessage,
} from './state.js?v=76';
import {
  clearComposeContext,
  clearPendingAttachment,
  closeChatItemMenu,
  closeChatSearch,
  closeMessageMenu,
  initChatUI,
  isMessagesNearBottom,
  openChatSearch,
  renderAttachmentPreview,
  renderChats,
  renderMessages,
  renderSharedMedia,
  runChatSearch,
  selectChat,
  stepChatSearch,
  syncChatMessages,
  syncComposerActionState,
  updatePeerHeader,
  updateScrollBottomBtn,
  updateTypingBanner,
} from './ui/chat.js?v=76';
import {
  HOME_TABS,
  closeAvatarLightbox,
  closeWorkspacePanel,
  getActiveHomeTab,
  getActiveWorkspacePanel,
  openAvatarLightbox,
  openChatThemeModal,
  openE2eeUnlockModal,
  openNicknameModal,
  openPeoplePage,
  openProfileModal,
  openRequestsPage,
  openSettingsPage,
  openStreakMenuModal,
  preloadHomePanels,
  refreshRequestsPageIfOpen,
  setHomeTab,
} from './ui/modals.js?v=76';
import {
  $,
  $$,
  cacheAvatarThumbnail,
  closeModal,
  consumePopLayer,
  esc,
  estimateImageLuminance,
  formatTime,
  getCachedAvatarThumb,
  haptic,
  initials,
  openModal,
  pickReadableTextColor,
  playNotificationChime,
  popUiLayer,
  pushUiLayer,
  safeImageUrl,
  sanitizeFieldText,
  showToast,
  startCallRingtone,
  stopCallRingtone,
} from './utils.js?v=76';

let authMode = 'login';
let resetTab = 'code';
let mfaUseBackup = false;
let pendingMfaFactorId = null;
let pendingChatId = new URLSearchParams(window.location.search).get('chat') || '';
let closingModalFromPop = false;
let isRecoveryFlow = window.location.hash.includes('type=recovery') || window.location.search.includes('type=recovery');
let activeUserId = null;
let enteringUserId = null;
let refreshPromise = null;
let resumePromise = null;
let lastResumeSyncAt = 0;
let pendingSharedText = '';
let pendingSharedFiles = null;
let pendingNativeCameraPhoto = null;
let lastInboxSyncMs = 0;
let lastWebReminderDay = '';
let availableAppUpdate = null;
let dismissedUpdateVersion = '';
let isExplicitSignOut = false;
let recoveringSessionPromise = null;
let lastFailedRefreshToken = '';
const typingTimers = new Map();

function withTimeout(promise, ms, fallback = null) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

function isInvalidAuthError(error) {
  if (!error || navigator.onLine === false) return false;
  const status = Number(error.status || error.code || 0);
  const name = String(error.name || '');
  const msg = String(error.message || '');
  if (name === 'AuthRetryableFetchError' || status === 0 || status >= 500) return false;
  if (/failed to fetch|networkerror|load failed|timeout|timed out|offline/i.test(msg)) return false;
  if (status === 400 || status === 401 || status === 403) return true;
  return /invalid.*(refresh|token|jwt|grant|claim)|refresh_token_not_found|session_not_found|user_not_found|bad_jwt|not authenticated/i.test(msg);
}

let offlineProbeInflight = null;

function markNetworkOnline() {
  $('#offline-banner')?.classList.add('hidden');
}

function updateOfflineBanner() {
  const banner = $('#offline-banner');
  if (!banner) return;
  if (navigator.onLine !== false || getRealtimeStatus().dbConnected) {
    banner.classList.add('hidden');
    return;
  }
  if (offlineProbeInflight) return;
  offlineProbeInflight = (async () => {
    try {
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const t = ctrl ? setTimeout(() => ctrl.abort(), 3500) : 0;
      const res = await fetch(`./version.json?t=${Date.now()}`, {
        method: 'HEAD',
        cache: 'no-store',
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
      if (t) clearTimeout(t);
      if (res.ok) {
        banner.classList.add('hidden');
        return;
      }
    } catch {}
    if (navigator.onLine === false && !getRealtimeStatus().dbConnected) {
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  })().finally(() => {
    offlineProbeInflight = null;
  });
}

function readWebStoredSessionMeta() {
  try {
    const ref = new URL(config.supabaseUrl).hostname.split('.')[0];
    if (!ref) return null;
    const raw = localStorage.getItem(`sb-${ref}-auth-token`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const sess = parsed?.currentSession || parsed?.session || parsed;
    if (!sess?.access_token || !sess?.refresh_token) return null;
    return {
      userId: String(sess.user?.id || ''),
      accessToken: sess.access_token,
      refreshToken: sess.refresh_token,
      expiresAt: Number(sess.expires_at || 0),
      userMeta: sess.user?.user_metadata || {},
      email: sess.user?.email || '',
    };
  } catch {
    return null;
  }
}

const INBOX_CACHE_PREFIX = 'whisper-inbox-cache:';
let inboxCacheTimer = 0;

function sanitizeCachedMsg(m) {
  if (!m) return null;
  const copy = {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    from: m.from,
    text: m.text,
    createdAt: m.createdAt,
    time: m.time,
    editedAt: m.editedAt || null,
    deletedAt: m.deletedAt || null,
    replyToId: m.replyToId || null,
    replyPreview: m.replyPreview || null,
    reactions: Array.isArray(m.reactions) ? m.reactions : [],
    file: m.file
      ? {
          id: m.file.id,
          name: m.file.name,
          size: m.file.size,
          type: m.file.type,
          isViewOnce: Boolean(m.file.isViewOnce),
          viewedAt: m.file.viewedAt || null,
        }
      : null,
  };
  return copy;
}

function saveInboxCache(userId) {
  if (!userId || !Array.isArray(state.chats)) return;
  try {
    const compact = state.chats.slice(0, 60).map((c) => ({
      id: c.id,
      isGroup: Boolean(c.isGroup),
      peerId: c.peerId,
      memberIds: Array.isArray(c.memberIds) ? c.memberIds : undefined,
      members: Array.isArray(c.members) ? c.members : undefined,
      name: c.name,
      username: c.username,
      about: c.about || '',
      avatar: c.avatar || '',
      avatarThumb: c.avatarThumb || (c.peerId ? getCachedAvatarThumb(`peer:${c.peerId}`) : '') || '',
      avatarPath: c.avatarPath || '',
      lastSeen: c.lastSeen || null,
      unread: Number(c.unread) || 0,
      muted: Boolean(c.muted),
      favorite: Boolean(c.favorite),
      lastReadAt: c.lastReadAt || null,
      totalMessages: Number(c.totalMessages) || 0,
      restoresUsedThisMonth: typeof c.restoresUsedThisMonth === 'number' ? c.restoresUsedThisMonth : undefined,
      streak: c.streak || null,
      streakDayMask: c.streakDayMask || null,
      latestMessage: sanitizeCachedMsg(c.latestMessage),
      loaded: false,
      messages: [],
    }));
    void saveInboxIdb(userId, compact);
    for (const c of state.chats) {
      if (c?.id && c.loaded && Array.isArray(c.messages) && c.messages.length) {
        void saveChatHistoryIdb(userId, c.id, c.messages);
      }
    }
    localStorage.setItem(`${INBOX_CACHE_PREFIX}${userId}`, JSON.stringify(compact.slice(0, 25)));
  } catch {
    // Ignore storage quota errors
  }
}

function scheduleSaveInboxCache(userId) {
  if (!userId) return;
  if (inboxCacheTimer) clearTimeout(inboxCacheTimer);
  inboxCacheTimer = setTimeout(() => {
    inboxCacheTimer = 0;
    saveInboxCache(userId);
  }, 400);
}

function saveProfileAndInboxSnapshot(userId) {
  if (!userId) return;
  try {
    if (state.user?.id === userId && state.user?.username) {
      localStorage.setItem(
        `whisper-profile-cache:${userId}`,
        JSON.stringify({
          id: userId,
          display_name: state.user.name || state.user.username,
          username: state.user.username,
          about: state.user.about || '',
          avatarPath: state.user.avatarPath || '',
          avatarThumb: state.user.avatarThumb || getCachedAvatarThumb(`me:${userId}`) || '',
          updatedAt: Date.now(),
        }),
      );
    }
  } catch {}
  saveInboxCache(userId);
}

async function warmAvatarThumbnails(userId) {
  if (!userId || navigator.onLine === false) return;
  try {
    if (state.user?.avatar) {
      const thumb = await cacheAvatarThumbnail(`me:${userId}`, state.user.avatar, state.user.avatarPath || '');
      if (thumb) state.user.avatarThumb = thumb;
    }
    const targets = (state.chats || [])
      .filter((c) => c.peerId && c.avatar && !c.isGroup && !c.isImported)
      .slice(0, 20);
    await Promise.all(
      targets.map(async (c) => {
        const thumb = await cacheAvatarThumbnail(`peer:${c.peerId}`, c.avatar, c.avatarPath || '');
        if (thumb) c.avatarThumb = thumb;
      }),
    );
    saveProfileAndInboxSnapshot(userId);
  } catch {
    // Ignore background thumbnail caching errors
  }
}

function loadInboxCache(userId) {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(`${INBOX_CACHE_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((c) => ({
      ...c,
      avatarThumb: c.avatarThumb || (c.peerId ? getCachedAvatarThumb(`peer:${c.peerId}`) : '') || '',
      messages: Array.isArray(c.messages) ? c.messages : [],
      loaded: Boolean(c.loaded && Array.isArray(c.messages) && c.messages.length),
      sharedMedia: [],
    }));
  } catch {
    return [];
  }
}

function clearInboxCache(userId) {
  if (!userId) return;
  try {
    localStorage.removeItem(`${INBOX_CACHE_PREFIX}${userId}`);
  } catch {}
}

async function syncNewerNativeSessionToWeb({ force = false } = {}) {
  if (!isNativeApp()) return null;
  if (recoveringSessionPromise) return recoveringSessionPromise;
  recoveringSessionPromise = (async () => {
    try {
      const stored = getNativeStoredSession();
      if (!stored?.accessToken || !stored?.refreshToken) return null;
      if (stored.refreshToken === lastFailedRefreshToken) return null;
      const webMeta = readWebStoredSessionMeta();
      const webExp = Number(webMeta?.expiresAt || 0);
      const nativeExp = Number(stored.expiresAt || 0);
      const needsTokens = force || !webMeta || nativeExp > webExp + 10;
      if (webMeta && webMeta.refreshToken === stored.refreshToken && nativeExp <= webExp + 10 && !force) {
        return null;
      }
      if (needsTokens) {
        const restored = await withTimeout(
          api.setSessionTokens(stored.accessToken, stored.refreshToken).catch(() => null),
          6000,
          null,
        );
        const sess = restored?.data?.session || null;
        if (sess?.user) return sess;
        lastFailedRefreshToken = stored.refreshToken;
      }
      return null;
    } catch {
      return null;
    } finally {
      recoveringSessionPromise = null;
    }
  })();
  return recoveringSessionPromise;
}

function compareVersions(a, b) {
  const pa = String(a || '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

function showUpdateBanner(version, { isQuickWebUpdate = false, notes = '' } = {}) {
  const banner = $('#update-banner');
  const eyebrowEl = $('#update-banner-eyebrow');
  const titleEl = $('#update-banner-title');
  const textEl = $('#update-banner-text');
  const progEl = $('#update-banner-progress');
  const barEl = $('#update-banner-bar');
  const btn = $('#update-banner-btn');
  if (!banner || !textEl || !btn) return;
  if (eyebrowEl) eyebrowEl.textContent = isQuickWebUpdate ? 'Quick update' : 'App update';
  if (titleEl) titleEl.textContent = isQuickWebUpdate ? 'Refresh Whisper' : 'Update Whisper';
  textEl.textContent = isQuickWebUpdate
    ? `Version ${version} is ready to load. Reload to apply the latest fixes.`
    : (notes ? `v${version}: ${notes}` : `Version ${version} is ready to install. Your chats and settings stay intact.`);
  if (progEl) progEl.classList.add('hidden');
  if (barEl) barEl.style.width = '0%';
  btn.disabled = false;
  btn.textContent = isQuickWebUpdate ? 'Reload now' : 'Install update';
  banner.classList.remove('hidden');
}

async function checkAppUpdate({ manual = false } = {}) {
  if (isBubbleWindow()) return;
  if (navigator.onLine === false) {
    if (manual) showToast('You are offline');
    return;
  }
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) {
      if (manual) showToast('Could not check for updates right now');
      return;
    }
    const data = await res.json();
    const latest = String(data?.version || '').trim();
    const webVersion = window.WHISPER_VERSION || '';
    const nativeInstalled = getNativeAppVersion() || '';
    const minNative = String(data?.minNativeVersion || '').trim();
    const apkTarget = String(data?.apkVersion || minNative || '').trim();
    const targetNative = apkTarget || (data?.requiresApk ? latest : '');
    const nativeBehind = Boolean(
      isNativeApp()
      && nativeInstalled
      && targetNative
      && compareVersions(targetNative, nativeInstalled) > 0,
    );
    const needsNativeInstaller = nativeBehind && (
      Boolean(data?.requiresApk)
      || Boolean(apkTarget && compareVersions(apkTarget, nativeInstalled) > 0)
    );
    const needsWebUpdate = Boolean(latest && webVersion && compareVersions(latest, webVersion) > 0);
    if (!latest) return;

    if (needsNativeInstaller || needsWebUpdate) {
      const displayVersion = needsNativeInstaller ? (apkTarget || latest) : latest;
      const notes = String(data?.notes || '').trim();
      availableAppUpdate = { version: latest, minNativeVersion: apkTarget || minNative, needsNativeInstaller, notes };
      if (manual || dismissedUpdateVersion !== displayVersion) {
        showUpdateBanner(displayVersion, { isQuickWebUpdate: !needsNativeInstaller, notes });
      }
      if (manual) {
        showToast(needsNativeInstaller ? `App update v${displayVersion} is ready` : `In-place update v${latest} is ready`);
      }
    } else {
      availableAppUpdate = null;
      $('#update-banner')?.classList.add('hidden');
      if (manual) {
        showToast(`You're on the latest version (v${webVersion || nativeInstalled})`);
      }
    }
  } catch {
    if (manual) showToast('Could not check for updates right now');
  }
}

const bootSplash = $('#boot-splash');
const authGate = $('#auth-gate');
const appShell = $('.app-shell');
const authMessage = $('#auth-message');

function applyFeatureFlagClasses() {
  document.body.classList.toggle('flag-compact', isFlagEnabled('compactDensity'));
}

function handleFeatureFlagChange(flagId, enabled) {
  applyFeatureFlagClasses();
  renderChats();
  renderScheduledBar();
  if (state.activeChatId) {
    updatePeerHeader();
    renderMessages({ preserveScroll: true });
  }
  if (flagId === 'privacyTypingIndicators' && !enabled && state.activeChatId && state.user?.id) {
    sendTypingSignal(state.activeChatId, state.user.id, false);
  }
}

function renderScheduledBar() {
  const bar = $('#scheduled-bar');
  const c = getActiveChat();
  if (!bar || !c || !isFlagEnabled('scheduledMessages') || c.isImported) {
    bar?.classList.add('hidden');
    if (bar) bar.innerHTML = '';
    return;
  }
  const items = getScheduledMessages(c.id);
  if (!items.length) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  bar.classList.remove('hidden');
  bar.innerHTML = `
    <span class="scheduled-bar-label"><svg class="inline-meta-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5"/><path d="M5 3 2 6"/><path d="m22 6-3-3"/></svg> ${items.length} scheduled ${items.length === 1 ? 'message' : 'messages'} · Next at ${esc(formatTime(items[0].sendAt))}</span>
    <button type="button" class="secondary-btn" id="scheduled-manage-btn">View</button>
  `;
  $('#scheduled-manage-btn', bar).onclick = () => {
    const list = getScheduledMessages(c.id);
    openModal(`
      <h2>Scheduled messages</h2>
      <p>Queued for ${esc(getDisplayName(c))}.</p>
      <div style="display:flex;flex-direction:column;gap:8px;max-height:300px;overflow:auto;margin:10px 0">
        ${list.map((it) => `
          <div style="padding:10px;border:1px solid var(--line);border-radius:10px;display:flex;justify-content:space-between;align-items:center;gap:10px">
            <div style="min-width:0">
              <div style="font-size:11px;color:var(--muted)">${esc(new Date(it.sendAt).toLocaleString())}</div>
              <div style="font-size:13px;word-break:break-word">${esc(it.text)}</div>
            </div>
            <button type="button" class="secondary-btn" data-cancel-sched="${esc(it.id)}">Cancel</button>
          </div>
        `).join('')}
      </div>
      <div class="modal-actions"><button type="button" class="primary-btn" id="sched-list-done">Done</button></div>
    `);
    $('#sched-list-done').onclick = () => closeModal();
    document.querySelectorAll('[data-cancel-sched]').forEach((b) => {
      b.onclick = () => {
        removeScheduledMessage(b.dataset.cancelSched);
        closeModal();
        renderScheduledBar();
        showToast('Scheduled message cancelled');
      };
    });
  };
}

let scheduledRunnerBusy = false;
async function flushDueScheduledMessages() {
  if (scheduledRunnerBusy || !state.user?.id || navigator.onLine === false) return;
  const due = getDueScheduledMessages();
  if (!due.length) return;
  scheduledRunnerBusy = true;
  try {
    for (const item of due) {
      const chat = getChat(item.conversationId);
      if (!chat || chat.isImported) {
        removeScheduledMessage(item.id);
        continue;
      }
      try {
        await api.sendMessage({
          conversationId: chat.id,
          body: item.text,
          peerId: chat.peerId,
          memberIds: chat.isGroup ? chat.memberIds : null,
        });
        removeScheduledMessage(item.id);
        if (state.activeChatId === chat.id) renderScheduledBar();
      } catch {
        // Retry next tick
      }
    }
  } finally {
    scheduledRunnerBusy = false;
  }
}

function openCreateGroupModal() {
  const friends = (state.chats || []).filter((c) => !c.isGroup && !c.isImported && c.peerId);
  if (!friends.length) {
    showToast('Add a friend first before creating a group');
    return;
  }
  openModal(`
    <h2>New encrypted group</h2>
    <p>Choose a group name and select members.</p>
    <label class="field-label" for="group-title-input">Group name</label>
    <input class="field" id="group-title-input" maxlength="48" placeholder="Weekend plans">
    <div style="max-height:240px;overflow:auto;margin-top:10px;display:flex;flex-direction:column;gap:4px">
      ${friends.map((f) => `
        <label class="settings-row" style="cursor:pointer">
          <span>${esc(getDisplayName(f))} <small>@${esc(f.username)}</small></span>
          <input type="checkbox" data-group-member="${esc(f.peerId)}">
        </label>
      `).join('')}
    </div>
    <div class="modal-actions">
      <button type="button" class="secondary-btn" id="group-cancel-btn">Cancel</button>
      <button type="button" class="primary-btn" id="group-create-btn">Create group</button>
    </div>
  `);
  $('#group-cancel-btn').onclick = () => closeModal();
  $('#group-create-btn').onclick = async () => {
    const title = ($('#group-title-input').value || '').trim();
    const selected = [...document.querySelectorAll('[data-group-member]:checked')].map((el) => el.dataset.groupMember);
    if (!title) {
      showToast('Enter a group name');
      return;
    }
    if (!selected.length) {
      showToast('Select at least one member');
      return;
    }
    $('#group-create-btn').disabled = true;
    try {
      const convId = await api.createGroupConversation(title, selected);
      closeModal();
      await refreshInbox({ preserveActive: false });
      if (convId && getChat(convId)) {
        await selectChat(convId, { forceSync: true });
      }
      showToast('Group created');
    } catch (err) {
      $('#group-create-btn').disabled = false;
      showToast(err.message || 'Could not create group');
    }
  };
}

function hideBootSplash() {
  bootSplash?.classList.add('hidden');
}

const MOON_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z"/></svg>';
const SUN_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';

function applyChatTheme(theme = getEffectiveChatTheme(state.activeChatId)) {
  const rootStyle = document.documentElement.style;
  const t = theme || {};
  const safeBg = safeImageUrl(t.bgImage);
  const safeMineText = t.mineBg ? pickReadableTextColor(t.mineBg, t.mineText || '', { light: '#f7faf9', dark: '#111917' }) : (t.mineText || '');
  const safeTheirsText = t.theirsBg ? pickReadableTextColor(t.theirsBg, t.theirsText || '', { light: '#f7faf9', dark: '#111917' }) : (t.theirsText || '');
  rootStyle.setProperty('--custom-mine-bg', t.mineBg || '');
  rootStyle.setProperty('--custom-mine-text', safeMineText);
  rootStyle.setProperty('--custom-theirs-bg', t.theirsBg || '');
  rootStyle.setProperty('--custom-theirs-text', safeTheirsText);
  rootStyle.setProperty('--custom-chat-canvas-bg', t.chatBg || '');
  rootStyle.setProperty('--custom-chat-bg', safeBg ? `url("${safeBg}")` : 'none');
  const dim = safeBg ? Math.max(0, Math.min(0.75, Number(t.bgDim) || 0)) : 0;
  rootStyle.setProperty('--custom-chat-dim-rgba', `rgba(14, 20, 19, ${dim})`);
  document.body.classList.toggle('has-custom-chat-bg', Boolean(safeBg));
  document.body.classList.toggle('has-custom-chat-canvas', Boolean(t.chatBg && !safeBg));
  document.body.classList.toggle('has-custom-mine-bubble', Boolean(t.mineBg));
  document.body.classList.toggle('has-custom-theirs-bubble', Boolean(t.theirsBg));

  const setCanvasAdaptive = (isDarkCanvas) => {
    rootStyle.setProperty('--adaptive-canvas-ink', isDarkCanvas ? '#f5f8f7' : '#131d1b');
    rootStyle.setProperty('--adaptive-canvas-pill-bg', isDarkCanvas ? 'rgba(14, 20, 19, 0.56)' : 'rgba(255, 255, 255, 0.76)');
  };
  if (safeBg) {
    void estimateImageLuminance(safeBg).then((imgLum) => {
      const effLum = imgLum * (1 - dim) + 0.01 * dim;
      setCanvasAdaptive(effLum < 0.42);
    });
  } else if (t.chatBg) {
    const ink = pickReadableTextColor(t.chatBg, '', { light: '#f5f8f7', dark: '#131d1b' });
    setCanvasAdaptive(ink === '#f5f8f7');
  } else {
    rootStyle.removeProperty('--adaptive-canvas-ink');
    rootStyle.removeProperty('--adaptive-canvas-pill-bg');
  }
}

function closeChatMoreMenu(fromPop = false) {
  const existing = document.querySelector('.chat-more-backdrop');
  if (!existing) return;
  existing.remove();
  if (!fromPop) popUiLayer();
}

function openChatMoreMenu(anchorEl) {
  const c = getActiveChat();
  if (!c) return;
  if (document.querySelector('.chat-more-backdrop')) {
    closeChatMoreMenu();
    return;
  }

  const wasInputFocused = document.activeElement === $('#message-input');
  const restoreKeyboardIfNeeded = () => {
    if (wasInputFocused && document.activeElement !== $('#message-input')) {
      $('#message-input')?.focus({ preventScroll: true });
    }
  };

  pushUiLayer('chat-menu');
  const backdrop = document.createElement('div');
  backdrop.className = 'chat-more-backdrop';
  backdrop.addEventListener('pointerdown', (e) => e.preventDefault());
  backdrop.addEventListener('mousedown', (e) => e.preventDefault());

  const showBubbleBtn = isNativeAndroid() && !isBubbleWindow();
  const menu = document.createElement('div');
  menu.className = 'chat-more-menu';
  menu.setAttribute('role', 'menu');
  menu.addEventListener('pointerdown', (e) => e.preventDefault());
  menu.addEventListener('mousedown', (e) => e.preventDefault());
  menu.innerHTML = `
    ${showBubbleBtn ? `
      <button type="button" data-chat-more="bubble" role="menuitem">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><circle cx="17" cy="7" r="3" fill="currentColor"/></svg>
        <span>Pop out bubble</span>
      </button>
    ` : ''}
    ${!c.isImported ? `
      <button type="button" data-chat-more="notify-now" role="menuitem">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M2 8c0-2.2.7-4.3 2-6"/><path d="M22 8a10 10 0 0 0-2-6"/></svg>
        <span>Notify now</span>
      </button>
    ` : ''}
    <button type="button" data-chat-more="mute" role="menuitem">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${c.muted ? '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>' : '<path d="M8.56 2.9A7 7 0 0 1 19 9v4m-2 4H2a3 3 0 0 0 2-2.8V9a7 7 0 0 1 .78-3.22"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/><line x1="2" x2="22" y1="2" y2="22"/>'}</svg>
      <span>${c.muted ? 'Unmute notifications' : 'Mute notifications'}</span>
    </button>
    <button type="button" data-chat-more="favorite" role="menuitem">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="${c.favorite ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
      <span>${c.favorite ? 'Remove favorite' : 'Add to favorites'}</span>
    </button>
    <button type="button" data-chat-more="search" role="menuitem">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
      <span>Search in chat</span>
    </button>
    <button type="button" data-chat-more="theme" role="menuitem">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>
      <span>Chat theme</span>
    </button>
    <button type="button" data-chat-more="nickname" role="menuitem">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
      <span>Set nickname</span>
    </button>
    <button type="button" data-chat-more="profile" role="menuitem">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
      <span>View profile</span>
    </button>
    ${!c.isImported ? '<button type="button" data-chat-more="streak" role="menuitem"><span>🔥 Streak &amp; restores</span></button>' : ''}
    ${isFlagEnabled('starredMessages') ? '<button type="button" data-chat-more="starred" role="menuitem"><span>★ Starred messages</span></button>' : ''}
    ${isFlagEnabled('disappearingMessages') && !c.isImported ? '<button type="button" data-chat-more="disappear" role="menuitem"><span>⏱ Disappearing messages</span></button>' : ''}
    ${isFlagEnabled('scheduledMessages') && !c.isImported ? '<button type="button" data-chat-more="schedule" role="menuitem"><span>⏰ Schedule message</span></button>' : ''}
    ${isFlagEnabled('chatExport') ? '<button type="button" data-chat-more="export" role="menuitem"><span>Export chat</span></button>' : ''}
    ${isFlagEnabled('chatImport') ? '<button type="button" data-chat-more="import" role="menuitem"><span>Import chat</span></button>' : ''}
  `;

  backdrop.append(menu);
  document.body.append(backdrop);

  const anchor = anchorEl?.getBoundingClientRect?.() || { right: window.innerWidth - 12, bottom: 56 };
  const rect = menu.getBoundingClientRect();
  const vv = window.visualViewport;
  const viewBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const top = Math.min(viewBottom - rect.height - 10, Math.max(8, Math.round(anchor.bottom + 6)));
  const left = Math.max(10, Math.min(window.innerWidth - rect.width - 10, Math.round(anchor.right - rect.width)));
  menu.style.top = `${top}px`;
  menu.style.left = `${left}px`;

  const onKey = (e) => {
    if (e.key === 'Escape') {
      closeChatMoreMenu();
      document.removeEventListener('keydown', onKey);
      restoreKeyboardIfNeeded();
    }
  };
  document.addEventListener('keydown', onKey);

  let dismissed = false;
  const dismiss = (e) => {
    if (e.target !== backdrop || dismissed) return;
    dismissed = true;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    closeChatMoreMenu();
    document.removeEventListener('keydown', onKey);
    restoreKeyboardIfNeeded();
  };
  backdrop.addEventListener('touchend', dismiss, { passive: false });
  backdrop.addEventListener('click', dismiss);

  menu.querySelectorAll('[data-chat-more]').forEach((btn) => {
    let ran = false;
    const handleAction = async (e) => {
      if (ran) return;
      ran = true;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      const action = btn.dataset.chatMore;
      haptic(10);
      closeChatMoreMenu();
      document.removeEventListener('keydown', onKey);

      if (action === 'bubble') {
        const ok = openNativeChatBubble(c);
        showToast(ok ? 'Opening floating chat bubble…' : 'Enable Bubbles for Whisper in Android settings');
        restoreKeyboardIfNeeded();
      } else if (action === 'notify-now') {
        openNotifyNowPicker(c);
      } else if (action === 'mute') {
        const nextMuted = !c.muted;
        c.muted = nextMuted;
        updatePeerHeader();
        renderChats();
        pushNativeSession();
        showToast(nextMuted ? `Muted ${getDisplayName(c)}` : `Unmuted ${getDisplayName(c)}`);
        restoreKeyboardIfNeeded();
        try {
          await api.setConversationMuted(c.id, state.user.id, nextMuted);
        } catch (error) {
          c.muted = !nextMuted;
          updatePeerHeader();
          renderChats();
          pushNativeSession();
          showToast(error.message || 'Could not update mute setting');
        }
      } else if (action === 'favorite') {
        const nextFav = !c.favorite;
        c.favorite = nextFav;
        updatePeerHeader();
        renderChats();
        showToast(nextFav ? `Added ${getDisplayName(c)} to favorites` : `Removed ${getDisplayName(c)} from favorites`);
        restoreKeyboardIfNeeded();
        try {
          await api.setConversationFavorite(c.id, state.user.id, nextFav);
        } catch (error) {
          c.favorite = !nextFav;
          updatePeerHeader();
          renderChats();
          showToast(error.message || 'Could not update favorite');
        }
      } else if (action === 'search') {
        openChatSearch();
        $('#chat-search-btn')?.classList.add('is-active');
        if (window.innerWidth <= 700) pushUiLayer('search');
      } else if (action === 'theme') {
        openChatThemeModal(c, () => applyChatTheme(), { onShareTheme: shareChatThemeInConversation });
      } else if (action === 'nickname') {
        openNicknameModal(c, () => {
          updatePeerHeader();
          renderChats();
          renderMessages({ preserveScroll: true });
          pushNativeSession();
        });
      } else if (action === 'profile') {
        openDetailsPanel();
      } else if (action === 'streak') {
        openStreakMenuModal(c, { onRestore: () => performStreakRestore(c) });
      } else if (action === 'starred') {
        openStarredMessagesModal((cid) => { if (cid) selectChat(cid); });
      } else if (action === 'disappear') {
        const curSec = getChatDisappearSeconds(c);
        openModal(`
          <h2>Disappearing messages</h2>
          <p>Hide messages older than the selected duration in ${esc(getDisplayName(c))}.</p>
          <div style="display:flex;flex-direction:column;gap:6px;margin:10px 0">
            ${DISAPPEAR_OPTIONS.map((opt) => `
              <button type="button" class="${curSec === opt.sec ? 'primary-btn' : 'secondary-btn'}" data-disappear-opt="${opt.sec}">${esc(opt.label)}</button>
            `).join('')}
          </div>
          <div class="modal-actions"><button type="button" class="secondary-btn" id="disappear-close-btn">Close</button></div>
        `);
        $('#disappear-close-btn').onclick = () => closeModal();
        document.querySelectorAll('[data-disappear-opt]').forEach((b) => {
          b.onclick = () => {
            const sec = Number(b.dataset.disappearOpt || 0);
            c.disappearSeconds = sec;
            setLocalDisappearSeconds(c.id, sec);
            api.setConversationDisappearSeconds(c.id, sec).catch(() => {});
            closeModal();
            updatePeerHeader();
            renderMessages({ preserveScroll: true });
            showToast(sec ? `Disappearing messages: ${formatDisappearLabel(sec)}` : 'Disappearing messages off');
          };
        });
      } else if (action === 'schedule') {
        openScheduleMessageModal(c, $('#message-input')?.value || '', () => {
          renderScheduledBar();
        });
      } else if (action === 'export') {
        openExportChatModal(c, state.user);
      } else if (action === 'import') {
        openImportChatModal({
          activeChat: c,
          onImported: ({ chat }) => {
            renderChats();
            if (chat?.id && chat.id !== c.id) selectChat(chat.id);
            else renderMessages({ preserveScroll: true });
          },
        });
      }
    };
    btn.addEventListener('touchend', handleAction, { passive: false });
    btn.addEventListener('click', handleAction);
  });
}

function openDetailsPanel() {
  const details = $('#details');
  if (!details || !details.classList.contains('hidden')) return;
  details.style.transform = '';
  details.style.transition = '';
  details.classList.remove('hidden');
  if (window.innerWidth <= 1050) {
    $('#details-backdrop')?.classList.remove('hidden');
    details.classList.add('sheet-enter');
    setTimeout(() => details.classList.remove('sheet-enter'), 240);
    pushUiLayer('details');
  }
}

function closeDetailsPanel(fromPop = false) {
  const details = $('#details');
  if (!details || details.classList.contains('hidden')) return;
  details.classList.add('hidden');
  details.classList.remove('sheet-enter');
  details.style.transform = '';
  details.style.transition = '';
  const bd = $('#details-backdrop');
  if (bd) {
    bd.classList.add('hidden');
    bd.style.opacity = '';
  }
  if (!fromPop && window.innerWidth <= 1050) popUiLayer();
}

const THEME_CLASS_LIST = [
  'theme-aero',
  'theme-minimal',
  'theme-dark',
  'theme-amoled',
  'theme-nord',
  'theme-rosepine',
  'theme-ios',
  'theme-discord',
  'theme-material',
  'theme-whatsapp',
  'theme-custom',
];

function setTheme(theme, { fromServer = false } = {}) {
  let target = String(theme || 'aero');
  let custom = null;
  if (target.startsWith('custom:')) {
    custom = getCustomThemeById(target);
    if (!custom) target = 'aero';
  }

  state.user.theme = target;
  localStorage.setItem('whisper-theme', target);
  if (!fromServer) {
    try { localStorage.setItem('whisper-theme-ts', String(Date.now())); } catch {}
    if (state.user?.id) syncAppPrefsToServer();
  }

  const dark = isThemeDark(target);
  document.body.classList.remove(...THEME_CLASS_LIST);
  document.body.classList.toggle('dark', dark);
  document.body.classList.toggle('minimal', target === 'minimal');
  document.body.classList.add(custom ? 'theme-custom' : `theme-${target}`);

  const rootStyle = document.documentElement.style;
  if (custom) {
    rootStyle.setProperty('--custom-app-bg', custom.appBg || '');
    rootStyle.setProperty('--custom-panel-bg', custom.panelBg || '');
    rootStyle.setProperty('--custom-accent', custom.accent || '');
    if (custom.panelBg) {
      const ink = pickReadableTextColor(custom.panelBg, '', { light: '#f4f7f6', dark: '#131d1b' });
      rootStyle.setProperty('--ink', ink);
      rootStyle.setProperty('--muted', ink === '#f4f7f6' ? '#9cb0aa' : '#5f716d');
    }
  } else {
    rootStyle.removeProperty('--custom-app-bg');
    rootStyle.removeProperty('--custom-panel-bg');
    rootStyle.removeProperty('--custom-accent');
    rootStyle.removeProperty('--ink');
    rootStyle.removeProperty('--muted');
  }

  applyChatTheme();
  syncNativeTheme(dark ? 'dark' : 'aero');
}

function authNotice(message, isError = false) {
  if (!authMessage) return;
  authMessage.textContent = message;
  authMessage.classList.toggle('hidden', !message);
  authMessage.classList.toggle('error', isError);
}

function showAuth(mode = 'login') {
  hideBootSplash();
  authMode = mode;
  document.body.classList.remove('authenticated');
  appShell.style.display = 'none';
  authGate.classList.remove('hidden');

  const titles = {
    login: 'Welcome back',
    signup: 'Create your account',
    reset: 'Reset your password',
    recovery: 'Set a new password',
    mfa: 'Two-factor check',
  };
  const descriptions = {
    login: 'Sign in to pick up where your conversations left off.',
    signup: 'A few details, then you can start chatting.',
    reset: resetTab === 'code'
      ? 'Reset instantly using one of your single-use backup codes (no email required).'
      : 'Enter your account email to request a reset link.',
    recovery: 'Choose a new password with at least 8 characters.',
    mfa: 'This account has optional 2FA enabled.',
  };
  const submits = {
    login: 'Sign in',
    signup: 'Create account',
    reset: resetTab === 'code' ? 'Reset password' : 'Send reset link',
    recovery: 'Update password',
    mfa: mfaUseBackup ? 'Unlock with backup code' : 'Verify code',
  };

  $('#auth-title').textContent = titles[mode] || titles.login;
  $('#auth-description').textContent = descriptions[mode] || descriptions.login;

  $('#auth-oauth-wrap')?.classList.toggle('hidden', mode !== 'login' && mode !== 'signup');
  $('#auth-reset-tabs')?.classList.toggle('hidden', mode !== 'reset');
  $('#auth-signup-fields').classList.toggle('hidden', mode !== 'signup');
  $('#auth-email-field')?.classList.toggle('hidden', !(mode === 'login' || mode === 'signup' || (mode === 'reset' && resetTab === 'email')));
  $('#auth-password-field')?.classList.toggle('hidden', !(mode === 'login' || mode === 'signup' || mode === 'recovery'));
  $('#auth-confirm-field')?.classList.toggle('hidden', mode !== 'recovery');
  $('#auth-reset-code-fields')?.classList.toggle('hidden', !(mode === 'reset' && resetTab === 'code'));
  $('#auth-mfa-fields')?.classList.toggle('hidden', mode !== 'mfa');
  $('#auth-forgot')?.classList.toggle('hidden', mode !== 'login');

  if (mode === 'reset') {
    $$('#auth-reset-tabs [data-reset-tab]').forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.resetTab === resetTab);
    });
  }

  if (mode === 'mfa') {
    $('#auth-mfa-label').textContent = mfaUseBackup ? 'Single-use backup code' : '6-digit authenticator code';
    $('#auth-mfa-backup-toggle').textContent = mfaUseBackup ? 'Use authenticator app' : 'Use backup code';
    $('#auth-mfa-code').placeholder = mfaUseBackup ? 'XXXX-XXXX' : '123456';
    $('#auth-mfa-code').inputMode = mfaUseBackup ? 'text' : 'numeric';
    $('#auth-mfa-help').textContent = mfaUseBackup
      ? 'Using a backup code will sign you in and disable 2FA until you re-enable it in Settings.'
      : 'Open your authenticator app (Google Authenticator, Authy, 1Password) and enter the current code.';
  }

  const pwLabel = $('label[for="auth-password"]');
  if (pwLabel) pwLabel.textContent = mode === 'recovery' ? 'New password' : 'Password';
  $('#auth-password').autocomplete = mode === 'signup' || mode === 'recovery' ? 'new-password' : 'current-password';
  $('#auth-submit').textContent = submits[mode] || submits.login;
  $('#auth-switch').innerHTML = mode === 'login'
    ? 'New to Whisper? <b>Create an account</b>'
    : mode === 'signup'
      ? 'Already have an account? <b>Sign in</b>'
      : mode === 'mfa'
        ? 'Wrong account? <b>Sign out</b>'
        : 'Remembered your password? <b>Back to Sign in</b>';
  authNotice('');
}

function updateUserBadge() {
  const button = $('#profile-open');
  const displayName = state.user.name || state.user.username;
  if (button) {
    button.querySelector('.profile-name').textContent = displayName;
  }
  const safeAvatar = safeImageUrl(state.user.avatar)
    || safeImageUrl(state.user.avatarThumb)
    || safeImageUrl(state.user.id ? getCachedAvatarThumb(`me:${state.user.id}`) : '');
  const avatars = [button?.querySelector('.avatar'), $('#discord-you-avatar')].filter(Boolean);
  avatars.forEach((avatar) => {
    if (safeAvatar) {
      avatar.style.backgroundImage = `url('${safeAvatar}')`;
      avatar.style.backgroundSize = 'cover';
      avatar.style.backgroundPosition = 'center';
      avatar.textContent = '';
    } else {
      avatar.style.backgroundImage = '';
      avatar.textContent = initials(displayName);
    }
  });
  const m3User = $('#m3-drawer-user');
  if (m3User) {
    m3User.textContent = state.user.username ? `@${state.user.username}` : (state.user.name || '');
  }
}

async function pushNativeSession(providedSession = null) {
  if (!isNativeApp() || !state.user?.id) return;
  try {
    const sess = providedSession || (await supabase?.auth?.getSession?.())?.data?.session;
    if (!sess?.access_token) return;
    syncNativeSession({
      supabaseUrl: config.supabaseUrl,
      anonKey: config.supabaseAnonKey,
      accessToken: sess.access_token,
      refreshToken: sess.refresh_token || '',
      expiresAt: sess.expires_at || 0,
      userId: state.user.id,
      chats: state.chats.map((c) => {
        const today = new Date();
        const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        return {
          id: c.id,
          peerId: c.peerId || '',
          name: getDisplayName(c),
          avatar: c.avatar || '',
          avatarThumb: c.avatarThumb || (c.peerId ? getCachedAvatarThumb(`peer:${c.peerId}`) : '') || '',
          avatarPath: c.avatarPath || '',
          muted: Boolean(c.muted),
          streakCount: Number(c.streak?.count || 0),
          streakLitDay: c.streak?.lit ? todayKey : '',
          totalMessages: Number(c.totalMessages || c.messages?.length || 0),
        };
      }),
    });
    pushNativeChatShortcuts(state.chats);
  } catch {
    // Ignore session sync failure
  }
}

const seenNotifyAckKeys = new Set();
const seenNotifyPingIds = new Set();

function formatNotifyAckText(name, mode, status, durationSec) {
  const cleanName = String(name || 'Contact').trim() || 'Contact';
  const dur = Math.max(5, Math.min(60, Number(durationSec || 5) || 5));
  if (status === 'dismissed') return `${cleanName} dismissed your alert`;
  if (status === 'ended') return `Alert on ${cleanName}'s phone ended`;
  if (mode === 'sound') return `${cleanName}'s phone is ringing (${dur}s)`;
  if (mode === 'vibrate') return `${cleanName}'s phone is vibrating (${dur}s)`;
  if (mode === 'silent') return `${cleanName} received alert (silent mode)`;
  return `${cleanName} is being notified now`;
}

function openNotifyNowPicker(chat) {
  if (!chat?.id) return;
  const peerName = getDisplayName(chat);
  let selectedSec = 5;

  openModal(`
    <div class="notify-now-sheet">
      <p class="notify-now-sub">Alert <strong>${esc(peerName)}</strong>'s phone with sound or vibration.</p>
      <div class="notify-now-durations" role="group" aria-label="Alert duration">
        ${[5, 10, 30, 60].map((sec) => `
          <button type="button" class="notify-dur-btn${sec === selectedSec ? ' active' : ''}" data-dur="${sec}" aria-pressed="${sec === selectedSec ? 'true' : 'false'}">${sec}s</button>
        `).join('')}
      </div>
      <div class="modal-actions">
        <button type="button" class="secondary-btn" id="notify-now-cancel">Cancel</button>
        <button type="button" class="primary-btn" id="notify-now-send">Send alert</button>
      </div>
    </div>
  `, { title: 'Notify now' });

  const durBtns = [...document.querySelectorAll('.notify-dur-btn')];
  durBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedSec = Number(btn.dataset.dur || 5);
      haptic(8);
      durBtns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    });
  });

  $('#notify-now-cancel')?.addEventListener('click', () => {
    closeModal();
  });

  $('#notify-now-send')?.addEventListener('click', async () => {
    const durationSec = selectedSec;
    closeModal();
    const pingId = crypto.randomUUID?.() || `ping-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    showToast(`Sending ${durationSec}s alert to ${peerName}…`);
    const senderMeta = {
      from: isNativeAndroid() ? 'android' : (isNativeWindows() ? 'windows' : 'web'),
      webVer: window.WHISPER_VERSION || null,
      apkVer: getNativeAppVersion() || null,
      ts: new Date().toISOString(),
    };
    try {
      const res = await api.triggerNotifyNow(chat.id, pingId, state.user?.name || state.user?.username || 'Whisper', durationSec, senderMeta);
      if (res?.error) {
        showToast(res.error);
      } else {
        showToast(`Alert sent to ${peerName} (${durationSec}s)`);
      }
    } catch (err) {
      showToast(err?.message || 'Could not send alert');
    }
  });
}

function handleNotifyNowAckRealtime(payload) {
  const pingId = String(payload?.pingId || '');
  const status = String(payload?.status || 'started');
  const dedupKey = pingId ? `${pingId}:${status}` : '';
  const name = String(payload?.receiverName || 'Contact').trim() || 'Contact';
  const mode = String(payload?.mode || '');
  const dur = Math.max(5, Math.min(60, Number(payload?.durationSec || 5) || 5));
  const msg = formatNotifyAckText(name, mode, status, dur);
  if (showNativeNotifyAckToast(pingId, status, msg)) return;
  if (dedupKey) {
    if (seenNotifyAckKeys.has(dedupKey)) return;
    seenNotifyAckKeys.add(dedupKey);
    if (seenNotifyAckKeys.size > 60) {
      const oldest = seenNotifyAckKeys.values().next().value;
      if (oldest) seenNotifyAckKeys.delete(oldest);
    }
  }
  showToast(msg);
}

function getRealtimeHandlers() {
  return {
    onMessageEvent: handleMessageRealtime,
    onReactionEvent: handleReactionRealtime,
    onAttachmentEvent: handleAttachmentRealtime,
    onMemberEvent: handleMemberRealtime,
    onRequestEvent: handleRequestRealtime,
    onCallInvite: handleCallInviteRealtime,
    onE2eeKeyEvent: handleE2eeKeyRealtime,
    onStreakRestoreEvent: () => refreshInbox({ preserveActive: true }).catch(() => {}),
    onNotifyNowAck: handleNotifyNowAckRealtime,
    onPresenceSync: (onlineIds) => {
      markNetworkOnline();
      state.onlineUsers = onlineIds;
      renderChats();
      updatePeerHeader();
    },
  };
}

async function resumeSync({ forceChatId = '' } = {}) {
  if (!state.user.id) {
    if (forceChatId) pendingChatId = forceChatId;
    if (isNativeApp() && !isExplicitSignOut) {
      const recovered = await syncNewerNativeSessionToWeb({ force: true });
      if (recovered?.user) {
        await enterCloud(recovered.user);
        if (forceChatId && getChat(forceChatId)) {
          await selectChat(forceChatId, { forceSync: true, allowInBubble: true });
        }
      }
    }
    return;
  }
  const now = Date.now();
  if (!forceChatId && !resumePromise && now - lastResumeSyncAt < 1500) return;
  if (resumePromise) {
    await resumePromise;
    if (forceChatId) {
      if (getChat(forceChatId)) await selectChat(forceChatId, { forceSync: true, allowInBubble: true });
      else pendingChatId = forceChatId;
    }
    return;
  }
  lastResumeSyncAt = now;
  resumePromise = (async () => {
    try {
      await syncNewerNativeSessionToWeb();
      if (isBubbleWindow()) {
        const curSess = (await supabase?.auth?.getSession?.())?.data?.session;
        const exp = Number(curSess?.expires_at || 0);
        if (!curSess?.access_token || (exp > 0 && exp - Math.floor(Date.now() / 1000) < 180)) {
          await syncNewerNativeSessionToWeb({ force: true });
          const afterNative = (await supabase?.auth?.getSession?.())?.data?.session;
          const afterExp = Number(afterNative?.expires_at || 0);
          if (!afterNative?.access_token || (afterExp > 0 && afterExp - Math.floor(Date.now() / 1000) < 120)) {
            const refreshed = await supabase?.auth?.refreshSession?.().catch(() => null);
            if (refreshed?.data?.session) pushNativeSession(refreshed.data.session);
          }
        }
      }
      await initE2eeForUser(state.user.id).catch(() => {});
      startRealtime(state.user.id, getRealtimeHandlers());
      initMediaSync(state.user.id, state.chats.map((c) => c.id));
      if (state.activeChatId) {
        joinConversationTyping(state.activeChatId, state.user.id, handleRemoteTyping);
      }
      await refreshInbox({ preserveActive: true });
      if (forceChatId) {
        closeWorkspacePanel(true);
        closeDetailsPanel(true);
        if (getChat(forceChatId)) await selectChat(forceChatId, { forceSync: true, allowInBubble: true });
        else pendingChatId = forceChatId;
      } else if (state.activeChatId) {
        await syncChatMessages(state.activeChatId);
      }
    } finally {
      resumePromise = null;
    }
  })();
  return resumePromise;
}

async function refreshInbox({ preserveActive = true } = {}) {
  if (!state.user.id) return;
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const t0 = performance.now();
      const existingById = new Map(state.chats.map((c) => [c.id, c]));
      const data = await api.loadInboxSummary(state.user.id);
      markNetworkOnline();
      lastInboxSyncMs = Math.round(performance.now() - t0);
      if (data.chats.length === 0 && existingById.size > 0) {
        const sess = (await supabase?.auth?.getSession?.())?.data?.session;
        if (!sess?.access_token || sess.user?.id !== state.user.id) return;
      }
      state.chats = data.chats.map((c) => {
        const prev = existingById.get(c.id);
        return prev?.loaded
          ? {
              ...c,
              messages: prev.messages,
              hasMore: prev.hasMore,
              loaded: true,
              sharedMedia: prev.sharedMedia,
              unread: c.id === state.activeChatId ? 0 : c.unread,
            }
          : c;
      });
      state.incomingRequests = data.incomingRequests;
      state.outgoingRequests = data.outgoingRequests;

      if (!preserveActive || !getChat(state.activeChatId)) {
        state.activeChatId = null;
      }

      renderChats();
      pushNativeSession();
      saveProfileAndInboxSnapshot(state.user.id);
      warmAvatarThumbnails(state.user.id);
      refreshRequestsPageIfOpen();
      if (state.activeChatId) {
        updatePeerHeader();
      } else {
        $('#thread').classList.add('hidden');
        $('#empty-state').classList.remove('hidden');
      }
    } catch (error) {
      showToast(error.message || 'Could not refresh conversations');
    }
  })().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

async function handleMessageRealtime(payload) {
  const row = payload.new;
  if (!row?.conversation_id) return;
  if (api.isNotifyControlBody(row.body)) {
    if (payload.eventType !== 'INSERT') return;
    const peerChat = getChat(row.conversation_id);
    if (isEventTriggersVisible() && peerChat) {
      try {
        const hydratedCtrl = await api.hydrateMessages([row], state.user.id);
        if (hydratedCtrl[0] && peerChat.loaded) {
          upsertMessage(peerChat.id, hydratedCtrl[0]);
          if (state.activeChatId === peerChat.id) renderMessages({ forceBottom: true });
        }
      } catch {}
    }
    if (row.sender_id === state.user.id) return;
    const peerLabel = peerChat ? getDisplayName(peerChat) : 'Contact';
    const ping = api.parseNotifyNowBody(row.body);
    if (ping) {
      if (seenNotifyPingIds.has(ping.pingId)) return;
      seenNotifyPingIds.add(ping.pingId);
      if (seenNotifyPingIds.size > 60) {
        const oldest = seenNotifyPingIds.values().next().value;
        if (oldest) seenNotifyPingIds.delete(oldest);
      }

      const steps = [];
      const pushStep = (step, status, detail) => steps.push({ step, status, detail: String(detail || '') });
      pushStep('parse_trigger', 'ok', `dur=${ping.durationSec}s pingId=${ping.pingId}`);

      let platform = 'web';
      let apkVer = null;
      try {
        platform = isNativeAndroid() ? 'android' : (isNativeWindows() ? 'windows' : 'web');
        apkVer = getNativeAppVersion() || null;
        pushStep('env_detect', 'ok', `platform=${platform} apk=${apkVer || 'none'} web=${window.WHISPER_VERSION || '?'} vis=${document.visibilityState}`);
      } catch (e) {
        pushStep('env_detect', 'err', e?.message || 'failed');
      }

      let nativeRes = { ok: false, method: 'none', error: 'skipped' };
      try {
        nativeRes = triggerNativeNotifyNowAlert({
          conversationId: row.conversation_id,
          senderName: peerLabel,
          pingId: ping.pingId,
          durationSec: ping.durationSec,
          icon: peerChat?.avatar || '',
        });
        pushStep('native_bridge', nativeRes.ok ? 'ok' : (platform === 'android' ? 'err' : 'skip'), `${nativeRes.method}${nativeRes.error ? `: ${nativeRes.error}` : ''}`);
      } catch (e) {
        pushStep('native_bridge', 'err', e?.message || 'exception');
      }

      const handledByFullNative = nativeRes.ok && nativeRes.method === 'triggerNotifyNowAlert';
      if (!handledByFullNative) {
        try {
          playNotificationChime(true, 'message');
          showToast(`${peerLabel} is alerting you (${ping.durationSec}s)`);
          pushStep('web_chime_toast', 'ok', 'chime+toast shown');
        } catch (e) {
          pushStep('web_chime_toast', 'err', e?.message || 'failed');
        }
        const diagObj = {
          rxVia: 'realtime_js',
          platform,
          webVer: window.WHISPER_VERSION || null,
          apkVer,
          visibility: document.visibilityState,
          steps,
        };
        const myName = state.user?.name || state.user?.username || 'Whisper';
        try {
          await api.sendNotifyControlMessage(
            row.conversation_id,
            api.buildNotifyAckBody('started', 'sound', ping.durationSec, ping.pingId, diagObj),
            { title: myName, tag: `whisper-nack-${ping.pingId}-started`, kind: 'call' },
          );
        } catch {}
        if (nativeRes.method === 'showIncomingCallAlarm_fallback' || platform !== 'android') {
          setTimeout(() => {
            void api.sendNotifyControlMessage(
              row.conversation_id,
              api.buildNotifyAckBody('ended', 'sound', ping.durationSec, ping.pingId, diagObj),
              { title: myName, tag: `whisper-nack-${ping.pingId}-ended`, kind: 'call' },
            );
          }, ping.durationSec * 1000);
        }
      }
      return;
    }
    const ack = api.parseNotifyAckBody(row.body);
    if (ack) {
      handleNotifyNowAckRealtime({
        pingId: ack.pingId,
        status: ack.status,
        mode: ack.mode,
        durationSec: ack.durationSec,
        receiverName: peerLabel,
      });
      return;
    }
    return;
  }
  const chat = getChat(row.conversation_id);
  if (!chat) {
    await refreshInbox();
    return;
  }

  const hydratedList = await api.hydrateMessages([row], state.user.id);
  const msg = hydratedList[0];
  if (!msg) return;

  if (payload.eventType === 'INSERT') {
    const isDuplicate = chat.messages.some((m) => m.id === msg.id);
    if (!isDuplicate && msg.from === 'me') {
      const tempIdx = chat.messages.findIndex(
        (m) => m.pending && m.text === msg.text,
      );
      if (tempIdx >= 0) chat.messages.splice(tempIdx, 1);
    }

    if (chat.loaded) upsertMessage(chat.id, msg);
    chat.latestMessage = msg;
    if (!isDuplicate) chat.totalMessages = (Number(chat.totalMessages) || 0) + 1;
    const prevLit = Boolean(chat.streak?.lit);
    api.recordStreakActivity(chat, msg.senderId, msg.createdAt, state.user.id);
    if (!prevLit && chat.streak?.lit) pushNativeSession();
    if (state.activeChatId === chat.id) updatePeerHeader();

    if (msg.file && !msg.file.isViewOnce && (msg.file.type?.startsWith('image/') || msg.file.type?.startsWith('video/'))) {
      chat.sharedMedia = [msg.file, ...(chat.sharedMedia || []).filter((x) => x.id !== msg.file.id)];
    }

    if (msg.from === 'them') {
      const box = $('#messages');
      const nearBottom = state.activeChatId === chat.id && isMessagesNearBottom(box);
      if (state.activeChatId === chat.id && document.visibilityState === 'visible' && nearBottom) {
        chat.unread = 0;
        chat.scrolledUnread = 0;
        if (isFlagEnabled('privacyReadReceipts')) {
          api.markConversationRead(chat.id, state.user.id).then((ts) => {
            if (ts) chat.lastReadAt = ts;
          });
        }
      } else if (state.activeChatId === chat.id && document.visibilityState === 'visible') {
        chat.scrolledUnread = (chat.scrolledUnread || 0) + 1;
        chat.unread = 0;
        if (isFlagEnabled('privacyReadReceipts')) {
          api.markConversationRead(chat.id, state.user.id).then((ts) => {
            if (ts) chat.lastReadAt = ts;
          });
        }
      } else {
        chat.unread = (chat.unread || 0) + 1;
        if (!chat.muted) {
          playNotificationChime(state.soundEnabled, 'message');
          if (document.visibilityState === 'hidden') {
            const preview = msg.file ? `Sent ${msg.file.name}` : msg.text;
            const peerLabel = getDisplayName(chat);
            const handledNative = sendNativeNotification({
              conversationId: chat.id,
              title: peerLabel,
              body: preview,
              icon: chat.avatar || '',
              tag: `whisper-msg-${chat.id}`,
              messageId: msg.id,
            });
            if (!handledNative && 'Notification' in window && Notification.permission === 'granted') {
              new Notification(peerLabel, {
                body: preview,
                icon: chat.avatar || './icon-192.png',
                tag: `whisper-msg-${chat.id}`,
              });
            }
          }
        }
      }
    }

    renderChats();
    scheduleSaveInboxCache(state.user.id);
    if (state.activeChatId === chat.id) {
      const nearBottom = isMessagesNearBottom($('#messages'));
      renderMessages({
        forceBottom: msg.from === 'me',
        preserveScroll: msg.from !== 'me' && !nearBottom,
      });
      renderSharedMedia();
    }
  } else if (payload.eventType === 'UPDATE') {
    if (chat.loaded) upsertMessage(chat.id, msg);
    if (chat.latestMessage?.id === msg.id) {
      chat.latestMessage = {
        ...msg,
        text: msg.deletedAt ? 'Message deleted' : msg.text,
      };
    }
    renderChats();
    scheduleSaveInboxCache(state.user.id);
    if (state.activeChatId === chat.id) renderMessages({ preserveScroll: true });
  }
}

const e2eeKeyRefreshTimers = new Map();
function handleE2eeKeyRealtime(payload) {
  const uid = payload?.new?.user_id || payload?.old?.user_id;
  if (!uid || !state.user?.id) return;
  if (e2eeKeyRefreshTimers.has(uid)) clearTimeout(e2eeKeyRefreshTimers.get(uid));
  e2eeKeyRefreshTimers.set(
    uid,
    setTimeout(async () => {
      e2eeKeyRefreshTimers.delete(uid);
      await prefetchPeerPublicKeys([uid], { force: true }).catch(() => {});
      await refreshInbox({ preserveActive: true }).catch(() => {});
      const active = getActiveChat();
      if (active && (active.peerId === uid || uid === state.user.id)) {
        await syncChatMessages(active.id).catch(() => {});
      }
    }, 400),
  );
}

async function handleReactionRealtime(payload) {
  const row = payload.new || payload.old;
  if (!row?.message_id) return;
  const chat = state.chats.find((c) => c.messages.some((m) => m.id === row.message_id));
  if (!chat) return;
  const msg = chat.messages.find((m) => m.id === row.message_id);
  if (!msg) return;

  const { messages } = await api.loadMessages(chat.id, state.user.id, { limit: Math.max(50, chat.messages.length) });
  const updated = messages.find((m) => m.id === row.message_id);
  if (updated) {
    msg.reactions = updated.reactions;
    if (state.activeChatId === chat.id) renderMessages({ preserveScroll: true });
  }
}

function handleAttachmentRealtime(payload) {
  const row = payload.new;
  if (!row?.id) return;
  const chat = getChat(row.conversation_id);
  if (!chat) return;
  const msg = chat.messages.find((m) => m.file?.id === row.id);
  if (msg?.file) {
    msg.file.downloaded = Boolean(row.downloaded_at);
    if (state.activeChatId === chat.id) renderMessages({ preserveScroll: true });
  }
}

function handleMemberRealtime(payload) {
  const row = payload.new;
  if (!row?.conversation_id) return;
  const chat = getChat(row.conversation_id);
  if (!chat) return;
  if (row.user_id === chat.peerId && row.last_read_at) {
    chat.peerLastReadAt = row.last_read_at;
    if (state.activeChatId === chat.id) renderMessages({ preserveScroll: true });
  }
}

async function handleRequestRealtime(payload) {
  const own = state.user.id;
  if (
    payload.eventType === 'INSERT'
    && payload.new?.receiver_id === own
    && payload.new?.status === 'pending'
  ) {
    showToast('You have a new friend request');
    playNotificationChime(state.soundEnabled, 'message');
    if (document.visibilityState === 'hidden') {
      const handledNative = sendNativeNotification({
        title: 'New friend request',
        body: 'Someone would like to connect on Whisper.',
        tag: 'whisper-request',
        messageId: payload.new?.id ? `req-${payload.new.id}` : '',
      });
      if (!handledNative && 'Notification' in window && Notification.permission === 'granted') {
        new Notification('New friend request', {
          body: 'Someone would like to connect on Whisper.',
          icon: './icon-192.png',
          tag: 'whisper-request',
        });
      }
    }
  }
  await refreshInbox();
}

let incomingCallBannerEl = null;
let incomingCallTimer = 0;

function dismissIncomingCallBanner() {
  stopCallRingtone();
  clearTimeout(incomingCallTimer);
  incomingCallTimer = 0;
  incomingCallBannerEl?.remove();
  incomingCallBannerEl = null;
}

function showIncomingCallBanner(chat) {
  dismissIncomingCallBanner();
  const label = chat ? getDisplayName(chat) : 'A contact';
  const banner = document.createElement('div');
  banner.className = 'incoming-call-banner';
  banner.setAttribute('role', 'alertdialog');
  banner.innerHTML = `
    <div class="incoming-call-pulse" aria-hidden="true">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
    </div>
    <div class="incoming-call-copy">
      <strong>${esc(label)} is calling</strong>
      <small>Tap Open Chat or Dismiss</small>
    </div>
    <div class="incoming-call-actions">
      <button type="button" class="secondary-btn incoming-call-dismiss">Dismiss</button>
      ${chat ? '<button type="button" class="primary-btn incoming-call-open">Open</button>' : ''}
    </div>
  `;
  document.body.append(banner);
  incomingCallBannerEl = banner;

  banner.querySelector('.incoming-call-dismiss')?.addEventListener('click', dismissIncomingCallBanner);
  banner.querySelector('.incoming-call-open')?.addEventListener('click', async () => {
    const cid = chat?.id;
    dismissIncomingCallBanner();
    if (cid) await selectChat(cid, { allowInBubble: true });
  });

  startCallRingtone();
  incomingCallTimer = setTimeout(dismissIncomingCallBanner, 40000);
}

let activeIncomingCall = null;

function showIncomingCallPrompt(chat, { offer = null, video = false } = {}) {
  if (!chat?.id || isInLiveCall()) return;
  if (activeIncomingCall && activeIncomingCall.convId === chat.id) {
    if (offer) activeIncomingCall.offer = offer;
    activeIncomingCall.video = Boolean(video);
    return;
  }
  activeIncomingCall = { convId: chat.id, offer, video: Boolean(video) };
  void signalCallRinging(chat.id, state.user.id);
  startCallRingtone();

  const label = getDisplayName(chat);
  openModal(`
    <h2>Incoming ${video ? 'video' : 'voice'} call</h2>
    <p>${esc(label)} is calling…</p>
    <div class="modal-actions">
      <button type="button" class="secondary-btn" id="inv-call-decline">Decline</button>
      <button type="button" class="primary-btn" id="inv-call-answer">Answer</button>
    </div>
  `);

  const clearIncoming = () => {
    stopCallRingtone();
    activeIncomingCall = null;
    closeModal();
  };

  $('#inv-call-decline').onclick = () => {
    const cid = chat.id;
    clearIncoming();
    void declineIncomingCall(cid);
  };

  $('#inv-call-answer').onclick = async () => {
    const cur = activeIncomingCall;
    clearIncoming();
    if (cur?.offer) {
      await selectChat(chat.id);
      await acceptLiveCall({ chat, currentUserId: state.user.id, offer: cur.offer, video: cur.video });
      return;
    }
    window.__whisperAutoAnswerConvId = chat.id;
    await selectChat(chat.id);
    await signalCallReady(chat.id, state.user.id);
  };
}

function handleCallInviteRealtime(payload) {
  if (payload.new?.caller_id === state.user.id) return;
  if (isInLiveCall()) return;
  const convId = payload.new?.conversation_id || '';
  const chat = getChat(convId);
  const label = chat ? getDisplayName(chat) : 'A contact';
  if (document.visibilityState === 'hidden') {
    const handledNative = triggerNativeCallAlarm({
      conversationId: chat?.id || '',
      title: label,
      icon: chat?.avatar || '',
    });
    if (!handledNative && 'Notification' in window && Notification.permission === 'granted') {
      new Notification(`${label} is calling`, {
        body: 'Incoming Whisper call — tap to answer.',
        icon: chat?.avatar || './icon-192.png',
        tag: `whisper-call-${convId || 'ring'}`,
        requireInteraction: true,
      });
    }
  }
  if (!chat) {
    showIncomingCallBanner(chat);
    return;
  }
  showIncomingCallPrompt(chat, { offer: null, video: false });
}

function handleRemoteTyping(conversationId, _peerId, isTyping) {
  clearTimeout(typingTimers.get(conversationId));
  if (isTyping) {
    state.typingChats.add(conversationId);
    typingTimers.set(
      conversationId,
      setTimeout(() => {
        state.typingChats.delete(conversationId);
        if (state.activeChatId === conversationId) updateTypingBanner();
      }, 3200),
    );
  } else {
    state.typingChats.delete(conversationId);
  }
  if (state.activeChatId === conversationId) updateTypingBanner();
}

async function stageAttachmentFiles(fileList) {
  const c = getActiveChat();
  const files = [...(fileList || [])].filter(Boolean);
  if (!files.length || !c) return;
  if (!Array.isArray(state.pendingAttachments)) state.pendingAttachments = [];

  const hasHeic = files.some((f) => isHeicFile(f));
  if (hasHeic) showToast('Converting HEIC photo for preview…');

  let skippedSize = 0;
  let added = 0;
  for (const rawFile of files) {
    if (state.pendingAttachments.length >= 12) {
      showToast('You can queue up to 12 attachments at once');
      break;
    }
    const normalized = isHeicFile(rawFile) ? await normalizeUploadFile(rawFile) : rawFile;
    const file = state.featureFlags?.mediaCompression !== false
      ? await compressMediaFile(normalized)
      : normalized;
    if (file.size > 10 * 1024 * 1024) {
      skippedSize++;
      continue;
    }
    const previewUrl = (isImageFile(file) || isVideoFile(file))
      ? URL.createObjectURL(file)
      : '';
    state.pendingAttachments.push({
      id: crypto.randomUUID(),
      file,
      previewUrl,
      isViewOnce: false,
    });
    added++;
  }
  if (skippedSize) {
    showToast(skippedSize === 1 ? 'Skipped a file larger than 10 MB' : `Skipped ${skippedSize} files larger than 10 MB`);
  }
  if (added) {
    renderAttachmentPreview();
    syncComposerActionState();
    $('#message-input')?.focus({ preventScroll: true });
  }
}

async function performStreakRestore(chat) {
  if (!chat || chat.isImported || !chat.streak?.canRestore) return;
  const gapDays = [...(chat.streak.gapDays || [])];
  if (!gapDays.length) return;

  const prevMask = { ...(chat.streakDayMask || {}) };
  const prevUsed = chat.restoresUsedThisMonth;
  const prevStreak = chat.streak;

  // Optimistic update
  chat.streakDayMask = { ...prevMask };
  for (const d of gapDays) chat.streakDayMask[d] = (Number(chat.streakDayMask[d]) || 0) | 4;
  if (typeof prevUsed === 'number') chat.restoresUsedThisMonth = prevUsed + 1;
  else applyStreakRestore(chat.id, gapDays);
  chat.streak = api.computeStreakFromMaskMap(chat.streakDayMask, new Date(), {
    convId: chat.id,
    restoresUsed: typeof chat.restoresUsedThisMonth === 'number' ? chat.restoresUsedThisMonth : null,
  });
  updatePeerHeader();
  renderChats();

  try {
    const res = await api.restoreConversationStreak(chat.id, gapDays);
    chat.restoresUsedThisMonth = res.restoresUsed;
    chat.streak = api.computeStreakFromMaskMap(chat.streakDayMask, new Date(), {
      convId: chat.id,
      restoresUsed: res.restoresUsed,
    });
    updatePeerHeader();
    renderChats();
    pushNativeSession();
    scheduleSaveInboxCache(state.user.id);
    showToast(`${chat.streak.count}-day streak restored (${res.restoresLeft} left this month)`);
  } catch (error) {
    chat.streakDayMask = prevMask;
    chat.restoresUsedThisMonth = prevUsed;
    chat.streak = prevStreak;
    updatePeerHeader();
    renderChats();
    showToast(error.message || 'Could not restore streak');
    throw error;
  }
}

function updateDevInspector() {
  let bar = $('#dev-inspector-bar');
  const active = Boolean(state.devOptions?.enabled && state.devOptions?.showInspector);
  if (!active) {
    if (bar) bar.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'dev-inspector-bar';
    bar.className = 'dev-inspector-bar';
    document.body.append(bar);
  }
  const rt = getRealtimeStatus();
  const c = getActiveChat();
  const st = c?.streak;
  bar.textContent = `RT:${rt.dbConnected ? 'on' : 'off'} | Sync:${lastInboxSyncMs}ms | Chats:${state.chats.length} | Streak:${st ? `${st.count}d (${st.lit ? 'lit' : 'cold'}, ${st.restoresLeft}/3)` : 'none'}`;
}

function runColdStreakReminderCheck({ forceTest = false } = {}) {
  if (forceTest && triggerNativeStreakReminderTest()) return;
  const now = new Date();
  if (!forceTest && now.getHours() !== 23) return;
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (!forceTest && lastWebReminderDay === todayKey) return;

  const unlit = (state.chats || []).filter((c) => !c.isImported && !c.muted && Number(c.streak?.count || 0) >= 3 && !c.streak?.lit);
  if (!unlit.length) {
    if (forceTest) showToast('All active streaks are already lit tonight');
    return;
  }
  if (!forceTest) lastWebReminderDay = todayKey;
  const title = unlit.length === 1
    ? 'Your streak is at risk!'
    : 'Your streaks are at risk!';
  const body = 'Send a message and save your streak!!';
  showToast(title);
  if (!isNativeApp() && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, { body, tag: 'whisper-cold-streak' });
    } catch {}
  }
}

async function attachCapturedPhotoPayload({ file, chatId }) {
  if (!file) return;
  if (!state.user?.id || !state.chats.length) {
    pendingNativeCameraPhoto = { file, chatId };
    return;
  }
  if (chatId && state.activeChatId !== chatId && getChat(chatId)) {
    await selectChat(chatId, { allowInBubble: true });
  }
  if (!getActiveChat()) {
    pendingNativeCameraPhoto = { file, chatId };
    return;
  }
  await stageAttachmentFiles([file]);
}

async function enterCloud(user) {
  if (!user?.id || user.id === activeUserId || user.id === enteringUserId) return;
  enteringUserId = user.id;
  try {
    const profCacheKey = `whisper-profile-cache:${user.id}`;
    let cachedProfile = null;
    try {
      const parsed = JSON.parse(localStorage.getItem(profCacheKey) || 'null');
      if (parsed?.username) cachedProfile = parsed;
    } catch {}

    const applyUserProfile = (profileData) => {
      activeUserId = user.id;
      const thumb = profileData.avatarThumb || getCachedAvatarThumb(`me:${user.id}`) || '';
      state.user = {
        id: user.id,
        name: profileData.display_name,
        username: profileData.username,
        about: profileData.about || '',
        theme: state.user.theme || 'aero',
        avatar: profileData.avatar || '',
        avatarPath: profileData.avatar_path || profileData.avatarPath || '',
        avatarThumb: thumb,
      };
      updateUserBadge();
      hideBootSplash();
      authGate.classList.add('hidden');
      appShell.style.display = 'flex';
      document.body.classList.add('authenticated');
      setTheme(state.user.theme);
      if (state.user.avatar) {
        cacheAvatarThumbnail(`me:${user.id}`, state.user.avatar, state.user.avatarPath).then((dataUrl) => {
          if (dataUrl && state.user?.id === user.id) {
            state.user.avatarThumb = dataUrl;
            saveProfileAndInboxSnapshot(user.id);
          }
        }).catch(() => {});
      }
    };

    if (cachedProfile) {
      applyUserProfile(cachedProfile);
      if (!state.chats.length) {
        const cachedChats = loadInboxCache(user.id);
        if (cachedChats.length) {
          state.chats = cachedChats;
          renderChats();
        } else {
          void loadInboxIdb(user.id).then((idbChats) => {
            if (Array.isArray(idbChats) && idbChats.length && !state.chats.length && activeUserId === user.id) {
              state.chats = idbChats;
              renderChats();
            }
          });
        }
      }
      void migrateLegacyLocalStorageToIdb(user.id);
      void (async () => {
        try {
          const mfaStatus = await api.getMfaStatus();
          if (mfaStatus.nextLevel === 'aal2' && mfaStatus.currentLevel !== 'aal2' && mfaStatus.totpFactors.length) {
            pendingMfaFactorId = mfaStatus.totpFactors[0].id;
            mfaUseBackup = false;
            activeUserId = null;
            showAuth('mfa');
            return;
          }
          const fresh = await api.getProfile(user.id);
          try {
            localStorage.setItem(profCacheKey, JSON.stringify(fresh));
          } catch {}
          if (activeUserId === user.id) applyUserProfile(fresh);
        } catch (err) {
          if (isInvalidAuthError(err)) {
            stopRealtime();
    stopMediaSync();
            lockE2eeInMemory();
            activeUserId = null;
            enteringUserId = null;
            resetState();
            showAuth('login');
            authNotice('Your session expired. Sign in again.', true);
          }
        }
      })();
    } else {
      const mfaStatus = await api.getMfaStatus();
      if (mfaStatus.nextLevel === 'aal2' && mfaStatus.currentLevel !== 'aal2' && mfaStatus.totpFactors.length) {
        pendingMfaFactorId = mfaStatus.totpFactors[0].id;
        mfaUseBackup = false;
        showAuth('mfa');
        return;
      }

      const profileData = await api.getProfile(user.id);
      try {
        localStorage.setItem(profCacheKey, JSON.stringify(profileData));
      } catch {}
      applyUserProfile(profileData);
    }

    const e2eeStatus = await initE2eeForUser(user.id).catch(() => null);
    if (e2eeStatus?.needsUnlock && e2eeStatus?.hasCloudBackup) {
      setTimeout(() => {
        if (activeUserId === user.id) {
          openE2eeUnlockModal(
            async () => {
              await refreshInbox({ preserveActive: true });
              if (state.activeChatId) await syncChatMessages(state.activeChatId);
            },
            { isMismatch: true },
          );
        }
      }, 450);
    }
    window.WhisperSaveInboxCache = () => {
      if (state.user?.id) scheduleSaveInboxCache(state.user.id);
    };
    preloadHomePanels({
      onRefreshInbox: () => refreshInbox({ preserveActive: true }),
      onThemeChange: setTheme,
      onChatThemeChange: () => applyChatTheme(),
      onSignOut: handleSignOut,
      onFeatureFlagChange: handleFeatureFlagChange,
    });
    try {
      await refreshInbox({ preserveActive: true });
    } catch (inboxErr) {
      if (isInvalidAuthError(inboxErr)) throw inboxErr;
      updateOfflineBanner();
    }
    void api.loadUserThemesFromServer(user.id).then((rows) => {
      if (activeUserId !== user.id || !rows?.length) return;
      if (applyServerThemesSnapshot(rows)) {
        setTheme(state.user.theme, { fromServer: true });
        applyChatTheme();
      }
    }).catch(() => {});
    if (pendingChatId) {
      const targetId = pendingChatId;
      pendingChatId = '';
      if (getChat(targetId)) {
        await selectChat(targetId, { allowInBubble: true, forceSync: true }).catch(() => {});
      }
      if (!isBubbleWindow()) {
        history.replaceState(null, '', window.location.pathname);
      }
    } else if (state.activeChatId) {
      syncChatMessages(state.activeChatId).catch(() => {});
    }
    if (!isNativeApp() && 'Notification' in window && Notification.permission === 'granted') {
      api.registerWebPush().catch(() => {});
    }
    pushNativeSession();
    startRealtime(user.id, getRealtimeHandlers());
    initMediaSync(user.id, state.chats.map((c) => c.id));
    void flushPendingOutbox();
    if (pendingNativeCameraPhoto) {
      const queuedPhoto = pendingNativeCameraPhoto;
      pendingNativeCameraPhoto = null;
      await attachCapturedPhotoPayload(queuedPhoto);
    }
    if (pendingSharedFiles) {
      const queuedMedia = pendingSharedFiles;
      pendingSharedFiles = null;
      await attachSharedMediaFiles(queuedMedia);
    }
    consumeNativePendingCameraPhoto();
    window.WhisperReloadChatsAfterE2ee = async () => {
      await refreshInbox({ preserveActive: true });
      if (state.activeChatId) await syncChatMessages(state.activeChatId);
    };
    checkAppUpdate();
  } catch (error) {
    if (activeUserId === user.id && !isInvalidAuthError(error)) {
      updateOfflineBanner();
      return;
    }
    activeUserId = null;
    showAuth('login');
    authNotice(error.message || 'Your account profile could not be loaded.', true);
  } finally {
    if (enteringUserId === user.id) enteringUserId = null;
  }
}

async function handleSignOut() {
  isExplicitSignOut = true;
  try {
    stopRealtime();
    stopMediaSync();
    lockE2eeInMemory();
    clearInboxCache(activeUserId);
    clearNativeSession();
    await api.signOut();
    activeUserId = null;
    resetState();
    closeModal();
    showAuth('login');
  } catch (error) {
    showToast(error.message || 'Sign-out failed');
  } finally {
    isExplicitSignOut = false;
  }
}

async function shareChatThemeInConversation(chat, curTheme) {
  if (!chat?.id || chat.isImported) return;
  const bgDataUrl = String(curTheme?.bgImage || '');
  let wallpaperFile = null;
  if (bgDataUrl.startsWith('data:image/')) {
    try {
      const commaIdx = bgDataUrl.indexOf(',');
      if (commaIdx > 0) {
        const header = bgDataUrl.slice(0, commaIdx);
        const mimeMatch = header.match(/^data:(image\/[a-z0-9.+-]+);base64$/i);
        const mime = mimeMatch ? mimeMatch[1].toLowerCase() : 'image/jpeg';
        const b64 = bgDataUrl.slice(commaIdx + 1);
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
        const ext = (mime.split('/')[1] || 'jpg').replace(/[^a-z0-9]/gi, '') || 'jpg';
        wallpaperFile = new File([bytes], `chat-wallpaper.${ext}`, { type: mime });
      }
    } catch {
      wallpaperFile = null;
    }
  }
  const payload = {
    v: 1,
    mineBg: String(curTheme?.mineBg || ''),
    theirsBg: String(curTheme?.theirsBg || ''),
    chatBg: String(curTheme?.chatBg || ''),
    bgDim: Number.isFinite(Number(curTheme?.bgDim)) ? Number(curTheme.bgDim) : 0.22,
    hasWallpaper: Boolean(wallpaperFile),
  };
  const body = `[whisper-chat-theme]${JSON.stringify(payload)}`;
  closeModal();
  try {
    let msgId = '';
    if (wallpaperFile) {
      const res = await api.sendAttachment({
        conversationId: chat.id,
        file: wallpaperFile,
        caption: body,
        peerId: chat.peerId,
        memberIds: chat.isGroup ? chat.memberIds : null,
      });
      msgId = res?.messageId || '';
      await syncChatMessages(chat.id);
    } else {
      const inserted = await api.sendMessage({
        conversationId: chat.id,
        body,
        peerId: chat.peerId,
        memberIds: chat.isGroup ? chat.memberIds : null,
      });
      msgId = inserted?.id || '';
      if (inserted?.id) {
        upsertMessage(chat.id, {
          id: inserted.id,
          conversationId: chat.id,
          senderId: state.user.id,
          from: 'me',
          text: body,
          createdAt: inserted.created_at,
          time: formatTime(inserted.created_at),
          reactions: [],
          file: null,
          pending: false,
        });
      }
    }
    renderChats();
    if (state.activeChatId === chat.id) {
      renderMessages({ scrollToBottom: true });
    }
    api.triggerPushNotification({
      conversationId: chat.id,
      title: state.user.name || state.user.username,
      body: 'Shared a chat theme',
      tag: `whisper-msg-${chat.id}`,
      messageId: msgId,
    });
    showToast('Shared chat theme in chat');
  } catch (error) {
    showToast(error.message || 'Could not share chat theme');
  }
}

async function handleSendText() {
  const c = getActiveChat();
  const input = $('#message-input');
  const txt = replaceEmojiShortcodes(input?.value.trim() || '');
  const pendingList = [...(state.pendingAttachments || [])];
  if (!c || (!txt && !pendingList.length)) return;

  if (state.editingMessage && !pendingList.length) {
    const targetId = state.editingMessage.id;
    clearComposeContext();
    input.value = '';
    input.style.height = 'auto';
    syncComposerActionState();
    input.focus({ preventScroll: true });
    try {
      await api.editMessage(targetId, txt, { conversationId: c.id, peerId: c.peerId });
    } catch (error) {
      showToast(error.message || 'Could not edit message');
    }
    return;
  }

  const replyTo = state.replyingTo;
  clearComposeContext();
  setChatDraft(c.id, '');
  renderChats();
  input.value = '';
  input.style.height = 'auto';
  syncComposerActionState();
  input.focus({ preventScroll: true });
  sendTypingSignal(c.id, state.user.id, false);

  if (pendingList.length) {
    clearPendingAttachment();
    showToast(
      pendingList.length > 1
        ? `Uploading ${pendingList.length} attachments…`
        : (pendingList[0].isViewOnce ? 'Sending view-once media…' : 'Uploading attachment…'),
    );
    let sentCount = 0;
    let lastBody = '';
    let lastMsgId = '';
    for (let i = 0; i < pendingList.length; i++) {
      const item = pendingList[i];
      const isViewOnce = Boolean(item.isViewOnce);
      try {
        const res = await api.sendAttachment({
          conversationId: c.id,
          file: item.file,
          caption: i === 0 ? txt : '',
          replyToId: i === 0 ? (replyTo?.id || null) : null,
          viewOnce: isViewOnce,
          peerId: c.peerId,
          memberIds: c.isGroup ? c.memberIds : null,
        });
        sentCount++;
        lastMsgId = res?.messageId || '';
        lastBody = isViewOnce ? 'Sent a view-once attachment' : `Sent ${item.file.name}`;
      } catch (error) {
        if (isRetryableNetworkError(error)) {
          await enqueueOutboxItem({
            kind: 'attachment',
            conversationId: c.id,
            userId: state.user.id,
            peerId: c.peerId,
            memberIds: c.isGroup ? c.memberIds : [],
            text: i === 0 ? txt : '',
            replyToId: i === 0 ? (replyTo?.id || null) : null,
            fileBlob: item.file,
            fileName: item.file.name,
            fileType: item.file.type || 'application/octet-stream',
            isViewOnce,
          });
          showToast(`Offline · ${item.file.name} queued to send`);
        } else {
          showToast(error.message || `Could not upload ${item.file.name}`);
        }
      }
    }
    if (sentCount > 0) {
      api.triggerPushNotification({
        conversationId: c.id,
        title: state.user.name || state.user.username,
        body: sentCount > 1 ? `Sent ${sentCount} attachments` : lastBody,
        tag: `whisper-msg-${c.id}`,
        messageId: lastMsgId,
      });
    }
    return;
  }

  const tempId = `temp-${crypto.randomUUID()}`;
  const nowIso = new Date().toISOString();
  const optimistic = {
    id: tempId,
    conversationId: c.id,
    senderId: state.user.id,
    from: 'me',
    text: txt,
    createdAt: nowIso,
    time: formatTime(nowIso),
    replyToId: replyTo?.id || null,
    replyPreview: replyTo ? { id: replyTo.id, senderId: state.user.id, text: replyTo.text } : null,
    reactions: [],
    file: null,
    pending: true,
  };
  upsertMessage(c.id, optimistic);
  api.recordStreakActivity(c, state.user.id, nowIso, state.user.id);
  updatePeerHeader();
  renderChats();
  renderMessages();

  try {
    const inserted = await api.sendMessage({
      conversationId: c.id,
      body: txt,
      replyToId: replyTo?.id || null,
      peerId: c.peerId,
      memberIds: c.isGroup ? c.memberIds : null,
    });
    const idx = c.messages.findIndex((m) => m.id === tempId);
    if (idx >= 0) {
      c.messages[idx] = {
        ...c.messages[idx],
        id: inserted.id,
        createdAt: inserted.created_at,
        time: formatTime(inserted.created_at),
        pending: false,
      };
      c.latestMessage = c.messages.at(-1);
      renderChats();
      renderMessages({ preserveScroll: true });
    }
    api.triggerPushNotification({
      conversationId: c.id,
      title: state.user.name || state.user.username,
      body: txt,
      tag: `whisper-msg-${c.id}`,
      messageId: inserted.id,
    });
  } catch (error) {
    if (isRetryableNetworkError(error)) {
      const queued = await enqueueOutboxItem({
        clientId: tempId,
        kind: 'message',
        conversationId: c.id,
        userId: state.user.id,
        peerId: c.peerId,
        memberIds: c.isGroup ? c.memberIds : [],
        text: txt,
        replyToId: replyTo?.id || null,
        createdAt: nowIso,
      });
      const idx = c.messages.findIndex((m) => m.id === tempId);
      if (idx >= 0 && queued) {
        c.messages[idx] = { ...c.messages[idx], pending: true, queued: true };
        renderMessages({ preserveScroll: true });
      }
      showToast('Offline · message queued to send');
    } else {
      c.messages = c.messages.filter((m) => m.id !== tempId);
      renderMessages({ preserveScroll: true });
      showToast(error.message || 'Message could not be sent');
    }
  }
}

async function flushPendingOutbox() {
  if (!state.user?.id || navigator.onLine === false) return;
  const res = await flushOutbox(state.user.id, async (item) => {
    const c = getChat(item.conversationId);
    if (item.kind === 'attachment' && item.fileBlob) {
      const file = item.fileBlob instanceof File
        ? item.fileBlob
        : new File([item.fileBlob], item.fileName || 'attachment', { type: item.fileType || 'application/octet-stream' });
      const uploaded = await api.sendAttachment({
        conversationId: item.conversationId,
        file,
        caption: item.text || '',
        replyToId: item.replyToId || null,
        viewOnce: Boolean(item.isViewOnce),
        peerId: item.peerId || c?.peerId || '',
      });
      if (uploaded?.messageId) {
        api.triggerPushNotification({
          conversationId: item.conversationId,
          title: state.user.name || state.user.username,
          body: item.isViewOnce ? 'Sent a view-once attachment' : `Sent ${file.name}`,
          tag: `whisper-msg-${item.conversationId}`,
          messageId: uploaded.messageId,
        });
      }
      return;
    }

    const inserted = await api.sendMessage({
      conversationId: item.conversationId,
      body: item.text,
      replyToId: item.replyToId || null,
      peerId: item.peerId || c?.peerId || '',
      memberIds: item.memberIds?.length ? item.memberIds : (c?.isGroup ? c.memberIds : null),
    });
    if (c) {
      const idx = c.messages.findIndex((m) => m.id === item.clientId);
      if (idx >= 0) {
        c.messages[idx] = {
          ...c.messages[idx],
          id: inserted.id,
          createdAt: inserted.created_at,
          time: formatTime(inserted.created_at),
          pending: false,
          queued: false,
        };
        c.latestMessage = c.messages.at(-1);
        void saveChatHistoryIdb(state.user.id, c.id, c.messages);
        if (state.activeChatId === c.id) renderMessages({ preserveScroll: true });
      }
    }
    api.triggerPushNotification({
      conversationId: item.conversationId,
      title: state.user.name || state.user.username,
      body: item.text,
      tag: `whisper-msg-${item.conversationId}`,
      messageId: inserted.id,
    });
  });
  if (res?.sent > 0) {
    renderChats();
    showToast(`Sent ${res.sent} queued ${res.sent === 1 ? 'message' : 'messages'}`);
  }
}

function wireEvents() {
  initChatUI({
    onChatSelected: (convId) => {
      setNativeActiveChat(convId);
      applyChatTheme(getEffectiveChatTheme(convId));
      joinConversationTyping(convId, state.user.id, handleRemoteTyping);
      renderScheduledBar();
      initWebRtcSignaling(convId, state.user.id, (payload) => {
        if (!isFlagEnabled('webrtcVoiceCalls')) return;
        const chat = getChat(convId);
        if (!chat) return;
        if (window.__whisperAutoAnswerConvId === convId) {
          window.__whisperAutoAnswerConvId = '';
          activeIncomingCall = null;
          stopCallRingtone();
          closeModal();
          acceptLiveCall({ chat, currentUserId: state.user.id, offer: payload.sdp, video: Boolean(payload.video) });
          return;
        }
        showIncomingCallPrompt(chat, { offer: payload.sdp, video: Boolean(payload.video) });
      });
      if (pendingSharedText) {
        const input = $('#message-input');
        if (input) {
          input.value = input.value ? `${input.value}\n${pendingSharedText}` : pendingSharedText;
          input.style.height = 'auto';
          input.style.height = `${Math.min(110, input.scrollHeight)}px`;
          setChatDraft(convId, input.value);
        }
        pendingSharedText = '';
      }
      if (pendingSharedFiles?.files?.length && (!pendingSharedFiles.chatId || pendingSharedFiles.chatId === convId)) {
        const staged = pendingSharedFiles.files;
        pendingSharedFiles = null;
        void stageAttachmentFiles(staged);
      }
    },
    onRefreshInbox: () => refreshInbox(),
    onChatThemeApplied: () => applyChatTheme(),
    onEditNickname: (chatObj) => openNicknameModal(chatObj, () => {
      renderChats();
      updatePeerHeader();
    }),
  });

  $('#auth-switch').onclick = async () => {
    if (authMode === 'mfa') {
      await api.signOut().catch(() => {});
      pendingMfaFactorId = null;
      mfaUseBackup = false;
      showAuth('login');
      return;
    }
    showAuth(authMode === 'login' ? 'signup' : 'login');
  };
  $('#auth-forgot')?.addEventListener('click', () => {
    resetTab = 'code';
    showAuth('reset');
  });
  $('#auth-google-btn')?.addEventListener('click', async () => {
    authNotice('');
    if (isNativeAndroid() && config.googleWebClientId) {
      if (startNativeGoogleSignIn(config.googleWebClientId)) {
        return;
      }
    }
    try {
      const { error } = await api.signInWithGoogle();
      if (error) throw error;
    } catch (error) {
      authNotice(error.message || 'Google sign-in is not configured yet.', true);
    }
  });

  window.WhisperOnNativeGoogleToken = async (idToken, rawNonce) => {
    try {
      const { error } = await api.signInWithGoogleIdToken(idToken, rawNonce);
      if (error) throw error;
    } catch (error) {
      authNotice(error.message || 'Could not complete Google sign-in.', true);
    }
  };

  window.WhisperOnNativeGoogleError = async (errMsg) => {
    if (errMsg === 'cancelled') return;
    if (errMsg === 'missing_client_id' || /no credentials available/i.test(String(errMsg || ''))) {
      try {
        const { error } = await api.signInWithGoogle();
        if (error) throw error;
      } catch (error) {
        authNotice(error.message || 'Google sign-in failed.', true);
      }
      return;
    }
    authNotice(errMsg || 'Google sign-in failed.', true);
  };
  $$('#auth-reset-tabs [data-reset-tab]').forEach((tab) => {
    tab.onclick = () => {
      resetTab = tab.dataset.resetTab;
      showAuth('reset');
    };
  });
  $('#auth-mfa-backup-toggle')?.addEventListener('click', () => {
    mfaUseBackup = !mfaUseBackup;
    $('#auth-mfa-code').value = '';
    showAuth('mfa');
  });

  let usernameCheckTimer = 0;
  $('#auth-username')?.addEventListener('input', (e) => {
    clearTimeout(usernameCheckTimer);
    const val = e.target.value.trim().replace(/^@/, '').toLowerCase();
    const help = $('#auth-username-help');
    if (!help) return;
    if (!/^[a-z0-9_]{3,24}$/.test(val)) {
      help.textContent = '3–24 letters, numbers, or underscores.';
      help.className = 'field-help';
      return;
    }
    usernameCheckTimer = setTimeout(async () => {
      const ok = await api.checkUsernameAvailable(val);
      help.textContent = ok ? `@${val} is available` : `@${val} is already taken`;
      help.className = `field-help ${ok ? 'help-ok' : 'help-err'}`;
    }, 280);
  });

  $('#auth-form').onsubmit = async (event) => {
    event.preventDefault();
    authNotice('');
    const email = $('#auth-email').value.trim();
    const password = $('#auth-password').value;
    $('#auth-submit').disabled = true;
    try {
      if (authMode === 'mfa') {
        const code = $('#auth-mfa-code')?.value.trim() || '';
        if (!code) throw new Error('Enter your verification code.');
        if (mfaUseBackup) {
          await api.consume2faBackupCode(code);
          const { data } = await api.refreshSession();
          pendingMfaFactorId = null;
          mfaUseBackup = false;
          $('#auth-mfa-code').value = '';
          showToast('Signed in with backup code. Re-enable 2FA anytime in Settings.');
          await enterCloud(data?.user || (await api.getSession()).data.session?.user);
        } else {
          if (!pendingMfaFactorId) throw new Error('MFA session expired. Sign in again.');
          await api.verifyTotp(pendingMfaFactorId, code);
          const { data } = await api.refreshSession();
          pendingMfaFactorId = null;
          $('#auth-mfa-code').value = '';
          await enterCloud(data?.user || (await api.getSession()).data.session?.user);
        }
      } else if (authMode === 'reset') {
        if (resetTab === 'code') {
          const identifier = $('#auth-reset-identifier')?.value.trim() || '';
          const code = $('#auth-reset-code')?.value.trim() || '';
          const newPassword = $('#auth-reset-new-password')?.value || '';
          if (!identifier) throw new Error('Enter your email address or @username.');
          if (!code) throw new Error('Enter a backup code.');
          if (newPassword.length < 8 || newPassword.length > 128) throw new Error('Choose a password between 8 and 128 characters.');
          await api.resetPasswordWithBackupCode({ identifier, code, newPassword });
          $('#auth-reset-code').value = '';
          $('#auth-reset-new-password').value = '';
          showAuth('login');
          authNotice('Password updated! You can sign in with your new password now.');
        } else {
          if (!email) throw new Error('Enter your email address.');
          const { error } = await api.requestPasswordReset(email);
          if (error) throw error;
          authNotice('Password reset link sent. Check your email inbox (and spam folder).');
        }
      } else if (authMode === 'recovery') {
        const confirmPw = $('#auth-password-confirm')?.value || '';
        if (password.length < 8 || password.length > 128) throw new Error('Choose a password between 8 and 128 characters.');
        if (password !== confirmPw) throw new Error('Passwords do not match.');
        const { data, error } = await api.updatePassword(password);
        if (error) throw error;
        isRecoveryFlow = false;
        history.replaceState(null, '', window.location.pathname);
        $('#auth-password').value = '';
        if ($('#auth-password-confirm')) $('#auth-password-confirm').value = '';
        showToast('Password updated!');
        if (data?.user) await enterCloud(data.user);
        else showAuth('login');
      } else if (authMode === 'signup') {
        const username = $('#auth-username').value.trim().replace(/^@/, '').toLowerCase();
        const displayName = sanitizeFieldText($('#auth-display-name').value, 48);
        if (!/^[a-z0-9_]{3,24}$/.test(username)) {
          throw new Error('Use 3–24 lowercase letters, numbers, or underscores for your username.');
        }
        if (!displayName) throw new Error('Enter the name you want contacts to see.');
        if (password.length < 8 || password.length > 128) throw new Error('Choose a password between 8 and 128 characters.');
        const available = await api.checkUsernameAvailable(username);
        if (!available) throw new Error('That username is already taken.');
        const result = await api.signUp({ email, password, username, displayName });
        if (result.error) throw result.error;
        if (result.data.session) await enterCloud(result.data.user);
        else authNotice('Account created! Check your email to confirm (or disable Confirm Email in Supabase to skip email verification).');
      } else {
        const result = await api.signIn(email, password);
        if (result.error) throw result.error;
        await enterCloud(result.data.user);
      }
    } catch (error) {
      const msg = error.message || 'Sign-in failed. Please try again.';
      const friendly = /rate limit/i.test(msg)
        ? 'Email sending is temporarily rate-limited. Use Google Sign-in, a Backup Code, or turn off "Confirm email" in Supabase Auth settings.'
        : msg;
      authNotice(friendly, true);
    } finally {
      $('#auth-submit').disabled = false;
    }
  };

  function closeAttachMenu(fromPop = false) {
    const existing = document.querySelector('.attach-picker-backdrop');
    if (!existing) return;
    existing.remove();
    if (!fromPop) popUiLayer();
  }

  function openAttachMenu(anchorEl) {
    if (document.querySelector('.attach-picker-backdrop')) {
      closeAttachMenu();
      return;
    }
    if (!getActiveChat()) return;

    const wasFocused = document.activeElement === $('#message-input');
    const restoreFocus = () => {
      if (wasFocused && document.activeElement !== $('#message-input')) {
        $('#message-input')?.focus({ preventScroll: true });
      }
    };

    pushUiLayer('attach');
    const backdrop = document.createElement('div');
    backdrop.className = 'attach-picker-backdrop';
    backdrop.addEventListener('pointerdown', (e) => e.preventDefault());
    backdrop.addEventListener('mousedown', (e) => e.preventDefault());

    const pop = document.createElement('div');
    pop.className = 'attach-picker-pop';
    pop.setAttribute('role', 'menu');
    pop.addEventListener('pointerdown', (e) => e.preventDefault());
    pop.addEventListener('mousedown', (e) => e.preventDefault());
    pop.innerHTML = `
      <button type="button" class="attach-opt-btn" data-attach-kind="camera" role="menuitem">
        <span class="attach-opt-ico camera" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>
        </span>
        <span class="attach-opt-label">Camera</span>
      </button>
      <button type="button" class="attach-opt-btn" data-attach-kind="media" role="menuitem">
        <span class="attach-opt-ico media" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
        </span>
        <span class="attach-opt-label">Photos &amp; videos</span>
      </button>
      <button type="button" class="attach-opt-btn" data-attach-kind="files" role="menuitem">
        <span class="attach-opt-ico files" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" x2="16" y1="13" y2="13"/><line x1="8" x2="16" y1="17" y2="17"/></svg>
        </span>
        <span class="attach-opt-label">Files</span>
      </button>
    `;
    backdrop.append(pop);
    document.body.append(backdrop);

    const anchor = anchorEl?.getBoundingClientRect?.() || { left: 16, top: window.innerHeight - 64 };
    const popRect = pop.getBoundingClientRect();
    const top = Math.max(12, Math.round(anchor.top - popRect.height - 10));
    const left = Math.max(10, Math.min(window.innerWidth - popRect.width - 10, Math.round(anchor.left)));
    pop.style.top = `${top}px`;
    pop.style.left = `${left}px`;

    let dismissed = false;
    const dismiss = (e) => {
      if (e.target !== backdrop || dismissed) return;
      dismissed = true;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      closeAttachMenu();
      restoreFocus();
    };
    backdrop.addEventListener('touchend', dismiss, { passive: false });
    backdrop.addEventListener('click', dismiss);

    pop.querySelectorAll('[data-attach-kind]').forEach((btn) => {
      let ran = false;
      const triggerPick = (e) => {
        if (ran) return;
        ran = true;
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        const kind = btn.dataset.attachKind;
        haptic(8);
        closeAttachMenu();
        if (kind === 'camera') $('#camera-input')?.click();
        else if (kind === 'media') $('#media-input')?.click();
        else $('#file-input')?.click();
      };
      btn.addEventListener('touchend', triggerPick, { passive: false });
      btn.addEventListener('click', triggerPick);
    });
  }

  let voiceRecorder = null;
  let voiceStream = null;
  let voiceChunks = [];
  let voiceStartAt = 0;
  let voiceTimerId = 0;
  let voiceMime = '';

  function stopVoiceTracks() {
    clearInterval(voiceTimerId);
    voiceTimerId = 0;
    voiceStream?.getTracks?.().forEach((t) => t.stop());
    voiceStream = null;
    $('#voice-recorder')?.classList.add('hidden');
    $('#composer')?.classList.remove('hidden');
  }

  let voiceWaveSampler = null;
  let holdStartPos = null;
  let holdLocked = false;
  let holdMovedCancel = false;
  let holdTimer = 0;

  const startVoiceRecording = async ({ locked = true } = {}) => {
    const c = getActiveChat();
    if (!c || voiceRecorder) return;
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      showToast('Voice recording is not supported here');
      return;
    }
    try {
      voiceStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      showToast('Microphone permission is required for voice messages');
      return;
    }
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    voiceMime = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    voiceChunks = [];
    voiceRecorder = voiceMime
      ? new MediaRecorder(voiceStream, { mimeType: voiceMime })
      : new MediaRecorder(voiceStream);
    voiceRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) voiceChunks.push(ev.data);
    };
    voiceWaveSampler = createVoiceWaveformSampler(voiceStream);
    voiceStartAt = Date.now();
    holdLocked = locked;
    $('#voice-timer').textContent = locked ? '0:00' : '0:00 · Slide < cancel';
    $('#composer')?.classList.add('hidden');
    $('#voice-recorder')?.classList.remove('hidden');
    haptic(12);
    voiceRecorder.start(250);
    voiceTimerId = setInterval(() => {
      const sec = Math.floor((Date.now() - voiceStartAt) / 1000);
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      $('#voice-timer').textContent = holdLocked ? `${m}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')} · Slide < cancel`;
      if (sec >= 300) $('#voice-send-btn')?.click();
    }, 250);
  };

  const micBtn = $('#mic-btn');
  micBtn?.addEventListener('mousedown', (e) => e.preventDefault());
  micBtn?.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (voiceRecorder) return;
    holdStartPos = { x: e.clientX, y: e.clientY, at: Date.now() };
    holdMovedCancel = false;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
      holdTimer = 0;
      if (holdStartPos) void startVoiceRecording({ locked: false });
    }, 210);
  });
  window.addEventListener('pointermove', (e) => {
    if (!holdStartPos || !voiceRecorder || holdLocked || holdMovedCancel) return;
    const dx = e.clientX - holdStartPos.x;
    const dy = e.clientY - holdStartPos.y;
    if (dx < -72) {
      holdMovedCancel = true;
      holdStartPos = null;
      $('#voice-cancel-btn')?.click();
      showToast('Voice recording cancelled');
    } else if (dy < -56) {
      holdLocked = true;
      haptic(15);
      showToast('Recording locked');
    }
  });
  window.addEventListener('pointerup', () => {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = 0;
      holdStartPos = null;
      void startVoiceRecording({ locked: true });
      return;
    }
    if (holdStartPos && voiceRecorder && !holdLocked && !holdMovedCancel) {
      holdStartPos = null;
      $('#voice-send-btn')?.click();
      return;
    }
    holdStartPos = null;
  });

  $('#voice-cancel-btn')?.addEventListener('click', () => {
    const rec = voiceRecorder;
    voiceRecorder = null;
    voiceWaveSampler?.stop();
    voiceWaveSampler = null;
    if (rec && rec.state !== 'inactive') {
      rec.onstop = () => { voiceChunks = []; };
      rec.stop();
    } else {
      voiceChunks = [];
    }
    stopVoiceTracks();
    haptic(8);
  });

  $('#voice-send-btn')?.addEventListener('click', () => {
    const c = getActiveChat();
    const rec = voiceRecorder;
    if (!rec || !c) {
      voiceWaveSampler?.stop();
      voiceWaveSampler = null;
      stopVoiceTracks();
      return;
    }
    voiceRecorder = null;
    const replyTo = state.replyingTo;
    const capturedBars = voiceWaveSampler ? voiceWaveSampler.stop() : null;
    voiceWaveSampler = null;
    const durSec = Math.max(1, Math.round((Date.now() - voiceStartAt) / 1000));
    rec.onstop = async () => {
      const chunks = [...voiceChunks];
      voiceChunks = [];
      stopVoiceTracks();
      const rawType = rec.mimeType || voiceMime || 'audio/webm';
      const cleanType = rawType.split(';')[0] || 'audio/webm';
      const blob = new Blob(chunks, { type: cleanType });
      if (blob.size < 1) {
        showToast('Recorded audio was empty');
        return;
      }
      if (blob.size > 10 * 1024 * 1024) {
        showToast('Voice message must be 10 MB or smaller');
        return;
      }
      const ext = cleanType.includes('mp4') ? 'm4a' : cleanType.includes('ogg') ? 'ogg' : 'webm';
      const file = new File([blob], `voice-message-${Date.now()}.${ext}`, { type: cleanType });
      clearComposeContext();
      showToast('Sending voice message…');
      try {
        const vmRes = await api.sendAttachment({
          conversationId: c.id,
          file,
          caption: formatVoiceMetaCaption(durSec, capturedBars),
          replyToId: replyTo?.id || null,
          viewOnce: false,
          peerId: c.peerId,
          memberIds: c.isGroup ? c.memberIds : null,
        });
        api.triggerPushNotification({
          conversationId: c.id,
          title: state.user.name || state.user.username,
          body: 'Sent a voice message',
          tag: `whisper-msg-${c.id}`,
          messageId: vmRes?.messageId || '',
        });
      } catch (error) {
        showToast(error.message || 'Could not send voice message');
      }
    };
    if (rec.state !== 'inactive') {
      rec.stop();
    } else {
      stopVoiceTracks();
    }
  });

  const sendBtn = $('.send-btn');
  sendBtn?.addEventListener('pointerdown', (e) => e.preventDefault());
  sendBtn?.addEventListener('mousedown', (e) => e.preventDefault());

  $('#composer').addEventListener('submit', (e) => {
    e.preventDefault();
    handleSendText();
  });

  $('#message-input').addEventListener('keydown', (e) => {
    const enterSends = isFlagEnabled('enterToSend');
    if (e.key === 'Enter' && (enterSends ? !e.shiftKey : (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      $('#composer').requestSubmit();
    } else if (e.key === 'Escape' && (state.replyingTo || state.editingMessage)) {
      clearComposeContext();
    }
  });

  $('#message-input').addEventListener('input', (e) => {
    const el = e.target;
    if (el.value.includes(':')) {
      const caret = el.selectionStart ?? el.value.length;
      const before = el.value.slice(0, caret);
      const after = el.value.slice(caret);
      const replacedBefore = replaceEmojiShortcodes(before);
      if (replacedBefore !== before) {
        el.value = replacedBefore + after;
        el.setSelectionRange(replacedBefore.length, replacedBefore.length);
      }
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(110, el.scrollHeight)}px`;
    syncComposerActionState();
    const c = getActiveChat();
    if (c) {
      setChatDraft(c.id, el.value);
      if (el.value.trim() && isFlagEnabled('privacyTypingIndicators')) {
        sendTypingSignal(c.id, state.user.id, true);
      }
    }
  });

  $('#message-input').addEventListener('paste', (e) => {
    const items = [...(e.clipboardData?.items || [])];
    const files = items
      .filter((it) => it.kind === 'file')
      .map((it) => it.getAsFile())
      .filter(Boolean);
    const list = files.length ? files : [...(e.clipboardData?.files || [])];
    if (!list.length) return;
    e.preventDefault();
    const normalized = list.map((rawFile, idx) => {
      const ext = (rawFile.type?.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') || 'png';
      return rawFile.name && rawFile.name !== 'image.png'
        ? rawFile
        : new File([rawFile], `pasted-${Date.now()}-${idx}.${ext}`, { type: rawFile.type || 'image/png' });
    });
    stageAttachmentFiles(normalized);
  });

  const attachBtn = $('#attach-btn');
  if (attachBtn) {
    let lastAttachTap = 0;
    const toggleAttach = (e) => {
      const now = Date.now();
      if (e.type === 'touchend') {
        if (e.cancelable) e.preventDefault();
        lastAttachTap = now;
      } else if (now - lastAttachTap < 450) {
        return;
      }
      e.stopPropagation();
      openAttachMenu(attachBtn);
    };
    attachBtn.addEventListener('pointerdown', (e) => e.preventDefault());
    attachBtn.addEventListener('mousedown', (e) => e.preventDefault());
    attachBtn.addEventListener('touchend', toggleAttach, { passive: false });
    attachBtn.addEventListener('click', toggleAttach);
  }

  $('#camera-input')?.addEventListener('change', (event) => {
    if (event.target.files?.length) stageAttachmentFiles(event.target.files);
    event.target.value = '';
  });
  $('#media-input')?.addEventListener('change', (event) => {
    if (event.target.files?.length) stageAttachmentFiles(event.target.files);
    event.target.value = '';
  });
  $('#file-input').onchange = (event) => {
    if (event.target.files?.length) stageAttachmentFiles(event.target.files);
    event.target.value = '';
  };

  const emojiBtn = $('#emoji-btn');
  const emojiTray = $('#emoji-tray');
  const emojiGrid = $('#emoji-grid');
  const emojiSearch = $('#emoji-search-input');
  const EMOJI_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" x2="9.01" y1="9" y2="9"/><line x1="15" x2="15.01" y1="9" y2="9"/></svg>';
  const KEYBOARD_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="5" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 13h8"/></svg>';

  const insertEmojiAtCursor = (emoji) => {
    const input = $('#message-input');
    if (!input) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = input.value.slice(0, start) + emoji + input.value.slice(end);
    const nextPos = start + emoji.length;
    input.setSelectionRange(nextPos, nextPos);
    input.style.height = 'auto';
    input.style.height = `${Math.min(110, input.scrollHeight)}px`;
    syncComposerActionState();
    if (window.innerWidth > 700) {
      input.focus({ preventScroll: true });
    }
  };

  let exprMode = 'emoji';
  if (emojiTray && !$('#expr-tabs', emojiTray)) {
    const tabs = document.createElement('div');
    tabs.id = 'expr-tabs';
    tabs.className = 'expr-tabs';
    tabs.innerHTML = `
      <button type="button" class="expr-tab-btn active" data-expr-tab="emoji">Emoji</button>
      <button type="button" class="expr-tab-btn" data-expr-tab="stickers">Stickers</button>
    `;
    emojiTray.prepend(tabs);
    tabs.querySelectorAll('[data-expr-tab]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => e.preventDefault());
      btn.onclick = () => {
        exprMode = btn.dataset.exprTab;
        tabs.querySelectorAll('[data-expr-tab]').forEach((b) => b.classList.toggle('active', b === btn));
        renderEmojiGrid(emojiSearch?.value || '');
      };
    });
  }

  const renderEmojiGrid = (term = '') => {
    if (!emojiGrid) return;
    if (exprMode === 'stickers') {
      emojiGrid.classList.add('sticker-grid');
      const q = term.trim().toLowerCase();
      const stickers = q
        ? WHISPER_STICKERS.filter((s) => s.label.toLowerCase().includes(q) || s.id.includes(q))
        : WHISPER_STICKERS;
      emojiGrid.innerHTML = stickers
        .map((s) => `<button type="button" class="sticker-pick-btn" data-sticker-pick="${esc(s.id)}">${s.svg}<span class="sticker-pick-label">${esc(s.label)}</span></button>`)
        .join('');
      emojiGrid.querySelectorAll('[data-sticker-pick]').forEach((btn) => {
        btn.addEventListener('pointerdown', (e) => e.preventDefault());
        btn.onclick = async () => {
          const c = getActiveChat();
          if (!c) return;
          closeEmojiTray();
          const body = `${STICKER_TAG}${btn.dataset.stickerPick}`;
          await api.sendMessage({
            conversationId: c.id,
            body,
            peerId: c.peerId,
            memberIds: c.isGroup ? c.memberIds : null,
          }).catch(() => showToast('Could not send sticker'));
        };
      });
      return;
    }
    emojiGrid.classList.remove('sticker-grid');
    const items = searchEmojis(term);
    emojiGrid.innerHTML = items.length
      ? items
          .map((item) => `<button type="button" class="emoji-cell" title=":${esc(item.name)}:" data-emoji-pick="${esc(item.emoji)}">${item.emoji}</button>`)
          .join('')
      : '<div class="people-empty" style="grid-column:1/-1">No matching emojis</div>';

    emojiGrid.querySelectorAll('[data-emoji-pick]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => e.preventDefault());
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.onclick = () => insertEmojiAtCursor(btn.dataset.emojiPick);
    });
  };

  const isEmojiTrayOpen = () => Boolean(emojiTray && !emojiTray.classList.contains('hidden'));

  const closeEmojiTray = (fromPop = false) => {
    if (!emojiTray || emojiTray.classList.contains('hidden')) return;
    emojiTray.classList.add('hidden');
    if (emojiBtn) emojiBtn.innerHTML = EMOJI_ICON;
    if (!fromPop && window.innerWidth <= 700) popUiLayer();
  };

  let chatPinnedToBottom = true;
  let lastMessagesBoxHeight = 0;
  let keyboardScrollTimers = [];
  const clearKeyboardScrollTimers = () => {
    keyboardScrollTimers.forEach((id) => clearTimeout(id));
    keyboardScrollTimers = [];
  };
  const scrollToBottomIfPinned = () => {
    const box = $('#messages');
    if (!box || !chatPinnedToBottom) return;
    box.scrollTop = box.scrollHeight;
    updateScrollBottomBtn();
  };
  window.__whisperOnChatPinned = (pinned) => {
    chatPinnedToBottom = Boolean(pinned);
  };

  const openEmojiTray = () => {
    if (!emojiTray) return;
    if (window.innerWidth <= 700) {
      $('#message-input')?.blur();
      $('#emoji-search-input')?.blur();
      if (emojiTray.classList.contains('hidden')) pushUiLayer('emoji');
    }
    if (emojiSearch) emojiSearch.value = '';
    renderEmojiGrid('');
    emojiTray.classList.remove('hidden');
    if (emojiBtn && window.innerWidth <= 700) emojiBtn.innerHTML = KEYBOARD_ICON;
    if (chatPinnedToBottom) {
      scrollToBottomIfPinned();
      requestAnimationFrame(scrollToBottomIfPinned);
    } else {
      updateScrollBottomBtn();
    }
  };

  emojiBtn?.addEventListener('pointerdown', (e) => e.preventDefault());
  emojiBtn?.addEventListener('mousedown', (e) => e.preventDefault());
  emojiBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isEmojiTrayOpen()) {
      closeEmojiTray();
      $('#message-input')?.focus({ preventScroll: true });
    } else {
      openEmojiTray();
    }
  });

  emojiSearch?.addEventListener('input', (e) => renderEmojiGrid(e.target.value));

  // On mobile, close the emoji tray synchronously before the phone keyboard rises
  const dismissTrayOnInputTap = () => {
    if (window.innerWidth <= 700 && isEmojiTrayOpen()) {
      closeEmojiTray();
    }
  };
  $('#message-input')?.addEventListener('pointerdown', dismissTrayOnInputTap);
  $('#message-input')?.addEventListener('touchstart', dismissTrayOnInputTap, { passive: true });
  $('#message-input')?.addEventListener('focus', () => {
    dismissTrayOnInputTap();
    clearKeyboardScrollTimers();
    if (!chatPinnedToBottom) return;
    requestAnimationFrame(scrollToBottomIfPinned);
    keyboardScrollTimers.push(
      setTimeout(scrollToBottomIfPinned, 160),
      setTimeout(scrollToBottomIfPinned, 320),
    );
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isEmojiTrayOpen()) {
      closeEmojiTray();
      $('#message-input')?.focus({ preventScroll: true });
    }
  });

  document.addEventListener('click', (e) => {
    if (
      window.innerWidth > 700
      && isEmojiTrayOpen()
      && !e.target.closest('#emoji-tray')
      && !e.target.closest('#emoji-btn')
    ) {
      closeEmojiTray();
    }
  });

  // Keep mobile open conversation & chat header pinned inside visualViewport when keyboard opens
  if (window.visualViewport) {
    const syncViewport = () => {
      const conv = $('#conversation');
      if (!conv) return;
      if (window.innerWidth <= 700 && conv.classList.contains('mobile-open')) {
        const shouldStick = chatPinnedToBottom;
        const vv = window.visualViewport;
        conv.style.height = `${Math.round(vv.height)}px`;
        conv.style.top = `${Math.round(vv.offsetTop)}px`;
        conv.style.bottom = 'auto';
        const box = $('#messages');
        if (box && shouldStick) {
          box.scrollTop = box.scrollHeight;
          requestAnimationFrame(scrollToBottomIfPinned);
        }
        updateScrollBottomBtn();
      } else {
        conv.style.height = '';
        conv.style.top = '';
        conv.style.bottom = '';
      }
    };
    window.visualViewport.addEventListener('resize', syncViewport);
    window.visualViewport.addEventListener('scroll', syncViewport);
    window.addEventListener('resize', syncViewport);
  }

  const msgBoxEl = $('#messages');
  if (msgBoxEl && typeof ResizeObserver !== 'undefined') {
    lastMessagesBoxHeight = msgBoxEl.clientHeight;
    const ro = new ResizeObserver(() => {
      const curH = msgBoxEl.clientHeight;
      const shrank = lastMessagesBoxHeight > 0 && curH < lastMessagesBoxHeight - 4;
      if (shrank) {
        if (chatPinnedToBottom) {
          msgBoxEl.scrollTop = msgBoxEl.scrollHeight;
          requestAnimationFrame(scrollToBottomIfPinned);
        }
        updateScrollBottomBtn();
      }
      lastMessagesBoxHeight = curH;
    });
    ro.observe(msgBoxEl);
  }

  $('#new-chat').onclick = $('#empty-add').onclick = () => {
    if (isFlagEnabled('groupChats')) {
      openModal(`
        <h2>Start a conversation</h2>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:12px">
          <button type="button" class="primary-btn" id="start-dm-btn">New direct chat</button>
          <button type="button" class="secondary-btn" id="start-group-btn">New encrypted group</button>
        </div>
      `);
      $('#start-dm-btn').onclick = () => {
        closeModal();
        openPeoplePage(() => refreshInbox());
      };
      $('#start-group-btn').onclick = () => {
        closeModal();
        openCreateGroupModal();
      };
      return;
    }
    openPeoplePage(() => refreshInbox());
  };
  const openHomeTabFromNav = (tab) => {
    if (tab === 'chats') {
      closeWorkspacePanel();
    } else if (tab === 'requests') {
      openRequestsPage('incoming', () => refreshInbox());
    } else if (tab === 'people') {
      openPeoplePage(() => refreshInbox());
    } else if (tab === 'settings') {
      openSettingsPage({
        onThemeChange: setTheme,
        onChatThemeChange: () => applyChatTheme(),
        onSignOut: handleSignOut,
        onFeatureFlagChange: handleFeatureFlagChange,
      });
    }
  };
  const openM3Drawer = () => {
    const drawer = $('#m3-nav-drawer');
    if (!drawer || drawer.classList.contains('open')) return;
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    $('#m3-drawer-backdrop')?.classList.remove('hidden');
    $('#m3-drawer-btn')?.setAttribute('aria-expanded', 'true');
    pushUiLayer('m3-drawer');
  };
  const closeM3Drawer = (fromPop = false) => {
    const drawer = $('#m3-nav-drawer');
    if (!drawer || !drawer.classList.contains('open')) return;
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    $('#m3-drawer-backdrop')?.classList.add('hidden');
    $('#m3-drawer-btn')?.setAttribute('aria-expanded', 'false');
    if (!fromPop) popUiLayer();
  };
  $('#m3-drawer-btn')?.addEventListener('click', () => {
    if ($('#m3-nav-drawer')?.classList.contains('open')) closeM3Drawer();
    else openM3Drawer();
  });
  $('#m3-drawer-backdrop')?.addEventListener('click', () => closeM3Drawer());
  $$('[data-m3-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeM3Drawer(false);
      openHomeTabFromNav(btn.dataset.m3Tab);
    });
  });
  $('#ios-nav-chats')?.addEventListener('click', () => openHomeTabFromNav('chats'));
  $('#ios-nav-requests')?.addEventListener('click', () => {
    if (getActiveWorkspacePanel() === 'requests') openHomeTabFromNav('chats');
    else openHomeTabFromNav('requests');
  });
  $('#ios-nav-people')?.addEventListener('click', () => {
    if (getActiveWorkspacePanel() === 'people') openHomeTabFromNav('chats');
    else openHomeTabFromNav('people');
  });
  $('#ios-nav-settings')?.addEventListener('click', () => {
    if (getActiveWorkspacePanel() === 'settings') openHomeTabFromNav('chats');
    else openHomeTabFromNav('settings');
  });
  $('#discord-add-friends-btn')?.addEventListener('click', () => {
    if (getActiveWorkspacePanel() === 'people') openHomeTabFromNav('chats');
    else openHomeTabFromNav('people');
  });

  $('#contacts-tab').onclick = () => {
    if (getActiveWorkspacePanel() === 'people') closeWorkspacePanel();
    else openPeoplePage(() => refreshInbox());
  };
  $('#requests-tab').onclick = () => {
    if (getActiveWorkspacePanel() === 'requests') closeWorkspacePanel();
    else openRequestsPage('incoming', () => refreshInbox());
  };
  $('#profile-open').onclick = () => openProfileModal(updateUserBadge);
  $('#chats-tab').onclick = () => closeWorkspacePanel();
  $('#settings-open').onclick = () => {
    if (getActiveWorkspacePanel() === 'settings') {
      closeWorkspacePanel();
    } else {
      openHomeTabFromNav('settings');
    }
  };
  const themeToggleBtn = $('#theme-toggle');
  if (themeToggleBtn) {
    themeToggleBtn.onclick = () => setTheme(state.user.theme === 'dark' ? 'aero' : 'dark');
  }

  $('#peer-avatar')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const c = getActiveChat();
    if (c) openAvatarLightbox(c);
  });
  const peerMeta = $('.peer-meta');
  if (peerMeta) {
    peerMeta.addEventListener('pointerdown', (e) => e.preventDefault());
    peerMeta.addEventListener('mousedown', (e) => e.preventDefault());
    peerMeta.addEventListener('click', (e) => {
      if (e.target?.closest?.('[data-streak-open]')) return;
      if ($('#details').classList.contains('hidden')) openDetailsPanel();
      else closeDetailsPanel();
    });
  }
  $('#details-avatar')?.addEventListener('click', () => {
    const c = getActiveChat();
    if (c) openAvatarLightbox(c);
  });

  const leaveMobileConversation = () => {
    const prevId = state.activeChatId;
    if (prevId) setChatDraft(prevId, $('#message-input')?.value || '');
    pendingChatId = '';
    $('#conversation')?.classList.remove('mobile-open');
    if (window.innerWidth <= 700 || isBubbleWindow()) {
      state.activeChatId = null;
      setNativeActiveChat('');
      applyChatTheme();
      renderChats();
    }
  };

  $('#messages')?.addEventListener('scroll', () => {
    const c = getActiveChat();
    const box = $('#messages');
    if (!box) return;
    const curH = box.clientHeight;
    const heightShrank = lastMessagesBoxHeight > 0 && curH < lastMessagesBoxHeight - 6;
    if (!heightShrank) {
      chatPinnedToBottom = isMessagesNearBottom(box, 48);
    }
    lastMessagesBoxHeight = curH;
    if (c && isMessagesNearBottom(box, 65)) {
      c.scrolledUnread = 0;
    }
    updateScrollBottomBtn();
  }, { passive: true });

  $('#scroll-bottom-btn')?.addEventListener('pointerdown', (e) => e.preventDefault());
  $('#scroll-bottom-btn')?.addEventListener('mousedown', (e) => e.preventDefault());
  $('#scroll-bottom-btn')?.addEventListener('click', () => {
    const box = $('#messages');
    const c = getActiveChat();
    if (c) c.scrolledUnread = 0;
    chatPinnedToBottom = true;
    if (box) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
    updateScrollBottomBtn();
  });

  $('#details-nickname-btn')?.addEventListener('click', () => {
    const c = getActiveChat();
    if (!c) return;
    openNicknameModal(c, () => {
      updatePeerHeader();
      renderChats();
      renderMessages({ preserveScroll: true });
      pushNativeSession();
    });
  });

  $('#back-btn').onclick = () => {
    let popCount = 0;
    if (document.querySelector('.chat-more-backdrop')) {
      closeChatMoreMenu(true);
      popCount++;
    }
    if (isEmojiTrayOpen()) {
      closeEmojiTray(true);
      if (window.innerWidth <= 700) popCount++;
    }
    if (!$('#details').classList.contains('hidden')) {
      closeDetailsPanel(true);
      if (window.innerWidth <= 1050) popCount++;
    }
    if (state.chatSearch.open) {
      closeChatSearch();
      $('#chat-search-btn')?.classList.remove('is-active');
      if (window.innerWidth <= 700) popCount++;
    }
    if ($('#conversation').classList.contains('mobile-open')) {
      leaveMobileConversation();
      if (window.innerWidth <= 700) popCount++;
    }
    if (popCount > 0) popUiLayer(popCount);
  };
  $('#details-close').onclick = () => closeDetailsPanel();
  $('#details-back-btn')?.addEventListener('click', () => closeDetailsPanel());
  $('#details-backdrop')?.addEventListener('click', () => closeDetailsPanel());

  document.addEventListener('click', (e) => {
    const streakTrigger = e.target.closest('[data-streak-open]');
    if (streakTrigger) {
      e.stopPropagation();
      const targetChat = getChat(streakTrigger.dataset.streakOpen) || getActiveChat();
      if (targetChat && !targetChat.isImported) {
        openStreakMenuModal(targetChat, { onRestore: () => performStreakRestore(targetChat) });
      }
      return;
    }
    const restoreBtn = e.target.closest('.streak-restore-btn');
    if (!restoreBtn) return;
    const c = getActiveChat();
    if (c) performStreakRestore(c);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const streakTrigger = e.target.closest('[data-streak-open]');
    if (!streakTrigger) return;
    e.preventDefault();
    e.stopPropagation();
    const targetChat = getChat(streakTrigger.dataset.streakOpen) || getActiveChat();
    if (targetChat && !targetChat.isImported) {
      openStreakMenuModal(targetChat, { onRestore: () => performStreakRestore(targetChat) });
    }
  });

  const moreBtn = $('#more-btn');
  if (moreBtn) {
    let lastMoreAt = 0;
    const toggleMore = (e) => {
      const now = Date.now();
      if (e.type === 'touchend') {
        if (e.cancelable) e.preventDefault();
        lastMoreAt = now;
      } else if (now - lastMoreAt < 450) {
        return;
      }
      e.stopPropagation();
      openChatMoreMenu(moreBtn);
    };
    moreBtn.addEventListener('pointerdown', (e) => e.preventDefault());
    moreBtn.addEventListener('mousedown', (e) => e.preventDefault());
    moreBtn.addEventListener('touchend', toggleMore, { passive: false });
    moreBtn.addEventListener('click', toggleMore);
  }

  $('#favorite-btn').onclick = async () => {
    const c = getActiveChat();
    if (!c) return;
    const next = !c.favorite;
    c.favorite = next;
    updatePeerHeader();
    renderChats();
    try {
      await api.setConversationFavorite(c.id, state.user.id, next);
    } catch (error) {
      c.favorite = !next;
      updatePeerHeader();
      renderChats();
      showToast(error.message || 'Could not update favorite');
    }
  };

  $('#unfriend-btn')?.addEventListener('click', async () => {
    const c = getActiveChat();
    if (!c) return;
    try {
      await api.removeFriend(c.peerId);
      showToast(`Removed ${c.name} from friends`);
      $('#details').classList.add('hidden');
      await refreshInbox({ preserveActive: false });
    } catch (error) {
      showToast(error.message || 'Could not remove friend');
    }
  });

  $('#block-btn')?.addEventListener('click', async () => {
    const c = getActiveChat();
    if (!c) return;
    try {
      await api.blockUser(c.peerId);
      showToast(`Blocked ${c.name}`);
      $('#details').classList.add('hidden');
      await refreshInbox({ preserveActive: false });
    } catch (error) {
      showToast(error.message || 'Could not block user');
    }
  });

  const launchCallForChat = (video, targetChat = getActiveChat()) => {
    const c = targetChat;
    if (!c || c.isImported) return;
    closeModal();
    void startLiveCall({
      chat: c,
      currentUserId: state.user.id,
      currentUserName: state.user.name || state.user.username,
      video: Boolean(video),
    });
    void api.createCallInvite(c.id).catch(() => {});
    api.triggerPushNotification({
      conversationId: c.id,
      title: state.user.name || state.user.username,
      body: `${state.user.name || state.user.username} is ${video ? 'video' : 'voice'} calling`,
      tag: `whisper-call-${c.id}`,
      kind: 'call',
    });
  };
  window.WhisperStartCall = (video = false, targetChat = null) => launchCallForChat(Boolean(video), targetChat || getActiveChat());

  $('#call-btn').onclick = async () => {
    const c = getActiveChat();
    if (!c || c.isImported) return;
    openModal(`
      <h2>Call ${esc(getDisplayName(c))}</h2>
      <div class="call-pick-row">
        <button type="button" class="call-pick-icon-btn is-voice" id="call-opt-voice" aria-label="Voice call" title="Voice call">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
        </button>
        <button type="button" class="call-pick-icon-btn is-video" id="call-opt-video" aria-label="Video call" title="Video call">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 8-6 4 6 4V8Z"/><rect width="14" height="12" x="2" y="6" rx="2" ry="2"/></svg>
        </button>
      </div>
    `);
    $('#call-opt-voice').onclick = () => launchCallForChat(false, c);
    $('#call-opt-video').onclick = () => launchCallForChat(true, c);
  };

  const searchBtn = $('#chat-search-btn');
  if (searchBtn) {
    searchBtn.addEventListener('pointerdown', (e) => e.preventDefault());
    searchBtn.addEventListener('mousedown', (e) => e.preventDefault());
    searchBtn.onclick = () => {
      if (state.chatSearch.open) {
        closeChatSearch();
        searchBtn.classList.remove('is-active');
        if (window.innerWidth <= 700) popUiLayer();
      } else {
        openChatSearch();
        searchBtn.classList.add('is-active');
        if (window.innerWidth <= 700) pushUiLayer('search');
      }
      searchBtn.blur();
    };
  }
  $('#chat-search-input')?.addEventListener('input', (e) => runChatSearch(e.target.value));
  $('#chat-search-prev')?.addEventListener('click', () => stepChatSearch(-1));
  $('#chat-search-next')?.addEventListener('click', () => stepChatSearch(1));
  $('#chat-search-close')?.addEventListener('click', () => {
    if (state.chatSearch.open) {
      closeChatSearch();
      $('#chat-search-btn')?.classList.remove('is-active');
      if (window.innerWidth <= 700) popUiLayer();
    }
  });

  const sidebarSearchToggle = $('#sidebar-search-toggle');
  const sidebarSearchBox = $('#sidebar-searchbox');
  if (sidebarSearchToggle && sidebarSearchBox) {
    sidebarSearchToggle.onclick = () => {
      if (getActiveWorkspacePanel()) {
        closeWorkspacePanel();
        if (sidebarSearchBox.classList.contains('hidden')) {
          sidebarSearchBox.classList.remove('hidden');
          sidebarSearchToggle.classList.add('is-active');
          sidebarSearchToggle.setAttribute('aria-expanded', 'true');
          $('#search')?.focus();
          return;
        }
      }
      const opening = sidebarSearchBox.classList.contains('hidden');
      sidebarSearchBox.classList.toggle('hidden', !opening);
      sidebarSearchToggle.classList.toggle('is-active', opening);
      sidebarSearchToggle.setAttribute('aria-expanded', opening ? 'true' : 'false');
      if (opening) {
        $('#search')?.focus();
      } else {
        if ($('#search')) $('#search').value = '';
        if (state.query) {
          state.query = '';
          renderChats();
        }
        sidebarSearchToggle.blur();
      }
    };
  }

  const homePager = $('#home-pager');
  const homeTrack = $('#home-pager-track');
  if (homePager && homeTrack) {
    let swipeStartX = 0;
    let swipeStartY = 0;
    let swipeStartAt = 0;
    let swipeAxis = '';
    let swipeBaseIdx = 0;
    let swipeLastDx = 0;

    homePager.addEventListener('touchstart', (e) => {
      if (window.innerWidth > 700 || e.touches.length !== 1) return;
      if ($('#conversation')?.classList.contains('mobile-open') || $('#modal')?.open) return;
      if (e.target.closest('input[type="range"], input[type="color"], .msg-context-backdrop, .chat-context-backdrop')) return;
      const t = e.touches[0];
      swipeStartX = t.clientX;
      swipeStartY = t.clientY;
      swipeStartAt = performance.now();
      swipeAxis = '';
      swipeLastDx = 0;
      swipeBaseIdx = Math.max(0, HOME_TABS.indexOf(getActiveHomeTab()));
    }, { passive: true });

    homePager.addEventListener('touchmove', (e) => {
      if (window.innerWidth > 700 || e.touches.length !== 1 || !swipeStartAt) return;
      if (swipeAxis === 'y') return;
      const t = e.touches[0];
      const dx = t.clientX - swipeStartX;
      const dy = t.clientY - swipeStartY;
      if (!swipeAxis) {
        if (Math.hypot(dx, dy) < 12) return;
        if (Math.abs(dy) >= Math.abs(dx)) {
          swipeAxis = 'y';
          return;
        }
        if (Math.abs(dx) > Math.abs(dy) * 1.2) {
          swipeAxis = 'x';
          homeTrack.style.transition = 'none';
        } else {
          swipeAxis = 'y';
          return;
        }
      }
      swipeLastDx = dx;
      const w = homePager.clientWidth || window.innerWidth || 1;
      const atStart = swipeBaseIdx === 0 && dx > 0;
      const atEnd = swipeBaseIdx === HOME_TABS.length - 1 && dx < 0;
      const effectiveDx = (atStart || atEnd) ? dx * 0.28 : dx;
      const pct = -(swipeBaseIdx * 25) + (effectiveDx / w) * 25;
      homeTrack.style.transform = `translate3d(${pct}%, 0, 0)`;
    }, { passive: true });

    const finishPagerSwipe = () => {
      if (!swipeStartAt) return;
      const wasX = swipeAxis === 'x';
      const dx = swipeLastDx;
      const dt = Math.max(1, performance.now() - swipeStartAt);
      swipeStartAt = 0;
      swipeAxis = '';
      swipeLastDx = 0;
      if (!wasX) return;
      homeTrack.style.transition = '';
      const w = homePager.clientWidth || window.innerWidth || 1;
      const velocity = Math.abs(dx) / dt;
      let nextIdx = swipeBaseIdx;
      if ((dx < -w * 0.22 || (dx < -28 && velocity > 0.35)) && swipeBaseIdx < HOME_TABS.length - 1) {
        nextIdx = swipeBaseIdx + 1;
      } else if ((dx > w * 0.22 || (dx > 28 && velocity > 0.35)) && swipeBaseIdx > 0) {
        nextIdx = swipeBaseIdx - 1;
      }
      setHomeTab(HOME_TABS[nextIdx]);
    };

    homePager.addEventListener('touchend', finishPagerSwipe, { passive: true });
    homePager.addEventListener('touchcancel', finishPagerSwipe, { passive: true });
    window.addEventListener('resize', () => {
      setHomeTab(getActiveHomeTab(), { fromPop: true });
    });
  }

  $('#search').oninput = (e) => {
    state.query = e.target.value;
    renderChats();
  };

  $$('.filter').forEach((btn) => {
    btn.onclick = () => {
      $$('.filter').forEach((x) => x.classList.remove('active'));
      btn.classList.add('active');
      state.filter = btn.dataset.filter;
      renderChats();
    };
  });

  $('#modal').addEventListener('click', (e) => {
    if (e.target === $('#modal')) closeModal();
  });

  $('#modal').addEventListener('close', () => {
    if (closingModalFromPop) {
      closingModalFromPop = false;
      return;
    }
    popUiLayer();
  });

  window.addEventListener('popstate', () => {
    if (!consumePopLayer()) return;
    if (document.querySelector('dialog.avatar-lightbox-dialog[open]')) {
      closeAvatarLightbox(true);
      return;
    }
    if (document.querySelector('.attach-picker-backdrop')) {
      document.querySelector('.attach-picker-backdrop')?.remove();
      return;
    }
    if (document.querySelector('.chat-more-backdrop')) {
      closeChatMoreMenu(true);
      return;
    }
    if (document.querySelector('.chat-context-backdrop')) {
      closeChatItemMenu(true);
      return;
    }
    if (document.querySelector('.msg-context-backdrop')) {
      closeMessageMenu(true);
      return;
    }
    if ($('#m3-nav-drawer')?.classList.contains('open')) {
      closeM3Drawer(true);
      return;
    }
    if ($('#modal')?.open) {
      closingModalFromPop = true;
      closeModal();
      return;
    }
    if (getActiveWorkspacePanel()) {
      closeWorkspacePanel(true);
      return;
    }
    if (!$('#details').classList.contains('hidden') && window.innerWidth <= 1050) {
      closeDetailsPanel(true);
      return;
    }
    if (isEmojiTrayOpen()) {
      closeEmojiTray(true);
      return;
    }
    if (state.chatSearch.open) {
      closeChatSearch();
      $('#chat-search-btn')?.classList.remove('is-active');
      return;
    }
    if ($('#conversation').classList.contains('mobile-open')) {
      leaveMobileConversation();
    }
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      const chatId = event.data?.type === 'OPEN_CHAT' ? event.data.conversationId : '';
      if (!chatId) return;
      resumeSync({ forceChatId: chatId });
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      resumeSync();
    }
  });

  window.addEventListener('pageshow', (event) => {
    if (event.persisted || document.visibilityState === 'visible') {
      resumeSync();
    }
  });

  window.addEventListener('online', () => {
    resumeSync();
  });

  window.WhisperOnNativeResume = () => resumeSync();
  window.WhisperOnNativeState = (nextState) => {
    window.__WHISPER_WINDOWS_STATE__ = nextState || null;
    window.WhisperOnNativeCapsChanged?.();
    if (nextState?.appVersion) checkAppUpdate();
  };
  window.WhisperCheckAppUpdate = (manual = false) => checkAppUpdate({ manual: Boolean(manual) });
  window.WhisperOnUpdateProgress = (percent, status, message) => {
    const banner = $('#update-banner');
    const textEl = $('#update-banner-text');
    const progEl = $('#update-banner-progress');
    const barEl = $('#update-banner-bar');
    const btn = $('#update-banner-btn');
    if (!banner || !textEl || !btn) return;
    banner.classList.remove('hidden');
    if (message) textEl.textContent = String(message);
    if (status === 'downloading' || status === 'installing') {
      progEl?.classList.remove('hidden');
      if (barEl) barEl.style.width = `${Math.max(0, Math.min(100, Number(percent) || 0))}%`;
      btn.disabled = true;
      btn.textContent = status === 'installing' ? 'Installing…' : `${percent}%`;
    } else if (status === 'permission_required') {
      progEl?.classList.add('hidden');
      btn.disabled = false;
      btn.textContent = 'Retry';
      showToast(message || 'Allow install permission to finish updating');
    } else if (status === 'error') {
      progEl?.classList.add('hidden');
      btn.disabled = false;
      btn.textContent = 'Retry';
      showToast(message || 'Update failed');
    }
  };
  $('#update-banner-btn')?.addEventListener('click', async () => {
    const ver = availableAppUpdate?.version;
    if (!ver) return;
    if (availableAppUpdate?.needsNativeInstaller) {
      const releaseTag = availableAppUpdate.minNativeVersion || ver;
      if (isNativeAndroid()) {
        const url = `https://github.com/zenosama0/whisper-aero/releases/download/v${encodeURIComponent(releaseTag)}/Whisper-Android.apk`;
        startNativeAppUpdate(url, releaseTag);
        return;
      }
      if (isNativeWindows()) {
        const url = `https://github.com/zenosama0/whisper-aero/releases/download/v${encodeURIComponent(releaseTag)}/Whisper.exe`;
        startNativeAppUpdate(url, releaseTag);
        return;
      }
    }
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k.startsWith('whisper-shell-')).map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) await reg.update().catch(() => {});
      }
    } catch {
      // Ignore cache clear error before reload
    }
    try {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('_u', ver);
      window.location.replace(nextUrl.toString());
    } catch {
      window.location.reload();
    }
  });
  $('#update-banner-close')?.addEventListener('click', () => {
    const dismissKey = availableAppUpdate?.needsNativeInstaller
      ? (availableAppUpdate.minNativeVersion || availableAppUpdate.version)
      : availableAppUpdate?.version;
    if (dismissKey) dismissedUpdateVersion = dismissKey;
    $('#update-banner')?.classList.add('hidden');
  });
  $('#update-banner')?.addEventListener('click', (e) => {
    if (e.target === $('#update-banner') && !$('#update-banner-btn')?.disabled) {
      $('#update-banner-close')?.click();
    }
  });
  window.WhisperOpenChat = (chatId) => {
    if (chatId) resumeSync({ forceChatId: String(chatId) });
  };
  window.WhisperAutoAnswerCall = (chatId) => {
    const clean = String(chatId || '').trim();
    if (!clean) return;
    window.__whisperAutoAnswerConvId = clean;
    void resumeSync({ forceChatId: clean }).then(() => {
      if (state.user?.id) void signalCallReady(clean, state.user.id);
    });
  };
  setCallEventRecorder(async (ev) => {
    if (!ev?.conversationId || !state.user?.id) return;
    const payload = `[whisper-call]${JSON.stringify({
      kind: ev.kind === 'video' ? 'video' : 'voice',
      status: ev.status || 'completed',
      duration: Number(ev.duration || 0),
    })}`;
    try {
      await api.sendMessage({
        conversationId: ev.conversationId,
        body: payload,
        peerId: ev.peerId || '',
        memberIds: ev.memberIds?.length ? ev.memberIds : null,
      });
    } catch {
      // Ignore non-critical call log error
    }
  });
  window.WhisperReceiveCapturedPhoto = async (base64, fileName, chatId) => {
    try {
      const bin = atob(String(base64 || ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const file = new File([bytes], fileName || `photo-${Date.now()}.jpg`, { type: 'image/jpeg' });
      await attachCapturedPhotoPayload({ file, chatId: String(chatId || '').trim() });
    } catch {
      showToast('Could not load captured photo');
    }
  };
  window.WhisperReceiveSharedText = (text, targetChatId = '') => {
    const clean = String(text || '').trim();
    if (!clean) return;
    if (targetChatId && targetChatId !== state.activeChatId) {
      pendingSharedText = clean;
      resumeSync({ forceChatId: String(targetChatId) });
      return;
    }
    if (getActiveChat()) {
      const input = $('#message-input');
      if (input) {
        input.value = input.value ? `${input.value}\n${clean}` : clean;
        input.style.height = 'auto';
        input.style.height = `${Math.min(110, input.scrollHeight)}px`;
        syncComposerActionState();
        input.focus({ preventScroll: true });
      }
    } else {
      pendingSharedText = clean;
      showToast('Pick a chat to share text');
    }
  };
  async function attachSharedMediaFiles({ files, chatId }) {
    if (!Array.isArray(files) || !files.length) return;
    if (!state.user?.id || !state.chats.length) {
      pendingSharedFiles = { files, chatId };
      return;
    }
    if (chatId && state.activeChatId !== chatId && getChat(chatId)) {
      await selectChat(chatId, { allowInBubble: true });
    }
    if (!getActiveChat()) {
      pendingSharedFiles = { files, chatId };
      showToast('Pick a chat to send shared photos');
      return;
    }
    await stageAttachmentFiles(files);
  }
  window.WhisperReceiveSharedMedia = async (itemsJson, chatId) => {
    try {
      const items = JSON.parse(String(itemsJson || '[]'));
      if (!Array.isArray(items) || !items.length) return;
      const files = [];
      for (let idx = 0; idx < items.length; idx++) {
        const it = items[idx];
        if (!it?.base64) continue;
        const bin = atob(String(it.base64));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        files.push(new File([bytes], it.fileName || `shared-${idx + 1}.jpg`, { type: it.mimeType || 'image/jpeg' }));
      }
      if (files.length) {
        await attachSharedMediaFiles({ files, chatId: String(chatId || '').trim() });
      }
    } catch {
      showToast('Could not load shared photos');
    }
  };
  window.WhisperUpdateDevInspector = updateDevInspector;
  window.WhisperReloadActiveChatForDebug = async () => {
    const active = getActiveChat();
    if (!active?.id || !state.user?.id || active.isImported) return;
    try {
      const { messages, hasMore } = await api.loadMessages(active.id, state.user.id, {
        includeEventTriggers: isEventTriggersVisible(),
      });
      active.messages = messages;
      active.hasMore = hasMore;
      active.loaded = true;
      renderMessages({ preserveScroll: true });
    } catch {}
  };
  window.WhisperTriggerColdStreakReminderTest = () => runColdStreakReminderCheck({ forceTest: true });
  window.WhisperHandleNativeBack = () => {
    if (document.querySelector('dialog.avatar-lightbox-dialog[open]')) {
      closeAvatarLightbox();
      return true;
    }
    if (document.querySelector('.attach-picker-backdrop')) {
      document.querySelector('.attach-picker-backdrop')?.remove();
      popUiLayer();
      return true;
    }
    if (document.querySelector('.chat-more-backdrop')) {
      closeChatMoreMenu();
      return true;
    }
    if (document.querySelector('.chat-context-backdrop')) {
      closeChatItemMenu();
      return true;
    }
    if (document.querySelector('.msg-context-backdrop')) {
      closeMessageMenu();
      return true;
    }
    if ($('#m3-nav-drawer')?.classList.contains('open')) {
      closeM3Drawer(false);
      return true;
    }
    if ($('#modal')?.open) {
      closeModal();
      return true;
    }
    if (getActiveWorkspacePanel()) {
      closeWorkspacePanel();
      return true;
    }
    if (!$('#details').classList.contains('hidden') && window.innerWidth <= 1050) {
      closeDetailsPanel();
      return true;
    }
    if (isEmojiTrayOpen()) {
      closeEmojiTray();
      return true;
    }
    if (state.chatSearch.open) {
      closeChatSearch();
      $('#chat-search-btn')?.classList.remove('is-active');
      if (window.innerWidth <= 700) popUiLayer();
      return true;
    }
    if ($('#conversation').classList.contains('mobile-open')) {
      leaveMobileConversation();
      popUiLayer();
      return true;
    }
    return false;
  };
}

function applyGlassTuningVars() {
  const opts = state.devOptions || {};
  const opacity = Number.isFinite(Number(opts.glassOpacity)) ? Number(opts.glassOpacity) : 26;
  const blur = Number.isFinite(Number(opts.glassBlur)) ? Number(opts.glassBlur) : 18;
  const refraction = Number.isFinite(Number(opts.liquidRefraction)) ? Number(opts.liquidRefraction) : 22;
  const root = document.documentElement;
  root.style.setProperty('--user-glass-alpha', (opacity / 100).toFixed(2));
  root.style.setProperty('--user-glass-card-alpha', Math.min(0.85, (opacity + 6) / 100).toFixed(2));
  root.style.setProperty('--user-glass-blur', `${blur}px`);
  document.getElementById('liquid-glass-displacement')?.setAttribute('scale', String(refraction));
}

window.WhisperApplyGlassTuning = applyGlassTuningVars;

function setupStackHeightObservers() {
  const root = document.documentElement;
  const pairs = [
    ['shell-top-stack', '--shell-top-h'],
    ['thread-top-stack', '--thread-top-h'],
    ['thread-bottom-stack', '--thread-bottom-h'],
  ];
  const updateAll = () => {
    for (const [id, varName] of pairs) {
      const el = document.getElementById(id);
      if (!el) continue;
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) root.style.setProperty(varName, `${h}px`);
    }
  };
  let rafId = 0;
  const scheduleUpdate = () => {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      updateAll();
    });
  };
  updateAll();
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(scheduleUpdate);
    for (const [id] of pairs) {
      const el = document.getElementById(id);
      if (el) ro.observe(el);
    }
  }
  window.addEventListener('resize', scheduleUpdate);
}

async function bootstrap() {
  applyGlassTuningVars();
  setupStackHeightObservers();
  if (isNativeAndroid()) {
    document.body.classList.add('native-android');
  }
  if (isBubbleWindow()) {
    document.body.classList.add('bubble-mode');
  }
  setTheme(state.user.theme || 'aero');
  document.body.classList.toggle('frosted-bars', Boolean(state.frostedGlass));
  document.body.classList.toggle('liquid-glass', Boolean(state.liquidGlass));
  applyFeatureFlagClasses();
  applyChatTheme();
  if (isFlagEnabled('appLockBiometric') && hasAppLockPin()) {
    showAppLockOverlay();
  }
  setInterval(flushDueScheduledMessages, 10000);
  setInterval(() => runColdStreakReminderCheck({ forceTest: false }), 60000);
  updateDevInspector();
  setInterval(() => {
    if (state.devOptions?.enabled && state.devOptions?.showInspector) updateDevInspector();
  }, 3000);
  setInterval(() => {
    if (document.visibilityState === 'visible' && activeUserId) {
      saveProfileAndInboxSnapshot(activeUserId);
    }
  }, 45000);
  window.addEventListener('pagehide', () => {
    if (activeUserId) saveProfileAndInboxSnapshot(activeUserId);
  });
  let lastHiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      lastHiddenAt = Date.now();
      if (activeUserId) saveProfileAndInboxSnapshot(activeUserId);
    } else if (document.visibilityState === 'visible') {
      flushDueScheduledMessages();
      if (isFlagEnabled('appLockBiometric') && hasAppLockPin() && lastHiddenAt && Date.now() - lastHiddenAt > 60000) {
        showAppLockOverlay();
      }
    }
  });
  updateOfflineBanner();
  window.addEventListener('offline', () => updateOfflineBanner());
  window.addEventListener('online', () => {
    updateOfflineBanner();
    if (state.user?.id) {
      resumeSync();
      void flushPendingOutbox();
    }
  });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  wireEvents();
  setServerThemeSyncHandler((scopeKey, payload) => {
    if (state.user?.id) return api.saveUserThemeToServer(state.user.id, scopeKey, payload);
    return Promise.resolve(false);
  });
  syncComposerActionState();
  void hydrateThemesFromIdb().then(() => applyChatTheme());

  if (!configured) {
    showAuth('login');
    authNotice('Supabase configuration is missing in app-config.js.', true);
    return;
  }

  const webMeta = readWebStoredSessionMeta();
  let paintedOptimistically = false;
  if (webMeta?.userId) {
    try {
      let cachedProf = null;
      try {
        const parsed = JSON.parse(localStorage.getItem(`whisper-profile-cache:${webMeta.userId}`) || 'null');
        if (parsed?.username) cachedProf = parsed;
      } catch {}
      const fallbackName = webMeta.userMeta?.display_name || webMeta.userMeta?.full_name || webMeta.email?.split('@')[0] || 'Whisper user';
      const fallbackUser = webMeta.userMeta?.username || (webMeta.email ? webMeta.email.split('@')[0] : 'user');
      const cachedChats = loadInboxCache(webMeta.userId);
      if (cachedProf || cachedChats.length) {
        state.user = {
          id: webMeta.userId,
          name: cachedProf?.display_name || fallbackName,
          username: cachedProf?.username || fallbackUser,
          about: cachedProf?.about || '',
          theme: state.user.theme || 'aero',
          avatar: cachedProf?.avatar || '',
          avatarPath: cachedProf?.avatarPath || '',
          avatarThumb: cachedProf?.avatarThumb || getCachedAvatarThumb(`me:${webMeta.userId}`) || '',
        };
        if (cachedChats.length) {
          state.chats = cachedChats;
          renderChats();
        }
        updateUserBadge();
        hideBootSplash();
        authGate.classList.add('hidden');
        appShell.style.display = 'flex';
        document.body.classList.add('authenticated');
        setTheme(state.user.theme);
        preloadHomePanels({
          onRefreshInbox: () => refreshInbox({ preserveActive: true }),
          onThemeChange: setTheme,
          onChatThemeChange: () => applyChatTheme(),
          onSignOut: handleSignOut,
          onFeatureFlagChange: handleFeatureFlagChange,
        });
        if (pendingChatId && getChat(pendingChatId)) {
          state.activeChatId = pendingChatId;
          $('#empty-state')?.classList.add('hidden');
          $('#thread')?.classList.remove('hidden');
          if (window.innerWidth <= 700 || isBubbleWindow()) {
            $('#conversation')?.classList.add('mobile-open');
          }
          updatePeerHeader();
          renderChats();
          renderMessages({ forceBottom: true });
        }
        paintedOptimistically = true;
      }
    } catch {}
  }

  if (!paintedOptimistically) {
    appShell.style.display = 'none';
    authGate.classList.add('hidden');
  }

  const bootGuard = setTimeout(() => {
    if (!paintedOptimistically && !bootSplash?.classList.contains('hidden')) {
      showAuth('login');
      authNotice('Connection timed out. Please sign in or retry.', true);
    }
  }, 10000);

  api.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') {
      isRecoveryFlow = true;
      showAuth('recovery');
    } else if (event === 'SIGNED_OUT') {
      setTimeout(async () => {
        if (!isExplicitSignOut && navigator.onLine === false && paintedOptimistically) {
          updateOfflineBanner();
          return;
        }
        if (!isExplicitSignOut && isNativeApp()) {
          const recovered = await syncNewerNativeSessionToWeb({ force: true });
          if (recovered?.user) {
            enterCloud(recovered.user);
            pushNativeSession(recovered);
            return;
          }
        }
        stopRealtime();
    stopMediaSync();
        lockE2eeInMemory();
        if (isExplicitSignOut) {
          clearNativeSession();
        }
        activeUserId = null;
        enteringUserId = null;
        isRecoveryFlow = false;
        resetState();
        showAuth('login');
      }, 0);
    } else if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.user) {
      lastFailedRefreshToken = '';
      if (isRecoveryFlow) {
        showAuth('recovery');
      } else {
        setTimeout(() => {
          enterCloud(session.user);
          pushNativeSession(session);
        }, 0);
      }
    }
  });

  try {
    const syncedSess = await syncNewerNativeSessionToWeb();
    const { data, error } = await withTimeout(
      api.getSession(),
      8000,
      { data: { session: null }, error: null },
    );
    if (error && !syncedSess) throw error;
    let activeUser = syncedSess?.user || data?.session?.user || null;
    if (!activeUser && isNativeApp()) {
      const stored = getNativeStoredSession();
      if (stored?.accessToken && stored?.refreshToken && stored.refreshToken !== lastFailedRefreshToken) {
        const restored = await withTimeout(
          api.setSessionTokens(stored.accessToken, stored.refreshToken).catch(() => null),
          6000,
          null,
        );
        activeUser = restored?.data?.session?.user || restored?.data?.user || null;
      }
    }
    if (isRecoveryFlow) {
      showAuth('recovery');
    } else if (activeUser) {
      await enterCloud(activeUser);
    } else if (paintedOptimistically && navigator.onLine === false) {
      activeUserId = webMeta.userId;
      updateOfflineBanner();
    } else {
      showAuth('login');
    }
  } catch (error) {
    if (paintedOptimistically && !isInvalidAuthError(error)) {
      activeUserId = webMeta.userId;
      updateOfflineBanner();
    } else {
      showAuth('login');
      authNotice(error.message || 'Could not connect to the account service.', true);
    }
  } finally {
    clearTimeout(bootGuard);
  }
}

bootstrap();
