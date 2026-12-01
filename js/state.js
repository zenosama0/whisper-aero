export const DEFAULT_REACTION_PALETTE = ['✨', '😆', '💖', '😢', '😭', '💀', '💜'];
export const DEFAULT_DOUBLE_TAP_EMOJI = '❤️';
export const DEFAULT_CHAT_THEME = {
  mineBg: '',
  mineText: '',
  theirsBg: '',
  theirsText: '',
  bgImage: '',
  bgDim: 0.22,
};
export const CHAT_THEME_PRESETS = [
  { id: 'default', label: 'Default', mineBg: '', theirsBg: '' },
  { id: 'sage', label: 'Sage Glass', mineBg: '#2f7a64', theirsBg: '#f2f7f5' },
  { id: 'dusk', label: 'Dusk Slate', mineBg: '#395b85', theirsBg: '#27313d' },
  { id: 'sand', label: 'Warm Sand', mineBg: '#b86843', theirsBg: '#fbf4ee' },
  { id: 'indigo', label: 'Midnight', mineBg: '#5b4dc7', theirsBg: '#222436' },
  { id: 'rose', label: 'Rose Quartz', mineBg: '#a64d79', theirsBg: '#fdf2f7' },
];

export const BUILT_IN_THEMES = {
  standard: [
    { id: 'aero', label: 'Windows Aero', isDark: false },
    { id: 'minimal', label: 'Minimal Light', isDark: false },
    { id: 'dark', label: 'Forest Dark', isDark: true },
    { id: 'amoled', label: 'AMOLED Pitch Black', isDark: true },
    { id: 'nord', label: 'Nordic Frost', isDark: true },
    { id: 'rosepine', label: 'Rosé Dusk', isDark: true },
  ],
  overhauls: [
    { id: 'ios', label: 'iOS iMessage (Overhaul)', isDark: false },
    { id: 'discord', label: 'Discord Cozy (Overhaul)', isDark: true },
    { id: 'material', label: 'Material You (Overhaul)', isDark: false },
  ],
};

function loadSavedCustomThemes() {
  try {
    const raw = JSON.parse(localStorage.getItem('whisper-custom-themes-v1') || '[]');
    if (Array.isArray(raw)) return raw.filter((t) => t && t.id && t.name);
  } catch {
    // ignore malformed custom themes
  }
  return [];
}

export function computeContrastText(hex) {
  const clean = String(hex || '').replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return '';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.57 ? '#1d2a29' : '#f7fbfa';
}

function loadSavedChatTheme() {
  try {
    const raw = JSON.parse(localStorage.getItem('whisper-chat-theme') || 'null');
    if (raw && typeof raw === 'object') {
      const merged = { ...DEFAULT_CHAT_THEME, ...raw };
      if (merged.mineBg && !merged.mineText) merged.mineText = computeContrastText(merged.mineBg);
      if (merged.theirsBg && !merged.theirsText) merged.theirsText = computeContrastText(merged.theirsBg);
      merged.bgDim = Math.max(0, Math.min(0.75, Number(merged.bgDim) || 0));
      return merged;
    }
  } catch {
    // ignore malformed stored chat theme
  }
  return { ...DEFAULT_CHAT_THEME };
}

function loadSavedReactionPalette() {
  try {
    const raw = JSON.parse(localStorage.getItem('whisper-reaction-palette') || 'null');
    if (Array.isArray(raw)) {
      const cleaned = raw.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 8);
      if (cleaned.length) return cleaned;
    }
  } catch {
    // ignore malformed stored palette
  }
  return [...DEFAULT_REACTION_PALETTE];
}

function loadSavedDoubleTapEmoji() {
  const saved = (localStorage.getItem('whisper-double-tap-emoji') || '').trim();
  return saved || DEFAULT_DOUBLE_TAP_EMOJI;
}

function loadSavedNicknames() {
  try {
    const raw = JSON.parse(localStorage.getItem('whisper-nicknames-v1') || 'null');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  } catch {
    // ignore malformed nicknames
  }
  return {};
}

function loadSavedPerChatThemes() {
  try {
    const raw = JSON.parse(localStorage.getItem('whisper-chat-themes-v1') || 'null');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  } catch {
    // ignore malformed per-chat themes
  }
  return {};
}

function loadSavedDrafts() {
  try {
    const raw = JSON.parse(localStorage.getItem('whisper-drafts-v1') || 'null');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  } catch {
    // ignore malformed drafts
  }
  return {};
}

const savedTheme = localStorage.getItem('whisper-theme') || 'aero';
const savedSound = localStorage.getItem('whisper-sound') !== 'false';
const savedFrosted = localStorage.getItem('whisper-frosted-glass') === 'true';

