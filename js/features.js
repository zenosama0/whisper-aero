import { $, closeModal, esc, formatTime, openModal, showToast } from './utils.js?v=56';

const PINNED_CHATS_KEY = 'whisper-pinned-chats-v1';
const ARCHIVED_CHATS_KEY = 'whisper-archived-chats-v1';
const STARRED_MSGS_KEY = 'whisper-starred-msgs-v1';
const CHAT_FOLDERS_KEY = 'whisper-chat-folders-v1';
const PINNED_MSGS_KEY = 'whisper-pinned-msgs-v1';
const DISAPPEAR_KEY = 'whisper-disappearing-v1';
const VOICE_SPEED_KEY = 'whisper-voice-speed-v1';
const SCHEDULED_MSGS_KEY = 'whisper-scheduled-msgs-v1';
const IMPORTED_CHATS_KEY = 'whisper-imported-chats-v1';
const APPLOCK_KEY = 'whisper-applock-v1';

export const DISAPPEAR_OPTIONS = [
  { sec: 0, label: 'Off' },
  { sec: 86400, label: '24 hours' },
  { sec: 604800, label: '7 days' },
  { sec: 2592000, label: '30 days' },
];

function readJson(key, fallback) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || 'null');
    if (raw === null || raw === undefined) return fallback;
    return raw;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// ---------- Phase 2: Pinned chats (max 5) ----------
export function getPinnedChatIds() {
  const arr = readJson(PINNED_CHATS_KEY, []);
  return Array.isArray(arr) ? arr.slice(0, 5) : [];
}

export function isChatPinned(chatId) {
  return getPinnedChatIds().includes(chatId);
}

export function togglePinChat(chatId) {
  const list = getPinnedChatIds();
  const idx = list.indexOf(chatId);
  if (idx >= 0) {
    list.splice(idx, 1);
    writeJson(PINNED_CHATS_KEY, list);
    return { pinned: false, limitReached: false };
  }
  if (list.length >= 5) {
    return { pinned: false, limitReached: true };
  }
  const next = [chatId, ...list];
  writeJson(PINNED_CHATS_KEY, next);
  return { pinned: true, limitReached: false };
}

// ---------- Phase 2: Archived chats ----------
export function getArchivedChatIds() {
  const arr = readJson(ARCHIVED_CHATS_KEY, []);
  return Array.isArray(arr) ? arr : [];
}

export function isChatArchived(chatId) {
  return getArchivedChatIds().includes(chatId);
}

export function toggleArchiveChat(chatId) {
  const set = new Set(getArchivedChatIds());
  let archived = false;
  if (set.has(chatId)) {
    set.delete(chatId);
  } else {
    set.add(chatId);
    archived = true;
  }
  writeJson(ARCHIVED_CHATS_KEY, [...set]);
  return archived;
}

// ---------- Phase 2: Starred messages ----------
export function getStarredMessages() {
  const arr = readJson(STARRED_MSGS_KEY, []);
  return Array.isArray(arr) ? arr : [];
}

export function isMessageStarred(msgId) {
  return getStarredMessages().some((m) => m.id === msgId);
}

export function toggleStarMessage(msg, chatName, senderName) {
  if (!msg?.id) return false;
  const list = getStarredMessages();
  const idx = list.findIndex((m) => m.id === msg.id);
  if (idx >= 0) {
    list.splice(idx, 1);
    writeJson(STARRED_MSGS_KEY, list);
    return false;
  }
  const entry = {
    id: msg.id,
    conversationId: msg.conversationId,
    chatName: String(chatName || 'Whisper'),
    senderName: String(senderName || (msg.from === 'me' ? 'You' : 'Contact')),
    text: String(msg.text || (msg.file ? `[${msg.file.name}]` : '')).slice(0, 500),
    createdAt: msg.createdAt || new Date().toISOString(),
  };
  writeJson(STARRED_MSGS_KEY, [entry, ...list].slice(0, 200));
  return true;
}

