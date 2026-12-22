import * as api from '../api.js?v=78';
import { loadChatHistoryIdb, saveChatHistoryIdb, searchMessagesIdb } from '../idb.js?v=78';
import { extractStickerId, getStickerById } from '../stickers.js?v=78';
import { extractVoiceMeta, quantizeWaveform } from '../voice.js?v=78';
import { canEncryptForPeer, prefetchPeerPublicKeys } from '../e2ee.js?v=78';
import {
  clearNativeNotification,
  getBubbleChatId,
  isBubbleWindow,
  isNativeAndroid,
  nativeCopyText,
  nativeShareText,
  openNativeChatBubble,
} from '../native.js?v=78';
import {
  formatAudioClock,
  isAudioFile,
  isHeicFile,
  isImageFile,
  isVideoFile,
  resolveHeicPreviewUrl,
} from '../media.js?v=78';
import {
  DEFAULT_DOUBLE_TAP_EMOJI,
  DEFAULT_REACTION_PALETTE,
  getActiveChat,
  getChat,
  getChatDraft,
  getDisplayName,
  isEventTriggersVisible,
  isFlagEnabled,
  setChatDraft,
  setPerChatTheme,
  state,
} from '../state.js?v=78';
import {
  $,
  avatarMarkup,
  dayKey,
  esc,
  formatDayLabel,
  formatFileSize,
  formatLastSeen,
  formatRichEscapedText,
  formatTime,
  haptic,
  linkifyEscapedText,
  openModal,
  popUiLayer,
  pushUiLayer,
  safeImageUrl,
  showToast,
} from '../utils.js?v=78';
import { openViewOnceMedia } from '../viewOnce.js?v=78';
import {
  cycleVoicePlaybackSpeed,
  deleteImportedChat,
  filterDisappearingMessages,
  formatDisappearLabel,
  getArchivedChatIds,
  getChatDisappearSeconds,
  getChatFolders,
  getImportedChats,
  getLocalPinnedMessageId,
  getPinnedChatIds,
  getVoicePlaybackSpeed,
  isChatArchived,
  isChatPinned,
  isMessageStarred,
  openAssignFolderModal,
  openFoldersManagerModal,
  setLocalPinnedMessageId,
  toggleArchiveChat,
  togglePinChat,
  toggleStarMessage,
} from '../features.js?v=78';

export function parseSharedThemeMessage(text) {
  const raw = String(text || '').trim();
  if (!raw.startsWith('[whisper-chat-theme]')) return null;
  try {
    const parsed = JSON.parse(raw.slice('[whisper-chat-theme]'.length));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const safeColor = (v) => (/^#[0-9a-fA-F]{3,8}$/.test(String(v || '').trim()) ? String(v).trim() : '');
    const bgDimRaw = Number(parsed.bgDim);
    return {
      v: 1,
      mineBg: safeColor(parsed.mineBg),
      theirsBg: safeColor(parsed.theirsBg),
      chatBg: safeColor(parsed.chatBg),
      bgDim: Number.isFinite(bgDimRaw) ? Math.max(0, Math.min(0.75, bgDimRaw)) : 0.22,
      hasWallpaper: Boolean(parsed.hasWallpaper),
    };
  } catch {
    return null;
  }
}

const MUTE_SVG = '<svg class="mute-svg-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-label="Muted" title="Muted"><path d="M8.56 2.9A7 7 0 0 1 19 9v4m-2 4H2a3 3 0 0 0 2-2.8V9a7 7 0 0 1 .78-3.22"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/><line x1="2" x2="22" y1="2" y2="22"/></svg>';
const E2EE_LOCK_SVG = '<span class="peer-e2ee-lock" title="End-to-end encrypted" aria-label="End-to-end encrypted"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span>';

const PIN_MINI_SVG = '<svg class="inline-meta-svg chat-pin-ico" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
const TIMER_MINI_SVG = '<svg class="inline-meta-svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M9 2h6"/></svg>';
const STAR_MINI_SVG = '<svg class="inline-meta-svg msg-star-ico" width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';

function streakBadgeHtml(streak, convId = '') {
  if (!streak) return '';
  const openAttr = convId ? `role="button" tabindex="0" data-streak-open="${esc(convId)}"` : '';
  if (Number(streak.count) < 3) {
    if (streak.canRestore && Number(streak.brokenCount) >= 3) {
      const bCount = Number(streak.brokenCount);
      return `<span class="streak-badge is-restorable" ${openAttr} title="${esc(`${bCount}-day streak ended · ${streak.restoresLeft} restores left this month`)}" aria-label="Restore ${esc(bCount)} day streak">${bCount}d · Restore</span>`;
    }
    return '';
  }
  const lit = Boolean(streak.lit);
  const title = lit
    ? `${streak.count}-day streak active`
    : `${streak.count}-day streak · Send a message today to keep it lit`;
  return `<span class="streak-badge ${lit ? 'is-lit' : 'is-dim'}" ${openAttr} title="${esc(title)}" aria-label="${esc(streak.count)} day streak"><svg class="streak-flame-svg" width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path class="streak-flame-outer" d="M12.3 2c.5 3.1-1.3 5.2-2.8 7-1.7 2-3.2 3.9-3.2 6.7a5.7 5.7 0 0 0 11.4 0c0-3.5-2-6.2-3.7-8.1-.5 1.5-1.5 2.4-2.6 2.9.8-2.3 1-5.4.9-8.5Z"/><path class="streak-flame-core" d="M12 10.6c-.9 1.6-2.2 2.9-2.2 4.9a2.2 2.2 0 0 0 4.4 0c0-1.9-1-3.3-2.2-4.9Z"/><circle class="streak-flame-spark" cx="16.5" cy="5.5" r="1.1"/></svg><span>${Number(streak.count)}</span></span>`;
}

export function updateStreakRestoreUi(c = getActiveChat()) {
  const bar = $('#streak-restore-bar');
  const detRow = $('#details-streak-row');
  const streak = c && !c.isImported ? c.streak : null;
  const canRestore = Boolean(streak?.canRestore && Number(streak?.brokenCount) >= 3);

  if (bar) {
    if (canRestore) {
      bar.innerHTML = `<span>Your ${Number(streak.brokenCount)}-day streak ended · ${Number(streak.restoresLeft)} of ${Number(streak.restoresMax || 3)} restores left this month</span><button type="button" class="primary-btn streak-restore-btn" id="streak-restore-btn">Restore</button>`;
      bar.classList.remove('hidden');
    } else {
      bar.classList.add('hidden');
      bar.innerHTML = '';
    }
  }

  if (detRow) {
    if (streak && (Number(streak.count) >= 3 || canRestore)) {
      const left = Number(streak.restoresLeft ?? 3);
      const max = Number(streak.restoresMax || 3);
      const label = canRestore
        ? `${Number(streak.brokenCount)}-day streak ended`
        : `${Number(streak.count)}-day streak`;
      detRow.innerHTML = `
        <span class="details-nick-meta">
          <small>Streak</small>
          <strong>${esc(label)} · ${left}/${max} restores left</strong>
        </span>
        <div style="display:flex;gap:6px;flex:none">
          <button type="button" class="secondary-btn" data-streak-open="${esc(c.id)}">Details</button>
          ${canRestore ? '<button type="button" class="primary-btn streak-restore-btn">Restore</button>' : ''}
        </div>
      `;
      detRow.classList.remove('hidden');
    } else {
      detRow.classList.add('hidden');
      detRow.innerHTML = '';
    }
  }
}

export function isMessagesNearBottom(box = $('#messages'), threshold = 110) {
  if (!box) return true;
  return (box.scrollHeight - box.scrollTop - box.clientHeight) < threshold;
}

export function updateScrollBottomBtn() {
  const btn = $('#scroll-bottom-btn');
  const badge = $('#scroll-bottom-badge');
  const box = $('#messages');
  const c = getActiveChat();
  if (!btn || !box || !c) {
    btn?.classList.add('hidden');
    return;
  }
  const distFromBottom = box.scrollHeight - box.scrollTop - box.clientHeight;
  const unread = Number(c.scrolledUnread || 0);
  const show = distFromBottom > 150 || unread > 0;
  btn.classList.toggle('hidden', !show);
  if (badge) {
    badge.textContent = unread > 99 ? '99+' : String(unread);
    badge.classList.toggle('hidden', unread <= 0);
  }
}

let callbacks = {
  onChatSelected: null,
  onRefreshInbox: null,
  onEditNickname: null,
};

const MANUAL_UNREAD_KEY = 'whisper-manual-unread-v1';
function getManualUnreadSet() {
  try {
    const raw = JSON.parse(localStorage.getItem(MANUAL_UNREAD_KEY) || '[]');
    if (Array.isArray(raw)) return new Set(raw.map(String));
  } catch {}
  return new Set();
}
function setManualUnread(chatId, flag) {
  if (!chatId) return;
  const set = getManualUnreadSet();
  if (flag) set.add(String(chatId));
  else set.delete(String(chatId));
  try {
    localStorage.setItem(MANUAL_UNREAD_KEY, JSON.stringify([...set]));
  } catch {}
}

export function closeChatItemMenu(fromPop = false) {
  const existing = document.querySelector('.chat-context-backdrop');
  if (!existing) return;
  existing.remove();
  if (!fromPop) popUiLayer();
}

function openChatItemMenu(chat, anchorRect) {
  if (!chat) return;
  closeChatItemMenu();
  pushUiLayer('chat-item-menu');

  const backdrop = document.createElement('div');
  backdrop.className = 'chat-context-backdrop';
  backdrop.addEventListener('contextmenu', (e) => e.preventDefault());

  const menu = document.createElement('div');
  menu.className = 'chat-context-menu';
  menu.setAttribute('role', 'menu');
  const displayName = getDisplayName(chat);
  const showBubbleBtn = isNativeAndroid() && !isBubbleWindow() && !chat.isImported;
  const isUnread = Number(chat.unread) > 0;
  const pinnedOn = isFlagEnabled('pinnedChats') && isChatPinned(chat.id);
  const archivedOn = isFlagEnabled('archivedChats') && isChatArchived(chat.id);

  menu.innerHTML = `
    <div class="chat-context-title">${esc(displayName)}</div>
    ${chat.isImported ? `
      <button type="button" class="danger" data-chat-ctx="delete-import" role="menuitem">
        <span>Delete imported archive</span>
      </button>
    ` : `
      <button type="button" data-chat-ctx="unread" role="menuitem">
        <span>${isUnread ? 'Mark as read' : 'Mark as unread'}</span>
      </button>
      ${isFlagEnabled('pinnedChats') ? `
        <button type="button" data-chat-ctx="pin" role="menuitem">
          <span>${pinnedOn ? 'Unpin chat' : 'Pin chat'}</span>
        </button>
      ` : ''}
      ${isFlagEnabled('archivedChats') ? `
        <button type="button" data-chat-ctx="archive" role="menuitem">
          <span>${archivedOn ? 'Unarchive chat' : 'Archive chat'}</span>
        </button>
      ` : ''}
      ${isFlagEnabled('chatFolders') ? `
        <button type="button" data-chat-ctx="folder" role="menuitem">
          <span>Add to folder…</span>
        </button>
      ` : ''}
      <button type="button" data-chat-ctx="favorite" role="menuitem">
        <span>${chat.favorite ? 'Remove favorite' : 'Add to favorites'}</span>
      </button>
      <button type="button" data-chat-ctx="mute" role="menuitem">
        <span>${chat.muted ? 'Unmute notifications' : 'Mute notifications'}</span>
      </button>
      ${!chat.isGroup ? `
        <button type="button" data-chat-ctx="nickname" role="menuitem">
          <span>Edit nickname</span>
        </button>
      ` : ''}
      ${showBubbleBtn ? `
        <button type="button" data-chat-ctx="bubble" role="menuitem">
          <span>Pop out bubble</span>
        </button>
      ` : ''}
      ${!chat.isGroup ? `
        <button type="button" class="danger" data-chat-ctx="unfriend" role="menuitem">
          <span>Remove friend</span>
        </button>
      ` : ''}
    `}
  `;

  backdrop.append(menu);
  document.body.append(backdrop);

  const rect = menu.getBoundingClientRect();
  const pad = 12;
  const left = Math.max(pad, Math.min(window.innerWidth - rect.width - pad, (anchorRect?.left || 24) + 12));
  let top = (anchorRect?.bottom || 120) + 6;
  if (top + rect.height > window.innerHeight - pad) {
    top = Math.max(pad, (anchorRect?.top || window.innerHeight / 2) - rect.height - 6);
  }
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;

  const openedAt = performance.now();
  let dismissed = false;
  backdrop.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.chat-context-menu')) return;
    e.preventDefault();
    e.stopPropagation();
    if (dismissed || performance.now() - openedAt < 140) return;
    dismissed = true;
    closeChatItemMenu();
  });

  menu.querySelectorAll('[data-chat-ctx]').forEach((btn) => {
    btn.onclick = async () => {
      const action = btn.dataset.chatCtx;
      haptic(10);
      closeChatItemMenu();
      if (action === 'delete-import') {
        deleteImportedChat(chat.id);
        state.chats = state.chats.filter((x) => x.id !== chat.id);
        if (state.activeChatId === chat.id) {
          state.activeChatId = null;
          $('#thread')?.classList.add('hidden');
          $('#empty-state')?.classList.remove('hidden');
        }
        renderChats();
        showToast('Imported archive removed');
      } else if (action === 'pin') {
        const res = togglePinChat(chat.id);
        if (res.limitReached) {
          showToast('You can pin up to 5 chats');
        } else {
          renderChats();
          showToast(res.pinned ? 'Chat pinned' : 'Chat unpinned');
        }
      } else if (action === 'archive') {
        const archived = toggleArchiveChat(chat.id);
        renderChats();
        showToast(archived ? 'Chat archived' : 'Chat unarchived');
      } else if (action === 'folder') {
        openAssignFolderModal(chat, () => renderChats());
      } else if (action === 'unread') {
        if (isUnread) {
          chat.unread = 0;
          setManualUnread(chat.id, false);
          renderChats();
          if (isFlagEnabled('privacyReadReceipts')) {
            api.markConversationRead(chat.id, state.user.id).then((ts) => {
              if (ts) chat.lastReadAt = ts;
            }).catch(() => {});
          }
        } else {
          chat.unread = 1;
          setManualUnread(chat.id, true);
          renderChats();
        }
      } else if (action === 'favorite') {
        try {
          await api.setConversationFavorite(chat.id, !chat.favorite);
          chat.favorite = !chat.favorite;
          renderChats();
          updatePeerHeader();
          showToast(chat.favorite ? 'Added to favorites' : 'Removed from favorites');
        } catch (err) {
          showToast(err.message || 'Could not update favorite');
        }
      } else if (action === 'mute') {
        try {
          await api.setConversationMuted(chat.id, !chat.muted);
          chat.muted = !chat.muted;
          renderChats();
          updatePeerHeader();
          showToast(chat.muted ? 'Notifications muted' : 'Notifications unmuted');
        } catch (err) {
          showToast(err.message || 'Could not update mute');
        }
      } else if (action === 'nickname') {
        callbacks.onEditNickname?.(chat);
      } else if (action === 'bubble') {
        openNativeChatBubble(chat.id, displayName, chat.avatar || '');
      } else if (action === 'unfriend') {
        if (!window.confirm(`Remove ${displayName} from your friends?`)) return;
        try {
          await api.removeFriend(chat.peerId);
          await callbacks.onRefreshInbox?.();
          showToast('Friend removed');
        } catch (err) {
          showToast(err.message || 'Could not remove friend');
        }
      }
    };
  });
}