export const state = {
  user: {
    id: null,
    name: '',
    username: '',
    about: '',
    theme: savedTheme,
    avatar: '',
  },
  chats: [],
  incomingRequests: [],
  outgoingRequests: [],
  activeChatId: null,
  onlineUsers: new Set(),
  typingChats: new Set(),
  replyingTo: null, // { id, senderName, text, fileName }
  editingMessage: null, // { id, conversationId, text }
  pendingAttachments: [], // [{ id, file, previewUrl, isViewOnce }]
  chatSearch: { open: false, term: '', matchIds: [], activeIndex: 0 },
  filter: 'all',
  query: '',
  soundEnabled: savedSound,
  frostedGlass: savedFrosted,
  customThemes: loadSavedCustomThemes(),
  reactionPalette: loadSavedReactionPalette(),
  doubleTapEmoji: loadSavedDoubleTapEmoji(),
  chatTheme: loadSavedChatTheme(),
  chatThemesById: loadSavedPerChatThemes(),
  nicknames: loadSavedNicknames(),
  drafts: loadSavedDrafts(),
  mediaUrlCache: new Map(),
  avatarUrlCache: new Map(),
};

export function getDisplayName(chatOrPeer) {
  if (!chatOrPeer) return 'Whisper';
  const peerId = chatOrPeer.peerId || chatOrPeer.id;
  const nick = peerId ? String(state.nicknames?.[peerId] || '').trim() : '';
  return nick || chatOrPeer.name || chatOrPeer.display_name || chatOrPeer.username || 'Whisper';
}

export function setFriendNickname(peerId, nickname) {
  if (!peerId) return '';
  const clean = String(nickname || '').trim().slice(0, 48);
  if (!state.nicknames) state.nicknames = {};
  if (clean) state.nicknames[peerId] = clean;
  else delete state.nicknames[peerId];
  try {
    localStorage.setItem('whisper-nicknames-v1', JSON.stringify(state.nicknames));
  } catch {
    // ignore quota errors
  }
  return clean;
}

export function getCustomThemeById(themeId) {
  const str = String(themeId || '');
  if (!str.startsWith('custom:')) return null;
  const id = str.slice(7);
  return (state.customThemes || []).find((t) => t.id === id) || null;
}

export function isThemeDark(themeId) {
  const str = String(themeId || 'aero');
  if (str.startsWith('custom:')) {
    return Boolean(getCustomThemeById(str)?.isDark);
  }
  const all = [...BUILT_IN_THEMES.standard, ...BUILT_IN_THEMES.overhauls];
  return Boolean(all.find((t) => t.id === str)?.isDark);
}

export function setFrostedGlass(enabled) {
  state.frostedGlass = Boolean(enabled);
  try {
    localStorage.setItem('whisper-frosted-glass', state.frostedGlass ? 'true' : 'false');
  } catch {}
  return state.frostedGlass;
}

export function saveCustomTheme(themeObj) {
  const id = themeObj.id || `ct-${Date.now().toString(36)}`;
  const clean = {
    id,
    name: String(themeObj.name || 'Custom theme').trim().slice(0, 32) || 'Custom theme',
    isDark: Boolean(themeObj.isDark),
    appBg: themeObj.appBg || (themeObj.isDark ? '#121817' : '#eef5f4'),
    panelBg: themeObj.panelBg || (themeObj.isDark ? '#1b2422' : '#ffffff'),
    accent: themeObj.accent || '#5d9b84',
    mineBg: themeObj.mineBg || '#5d9b84',
    theirsBg: themeObj.theirsBg || (themeObj.isDark ? '#24312e' : '#ffffff'),
    bgImage: themeObj.bgImage || '',
    bgDim: Math.max(0, Math.min(0.75, Number(themeObj.bgDim) || 0.22)),
  };
  const next = [clean, ...(state.customThemes || []).filter((t) => t.id !== id)].slice(0, 20);
  state.customThemes = next;
  try {
    localStorage.setItem('whisper-custom-themes-v1', JSON.stringify(next));
  } catch {
    throw new Error('Theme image is too large to save in browser storage');
  }
  return clean;
}

export function deleteCustomTheme(themeId) {
  const cleanId = String(themeId || '').replace(/^custom:/, '');
  state.customThemes = (state.customThemes || []).filter((t) => t.id !== cleanId);
  try {
    localStorage.setItem('whisper-custom-themes-v1', JSON.stringify(state.customThemes));
  } catch {}
}

export function getEffectiveChatTheme(chatId) {
  const perChat = chatId ? state.chatThemesById?.[chatId] : null;
  if (perChat && typeof perChat === 'object') {
    const merged = { ...DEFAULT_CHAT_THEME, ...perChat };
    if (merged.mineBg && !merged.mineText) merged.mineText = computeContrastText(merged.mineBg);
    if (merged.theirsBg && !merged.theirsText) merged.theirsText = computeContrastText(merged.theirsBg);
    merged.bgDim = Math.max(0, Math.min(0.75, Number(merged.bgDim) || 0));
    return merged;
  }
  const activeCustom = getCustomThemeById(state.user?.theme);
  const base = state.chatTheme || { ...DEFAULT_CHAT_THEME };
  if (activeCustom && !base.mineBg && !base.theirsBg && !base.bgImage) {
    const merged = {
      mineBg: activeCustom.mineBg || '',
      mineText: activeCustom.mineBg ? computeContrastText(activeCustom.mineBg) : '',
      theirsBg: activeCustom.theirsBg || '',
      theirsText: activeCustom.theirsBg ? computeContrastText(activeCustom.theirsBg) : '',
      bgImage: activeCustom.bgImage || '',
      bgDim: Math.max(0, Math.min(0.75, Number(activeCustom.bgDim) || 0)),
    };
    return merged;
  }
  return base;
}