export function openStarredMessagesModal(onJumpToChat) {
  const renderList = () => {
    const items = getStarredMessages();
    openModal(`
      <h2>Starred messages</h2>
      <p>Bookmarked messages saved on this device.</p>
      <div class="starred-modal-list" style="max-height:360px;overflow:auto;display:flex;flex-direction:column;gap:8px;margin-top:10px">
        ${items.length ? items.map((item) => `
          <div class="starred-item-card" style="padding:10px 12px;border:1px solid var(--line);border-radius:10px;display:flex;flex-direction:column;gap:4px">
            <div style="display:flex;justify-content:space-between;gap:8px;font-size:11px;color:var(--muted)">
              <strong>${esc(item.senderName)} in ${esc(item.chatName)}</strong>
              <span>${esc(formatTime(item.createdAt))}</span>
            </div>
            <div style="font-size:13px;line-height:1.4;word-break:break-word">${esc(item.text || 'Attachment')}</div>
            <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px">
              ${item.conversationId ? `<button type="button" class="secondary-btn" data-star-jump="${esc(item.conversationId)}" data-star-msg="${esc(item.id)}">Open chat</button>` : ''}
              <button type="button" class="secondary-btn" data-star-remove="${esc(item.id)}">Unstar</button>
            </div>
          </div>
        `).join('') : '<div class="muted" style="padding:18px 0;text-align:center">No starred messages yet. Press and hold any message to star it.</div>'}
      </div>
      <div class="modal-actions">
        <button type="button" class="primary-btn" id="starred-close-btn">Done</button>
      </div>
    `, { mode: 'page', title: 'Starred messages' });
    $('#starred-close-btn').onclick = () => closeModal();
    document.querySelectorAll('[data-star-jump]').forEach((btn) => {
      btn.onclick = () => {
        const cid = btn.dataset.starJump;
        closeModal();
        onJumpToChat?.(cid);
      };
    });
    document.querySelectorAll('[data-star-remove]').forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.starRemove;
        const next = getStarredMessages().filter((m) => m.id !== id);
        writeJson(STARRED_MSGS_KEY, next);
        renderList();
      };
    });
  };
  renderList();
}

// ---------- Phase 2: Custom chat folders ----------
export function getChatFolders() {
  const arr = readJson(CHAT_FOLDERS_KEY, []);
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((f) => f && f.id && f.name)
    .map((f) => ({
      id: String(f.id),
      name: String(f.name).slice(0, 24),
      chatIds: Array.isArray(f.chatIds) ? f.chatIds : [],
    }));
}

export function saveChatFolders(folders) {
  writeJson(CHAT_FOLDERS_KEY, (folders || []).slice(0, 8));
}

export function assignChatToFolder(chatId, folderId, enabled) {
  const folders = getChatFolders().map((f) => {
    if (f.id !== folderId) return f;
    const set = new Set(f.chatIds);
    if (enabled) set.add(chatId);
    else set.delete(chatId);
    return { ...f, chatIds: [...set] };
  });
  saveChatFolders(folders);
}

export function openAssignFolderModal(chat, onChanged) {
  const folders = getChatFolders();
  if (!folders.length) {
    showToast('Create a folder first from the filter bar');
    return;
  }
  openModal(`
    <h2>Add to folder</h2>
    <p>Choose folders for ${esc(chat.name || 'this chat')}.</p>
    <div style="display:flex;flex-direction:column;gap:6px;margin:10px 0">
      ${folders.map((f) => `
        <label class="settings-row" style="cursor:pointer">
          <span>${esc(f.name)}</span>
          <input type="checkbox" data-folder-pick="${esc(f.id)}" ${f.chatIds.includes(chat.id) ? 'checked' : ''}>
        </label>
      `).join('')}
    </div>
    <div class="modal-actions">
      <button type="button" class="primary-btn" id="folder-assign-done">Done</button>
    </div>
  `);
  document.querySelectorAll('[data-folder-pick]').forEach((cb) => {
    cb.onchange = () => {
      assignChatToFolder(chat.id, cb.dataset.folderPick, cb.checked);
      onChanged?.();
    };
  });
  $('#folder-assign-done').onclick = () => closeModal();
}