let lastBubbleTap = { id: '', time: 0 };

export function initChatUI(handlers) {
  callbacks = { ...callbacks, ...handlers };
}

function highlightMatch(text, term) {
  if (!term) return formatRichEscapedText(text, { markdown: isFlagEnabled('markdownFormatting') });
  const safe = esc(text);
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return safe.replace(new RegExp(`(${escaped})`, 'gi'), '<mark class="search-hit">$1</mark>');
}

function extractFirstUrl(text) {
  const m = String(text || '').match(/https?:\/\/[^\s<>"'`]+/i);
  if (!m) return '';
  return m[0].replace(/[.,!?;:)\]]+$/, '');
}

let showArchivedDrawer = false;

export function renderFilterTabs() {
  const row = $('.filter-row');
  if (!row) return;
  const folders = isFlagEnabled('chatFolders') ? getChatFolders() : [];
  const baseTabs = [
    { id: 'all', label: 'All' },
    { id: 'unread', label: 'Unread' },
    { id: 'favorites', label: 'Favorites' },
    ...folders.map((f) => ({ id: `folder:${f.id}`, label: f.name })),
  ];
  if (!baseTabs.some((t) => t.id === state.filter)) state.filter = 'all';
  row.innerHTML = baseTabs
    .map((t) => `<button class="filter ${state.filter === t.id ? 'active' : ''}" data-filter="${esc(t.id)}">${esc(t.label)}</button>`)
    .join('')
    + (isFlagEnabled('chatFolders') ? '<button type="button" class="filter filter-manage-btn" id="manage-folders-btn" title="Manage folders">+</button>' : '');

  row.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.onclick = () => {
      state.filter = btn.dataset.filter;
      renderFilterTabs();
      renderChats();
    };
  });
  $('#manage-folders-btn', row)?.addEventListener('click', () => {
    openFoldersManagerModal(state.chats, () => {
      renderFilterTabs();
      renderChats();
    });
  });
}

export function renderChats() {
  const list = $('#chat-list');
  if (!list) return;
  renderFilterTabs();

  const baseChats = state.chats.filter((c) => !c.isImported);
  const imported = isFlagEnabled('chatImport') ? getImportedChats() : [];
  const merged = [...baseChats];
  for (const imp of imported) {
    if (!merged.some((c) => c.id === imp.id)) merged.push(imp);
  }
  state.chats = merged;

  const pinIds = isFlagEnabled('pinnedChats') ? getPinnedChatIds() : [];
  const archivedSet = isFlagEnabled('archivedChats') ? new Set(getArchivedChatIds()) : new Set();
  const folders = isFlagEnabled('chatFolders') ? getChatFolders() : [];
  const activeFolder = state.filter.startsWith('folder:')
    ? folders.find((f) => `folder:${f.id}` === state.filter)
    : null;

  const sorted = [...merged].sort((a, b) => {
    const pA = pinIds.indexOf(a.id);
    const pB = pinIds.indexOf(b.id);
    if (pA !== -1 || pB !== -1) {
      if (pA === -1) return 1;
      if (pB === -1) return -1;
      return pA - pB;
    }
    const tA = new Date(a.latestMessage?.createdAt || 0).getTime();
    const tB = new Date(b.latestMessage?.createdAt || 0).getTime();
    return tB - tA;
  });

  const manualUnread = getManualUnreadSet();
  const q = state.query.trim().toLowerCase();
  const filtered = sorted.filter((c) => {
    if (manualUnread.has(c.id) && (!c.unread || c.unread <= 0) && c.id !== state.activeChatId) {
      c.unread = 1;
    }
    const displayName = getDisplayName(c);
    const matchesQuery =
      !q
      || `${displayName} ${c.name} ${c.username} ${c.latestMessage?.text || ''}`.toLowerCase().includes(q);
    const matchesFilter =
      (state.filter === 'all')
      || (state.filter === 'unread' && c.unread > 0)
      || (state.filter === 'favorites' && c.favorite)
      || (activeFolder && activeFolder.chatIds.includes(c.id));
    return matchesQuery && matchesFilter;
  });

  const regularItems = filtered.filter((c) => !archivedSet.has(c.id));
  const archivedItems = filtered.filter((c) => archivedSet.has(c.id));

  const renderRow = (c) => {
    const m = c.latestMessage;
    const online = !c.isGroup && !c.isImported && state.onlineUsers.has(c.peerId);
    const displayName = getDisplayName(c);
    const isPinned = pinIds.includes(c.id);
    const draft = c.id !== state.activeChatId ? getChatDraft(c.id).trim() : '';
    const sharedThemePreview = parseSharedThemeMessage(m?.text);
    const preview = draft
      ? `<span class="chat-draft-tag">Draft:</span> ${esc(draft)}`
      : m?.deletedAt
        ? 'Message deleted'
        : sharedThemePreview
          ? 'Shared a chat theme'
          : m?.file
            ? `${m.file.isViewOnce ? '1× ' : '▣ '}${esc(m.file.name)}`
            : esc(m?.text || 'Start a conversation');
    return `
      <div class="chat-item ${c.id === state.activeChatId ? 'active' : ''}" data-chat="${esc(c.id)}" role="listitem" tabindex="0" aria-current="${c.id === state.activeChatId ? 'true' : 'false'}">
        <div class="avatar-wrap">
          ${avatarMarkup({ ...c, name: displayName })}
          ${online ? '<span class="presence-dot" title="Online"></span>' : ''}
        </div>
        <div class="chat-main">
          <div class="chat-row">
            <span class="chat-name"><span class="chat-name-text">${esc(displayName)}</span>${c.isGroup ? '<span class="chat-tag-pill">Group</span>' : ''}${c.isImported ? '<span class="chat-tag-pill">Imported</span>' : ''}${streakBadgeHtml(c.streak, c.id)}${c.muted ? MUTE_SVG : ''}</span>
            <span class="chat-time">${isPinned ? PIN_MINI_SVG : ''}${esc(m?.time || '')}</span>
          </div>
          <div class="chat-row">
            <span class="chat-preview">${c.favorite ? '★ ' : ''}${preview}</span>
            ${c.unread > 0 ? `<span class="unread-badge">${c.unread > 99 ? '99+' : c.unread}</span>` : ''}
          </div>
        </div>
      </div>
    `;
  };

  let html = regularItems.map(renderRow).join('');
  if (archivedItems.length) {
    html += `
      <button type="button" class="archived-drawer-toggle" id="archived-drawer-toggle">
        <span>Archived (${archivedItems.length})</span>
        <span>${showArchivedDrawer ? '▾' : '▸'}</span>
      </button>
    `;
    if (showArchivedDrawer) {
      html += archivedItems.map(renderRow).join('');
    }
  }
  list.innerHTML = html || '<div class="empty-list">No conversations match this view.</div>';
  if (q.length >= 2 && state.user?.id) {
    const querySnapshot = q;
    void searchMessagesIdb(state.user.id, querySnapshot, 18).then((hits) => {
      if (state.query.trim().toLowerCase() !== querySnapshot || !hits.length) return;
      const existingEmpty = list.querySelector('.empty-list');
      if (existingEmpty) existingEmpty.remove();
      const wrap = document.createElement('div');
      wrap.id = 'search-msg-results';
      wrap.innerHTML = `<div class="search-section-label">Messages</div>` + hits.map((h) => {
        const c = getChat(h.conversationId);
        const title = c ? getDisplayName(c) : 'Conversation';
        return `
          <button type="button" class="search-msg-hit" data-hit-conv="${esc(h.conversationId)}" data-hit-msg="${esc(h.messageId)}">
            <div class="search-msg-hit-top">
              <span>${esc(title)}</span>
              <span>${esc(h.time || '')}</span>
            </div>
            <div class="search-msg-hit-snippet">${esc(h.text)}</div>
          </button>
        `;
      }).join('');
      list.append(wrap);
      wrap.querySelectorAll('.search-msg-hit').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await selectChat(btn.dataset.hitConv);
          const msgEl = $(`[data-msg-id="${CSS.escape(btn.dataset.hitMsg)}"]`);
          msgEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          msgEl?.classList.add('search-row-match');
        });
      });
    });
  }
  $('#archived-drawer-toggle', list)?.addEventListener('click', () => {
    showArchivedDrawer = !showArchivedDrawer;
    renderChats();
  });

  list.querySelectorAll('[data-chat]').forEach((el) => {
    const chatId = el.dataset.chat;
    const chatObj = getChat(chatId);
    let pressTimer = 0;
    let startX = 0;
    let startY = 0;
    let moved = false;
    let longPressFired = false;

    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target.closest('[data-streak-open]')) return;
        e.preventDefault();
        selectChat(chatId);
      }
    });

    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (chatObj) openChatItemMenu(chatObj, el.getBoundingClientRect());
    });

    el.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || !chatObj) return;
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      moved = false;
      longPressFired = false;
      clearTimeout(pressTimer);
      pressTimer = setTimeout(() => {
        if (moved) return;
        longPressFired = true;
        haptic(20);
        openChatItemMenu(chatObj, el.getBoundingClientRect());
      }, 420);
    }, { passive: true });

    el.addEventListener('touchmove', (e) => {
      if (!pressTimer || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (Math.abs(t.clientX - startX) > 12 || Math.abs(t.clientY - startY) > 12) {
        moved = true;
        clearTimeout(pressTimer);
      }
    }, { passive: true });

    el.addEventListener('touchend', () => clearTimeout(pressTimer), { passive: true });
    el.addEventListener('touchcancel', () => clearTimeout(pressTimer), { passive: true });

    el.onclick = (e) => {
      if (longPressFired) {
        longPressFired = false;
        e.preventDefault();
        return;
      }
      selectChat(chatId);
    };
  });

  const reqCount = state.incomingRequests.length;
  const badge = $('#request-count');
  if (badge) {
    badge.textContent = reqCount ? String(reqCount) : '';
    badge.classList.toggle('has-count', reqCount > 0);
  }
  document.querySelectorAll('[data-req-badge]').forEach((el) => {
    el.textContent = reqCount ? String(reqCount) : '';
    el.classList.toggle('has-count', reqCount > 0);
  });
}