export function setPerChatTheme(chatId, patch) {
  if (!chatId) return setChatTheme(patch);
  const current = state.chatThemesById?.[chatId] || { ...state.chatTheme };
  const next = { ...DEFAULT_CHAT_THEME, ...current, ...patch };
  if ('mineBg' in patch && !('mineText' in patch)) {
    next.mineText = next.mineBg ? computeContrastText(next.mineBg) : '';
  }
  if ('theirsBg' in patch && !('theirsText' in patch)) {
    next.theirsText = next.theirsBg ? computeContrastText(next.theirsBg) : '';
  }
  next.bgDim = Math.max(0, Math.min(0.75, Number(next.bgDim) || 0));
  if (!state.chatThemesById) state.chatThemesById = {};
  state.chatThemesById[chatId] = next;
  try {
    localStorage.setItem('whisper-chat-themes-v1', JSON.stringify(state.chatThemesById));
  } catch {
    // quota fallback
  }
  return next;
}

export function resetPerChatTheme(chatId) {
  if (!chatId) return resetChatTheme();
  if (state.chatThemesById) delete state.chatThemesById[chatId];
  try {
    localStorage.setItem('whisper-chat-themes-v1', JSON.stringify(state.chatThemesById || {}));
  } catch {
    // ignore
  }
  return getEffectiveChatTheme(null);
}

export function getChatDraft(chatId) {
  return chatId ? String(state.drafts?.[chatId] || '') : '';
}

export function setChatDraft(chatId, text) {
  if (!chatId) return;
  const val = String(text || '');
  if (!state.drafts) state.drafts = {};
  if (val.trim()) state.drafts[chatId] = val;
  else delete state.drafts[chatId];
  try {
    localStorage.setItem('whisper-drafts-v1', JSON.stringify(state.drafts));
  } catch {
    // ignore
  }
}

export function setChatTheme(patch) {
  const next = { ...state.chatTheme, ...patch };
  if ('mineBg' in patch && !('mineText' in patch)) {
    next.mineText = next.mineBg ? computeContrastText(next.mineBg) : '';
  }
  if ('theirsBg' in patch && !('theirsText' in patch)) {
    next.theirsText = next.theirsBg ? computeContrastText(next.theirsBg) : '';
  }
  next.bgDim = Math.max(0, Math.min(0.75, Number(next.bgDim) || 0));
  state.chatTheme = next;
  try {
    localStorage.setItem('whisper-chat-theme', JSON.stringify(next));
  } catch {
    // quota fallback if image is huge
  }
  return state.chatTheme;
}

export function resetChatTheme() {
  state.chatTheme = { ...DEFAULT_CHAT_THEME };
  localStorage.removeItem('whisper-chat-theme');
  return state.chatTheme;
}

export function setReactionPalette(list) {
  const cleaned = Array.isArray(list)
    ? list.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 8)
    : [];
  state.reactionPalette = cleaned.length ? cleaned : [...DEFAULT_REACTION_PALETTE];
  localStorage.setItem('whisper-reaction-palette', JSON.stringify(state.reactionPalette));
  return state.reactionPalette;
}

export function setDoubleTapEmoji(emoji) {
  const cleaned = String(emoji || '').trim();
  state.doubleTapEmoji = cleaned || DEFAULT_DOUBLE_TAP_EMOJI;
  localStorage.setItem('whisper-double-tap-emoji', state.doubleTapEmoji);
  return state.doubleTapEmoji;
}

export function getChat(chatId) {
  return state.chats.find((c) => c.id === chatId) || null;
}

export function getActiveChat() {
  return getChat(state.activeChatId);
}

export function upsertMessage(chatId, message) {
  const chat = getChat(chatId);
  if (!chat) return false;
  const idx = chat.messages.findIndex(
    (m) => m.id === message.id || (message.clientTempId && m.id === message.clientTempId),
  );
  if (idx >= 0) {
    chat.messages[idx] = { ...chat.messages[idx], ...message };
  } else {
    chat.messages.push(message);
  }
  chat.messages.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  chat.latestMessage = chat.messages.at(-1) || chat.latestMessage;
  return idx < 0;
}

export function resetState() {
  state.user = {
    id: null,
    name: '',
    username: '',
    about: '',
    theme: localStorage.getItem('whisper-theme') || 'aero',
    avatar: '',
  };
  state.chats = [];
  state.incomingRequests = [];
  state.outgoingRequests = [];
  state.activeChatId = null;
  state.onlineUsers = new Set();
  state.typingChats = new Set();
  state.replyingTo = null;
  state.editingMessage = null;
  for (const item of state.pendingAttachments || []) {
    if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
  }
  state.pendingAttachments = [];
  state.chatSearch = { open: false, term: '', matchIds: [], activeIndex: 0 };
  state.mediaUrlCache.clear();
  state.avatarUrlCache.clear();
}