export function openFoldersManagerModal(chats, onChanged) {
  const render = () => {
    const folders = getChatFolders();
    openModal(`
      <h2>Chat folders</h2>
      <p>Create tabs to organize your conversations.</p>
      <div style="display:flex;gap:8px;margin-bottom:12px">
        <input class="field" id="new-folder-name" maxlength="24" placeholder="Folder name (e.g. Work)">
        <button type="button" class="primary-btn" id="add-folder-btn">Add</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;max-height:280px;overflow:auto">
        ${folders.length ? folders.map((f) => `
          <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border:1px solid var(--line);border-radius:10px">
            <span><strong>${esc(f.name)}</strong> <small style="color:var(--muted)">(${f.chatIds.length} chats)</small></span>
            <button type="button" class="secondary-btn" data-del-folder="${esc(f.id)}">Delete</button>
          </div>
        `).join('') : '<div class="muted" style="padding:12px 0">No custom folders yet.</div>'}
      </div>
      <div class="modal-actions">
        <button type="button" class="primary-btn" id="folders-done-btn">Done</button>
      </div>
    `, { mode: 'page', title: 'Chat folders' });
    $('#add-folder-btn').onclick = () => {
      const name = ($('#new-folder-name').value || '').trim().slice(0, 24);
      if (!name) return;
      const cur = getChatFolders();
      if (cur.length >= 8) {
        showToast('Maximum 8 folders allowed');
        return;
      }
      cur.push({ id: `f-${Date.now().toString(36)}`, name, chatIds: [] });
      saveChatFolders(cur);
      onChanged?.();
      render();
    };
    document.querySelectorAll('[data-del-folder]').forEach((btn) => {
      btn.onclick = () => {
        const next = getChatFolders().filter((f) => f.id !== btn.dataset.delFolder);
        saveChatFolders(next);
        onChanged?.();
        render();
      };
    });
    $('#folders-done-btn').onclick = () => closeModal();
  };
  render();
}

// ---------- Phase 3: Pinned message mirror ----------
export function getLocalPinnedMessageId(chatId) {
  const map = readJson(PINNED_MSGS_KEY, {});
  return map?.[chatId] || null;
}

export function setLocalPinnedMessageId(chatId, msgId) {
  if (!chatId) return;
  const map = readJson(PINNED_MSGS_KEY, {});
  if (msgId) map[chatId] = msgId;
  else delete map[chatId];
  writeJson(PINNED_MSGS_KEY, map);
}

// ---------- Phase 3: Disappearing messages ----------
export function getChatDisappearSeconds(chat) {
  if (!chat) return 0;
  const remote = Number(chat.disappearSeconds || 0);
  if (remote > 0) return remote;
  const map = readJson(DISAPPEAR_KEY, {});
  return Number(map?.[chat.id] || 0);
}

export function setLocalDisappearSeconds(chatId, sec) {
  if (!chatId) return;
  const map = readJson(DISAPPEAR_KEY, {});
  const val = Math.max(0, Number(sec) || 0);
  if (val > 0) map[chatId] = val;
  else delete map[chatId];
  writeJson(DISAPPEAR_KEY, map);
}

export function filterDisappearingMessages(chat, messages) {
  const sec = getChatDisappearSeconds(chat);
  if (!sec || !Array.isArray(messages)) {
    return { visible: messages || [], expiredOwnIds: [] };
  }
  const cutoff = Date.now() - sec * 1000;
  const visible = [];
  const expiredOwnIds = [];
  for (const m of messages) {
    const ts = new Date(m.createdAt || 0).getTime();
    if (ts > 0 && ts < cutoff) {
      if (m.from === 'me' && !m.deletedAt && !String(m.id || '').startsWith('temp-')) {
        expiredOwnIds.push(m.id);
      }
    } else {
      visible.push(m);
    }
  }
  return { visible, expiredOwnIds };
}