export function updatePeerHeader() {
  const c = getActiveChat();
  if (!c) return;
  const displayName = getDisplayName(c);
  const safeAvatar = safeImageUrl(c.avatar);
  const peerAvatar = $('#peer-avatar');
  if (peerAvatar) {
    peerAvatar.textContent = safeAvatar ? '' : c.initial;
    peerAvatar.style.backgroundImage = safeAvatar ? `url('${safeAvatar}')` : '';
    peerAvatar.style.backgroundSize = 'cover';
    peerAvatar.style.backgroundPosition = 'center';
    peerAvatar.style.backgroundColor = c.color;
  }
  const online = !c.isGroup && !c.isImported && state.onlineUsers.has(c.peerId);
  $('.chat-header')?.classList.toggle('is-group', Boolean(c.isGroup));
  $('#peer-name').innerHTML = `<span class="peer-name-text">${esc(displayName)}</span>${streakBadgeHtml(c.streak, c.id)}${c.muted ? MUTE_SVG : ''}`;
  const disappearSec = isFlagEnabled('disappearingMessages') ? getChatDisappearSeconds(c) : 0;
  const disappearPill = disappearSec > 0 ? ` <span class="disappear-pill" title="Disappearing messages active">${TIMER_MINI_SVG} ${esc(formatDisappearLabel(disappearSec))}</span>` : '';
  const encTarget = c.isGroup ? c.memberIds : c.peerId;
  const statusText = c.isImported
    ? 'Imported local archive (read-only)'
    : c.isGroup
      ? `${(c.memberIds?.length || 0) + 1} members`
      : formatLastSeen(c.lastSeenAt, online);
  $('#peer-status').innerHTML = `<i style="background:${c.isGroup ? '#6fa591' : (online ? '#43b581' : '#94a1a5')}"></i> ${esc(statusText)}${!c.isImported && canEncryptForPeer(encTarget) ? E2EE_LOCK_SVG : ''}${disappearPill}`;
  const composerEl = $('#composer');
  if (composerEl) composerEl.classList.toggle('hidden', Boolean(c.isImported));

  const detAvatar = $('#details-avatar');
  if (detAvatar) {
    detAvatar.textContent = safeAvatar ? '' : c.initial;
    detAvatar.style.backgroundImage = safeAvatar ? `url('${safeAvatar}')` : '';
    detAvatar.style.backgroundSize = 'cover';
    detAvatar.style.backgroundPosition = 'center';
    detAvatar.style.backgroundColor = c.color;
  }
  $('#details-name').textContent = displayName;
  const nick = String(state.nicknames?.[c.peerId] || '').trim();
  const realNameEl = $('#details-real-name');
  if (realNameEl) {
    realNameEl.textContent = nick ? `Name: ${c.name}` : '';
    realNameEl.classList.toggle('hidden', !nick);
  }
  const nickValEl = $('#details-nickname-value');
  if (nickValEl) {
    nickValEl.textContent = nick || 'Not set';
  }
  $('#details-handle').textContent = `@${c.username}`;
  $('.about-copy').textContent = c.about || 'No bio yet.';
  $('#favorite-btn').innerHTML = c.favorite ? '★ &nbsp; In favorites' : '☆ &nbsp; Add to favorites';
  updateStreakRestoreUi(c);
}