export function formatDisappearLabel(sec) {
  const found = DISAPPEAR_OPTIONS.find((o) => o.sec === Number(sec || 0));
  return found ? found.label : `${Math.round(sec / 3600)}h`;
}

// ---------- Phase 3: Voice playback speed ----------
export function getVoicePlaybackSpeed() {
  const n = Number(localStorage.getItem(VOICE_SPEED_KEY) || '1');
  return n === 1.5 || n === 2 ? n : 1;
}

export function cycleVoicePlaybackSpeed() {
  const cur = getVoicePlaybackSpeed();
  const next = cur === 1 ? 1.5 : cur === 1.5 ? 2 : 1;
  try {
    localStorage.setItem(VOICE_SPEED_KEY, String(next));
  } catch {}
  return next;
}

// ---------- Phase 3: Scheduled messages ----------
export function getScheduledMessages(chatId = null) {
  const arr = readJson(SCHEDULED_MSGS_KEY, []);
  const list = Array.isArray(arr) ? arr : [];
  return chatId ? list.filter((x) => x.conversationId === chatId) : list;
}

export function addScheduledMessage({ conversationId, chatName, text, sendAt }) {
  const list = getScheduledMessages();
  const item = {
    id: `sched-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    conversationId,
    chatName: String(chatName || 'Chat'),
    text: String(text || '').trim(),
    sendAt: new Date(sendAt).toISOString(),
  };
  list.push(item);
  list.sort((a, b) => new Date(a.sendAt) - new Date(b.sendAt));
  writeJson(SCHEDULED_MSGS_KEY, list.slice(0, 50));
  return item;
}

export function removeScheduledMessage(id) {
  const next = getScheduledMessages().filter((x) => x.id !== id);
  writeJson(SCHEDULED_MSGS_KEY, next);
}

export function getDueScheduledMessages() {
  const now = Date.now();
  return getScheduledMessages().filter((x) => new Date(x.sendAt).getTime() <= now);
}

export function openScheduleMessageModal(chat, initialText, onScheduled) {
  const defaultDate = new Date(Date.now() + 15 * 60000);
  const pad = (n) => String(n).padStart(2, '0');
  const localIso = `${defaultDate.getFullYear()}-${pad(defaultDate.getMonth() + 1)}-${pad(defaultDate.getDate())}T${pad(defaultDate.getHours())}:${pad(defaultDate.getMinutes())}`;
  openModal(`
    <h2>Schedule message</h2>
    <p>Queued messages send automatically while Whisper is open.</p>
    <label class="field-label" for="sched-text">Message</label>
    <textarea class="field" id="sched-text" rows="3" placeholder="Write a message…">${esc(initialText || '')}</textarea>
    <label class="field-label" for="sched-time">Send at</label>
    <input class="field" id="sched-time" type="datetime-local" value="${esc(localIso)}">
    <div class="modal-actions">
      <button type="button" class="secondary-btn" id="sched-cancel-btn">Cancel</button>
      <button type="button" class="primary-btn" id="sched-save-btn">Schedule</button>
    </div>
  `);
  $('#sched-cancel-btn').onclick = () => closeModal();
  $('#sched-save-btn').onclick = () => {
    const text = ($('#sched-text').value || '').trim();
    const rawTime = $('#sched-time').value;
    const ts = new Date(rawTime).getTime();
    if (!text) {
      showToast('Enter a message first');
      return;
    }
    if (!Number.isFinite(ts) || ts <= Date.now() + 5000) {
      showToast('Pick a time in the future');
      return;
    }
    const item = addScheduledMessage({
      conversationId: chat.id,
      chatName: chat.name,
      text,
      sendAt: ts,
    });
    closeModal();
    onScheduled?.(item);
    showToast(`Scheduled for ${formatTime(item.sendAt)}`);
  };
}

// ---------- Phase 4: Chat Export & Import ----------
function triggerBlobDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function buildExportJsonPayload(chat, currentUser) {
  const msgs = (chat?.messages || []).filter((m) => !m.deletedAt).map((m) => ({
    id: m.id,
    sender: m.from === 'me' ? (currentUser?.name || 'You') : (m.senderName || chat.name || 'Contact'),
    from: m.from,
    text: m.text || '',
    createdAt: m.createdAt,
    file: m.file ? { name: m.file.name, type: m.file.type, size: m.file.size } : null,
  }));
  return {
    format: 'whisper-chat-export-v1',
    exportedAt: new Date().toISOString(),
    conversation: {
      id: chat?.id || '',
      name: chat?.name || 'Whisper Chat',
      username: chat?.username || '',
      isGroup: Boolean(chat?.isGroup),
    },
    messages: msgs,
  };
}

export function buildExportMarkdown(chat, currentUser) {
  const payload = buildExportJsonPayload(chat, currentUser);
  const lines = [
    `# ${payload.conversation.name}`,
    `Exported ${new Date(payload.exportedAt).toLocaleString()}`,
    '',
  ];
  for (const m of payload.messages) {
    const stamp = m.createdAt ? new Date(m.createdAt).toLocaleString() : '';
    const body = m.text || (m.file ? `[Attachment: ${m.file.name}]` : '');
    lines.push(`**${m.sender}** (${stamp}): ${body}`);
  }
  return lines.join('\n');
}

export function exportChatAsJson(chat, currentUser) {
  const payload = buildExportJsonPayload(chat, currentUser);
  const slug = String(chat?.name || 'whisper-chat').replace(/[^a-z0-9_-]+/gi, '-').toLowerCase();
  triggerBlobDownload(`${slug || 'whisper-chat'}.whisper.json`, JSON.stringify(payload, null, 2), 'application/json');
}

export function exportChatAsMarkdown(chat, currentUser) {
  const md = buildExportMarkdown(chat, currentUser);
  const slug = String(chat?.name || 'whisper-chat').replace(/[^a-z0-9_-]+/gi, '-').toLowerCase();
  triggerBlobDownload(`${slug || 'whisper-chat'}.md`, md, 'text/markdown');
}

export function openExportChatModal(chat, currentUser) {
  if (!chat) return;
  openModal(`
    <h2>Export chat</h2>
    <p>Download decrypted messages for ${esc(chat.name || 'this conversation')} locally to your device.</p>
    <div style="display:flex;flex-direction:column;gap:8px;margin:12px 0">
      <button type="button" class="primary-btn" id="export-json-btn">Download JSON (re-importable)</button>
      <button type="button" class="secondary-btn" id="export-md-btn">Download Markdown (.md)</button>
    </div>
    <div class="modal-actions">
      <button type="button" class="secondary-btn" id="export-close-btn">Close</button>
    </div>
  `);
  $('#export-json-btn').onclick = () => {
    exportChatAsJson(chat, currentUser);
    closeModal();
    showToast('Chat exported as JSON');
  };
  $('#export-md-btn').onclick = () => {
    exportChatAsMarkdown(chat, currentUser);
    closeModal();
    showToast('Chat exported as Markdown');
  };
  $('#export-close-btn').onclick = () => closeModal();
}