export async function syncChatMessages(chatId, { reloadSharedMedia = false } = {}) {
  const c = getChat(chatId);
  if (!c || !state.user) return false;
  try {
    const { messages, hasMore } = await api.loadMessages(c.id, state.user.id, { limit: 50 });
    if (!c.loaded) {
      c.messages = messages;
      c.hasMore = hasMore;
      c.loaded = true;
    } else {
      const merged = new Map();
      for (const m of c.messages) {
        if (m && m.id) merged.set(m.id, m);
      }
      for (const m of messages) {
        merged.set(m.id, m);
      }
      c.messages = [...merged.values()].sort(
        (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
      );
      if (!c.hasMore) c.hasMore = hasMore;
    }
    c.latestMessage = c.messages.at(-1) || c.latestMessage;
    void saveChatHistoryIdb(state.user.id, c.id, c.messages);
    if (reloadSharedMedia) {
      c.sharedMedia = await api.loadSharedMedia(c.id).catch(() => c.sharedMedia || []);
    }
    if (state.activeChatId === c.id) {
      const box = $('#messages');
      const nearBottom = isMessagesNearBottom(box);
      const latestAt = c.messages.at(-1)?.createdAt || '';
      const hasUnreadLatest = Boolean(latestAt && (!c.lastReadAt || latestAt > c.lastReadAt));
      if (document.visibilityState === 'visible' && nearBottom && (c.unread > 0 || hasUnreadLatest)) {
        c.unread = 0;
        if (isFlagEnabled('privacyReadReceipts')) {
          api.markConversationRead(c.id, state.user.id).then((ts) => {
            if (ts) c.lastReadAt = ts;
          });
        }
      }
      renderMessages({ preserveScroll: !nearBottom });
      renderChats();
      if (reloadSharedMedia) renderSharedMedia();
    }
    window.WhisperSaveInboxCache?.();
    return true;
  } catch {
    return false;
  }
}

export async function selectChat(chatId, { forceSync = false, allowInBubble = false } = {}) {
  const c = getChat(chatId);
  if (!c) return;

  if (!allowInBubble && isBubbleWindow() && isNativeAndroid()) {
    const currentBubbleId = getBubbleChatId();
    if (currentBubbleId && chatId !== currentBubbleId) {
      const ok = openNativeChatBubble({ ...c, name: getDisplayName(c) });
      showToast(ok ? `Opened ${getDisplayName(c)} in a new bubble` : 'Enable Bubbles for Whisper in Android settings');
      return;
    }
  }

  const prevChatId = state.activeChatId;
  const changed = prevChatId !== chatId;
  if (changed && prevChatId) {
    setChatDraft(prevChatId, $('#message-input')?.value || '');
  }
  state.activeChatId = chatId;
  c.scrolledUnread = 0;
  if (changed) {
    clearComposeContext();
    clearPendingAttachment();
    closeChatSearch();
    const input = $('#message-input');
    if (input) {
      input.value = getChatDraft(chatId);
      input.style.height = 'auto';
      input.style.height = `${Math.min(110, input.scrollHeight)}px`;
    }
  }
  syncComposerActionState();

  callbacks.onChatSelected?.(c.id);

  const wasMobileOpen = $('#conversation').classList.contains('mobile-open');
  $('#empty-state').classList.add('hidden');
  $('#thread').classList.remove('hidden');
  $('#conversation').classList.add('mobile-open');
  if (window.innerWidth <= 700 && !wasMobileOpen) {
    pushUiLayer('chat');
  }

  // Clear OS & native notifications for this chat when opened (skip inside floating bubble windows)
  if (!isBubbleWindow()) {
    clearNativeNotification(chatId);
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready
      .then((reg) => reg.getNotifications({ tag: `whisper-msg-${chatId}` }))
      .then((list) => list.forEach((n) => n.close()))
      .catch(() => {});
  }

  updatePeerHeader();
  updateTypingBanner();
  renderChats();
  if (c.peerId && !canEncryptForPeer(c.peerId)) {
    prefetchPeerPublicKeys([c.peerId], { force: true }).then(() => {
      if (state.activeChatId === c.id) updatePeerHeader();
    }).catch(() => {});
  }

  const needsSync =
    c.loaded &&
    (forceSync ||
      c.unread > 0 ||
      (c.latestMessage && c.latestMessage.id !== c.messages.at(-1)?.id));

  if (!c.loaded) {
    const idbMsgs = await loadChatHistoryIdb(state.user.id, c.id).catch(() => []);
    if (idbMsgs.length) {
      c.messages = idbMsgs;
      c.loaded = true;
      c.latestMessage = idbMsgs.at(-1) || c.latestMessage;
      renderMessages();
    } else {
      $('#messages').innerHTML = '<div class="people-empty">Loading conversation…</div>';
    }
    try {
      const [{ messages, hasMore }, sharedMedia] = await Promise.all([
        api.loadMessages(c.id, state.user.id, { limit: 50 }),
        api.loadSharedMedia(c.id),
      ]);
      c.messages = messages;
      c.hasMore = hasMore;
      c.loaded = true;
      c.sharedMedia = sharedMedia;
      c.latestMessage = messages.at(-1) || c.latestMessage;
      void saveChatHistoryIdb(state.user.id, c.id, c.messages);
    } catch (error) {
      if (!idbMsgs.length) showToast(error.message || 'Could not load messages');
    }
  } else if (needsSync) {
    await syncChatMessages(c.id, { reloadSharedMedia: true });
  }

  setManualUnread(c.id, false);
  const wasUnread = c.unread > 0;
  const lastReadAtBefore = c.lastReadAt || '';
  if (c.unread > 0) {
    c.unread = 0;
    if (isFlagEnabled('privacyReadReceipts')) {
      api.markConversationRead(c.id, state.user.id).then((ts) => {
        if (ts) c.lastReadAt = ts;
      });
    }
    renderChats();
  }
  c.firstUnreadMsgId = '';
  if (wasUnread && c.messages?.length) {
    const firstUnread = c.messages.find(
      (m) => m.from === 'them' && !m.deletedAt && (!lastReadAtBefore || m.createdAt > lastReadAtBefore),
    );
    if (firstUnread) c.firstUnreadMsgId = firstUnread.id;
  }

  renderMessages({ forceBottom: true });
  renderSharedMedia();
}

export function renderSharedMedia() {
  const box = $('#shared-media');
  const c = getActiveChat();
  if (!box || !c) return;
  const media = c.sharedMedia || [];
  if (!media.length) {
    box.innerHTML = '<p class="muted">Photos and videos will appear here</p>';
    return;
  }
  box.innerHTML = `<div class="shared-grid">${media
    .slice(0, 12)
    .map((m) => `<button type="button" class="shared-tile" data-shared-id="${esc(m.id)}" data-shared-type="${esc(m.type)}" data-shared-name="${esc(m.name)}" title="${esc(m.name)}">${isVideoFile(m) ? '▶' : '▧'}</button>`)
    .join('')}</div>`;

  box.querySelectorAll('[data-shared-id]').forEach(async (btn) => {
    const id = btn.dataset.sharedId;
    const type = btn.dataset.sharedType;
    const name = btn.dataset.sharedName;
    const signedUrl = await api.getAttachmentUrl(id);
    if (!signedUrl || !btn.isConnected) return;
    let url = signedUrl;
    if (isHeicFile({ type, name })) {
      const converted = await resolveHeicPreviewUrl(id, signedUrl);
      if (!btn.isConnected) return;
      if (converted) url = converted;
    }
    if (isImageFile({ type, name }) && !isVideoFile({ type, name })) {
      const thumb = document.createElement('img');
      thumb.className = 'shared-thumb';
      thumb.src = url;
      thumb.alt = name;
      thumb.loading = 'lazy';
      thumb.onerror = () => {
        btn.textContent = '▤';
      };
      btn.replaceChildren(thumb);
    }
    btn.onclick = () => openLightbox(url, type, name, id);
  });
}

export function openLightbox(url, mimeType, fileName, attachmentId) {
  const isVideo = isVideoFile({ type: mimeType, name: fileName });
  openModal(`
    <div class="lightbox-wrap">
      ${isVideo
        ? `<video class="lightbox-media" src="${esc(url)}" controls autoplay playsinline></video>`
        : `<img class="lightbox-media" src="${esc(url)}" alt="${esc(fileName || 'Photo')}">`}
      <div class="lightbox-foot">
        <span>${esc(fileName || 'Attachment')}</span>
        ${attachmentId ? `<button class="secondary-btn" type="button" id="lightbox-download">Download</button>` : ''}
      </div>
    </div>
  `);
  const dlBtn = $('#lightbox-download');
  if (dlBtn) {
    dlBtn.onclick = async () => {
      if (dlBtn.disabled) return;
      dlBtn.disabled = true;
      try {
        const result = await api.downloadAttachment(attachmentId, fileName, mimeType || '');
        if (isNativeAndroid()) {
          showToast(result === 'already_saved' ? 'Already saved in Gallery' : 'Saved to Gallery');
        }
      } catch (e) {
        showToast(e.message || 'Download failed');
      } finally {
        dlBtn.disabled = false;
      }
    };
  }
}

async function toggleMessageReaction(msg, emoji) {
  if (!msg || msg.deletedAt || msg.pending) return;
  const reactions = msg.reactions ? msg.reactions.map((r) => ({ ...r })) : [];
  const idx = reactions.findIndex((r) => r.emoji === emoji);
  const mine = idx >= 0 && Boolean(reactions[idx].mine);

  // Optimistic update
  const snapshot = msg.reactions;
  if (mine) {
    if (reactions[idx].count <= 1) reactions.splice(idx, 1);
    else reactions[idx] = { ...reactions[idx], count: reactions[idx].count - 1, mine: false };
  } else if (idx >= 0) {
    reactions[idx] = { ...reactions[idx], count: reactions[idx].count + 1, mine: true };
  } else {
    reactions.push({ emoji, count: 1, mine: true });
  }
  msg.reactions = reactions;
  renderMessages({ preserveScroll: true });

  try {
    await api.toggleReaction(msg.id, emoji, mine);
  } catch (error) {
    msg.reactions = snapshot;
    renderMessages({ preserveScroll: true });
    showToast(error.message || 'Could not save reaction');
  }
}

function startReplyTo(msg, chat) {
  if (!msg || msg.deletedAt) return;
  state.editingMessage = null;
  state.replyingTo = {
    id: msg.id,
    senderName: msg.from === 'me' ? 'You' : getDisplayName(chat),
    text: msg.text || msg.file?.name || 'Attachment',
  };
  renderComposeContext();
  $('#message-input')?.focus({ preventScroll: true });
}

export function closeMessageMenu(fromPop = false) {
  const existing = document.querySelector('.msg-context-backdrop');
  if (!existing) return;
  existing.remove();
  if (!fromPop) popUiLayer();
}

function openMessageMenu(msg, chat, anchorRect) {
  if (!msg || msg.deletedAt) return;
  closeMessageMenu();
  pushUiLayer('menu');

  const wasInputFocused = document.activeElement === $('#message-input');
  const restoreKeyboardIfNeeded = () => {
    if (wasInputFocused && document.activeElement !== $('#message-input')) {
      $('#message-input')?.focus({ preventScroll: true });
    }
  };

  const palette = state.reactionPalette?.length ? state.reactionPalette : DEFAULT_REACTION_PALETTE;
  const mine = msg.from === 'me';
  const backdrop = document.createElement('div');
  backdrop.className = 'msg-context-backdrop';
  backdrop.addEventListener('contextmenu', (e) => e.preventDefault());

  // Keep the top chat header unblurred above the blur layer while catching taps everywhere
  const headerRect = $('.chat-header')?.getBoundingClientRect();
  const minTop = headerRect ? Math.max(8, Math.round(headerRect.bottom)) : 8;
  const blurLayer = document.createElement('div');
  blurLayer.className = 'msg-backdrop-blur';
  blurLayer.style.top = `${minTop}px`;
  backdrop.append(blurLayer);

  const previewText = msg.file
    ? `${msg.file.isViewOnce ? '1× View once · ' : ''}${msg.file.name}${msg.text ? ` — ${msg.text}` : ''}`
    : (msg.text || '');

  const menu = document.createElement('div');
  menu.className = 'msg-context-menu';
  menu.addEventListener('pointerdown', (e) => e.preventDefault());
  menu.addEventListener('mousedown', (e) => e.preventDefault());
  menu.innerHTML = `
    <div class="msg-react-bar" role="group" aria-label="Add reaction">
      ${palette.map((emoji) => {
        const active = msg.reactions?.some((r) => r.emoji === emoji && r.mine);
        return `<button type="button" class="${active ? 'active' : ''}" data-menu-react="${esc(emoji)}">${emoji}</button>`;
      }).join('')}
    </div>
    <div class="msg-spotlight-bubble ${mine ? 'mine' : 'theirs'}">${esc(previewText)}</div>
    <div class="msg-action-bar" role="menu">
      <button type="button" data-menu-action="reply">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/></svg>
        <span>Reply</span>
      </button>
      <button type="button" data-menu-action="copy">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
        <span>Copy</span>
      </button>
      ${isNativeAndroid() && previewText ? `
        <button type="button" data-menu-action="share">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/></svg>
          <span>Share</span>
        </button>
      ` : ''}
      ${mine && !msg.file ? `
        <button type="button" data-menu-action="edit">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
          <span>Edit</span>
        </button>
      ` : ''}
      ${isFlagEnabled('starredMessages') ? `
        <button type="button" data-menu-action="star">
          <span>${isMessageStarred(msg.id) ? '★ Unstar' : '☆ Star'}</span>
        </button>
      ` : ''}
      ${isFlagEnabled('pinnedMessages') && !chat.isImported ? `
        <button type="button" data-menu-action="pin-msg">
          <span>${(chat.pinnedMessageId || getLocalPinnedMessageId(chat.id)) === msg.id ? 'Unpin' : 'Pin in chat'}</span>
        </button>
      ` : ''}
      ${mine ? `
        <button type="button" class="danger" data-menu-action="delete">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
          <span>Delete</span>
        </button>
      ` : ''}
    </div>
  `;

  backdrop.append(menu);
  document.body.append(backdrop);

  // Measure and clamp strictly within the blur container below the header (above open keyboard)
  const bdRect = blurLayer.getBoundingClientRect();
  const rect = menu.getBoundingClientRect();
  const vv = window.visualViewport;
  const viewBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const pad = 10;
  const availHeight = Math.max(120, Math.min(viewBottom, bdRect.bottom) - bdRect.top);
  const centerX = anchorRect.left - bdRect.left + anchorRect.width / 2;
  const left = Math.max(pad, Math.min(bdRect.width - rect.width - pad, centerX - rect.width / 2));
  let top = anchorRect.top - bdRect.top - 52;
  if (top + rect.height > availHeight - pad) {
    top = availHeight - rect.height - pad;
  }
  top = Math.max(pad, top);

  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(minTop + top)}px`;

  const onKey = (e) => {
    if (e.key === 'Escape') {
      closeMessageMenu();
      document.removeEventListener('keydown', onKey);
      restoreKeyboardIfNeeded();
    }
  };
  document.addEventListener('keydown', onKey);

  const openedAt = performance.now();
  let dismissed = false;
  backdrop.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.msg-react-bar, .msg-action-bar, .msg-spotlight-bubble')) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (dismissed || performance.now() - openedAt < 140) return;
    dismissed = true;
    closeMessageMenu();
    document.removeEventListener('keydown', onKey);
    restoreKeyboardIfNeeded();
  });

  menu.querySelectorAll('[data-menu-react]').forEach((btn) => {
    let reacted = false;
    const handleReact = (e) => {
      if (reacted) return;
      reacted = true;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      haptic(10);
      closeMessageMenu();
      document.removeEventListener('keydown', onKey);
      toggleMessageReaction(msg, btn.dataset.menuReact);
      restoreKeyboardIfNeeded();
    };
    btn.addEventListener('touchend', handleReact, { passive: false });
    btn.addEventListener('click', handleReact);
  });

  menu.querySelectorAll('[data-menu-action]').forEach((btn) => {
    btn.onclick = async () => {
      const action = btn.dataset.menuAction;
      haptic(10);
      closeMessageMenu();
      document.removeEventListener('keydown', onKey);
      if (action === 'star') {
        const sender = msg.from === 'me' ? 'You' : (msg.senderName || getDisplayName(chat));
        const starred = toggleStarMessage(msg, getDisplayName(chat), sender);
        renderMessages({ preserveScroll: true });
        showToast(starred ? 'Message starred' : 'Removed from starred');
      } else if (action === 'pin-msg') {
        const curPinned = chat.pinnedMessageId || getLocalPinnedMessageId(chat.id);
        const nextPinId = curPinned === msg.id ? null : msg.id;
        chat.pinnedMessageId = nextPinId;
        setLocalPinnedMessageId(chat.id, nextPinId);
        api.setConversationPinnedMessage(chat.id, nextPinId).catch(() => {});
        renderMessages({ preserveScroll: true });
        showToast(nextPinId ? 'Message pinned in chat' : 'Message unpinned');
      } else if (action === 'reply') {
        startReplyTo(msg, chat);
      } else if (action === 'copy') {
        const textToCopy = msg.text || msg.file?.name || '';
        if (nativeCopyText(textToCopy)) {
          showToast('Copied to clipboard');
        } else {
          try {
            await navigator.clipboard.writeText(textToCopy);
            showToast('Copied to clipboard');
          } catch {
            showToast('Copy is unavailable here');
          }
        }
        restoreKeyboardIfNeeded();
      } else if (action === 'share') {
        nativeShareText(chat?.name || 'Whisper', msg.text || msg.file?.name || '');
        restoreKeyboardIfNeeded();
      } else if (action === 'edit') {
        state.replyingTo = null;
        state.editingMessage = { id: msg.id, conversationId: chat.id, text: msg.text };
        renderComposeContext();
        const input = $('#message-input');
        if (input) {
          input.value = msg.text;
          input.focus({ preventScroll: true });
        }
      } else if (action === 'delete') {
        try {
          await api.deleteMessage(msg.id);
        } catch (error) {
          showToast(error.message || 'Could not delete message');
        }
        restoreKeyboardIfNeeded();
      }
    };
  });
}

function buildDownloadCard(id, name, size = '') {
  const card = document.createElement('div');
  card.className = 'attachment-card';
  card.innerHTML = `
    <span class="file-symbol" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/></svg></span>
    <span class="file-info">
      <span class="file-name">${esc(name)}</span><br>
      <span class="file-size">${esc(size || 'Tap Download to open')}</span>
    </span>
    <button class="download-btn" type="button" data-download="${esc(id)}" data-filename="${esc(name)}">Download</button>
  `;
  const btn = card.querySelector('[data-download]');
  if (btn) {
    btn.onclick = async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const result = await api.downloadAttachment(id, name);
        if (isNativeAndroid()) {
          showToast(result === 'already_saved' ? 'Already saved in Gallery' : 'Saved');
        }
      } catch (error) {
        showToast(error.message || 'Download failed');
      } finally {
        btn.disabled = false;
      }
    };
  }
  return card;
}

let activeChatAudio = null;

function isSameCluster(a, b) {
  if (!a || !b || a.deletedAt || b.deletedAt) return false;
  if (a.from !== b.from) return false;
  if (dayKey(a.createdAt) !== dayKey(b.createdAt)) return false;
  const diff = Math.abs(new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return diff <= 3 * 60 * 1000;
}

export function renderMessages({ preserveScroll = false, forceBottom = false } = {}) {
  const c = getActiveChat();
  const box = $('#messages');
  if (!c || !box) return;

  const wasNearBottom = isMessagesNearBottom(box);
  const prevHeight = box.scrollHeight;
  const prevTop = box.scrollTop;
  const searchTerm = state.chatSearch.open ? state.chatSearch.term.trim() : '';

  let lastDay = '';
  const chunks = [];

  if (c.hasMore && c.messages.length >= 50) {
    chunks.push(`<div class="load-more-wrap"><button type="button" class="secondary-btn load-more-btn" id="load-older-btn">${c.loadingMore ? 'Loading…' : 'Load older messages'}</button></div>`);
  }

  if (!c.messages.length) {
    chunks.push('<div class="people-empty">No messages yet. Say hello!</div>');
  }

  const peerDisplayName = getDisplayName(c);
  const rawMessages = c.messages || [];
  let visibleMessages = isEventTriggersVisible()
    ? rawMessages
    : rawMessages.filter((m) => !api.isNotifyControlBody(m.text));
  if (isFlagEnabled('disappearingMessages') && !c.isImported) {
    const { visible, expiredOwnIds } = filterDisappearingMessages(c, rawMessages);
    visibleMessages = visible;
    if (expiredOwnIds.length) {
      expiredOwnIds.slice(0, 5).forEach((mid) => api.deleteMessage(mid).catch(() => {}));
    }
  }

  const pinnedBar = $('#pinned-msg-bar');
  if (pinnedBar) {
    const pinnedId = isFlagEnabled('pinnedMessages') ? (c.pinnedMessageId || getLocalPinnedMessageId(c.id)) : null;
    const pinnedMsg = pinnedId ? visibleMessages.find((m) => m.id === pinnedId && !m.deletedAt) : null;
    if (pinnedMsg) {
      pinnedBar.classList.remove('hidden');
      const snippet = pinnedMsg.text || (pinnedMsg.file ? pinnedMsg.file.name : 'Pinned message');
      pinnedBar.innerHTML = `
        <button type="button" class="pinned-msg-jump" id="pinned-msg-jump">
          <strong>Pinned</strong>
          <span>${esc(snippet)}</span>
        </button>
        <button type="button" class="pinned-msg-unpin" id="pinned-msg-unpin" aria-label="Unpin">×</button>
      `;
      $('#pinned-msg-jump', pinnedBar).onclick = () => {
        const el = box.querySelector(`[data-msg-id="${CSS.escape(pinnedMsg.id)}"]`);
        if (el) {
          el.scrollIntoView({ block: 'center', behavior: 'smooth' });
          el.classList.add('search-active-bubble');
          setTimeout(() => el.classList.remove('search-active-bubble'), 1400);
        }
      };
      $('#pinned-msg-unpin', pinnedBar).onclick = () => {
        c.pinnedMessageId = null;
        setLocalPinnedMessageId(c.id, null);
        api.setConversationPinnedMessage(c.id, null).catch(() => {});
        renderMessages({ preserveScroll: true });
      };
    } else {
      pinnedBar.classList.add('hidden');
      pinnedBar.innerHTML = '';
    }
  }

  const speedVal = getVoicePlaybackSpeed();
  for (let i = 0; i < visibleMessages.length; i++) {
    const m = visibleMessages[i];
    if (c.firstUnreadMsgId && m.id === c.firstUnreadMsgId) {
      chunks.push('<div class="unread-divider" id="unread-divider"><span>Unread messages</span></div>');
    }
    const dk = dayKey(m.createdAt);
    if (dk && dk !== lastDay) {
      lastDay = dk;
      chunks.push(`<div class="day-label">${esc(formatDayLabel(m.createdAt))}</div>`);
    }

    if (api.isNotifyControlBody(m.text)) {
      const mineCtrl = m.from === 'me';
      const nowParsed = api.parseNotifyNowBody(m.text);
      const ackParsed = api.parseNotifyAckBody(m.text);
      let badge = mineCtrl ? 'OUTGOING TRIGGER' : 'INCOMING TRIGGER';
      let summary = '';
      let stepsHtml = '';
      if (nowParsed) {
        const meta = nowParsed.meta;
        const metaBits = meta
          ? `from=${meta.from || '?'} web=${meta.webVer || '?'} apk=${meta.apkVer || 'none'}`
          : 'no sender meta';
        summary = `${nowParsed.durationSec}s · ping ${nowParsed.pingId.slice(0, 12)} · ${metaBits}`;
      } else if (ackParsed) {
        badge = mineCtrl ? 'SENT DIAGNOSTIC ACK' : 'RECEIVER DIAGNOSTIC ACK';
        const d = ackParsed.diag;
        const envStr = d
          ? `${d.platform || '?'} · web=${d.webVer || '?'} · apk=${d.apkVer || 'none'}${d.visibility ? ` · ${d.visibility}` : ''}${d.foreground !== undefined ? ` · fg=${d.foreground}` : ''}`
          : 'no diagnostic payload';
        summary = `${ackParsed.status.toUpperCase()} (${ackParsed.mode}, ${ackParsed.durationSec}s) · ${envStr}`;
        if (Array.isArray(d?.steps) && d.steps.length) {
          stepsHtml = `<ul class="event-trigger-steps">${d.steps.map((st) => {
            const stStatus = st?.status === 'err' ? 'err' : (st?.status === 'skip' ? 'skip' : 'ok');
            return `<li><span class="et-pill et-${stStatus}">${stStatus.toUpperCase()}</span><strong>${esc(st?.step || '')}</strong><span>${esc(st?.detail || '')}</span></li>`;
          }).join('')}</ul>`;
        }
      }
      chunks.push(`
        <div class="event-trigger-card ${mineCtrl ? 'is-out' : 'is-in'}" data-msg-id="${esc(m.id)}">
          <div class="event-trigger-head">
            <span class="event-trigger-badge">${esc(badge)}</span>
            <span class="event-trigger-time">${esc(m.time || '')}</span>
          </div>
          <div class="event-trigger-summary">${esc(summary)}</div>
          ${stepsHtml}
          <code class="event-trigger-raw">${esc(m.text)}</code>
        </div>
      `);
      continue;
    }

    const mine = m.from === 'me';
    const clusterPrev = isSameCluster(visibleMessages[i - 1], m);
    const clusterNext = isSameCluster(m, visibleMessages[i + 1]);
    const isMatch = searchTerm && !m.deletedAt && m.text?.toLowerCase().includes(searchTerm.toLowerCase());
    const activeMatchId = state.chatSearch.matchIds[state.chatSearch.activeIndex];
    const isActiveMatch = activeMatchId === m.id;

    let bodyHtml = '';
    if (m.deletedAt) {
      bodyHtml = '<div class="message-bubble deleted-bubble">This message was deleted</div>';
    } else {
      const replyHtml = m.replyPreview
        ? `<button type="button" class="reply-quote" data-jump-msg="${esc(m.replyPreview.id)}"><strong>${esc(m.replyPreview.senderId === state.user.id ? 'You' : peerDisplayName)}</strong><span>${esc(m.replyPreview.text)}</span></button>`
        : '';

      let mediaHtml = '';
      if (m.file) {
        if (m.file.isViewOnce) {
          if (mine) {
            mediaHtml = `<div class="view-once-card sent"><span>1×</span><div><strong>View-once ${isVideoFile(m.file) ? 'video' : isImageFile(m.file) ? 'photo' : isAudioFile(m.file) ? 'voice note' : 'file'}</strong><small>${m.file.downloaded ? 'Opened by recipient' : 'Sent · waiting to open'}</small></div></div>`;
          } else if (m.file.downloaded) {
            mediaHtml = `<div class="view-once-card opened"><span>1×</span><div><strong>Opened</strong><small>View-once media removed</small></div></div>`;
          } else {
            mediaHtml = `<button type="button" class="view-once-card incoming" data-open-vo="${esc(m.id)}"><span>1×</span><div><strong>Tap to view once</strong><small>${esc(m.file.name)} · ${esc(m.file.size)}</small></div></button>`;
          }
        } else if (isAudioFile(m.file)) {
          const vMeta = extractVoiceMeta(m.text);
          const wfBars = vMeta?.waveform || quantizeWaveform([0.3, 0.7, 0.5, 0.9, 0.4, 0.8, 0.6, 0.35], 32);
          const barsHtml = wfBars
            .map((h, idx) => `<span class="voice-waveform-bar" data-wf-idx="${idx}" style="height:${Math.max(16, Math.round((h / 100) * 24))}px"></span>`)
            .join('');
          mediaHtml = `
            <div class="audio-msg-card" data-audio-id="${esc(m.file.id)}" data-audio-name="${esc(m.file.name)}" data-audio-size="${esc(m.file.size)}">
              <button type="button" class="audio-play-btn" aria-label="Play voice message" disabled>
                <svg class="ico-play" width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>
                <svg class="ico-pause hidden" width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
              </button>
              <div class="audio-wave-col">
                <div class="voice-waveform-bars" role="slider" aria-label="Voice waveform" tabindex="0">${barsHtml}</div>
                <input type="range" class="audio-seek hidden" min="0" max="100" value="0" aria-label="Seek voice message" disabled>
                <div class="audio-meta-row">
                  <span class="audio-clock">${vMeta?.durationSec ? formatAudioClock(vMeta.durationSec) : '0:00'}</span>
                  <span class="audio-size">${esc(m.file.size)}</span>
                  ${isFlagEnabled('voicePlaybackSpeed') ? `<button type="button" class="audio-speed-btn" title="Playback speed">${speedVal}×</button>` : ''}
                </div>
              </div>
              <button class="audio-dl-btn" type="button" data-download="${esc(m.file.id)}" data-filename="${esc(m.file.name)}" data-mimetype="${esc(m.file.type || 'audio/webm')}" title="Download audio" aria-label="Download audio">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
              </button>
              <audio preload="metadata"></audio>
            </div>
          `;
        } else if (isImageFile(m.file) || isVideoFile(m.file)) {
          const isVid = isVideoFile(m.file);
          const isHeic = isHeicFile(m.file);
          const cached = state.mediaUrlCache.get(m.file.id);
          const url = cached && cached.expiresAt > Date.now() ? cached.url : '';
          if (url && !isHeic) {
            mediaHtml = isVid
              ? `<video class="attachment-video" src="${esc(url)}" controls preload="metadata" playsinline data-media-fallback-id="${esc(m.file.id)}" data-media-fallback-name="${esc(m.file.name)}" data-media-fallback-size="${esc(m.file.size)}"></video>`
              : `<img class="attachment-image clickable-media" src="${esc(url)}" alt="${esc(m.file.name)}" data-lightbox-id="${esc(m.file.id)}" data-lightbox-type="${esc(m.file.type)}" data-lightbox-name="${esc(m.file.name)}" data-media-fallback-id="${esc(m.file.id)}" data-media-fallback-name="${esc(m.file.name)}" data-media-fallback-size="${esc(m.file.size)}">`;
          } else {
            mediaHtml = `<div class="media-slot" data-media-id="${esc(m.file.id)}" data-media-type="${esc(m.file.type)}" data-media-name="${esc(m.file.name)}" data-media-size="${esc(m.file.size)}">${isHeic ? 'Converting HEIC photo…' : `Loading ${isVid ? 'video' : 'photo'}…`}</div>`;
          }
        } else {
          mediaHtml = `
            <div class="attachment-card">
              <span class="file-symbol" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/></svg></span>
              <span class="file-info">
                <span class="file-name">${esc(m.file.name)}</span><br>
                <span class="file-size">${esc(m.file.size)}</span>
              </span>
              <button class="download-btn" type="button" data-download="${esc(m.file.id)}" data-filename="${esc(m.file.name)}" data-mimetype="${esc(m.file.type || '')}">Download</button>
            </div>
          `;
        }
      }

      const sharedTheme = parseSharedThemeMessage(m.text);
      if (sharedTheme) {
        const canvasBg = sharedTheme.chatBg || '#f7f9f8';
        const mineTint = sharedTheme.mineBg || '#70a993';
        const theirsTint = sharedTheme.theirsBg || '#ffffff';
        const wpCached = m.file?.id ? state.mediaUrlCache.get(m.file.id) : null;
        const wpUrl = wpCached && wpCached.expiresAt > Date.now() ? wpCached.url : '';
        const wpBgStyle = wpUrl
          ? `background-image: linear-gradient(rgba(0,0,0,${sharedTheme.bgDim}), rgba(0,0,0,${sharedTheme.bgDim})), url('${esc(wpUrl)}'); background-size: cover; background-position: center;`
          : `background: ${esc(canvasBg)};`;
        bodyHtml = `
          <div class="message-bubble shared-theme-bubble ${isActiveMatch ? 'search-active-bubble' : ''}">
            ${replyHtml}
            <div class="shared-theme-card">
              <div class="shared-theme-mini ${m.file?.id ? 'has-wp-slot' : ''}" style="${wpBgStyle}" ${m.file?.id ? `data-shared-wp-id="${esc(m.file.id)}" data-shared-wp-dim="${esc(String(sharedTheme.bgDim))}"` : ''}>
                <span class="shared-theme-mini-bubble theirs" style="background:${esc(theirsTint)};color:#13211e">Hey!</span>
                <span class="shared-theme-mini-bubble mine" style="background:${esc(mineTint)};color:#ffffff">Our theme</span>
              </div>
              <div class="shared-theme-meta">
                <strong>Chat theme shared</strong>
                <span>${m.file?.id || sharedTheme.hasWallpaper ? 'Custom bubble colors & wallpaper' : 'Custom bubble colors & canvas'}</span>
              </div>
              <button type="button" class="primary-btn shared-theme-apply-btn" data-apply-shared-theme="${esc(m.id)}">Apply theme</button>
            </div>
          </div>
        `;
      } else if (typeof m.text === 'string' && m.text.startsWith('[whisper-call]')) {
        let callData = { kind: 'voice', status: 'completed', duration: 0 };
        try { callData = { ...callData, ...JSON.parse(m.text.slice('[whisper-call]'.length)) }; } catch {}
        const isMissed = callData.status === 'missed' || callData.status === 'declined';
        const durLabel = callData.duration > 0 ? formatAudioClock(callData.duration) : '';
        const title = `${callData.kind === 'video' ? 'Video' : 'Voice'} call`;
        const sub = isMissed ? 'Missed call' : (durLabel || 'Completed');
        const callSvg = callData.kind === 'video'
          ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 8-6 4 6 4V8Z"/><rect width="14" height="12" x="2" y="6" rx="2" ry="2"/></svg>'
          : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>';
        bodyHtml = `
          <div class="call-event-card ${isMissed ? 'missed' : ''}">
            <span class="call-event-icon">${callSvg}</span>
            <div class="call-event-meta">
              <span class="call-event-title">${esc(title)}</span>
              <span class="call-event-sub">${esc(sub)}</span>
            </div>
            <button type="button" class="call-event-callback" data-call-back="${esc(callData.kind)}">Call</button>
          </div>
        `;
      } else if (extractStickerId(m.text) && getStickerById(extractStickerId(m.text))) {
        const sticker = getStickerById(extractStickerId(m.text));
        bodyHtml = `<div class="sticker-msg-wrap">${replyHtml}<div class="sticker-msg-svg">${sticker.svg}</div></div>`;
      } else {
        const cleanBodyText = extractVoiceMeta(m.text) ? '' : m.text;
        const textHtml = cleanBodyText ? `<div class="message-text">${highlightMatch(cleanBodyText, searchTerm)}</div>` : '';
        const firstUrl = isFlagEnabled('linkPreviews') && cleanBodyText ? extractFirstUrl(cleanBodyText) : '';
        const previewSlotHtml = firstUrl
          ? `<div class="link-preview-slot" data-link-preview="${esc(firstUrl)}"></div>`
          : '';
        bodyHtml = `<div class="message-bubble ${isActiveMatch ? 'search-active-bubble' : ''}">${replyHtml}${mediaHtml}${textHtml}${previewSlotHtml}</div>`;
      }
    }

    const reactionsHtml = (m.reactions || [])
      .map((r) => `<button class="reaction-chip ${r.mine ? 'mine-reaction' : ''}" type="button" data-emoji="${esc(r.emoji)}" data-reaction-message="${esc(m.id)}">${esc(r.emoji)}${r.count > 1 ? ` ${r.count}` : ''}</button>`)
      .join('');

    const isSeen = mine && c.peerLastReadAt && m.createdAt && new Date(c.peerLastReadAt) >= new Date(m.createdAt);
    const ticks = mine ? (m.queued ? '<span class="msg-queued-badge">Queued</span>' : m.pending ? '\u23F3' : isSeen ? '✓✓' : '✓') : '';
    const isStarred = isFlagEnabled('starredMessages') && isMessageStarred(m.id);
    const showMeta = !clusterNext || Boolean(m.editedAt) || Boolean(m.pending) || isStarred;
    const senderLabel = mine ? (state.user.name || state.user.username) : (c.isGroup ? (m.senderName || 'Member') : peerDisplayName);
    const groupSenderTag = !mine && c.isGroup && !clusterPrev ? `<div class="group-sender-name">${esc(senderLabel)}</div>` : '';
    const avatarHtml = mine
      ? `<span class="cozy-mine-avatar">${clusterPrev ? '<span class="mini-avatar-spacer" aria-hidden="true"></span>' : avatarMarkup(state.user, 'mini-avatar')}</span>`
      : (clusterPrev ? '<span class="mini-avatar-spacer" aria-hidden="true"></span>' : avatarMarkup({ ...c, name: senderLabel }, 'mini-avatar'));
    const cozyHeadHtml = !clusterPrev
      ? `<div class="msg-cozy-head"><strong class="msg-cozy-author">${esc(senderLabel)}</strong><span class="msg-cozy-time">${esc(m.time || formatTime(m.createdAt))}${m.editedAt ? ' · edited' : ''}</span></div>`
      : '';

    chunks.push(`
      <div class="message-row ${mine ? 'mine' : 'theirs'} ${clusterPrev ? 'cluster-prev' : ''} ${clusterNext ? 'cluster-next' : ''} ${isMatch ? 'search-row-match' : ''}" data-msg-id="${esc(m.id)}">
        <span class="swipe-reply-hint" aria-hidden="true">↩</span>
        ${avatarHtml}
        <div class="message-wrap">
          ${cozyHeadHtml}
          ${groupSenderTag}
          ${bodyHtml}
          ${reactionsHtml ? `<div class="message-reactions">${reactionsHtml}</div>` : ''}
          ${showMeta ? `<div class="message-meta">${isStarred ? STAR_MINI_SVG : ''}${esc(m.time || formatTime(m.createdAt))}${m.editedAt ? ' · edited' : ''} ${ticks}</div>` : ''}
        </div>
      </div>
    `);
  }

  box.innerHTML = chunks.join('');

  box.querySelectorAll('[data-media-fallback-id]').forEach((el) => {
    el.onerror = () => {
      if (!el.isConnected) return;
      el.replaceWith(
        buildDownloadCard(
          el.dataset.mediaFallbackId,
          el.dataset.mediaFallbackName || 'Attachment',
          el.dataset.mediaFallbackSize || '',
        ),
      );
    };
  });

  box.querySelectorAll('[data-media-id]').forEach(async (slot) => {
    const id = slot.dataset.mediaId;
    const type = slot.dataset.mediaType;
    const name = slot.dataset.mediaName;
    const size = slot.dataset.mediaSize || '';
    const signedUrl = await api.getAttachmentUrl(id);
    if (!slot.isConnected) return;
    if (!signedUrl) {
      slot.replaceWith(buildDownloadCard(id, name, size));
      return;
    }
    if (isVideoFile({ type, name })) {
      const video = document.createElement('video');
      video.className = 'attachment-video';
      video.src = signedUrl;
      video.controls = true;
      video.preload = 'metadata';
      video.playsInline = true;
      video.onerror = () => {
        if (video.isConnected) video.replaceWith(buildDownloadCard(id, name, size));
      };
      slot.replaceWith(video);
      return;
    }
    let displayUrl = signedUrl;
    if (isHeicFile({ type, name })) {
      const converted = await resolveHeicPreviewUrl(id, signedUrl);
      if (!slot.isConnected) return;
      if (converted) {
        displayUrl = converted;
      } else {
        slot.replaceWith(buildDownloadCard(id, name, size));
        return;
      }
    }
    const img = document.createElement('img');
    img.className = 'attachment-image clickable-media';
    img.src = displayUrl;
    img.alt = name;
    img.onerror = () => {
      if (img.isConnected) img.replaceWith(buildDownloadCard(id, name, size));
    };
    img.onclick = () => openLightbox(displayUrl, type, name, id);
    slot.replaceWith(img);
  });

  box.querySelectorAll('[data-audio-id]').forEach(async (card) => {
    const id = card.dataset.audioId;
    const playBtn = card.querySelector('.audio-play-btn');
    const seek = card.querySelector('.audio-seek');
    const clock = card.querySelector('.audio-clock');
    const audio = card.querySelector('audio');
    if (!id || !playBtn || !seek || !clock || !audio) return;

    const url = await api.getAttachmentUrl(id);
    if (!card.isConnected) return;
    if (!url) {
      clock.textContent = 'Unavailable';
      return;
    }
    audio.src = url;
    audio.playbackRate = isFlagEnabled('voicePlaybackSpeed') ? getVoicePlaybackSpeed() : 1;
    playBtn.disabled = false;
    seek.disabled = false;

    const speedBtn = card.querySelector('.audio-speed-btn');
    if (speedBtn) {
      speedBtn.onclick = (e) => {
        e.stopPropagation();
        const nextSpeed = cycleVoicePlaybackSpeed();
        box.querySelectorAll('.audio-msg-card').forEach((otherCard) => {
          const a = otherCard.querySelector('audio');
          const b = otherCard.querySelector('.audio-speed-btn');
          if (a) a.playbackRate = nextSpeed;
          if (b) b.textContent = `${nextSpeed}×`;
        });
      };
    }

    const syncIcons = (playing) => {
      playBtn.querySelector('.ico-play')?.classList.toggle('hidden', playing);
      playBtn.querySelector('.ico-pause')?.classList.toggle('hidden', !playing);
    };

    audio.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        clock.textContent = formatAudioClock(audio.duration);
      }
    });
    audio.addEventListener('timeupdate', () => {
      const wfWrap = card.querySelector('.voice-waveform-bars');
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        const ratio = audio.currentTime / audio.duration;
        seek.value = String(Math.round(ratio * 100));
        clock.textContent = `${formatAudioClock(audio.currentTime)} / ${formatAudioClock(audio.duration)}`;
        if (wfWrap) {
          const bars = wfWrap.querySelectorAll('.voice-waveform-bar');
          const activeCount = Math.round(ratio * bars.length);
          bars.forEach((b, idx) => b.classList.toggle('played', idx < activeCount));
        }
      } else {
        clock.textContent = formatAudioClock(audio.currentTime);
      }
    });
    const wfWrap = card.querySelector('.voice-waveform-bars');
    if (wfWrap) {
      wfWrap.onclick = (e) => {
        if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
        const rect = wfWrap.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        audio.currentTime = ratio * audio.duration;
      };
    }
    audio.addEventListener('pause', () => syncIcons(false));
    audio.addEventListener('play', () => {
      if (activeChatAudio && activeChatAudio !== audio) {
        activeChatAudio.pause();
      }
      activeChatAudio = audio;
      syncIcons(true);
    });
    audio.addEventListener('ended', () => {
      syncIcons(false);
      seek.value = '0';
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        clock.textContent = formatAudioClock(audio.duration);
      }
      if (isFlagEnabled('voicePlaybackSpeed')) {
        const allAudio = [...box.querySelectorAll('.audio-msg-card audio')];
        const nextAudio = allAudio[allAudio.indexOf(audio) + 1];
        if (nextAudio && nextAudio.src) {
          nextAudio.playbackRate = getVoicePlaybackSpeed();
          nextAudio.play().catch(() => {});
        }
      }
    });

    playBtn.onclick = () => {
      haptic(8);
      if (audio.paused) {
        audio.play().catch(() => showToast('Could not play voice message'));
      } else {
        audio.pause();
      }
    };
    seek.oninput = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = (Number(seek.value) / 100) * audio.duration;
      }
    };
  });

  box.querySelectorAll('[data-lightbox-id]').forEach((img) => {
    img.onclick = () => openLightbox(img.src, img.dataset.lightboxType, img.dataset.lightboxName, img.dataset.lightboxId);
  });

  box.querySelectorAll('[data-open-vo]').forEach((btn) => {
    btn.onclick = () => {
      const msg = c.messages.find((x) => x.id === btn.dataset.openVo);
      if (!msg?.file) return;
      openViewOnceMedia(msg.file, () => {
        msg.file.downloaded = true;
        renderMessages({ preserveScroll: true });
      });
    };
  });

  box.querySelectorAll('[data-shared-wp-id]').forEach(async (mini) => {
    const fileId = mini.dataset.sharedWpId;
    const dimVal = Number(mini.dataset.sharedWpDim || 0.22);
    if (!fileId) return;
    try {
      const url = await api.getAttachmentUrl(fileId);
      if (!url || !mini.isConnected) return;
      state.mediaUrlCache.set(fileId, { url, expiresAt: Date.now() + 50 * 60 * 1000 });
      mini.style.backgroundImage = `linear-gradient(rgba(0,0,0,${dimVal}), rgba(0,0,0,${dimVal})), url("${url}")`;
      mini.style.backgroundSize = 'cover';
      mini.style.backgroundPosition = 'center';
    } catch {
      // keep fallback canvas background
    }
  });

  box.querySelectorAll('[data-apply-shared-theme]').forEach((btn) => {
    btn.onclick = async () => {
      const msg = c.messages.find((x) => x.id === btn.dataset.applySharedTheme);
      const parsed = parseSharedThemeMessage(msg?.text);
      if (!parsed) return;
      btn.disabled = true;
      const prevText = btn.textContent;
      btn.textContent = 'Applying…';
      try {
        let bgImage = '';
        if (msg.file?.id) {
          let blob = await api.resolveAttachmentBlob(msg.file.id).catch(() => null);
          if (!blob) {
            const url = await api.getAttachmentUrl(msg.file.id);
            if (url && url.startsWith('https://')) {
              const resp = await fetch(url);
              if (resp.ok) blob = await resp.blob();
            }
          }
          if (blob) {
            bgImage = await new Promise((resolve) => {
              const reader = new FileReader();
              reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
              reader.onerror = () => resolve('');
              reader.readAsDataURL(blob);
            });
          }
        }
        setPerChatTheme(c.id, {
          mineBg: parsed.mineBg,
          theirsBg: parsed.theirsBg,
          chatBg: parsed.chatBg,
          bgDim: parsed.bgDim,
          bgImage,
        });
        callbacks.onChatThemeApplied?.();
        btn.textContent = 'Applied';
        showToast('Chat theme applied');
        setTimeout(() => {
          if (btn.isConnected) {
            btn.disabled = false;
            btn.textContent = prevText;
          }
        }, 1600);
      } catch {
        btn.disabled = false;
        btn.textContent = prevText;
        showToast('Could not apply shared theme');
      }
    };
  });

  box.querySelectorAll('[data-call-back]').forEach((btn) => {
    btn.onclick = () => {
      const isVid = btn.dataset.callBack === 'video';
      if (typeof window.WhisperStartCall === 'function') {
        window.WhisperStartCall(isVid);
      } else {
        document.getElementById('call-btn')?.click();
      }
    };
  });

  box.querySelectorAll('[data-download]').forEach((btn) => {
    btn.onclick = async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const result = await api.downloadAttachment(btn.dataset.download, btn.dataset.filename, btn.dataset.mimetype || '');
        if (isNativeAndroid()) {
          showToast(result === 'already_saved' ? 'Already saved in Gallery' : 'Saved');
        }
      } catch (error) {
        showToast(error.message || 'Download failed');
      } finally {
        btn.disabled = false;
      }
    };
  });

  if (isFlagEnabled('linkPreviews')) {
    box.querySelectorAll('[data-link-preview]').forEach(async (slot) => {
      const targetUrl = slot.dataset.linkPreview;
      if (!targetUrl) return;
      const meta = await api.fetchLinkPreview(targetUrl);
      if (!slot.isConnected) return;
      if (!meta || (!meta.title && !meta.description && !meta.image)) {
        slot.remove();
        return;
      }
      const safeHref = safeImageUrl(meta.url || targetUrl) || targetUrl;
      const safeImg = meta.image && /^https:\/\//i.test(meta.image) ? meta.image : '';
      const card = document.createElement('a');
      card.className = 'link-preview-card';
      card.href = safeHref;
      card.target = '_blank';
      card.rel = 'noopener noreferrer';
      card.innerHTML = `
        ${safeImg ? `<img class="link-preview-img" src="${esc(safeImg)}" alt="" loading="lazy">` : ''}
        <div class="link-preview-body">
          <div class="link-preview-site">${esc(meta.siteName || meta.domain || '')}</div>
          ${meta.title ? `<div class="link-preview-title">${esc(meta.title)}</div>` : ''}
          ${meta.description ? `<div class="link-preview-desc">${esc(meta.description)}</div>` : ''}
        </div>
      `;
      const imgEl = card.querySelector('.link-preview-img');
      if (imgEl) {
        imgEl.onerror = () => imgEl.remove();
      }
      slot.replaceWith(card);
    });
  }

  box.querySelectorAll('[data-reaction-message]').forEach((btn) => {
    btn.addEventListener('pointerdown', (e) => e.preventDefault());
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.onclick = () => {
      const msg = c.messages.find((x) => x.id === btn.dataset.reactionMessage);
      if (!msg) return;
      haptic(10);
      toggleMessageReaction(msg, btn.dataset.emoji);
    };
  });

  box.querySelectorAll('[data-jump-msg]').forEach((btn) => {
    btn.onclick = () => {
      const target = box.querySelector(`[data-msg-id="${CSS.escape(btn.dataset.jumpMsg)}"]`);
      if (!target) {
        showToast('Original message is further up — load older messages to jump');
        return;
      }
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.remove('msg-jump-highlight');
      void target.offsetWidth;
      target.classList.add('msg-jump-highlight');
      setTimeout(() => target.classList.remove('msg-jump-highlight'), 1600);
    };
  });

  // Prevent native browser long-press context menu inside message stream
  box.oncontextmenu = (e) => {
    if (e.target.closest('.message-row') || window.matchMedia('(pointer: coarse)').matches) {
      e.preventDefault();
    }
  };

  let lastTouchHeartAt = 0;
  const BUBBLE_INTERACTIVE = 'button, a, video, input, img.clickable-media, [data-lightbox-id]';

  // Wire right-click, long-press, double-tap/double-click, and swipe-right-to-reply
  box.querySelectorAll('.message-row').forEach((row) => {
    const msg = c.messages.find((x) => x.id === row.dataset.msgId);
    const wrap = row.querySelector('.message-wrap');
    const bubble = row.querySelector('.message-bubble');
    const hint = row.querySelector('.swipe-reply-hint');
    if (!msg || msg.deletedAt || !wrap || !bubble) return;

    bubble.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      haptic(12);
      openMessageMenu(msg, c, bubble.getBoundingClientRect());
    });

    bubble.addEventListener('mousedown', (e) => {
      if (!e.target.closest(BUBBLE_INTERACTIVE)) {
        e.preventDefault();
      }
    });

    bubble.addEventListener('dblclick', (e) => {
      if (e.target.closest(BUBBLE_INTERACTIVE)) return;
      if (Date.now() - lastTouchHeartAt < 600) return;
      haptic(12);
      toggleMessageReaction(msg, state.doubleTapEmoji || DEFAULT_DOUBLE_TAP_EMOJI);
    });

    let pressTimer = 0;
    let startX = 0;
    let startY = 0;
    let swiping = false;
    let swipeFired = false;
    let longPressFired = false;
    let moved = false;
    let wasInputFocused = false;

    row.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      swiping = false;
      swipeFired = false;
      longPressFired = false;
      moved = false;
      wasInputFocused = document.activeElement === $('#message-input');
      wrap.style.transition = 'none';

      if (e.target.closest('.message-bubble')) {
        pressTimer = setTimeout(() => {
          if (moved || swiping) return;
          longPressFired = true;
          haptic(20);
          openMessageMenu(msg, c, bubble.getBoundingClientRect());
        }, 400);
      }
    }, { passive: true });

    row.addEventListener('touchmove', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;

      if (Math.abs(dx) > 15 || Math.abs(dy) > 15) {
        moved = true;
        clearTimeout(pressTimer);
      }

      if (!swiping && dx > 14 && dx > Math.abs(dy) * 1.35) {
        swiping = true;
      }

      if (swiping) {
        const pull = Math.max(0, Math.min(64, dx));
        wrap.style.transform = `translateX(${pull}px)`;
        if (hint) {
          hint.style.opacity = String(Math.min(1, pull / 48));
          hint.style.transform = `scale(${0.7 + Math.min(0.4, (pull / 48) * 0.4)})`;
        }
        if (pull >= 48 && !swipeFired) {
          swipeFired = true;
          haptic(15);
        }
      }
    }, { passive: true });

    const finishTouch = (e) => {
      clearTimeout(pressTimer);
      wrap.style.transition = 'transform 0.18s ease-out';
      wrap.style.transform = '';
      if (hint) {
        hint.style.opacity = '0';
        hint.style.transform = '';
      }

      if (longPressFired) {
        if (e.cancelable) e.preventDefault();
        return;
      }

      if (swiping && swipeFired) {
        startReplyTo(msg, c);
        return;
      }

      if (!moved && e.target.closest('.message-bubble') && !e.target.closest(BUBBLE_INTERACTIVE)) {
        if (e.cancelable) e.preventDefault();
        const now = Date.now();
        if (lastBubbleTap.id === msg.id && (now - lastBubbleTap.time) < 350) {
          lastBubbleTap = { id: '', time: 0 };
          lastTouchHeartAt = now;
          haptic(12);
          toggleMessageReaction(msg, state.doubleTapEmoji || DEFAULT_DOUBLE_TAP_EMOJI);
        } else {
          lastBubbleTap = { id: msg.id, time: now };
        }
        if (wasInputFocused && document.activeElement !== $('#message-input')) {
          $('#message-input')?.focus({ preventScroll: true });
        }
      }
    };

    row.addEventListener('touchend', finishTouch, { passive: false });
    row.addEventListener('touchcancel', () => {
      clearTimeout(pressTimer);
      wrap.style.transition = 'transform 0.18s ease-out';
      wrap.style.transform = '';
      if (hint) hint.style.opacity = '0';
    }, { passive: true });
  });

  const olderBtn = $('#load-older-btn', box);
  if (olderBtn) {
    olderBtn.onclick = async () => {
      if (c.loadingMore || !c.hasMore || !c.messages.length) return;
      c.loadingMore = true;
      olderBtn.textContent = 'Loading…';
      try {
        const { messages, hasMore } = await api.loadMessages(c.id, state.user.id, {
          before: c.messages[0].createdAt,
          limit: 50,
        });
        c.messages = [...messages, ...c.messages];
        c.hasMore = hasMore;
      } catch (error) {
        showToast(error.message || 'Could not load older messages');
      } finally {
        c.loadingMore = false;
        renderMessages({ preserveScroll: true });
      }
    };
  }

  if (forceBottom) {
    box.scrollTop = box.scrollHeight;
    c.scrolledUnread = 0;
    window.__whisperOnChatPinned?.(true);
  } else if (preserveScroll || !wasNearBottom) {
    box.scrollTop = prevTop + (box.scrollHeight - prevHeight);
    window.__whisperOnChatPinned?.(false);
  } else {
    box.scrollTop = box.scrollHeight;
    c.scrolledUnread = 0;
    window.__whisperOnChatPinned?.(true);
  }
  updateScrollBottomBtn();
}

export function renderComposeContext() {
  const bar = $('#compose-context');
  if (!bar) return;
  const keepKeyboard = (btn) => {
    btn?.addEventListener('pointerdown', (e) => e.preventDefault());
    btn?.addEventListener('mousedown', (e) => e.preventDefault());
  };
  if (state.editingMessage) {
    bar.classList.remove('hidden');
    bar.innerHTML = `
      <div class="compose-ctx-text"><strong>Editing message</strong><span>${esc(state.editingMessage.text)}</span></div>
      <button type="button" class="compose-ctx-close" id="compose-ctx-cancel" aria-label="Cancel">×</button>
    `;
    const cancelBtn = $('#compose-ctx-cancel', bar);
    keepKeyboard(cancelBtn);
    cancelBtn.onclick = () => {
      clearComposeContext();
      const input = $('#message-input');
      if (input) {
        input.value = '';
        input.focus({ preventScroll: true });
      }
    };
  } else if (state.replyingTo) {
    bar.classList.remove('hidden');
    bar.innerHTML = `
      <div class="compose-ctx-text"><strong>Replying to ${esc(state.replyingTo.senderName)}</strong><span>${esc(state.replyingTo.text)}</span></div>
      <button type="button" class="compose-ctx-close" id="compose-ctx-cancel" aria-label="Cancel">×</button>
    `;
    const cancelBtn = $('#compose-ctx-cancel', bar);
    keepKeyboard(cancelBtn);
    cancelBtn.onclick = () => {
      const wasFocused = document.activeElement === $('#message-input');
      clearComposeContext();
      if (wasFocused) $('#message-input')?.focus({ preventScroll: true });
    };
  } else {
    bar.classList.add('hidden');
    bar.innerHTML = '';
  }
  syncComposerActionState();
}

export function syncComposerActionState() {
  const slot = $('#composer-action-slot');
  if (!slot) return;
  const text = ($('#message-input')?.value || '').trim();
  const hasSend = Boolean(text) || Boolean(state.pendingAttachments?.length) || Boolean(state.editingMessage);
  slot.classList.toggle('has-send', hasSend);
  const micBtn = $('#mic-btn');
  const sendBtn = slot.querySelector('.send-btn');
  if (micBtn) {
    micBtn.tabIndex = hasSend ? -1 : 0;
    micBtn.setAttribute('aria-hidden', hasSend ? 'true' : 'false');
  }
  if (sendBtn) {
    sendBtn.tabIndex = hasSend ? 0 : -1;
    sendBtn.setAttribute('aria-hidden', hasSend ? 'false' : 'true');
  }
}

export function clearComposeContext() {
  state.replyingTo = null;
  state.editingMessage = null;
  renderComposeContext();
}

export function renderAttachmentPreview() {
  const bar = $('#attachment-preview');
  if (!bar) return;
  const list = state.pendingAttachments || [];
  if (!list.length) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    syncComposerActionState();
    return;
  }

  bar.classList.remove('hidden');
  bar.innerHTML = `
    <div class="att-strip" role="list">
      ${list.map((att) => {
        const { id, file, previewUrl, isViewOnce } = att;
        const isImg = Boolean(isImageFile(file) && previewUrl);
        const isVid = Boolean(isVideoFile(file) && previewUrl);
        const isVisual = isImg || isVid;
        const mediaHtml = isImg
          ? `<img class="att-card-media" src="${esc(previewUrl)}" alt="${esc(file.name)}">`
          : isVid
            ? `<video class="att-card-media" src="${esc(previewUrl)}" muted playsinline></video>`
            : `<div class="att-card-file"><span class="att-card-file-ico" aria-hidden="true">▤</span><strong>${esc(file.name)}</strong><small>${esc(formatFileSize(file.size))}</small></div>`;
        return `
          <div class="att-card ${isVisual ? 'is-visual' : 'is-file'}" role="listitem" data-att-id="${esc(id)}">
            ${mediaHtml}
            <button type="button" class="att-card-remove" data-att-rm="${esc(id)}" aria-label="Remove ${esc(file.name)}">×</button>
            ${isVisual ? `<button type="button" class="att-card-vo ${isViewOnce ? 'active' : ''}" data-att-vo="${esc(id)}" title="Toggle View Once (1×)" aria-pressed="${isViewOnce ? 'true' : 'false'}">1×</button>` : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;

  bar.querySelectorAll('[data-att-rm], [data-att-vo]').forEach((btn) => {
    btn.addEventListener('pointerdown', (e) => e.preventDefault());
    btn.addEventListener('mousedown', (e) => e.preventDefault());
  });

  bar.querySelectorAll('[data-att-vo]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const target = (state.pendingAttachments || []).find((x) => x.id === btn.dataset.attVo);
      if (!target) return;
      haptic(10);
      target.isViewOnce = !target.isViewOnce;
      renderAttachmentPreview();
      showToast(target.isViewOnce ? 'View-once enabled for this item' : 'View-once turned off');
    };
  });

  bar.querySelectorAll('[data-att-rm]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      clearPendingAttachment(btn.dataset.attRm);
    };
  });
  syncComposerActionState();
}

export function clearPendingAttachment(itemId = null) {
  const list = state.pendingAttachments || [];
  if (itemId) {
    const idx = list.findIndex((x) => x.id === itemId);
    if (idx >= 0) {
      if (list[idx]?.previewUrl) URL.revokeObjectURL(list[idx].previewUrl);
      list.splice(idx, 1);
    }
  } else {
    for (const item of list) {
      if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
    state.pendingAttachments = [];
    const fileInput = $('#file-input');
    if (fileInput) fileInput.value = '';
    const mediaInput = $('#media-input');
    if (mediaInput) mediaInput.value = '';
  }
  renderAttachmentPreview();
  syncComposerActionState();
}

export function updateTypingBanner() {
  const el = $('#typing');
  const c = getActiveChat();
  if (!el || !c) return;
  const isTyping = state.typingChats.has(c.id);
  el.classList.toggle('hidden', !isTyping);
  if (isTyping) {
    el.innerHTML = `${esc(c.name.split(' ')[0])} is typing<span>•••</span>`;
  }
}

export function openChatSearch() {
  const bar = $('#chat-search-bar');
  if (!bar) return;
  state.chatSearch.open = true;
  bar.classList.remove('hidden');
  $('#chat-search-input')?.focus();
}

export function closeChatSearch() {
  const bar = $('#chat-search-bar');
  if (!bar) return;
  state.chatSearch = { open: false, term: '', matchIds: [], activeIndex: 0 };
  bar.classList.add('hidden');
  const input = $('#chat-search-input');
  if (input) input.value = '';
  $('#chat-search-count').textContent = '';
  renderMessages({ preserveScroll: true });
}

export function runChatSearch(term) {
  const c = getActiveChat();
  state.chatSearch.term = term;
  if (!c || !term.trim()) {
    state.chatSearch.matchIds = [];
    state.chatSearch.activeIndex = 0;
    $('#chat-search-count').textContent = '';
    renderMessages({ preserveScroll: true });
    return;
  }
  const lower = term.trim().toLowerCase();
  state.chatSearch.matchIds = c.messages
    .filter((m) => !m.deletedAt && m.text?.toLowerCase().includes(lower))
    .map((m) => m.id);
  state.chatSearch.activeIndex = state.chatSearch.matchIds.length ? state.chatSearch.matchIds.length - 1 : 0;
  updateChatSearchNav();
}

export function stepChatSearch(delta) {
  const len = state.chatSearch.matchIds.length;
  if (!len) return;
  state.chatSearch.activeIndex = (state.chatSearch.activeIndex + delta + len) % len;
  updateChatSearchNav();
}

function updateChatSearchNav() {
  const len = state.chatSearch.matchIds.length;
  $('#chat-search-count').textContent = len ? `${state.chatSearch.activeIndex + 1}/${len}` : '0/0';
  renderMessages({ preserveScroll: true });
  const id = state.chatSearch.matchIds[state.chatSearch.activeIndex];
  if (id) {
    $(`[data-msg-id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}