export function parseWhisperImportJson(rawText) {
  const parsed = JSON.parse(String(rawText || ''));
  if (!parsed || parsed.format !== 'whisper-chat-export-v1' || !Array.isArray(parsed.messages)) {
    throw new Error('Unsupported file format. Select a Whisper JSON export.');
  }
  const convName = String(parsed.conversation?.name || 'Imported chat').trim().slice(0, 48) || 'Imported chat';
  const msgs = parsed.messages
    .slice(-2000)
    .filter((m) => m && (m.text || m.file))
    .map((m, idx) => {
      const createdAt = m.createdAt && !Number.isNaN(new Date(m.createdAt).getTime())
        ? new Date(m.createdAt).toISOString()
        : new Date().toISOString();
      return {
        id: String(m.id || `imp-${Date.now()}-${idx}`),
        sender: String(m.sender || '').slice(0, 48),
        from: m.from === 'me' ? 'me' : 'them',
        text: String(m.text || (m.file?.name ? `[Attachment: ${m.file.name}]` : '')).slice(0, 8000),
        createdAt,
        time: formatTime(createdAt),
        reactions: [],
        file: null,
        pending: false,
      };
    });
  return {
    name: convName,
    username: String(parsed.conversation?.username || 'archive').slice(0, 32),
    messages: msgs,
  };
}

export function getImportedChats() {
  const arr = readJson(IMPORTED_CHATS_KEY, []);
  return Array.isArray(arr) ? arr : [];
}

export function saveImportedChatArchive(imported) {
  const id = `import-${Date.now().toString(36)}`;
  const msgs = imported.messages.map((m) => ({ ...m, conversationId: id }));
  const chatObj = {
    id,
    peerId: id,
    isImported: true,
    isGroup: false,
    name: imported.name,
    username: imported.username || 'archive',
    about: 'Imported local archive',
    avatar: '',
    initial: (imported.name || 'I').slice(0, 2).toUpperCase(),
    color: '#dce8e2',
    unread: 0,
    favorite: false,
    muted: false,
    messages: msgs,
    latestMessage: msgs.at(-1) || null,
    hasMore: false,
    loaded: true,
    sharedMedia: [],
  };
  const next = [chatObj, ...getImportedChats()].slice(0, 15);
  writeJson(IMPORTED_CHATS_KEY, next);
  return chatObj;
}

export function deleteImportedChat(chatId) {
  const next = getImportedChats().filter((c) => c.id !== chatId);
  writeJson(IMPORTED_CHATS_KEY, next);
}

export function openImportChatModal({ activeChat, onImported } = {}) {
  openModal(`
    <h2>Import chat</h2>
    <p>Restore a Whisper JSON export on this device.</p>
    <input type="file" class="field" id="import-json-file" accept=".json,application/json">
    <label class="field-label" for="import-mode">Import mode</label>
    <select class="field" id="import-mode">
      <option value="archive">Add as local archive chat</option>
      ${activeChat && !activeChat.isImported ? `<option value="merge">Merge into ${esc(activeChat.name || 'current chat')} (local view)</option>` : ''}
    </select>
    <div class="modal-actions">
      <button type="button" class="secondary-btn" id="import-cancel-btn">Cancel</button>
      <button type="button" class="primary-btn" id="import-run-btn">Import</button>
    </div>
  `);
  $('#import-cancel-btn').onclick = () => closeModal();
  $('#import-run-btn').onclick = async () => {
    const file = $('#import-json-file')?.files?.[0];
    if (!file) {
      showToast('Select a Whisper JSON file first');
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseWhisperImportJson(text);
      const mode = $('#import-mode').value;
      if (mode === 'merge' && activeChat && !activeChat.isImported) {
        const existingIds = new Set((activeChat.messages || []).map((m) => m.id));
        const merged = parsed.messages
          .filter((m) => !existingIds.has(m.id))
          .map((m) => ({ ...m, conversationId: activeChat.id }));
        activeChat.messages = [...(activeChat.messages || []), ...merged].sort(
          (a, b) => new Date(a.createdAt) - new Date(b.createdAt),
        );
        closeModal();
        onImported?.({ mode: 'merge', chat: activeChat, count: merged.length });
        showToast(`Merged ${merged.length} messages`);
      } else {
        const saved = saveImportedChatArchive(parsed);
        closeModal();
        onImported?.({ mode: 'archive', chat: saved, count: saved.messages.length });
        showToast(`Imported ${saved.messages.length} messages`);
      }
    } catch (err) {
      showToast(err.message || 'Could not import chat file');
    }
  };
}

// ---------- Phase 4: App Lock (PIN + optional WebAuthn biometrics) ----------
export function getAppLockConfig() {
  const cfg = readJson(APPLOCK_KEY, null);
  return cfg && typeof cfg === 'object' ? cfg : null;
}

export function hasAppLockPin() {
  return Boolean(getAppLockConfig()?.pinHash);
}

async function hashPinWithSalt(pin, saltHex) {
  const data = new TextEncoder().encode(`${saltHex}:${String(pin)}`);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function saveAppLockPin(pin, { biometricEnabled = false } = {}) {
  const clean = String(pin || '').trim();
  if (!/^\d{4,6}$/.test(clean)) {
    throw new Error('PIN must be 4 to 6 digits.');
  }
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const saltHex = [...saltBytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  const pinHash = await hashPinWithSalt(clean, saltHex);
  const existing = getAppLockConfig() || {};
  writeJson(APPLOCK_KEY, {
    ...existing,
    saltHex,
    pinHash,
    biometricEnabled: Boolean(biometricEnabled),
  });
}

export async function verifyAppLockPin(pin) {
  const cfg = getAppLockConfig();
  if (!cfg?.pinHash || !cfg?.saltHex) return true;
  const candidate = await hashPinWithSalt(String(pin || '').trim(), cfg.saltHex);
  return candidate === cfg.pinHash;
}

export function clearAppLock() {
  try {
    localStorage.removeItem(APPLOCK_KEY);
  } catch {}
}

export async function isBiometricAvailable() {
  try {
    if (!window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable) return false;
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export async function enrollBiometricLock() {
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = crypto.getRandomValues(new Uint8Array(16));
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: 'Whisper' },
      user: { id: userId, name: 'whisper-lock', displayName: 'Whisper App Lock' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' },
      timeout: 30000,
    },
  });
  if (!cred?.rawId) throw new Error('Biometric setup cancelled');
  const credId = btoa(String.fromCharCode(...new Uint8Array(cred.rawId)));
  const cfg = getAppLockConfig() || {};
  writeJson(APPLOCK_KEY, { ...cfg, biometricEnabled: true, credId });
  return true;
}

export async function verifyBiometricLock() {
  const cfg = getAppLockConfig();
  if (!cfg?.biometricEnabled || !cfg?.credId) return false;
  const raw = Uint8Array.from(atob(cfg.credId), (c) => c.charCodeAt(0));
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: [{ type: 'public-key', id: raw }],
      userVerification: 'required',
      timeout: 30000,
    },
  });
  return Boolean(assertion);
}

export async function openAppLockSetupModal(onChanged) {
  const hasPin = hasAppLockPin();
  const cfg = getAppLockConfig();
  const bioAvail = await isBiometricAvailable();
  openModal(`
    <h2>App lock</h2>
    <p>${hasPin ? 'App lock is active on this device.' : 'Set a 4 to 6 digit PIN to lock Whisper when reopened.'}</p>
    <label class="field-label" for="applock-pin-input">${hasPin ? 'New PIN (leave blank to keep current)' : '4 to 6 digit PIN'}</label>
    <input class="field" id="applock-pin-input" type="password" inputmode="numeric" maxlength="6" placeholder="••••">
    ${bioAvail ? `
      <label class="settings-row" style="margin-top:6px;cursor:pointer">
        <span>Unlock with device biometrics</span>
        <input type="checkbox" id="applock-bio-check" ${cfg?.biometricEnabled ? 'checked' : ''}>
      </label>
    ` : ''}
    <div class="modal-actions">
      ${hasPin ? '<button type="button" class="secondary-btn" id="applock-disable-btn" style="margin-right:auto;color:#d14b45">Disable lock</button>' : ''}
      <button type="button" class="secondary-btn" id="applock-cancel-btn">Cancel</button>
      <button type="button" class="primary-btn" id="applock-save-btn">Save</button>
    </div>
  `);
  $('#applock-cancel-btn').onclick = () => closeModal();
  $('#applock-disable-btn')?.addEventListener('click', () => {
    clearAppLock();
    closeModal();
    onChanged?.();
    showToast('App lock disabled');
  });
  $('#applock-save-btn').onclick = async () => {
    const pin = ($('#applock-pin-input').value || '').trim();
    const bioChecked = Boolean($('#applock-bio-check')?.checked);
    try {
      if (pin) {
        await saveAppLockPin(pin, { biometricEnabled: bioChecked });
      } else if (!hasPin) {
        showToast('Enter a 4 to 6 digit PIN');
        return;
      } else {
        const cur = getAppLockConfig() || {};
        writeJson(APPLOCK_KEY, { ...cur, biometricEnabled: bioChecked });
      }
      if (bioChecked && !getAppLockConfig()?.credId) {
        await enrollBiometricLock().catch(() => {
          showToast('PIN saved (biometrics skipped)');
        });
      }
      closeModal();
      onChanged?.();
      showToast('App lock updated');
    } catch (err) {
      showToast(err.message || 'Could not save App lock');
    }
  };
}

export function showAppLockOverlay({ onUnlocked } = {}) {
  if (!hasAppLockPin() || document.getElementById('applock-overlay')) return;
  const cfg = getAppLockConfig();
  let entered = '';
  const overlay = document.createElement('div');
  overlay.id = 'applock-overlay';
  overlay.className = 'applock-overlay';
  overlay.innerHTML = `
    <div class="applock-card">
      <div class="brand-mark" style="width:44px;height:44px;font-size:24px;margin:0 auto 10px">w</div>
      <h2>Whisper locked</h2>
      <p id="applock-hint">Enter your PIN to continue</p>
      <div class="applock-dots" id="applock-dots"></div>
      <div class="applock-pad">
        ${['1','2','3','4','5','6','7','8','9', cfg?.biometricEnabled ? 'BIO' : '', '0', 'DEL'].map((k) => {
          if (!k) return '<span></span>';
          if (k === 'BIO') return '<button type="button" data-pin-key="BIO" aria-label="Biometrics">ID</button>';
          if (k === 'DEL') return '<button type="button" data-pin-key="DEL" aria-label="Delete">⌫</button>';
          return `<button type="button" data-pin-key="${k}">${k}</button>`;
        }).join('')}
      </div>
    </div>
  `;
  document.body.append(overlay);

  const dotsEl = overlay.querySelector('#applock-dots');
  const hintEl = overlay.querySelector('#applock-hint');
  const renderDots = () => {
    dotsEl.innerHTML = Array.from({ length: Math.max(4, entered.length) })
      .map((_, i) => `<span class="${i < entered.length ? 'filled' : ''}"></span>`)
      .join('');
  };
  renderDots();

  const unlock = () => {
    overlay.remove();
    onUnlocked?.();
  };

  const tryBio = async () => {
    try {
      if (await verifyBiometricLock()) unlock();
    } catch {}
  };

  overlay.querySelectorAll('[data-pin-key]').forEach((btn) => {
    btn.onclick = async () => {
      const k = btn.dataset.pinKey;
      if (k === 'BIO') {
        await tryBio();
        return;
      }
      if (k === 'DEL') {
        entered = entered.slice(0, -1);
        renderDots();
        return;
      }
      if (entered.length < 6) {
        entered += k;
        renderDots();
        if (entered.length >= 4 && await verifyAppLockPin(entered)) {
          unlock();
        } else if (entered.length === 6) {
          hintEl.textContent = 'Incorrect PIN. Try again.';
          entered = '';
          renderDots();
        }
      }
    };
  });

  if (cfg?.biometricEnabled) {
    setTimeout(tryBio, 200);
  }
}
