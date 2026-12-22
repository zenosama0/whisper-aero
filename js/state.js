import { loadWallpaperIdb, saveWallpaperIdb } from './idb.js?v=75';

export const DEFAULT_REACTION_PALETTE = ['✨', '😆', '💖', '😢', '😭', '💀', '💜'];
export const DEFAULT_DOUBLE_TAP_EMOJI = '❤️';

export const FEATURE_FLAG_PHASES = [
  {
    id: 1,
    title: 'Messaging comfort & privacy',
    summary: 'Core typing, formatting, density, and privacy toggles.',
    status: 'live',
  },
  {
    id: 2,
    title: 'Chat organization & power tools',
    summary: 'Pinned chats, archive, starred messages, and folders.',
    status: 'live',
  },
  {
    id: 3,
    title: 'Expressive media & richer threads',
    summary: 'Pinned messages, disappearing timers, voice speed, and scheduling.',
    status: 'live',
  },
  {
    id: 4,
    title: 'Groups, live calling & security',
    summary: 'Encrypted groups, WebRTC calls, export/import, and app lock.',
    status: 'live',
  },
];

export const FEATURE_FLAGS = [
  // Phase 1 (Live in v49)
  {
    id: 'enterToSend',
    phase: 1,
    label: 'Enter sends message',
    description: 'Shift+Enter adds a new line; turn off to use Ctrl/Cmd+Enter to send',
    defaultValue: true,
    status: 'live',
  },
  {
    id: 'markdownFormatting',
    phase: 1,
    label: 'Inline text formatting',
    description: 'Render **bold**, *italic*, ~~strike~~, and `code` in messages',
    defaultValue: true,
    status: 'live',
  },
  {
    id: 'privacyReadReceipts',
    phase: 1,
    label: 'Send read receipts',
    description: 'Let contacts see when you have read their messages',
    defaultValue: true,
    status: 'live',
  },
  {
    id: 'privacyTypingIndicators',
    phase: 1,
    label: 'Send typing indicator',
    description: 'Show contacts when you are typing in a chat',
    defaultValue: true,
    status: 'live',
  },
  {
    id: 'compactDensity',
    phase: 1,
    label: 'Compact chat layout',
    description: 'Tighter spacing in the chat list and message threads',
    defaultValue: false,
    status: 'live',
  },
  {
    id: 'linkPreviews',
    phase: 1,
    label: 'Rich link previews',
    description: 'Fetch and show preview cards for links in chat',
    defaultValue: true,
    status: 'live',
  },
  // Phase 2
  {
    id: 'pinnedChats',
    phase: 2,
    label: 'Pin chats to top',
    description: 'Pin up to 5 conversations above recent chats',
    defaultValue: false,
    status: 'live',
  },
  {
    id: 'archivedChats',
    phase: 2,
    label: 'Archive chats',
    description: 'Move quiet conversations into a collapsible Archived section',
    defaultValue: false,
    status: 'live',
  },
  {
    id: 'starredMessages',
    phase: 2,
    label: 'Starred messages',
    description: 'Bookmark important messages and browse them anytime',
    defaultValue: false,
    status: 'live',
  },
  {
    id: 'chatFolders',
    phase: 2,
    label: 'Custom chat folders',
    description: 'Organize chats into custom tabs alongside All and Unread',
    defaultValue: false,
    status: 'live',
  },
  // Phase 3
  {
    id: 'pinnedMessages',
    phase: 3,
    label: 'Pin messages in chat',
    description: 'Pin a message to the top bar of a conversation',
    defaultValue: false,
    status: 'live',
  },
  {
    id: 'disappearingMessages',
    phase: 3,
    label: 'Disappearing messages',
    description: 'Per-chat auto-expire timer (24h, 7d, 30d)',
    defaultValue: false,
    status: 'live',
  },
  {
    id: 'voicePlaybackSpeed',
    phase: 3,
    label: 'Voice speed & auto-next',
    description: '1x / 1.5x / 2x voice playback and auto-play next voice note',
    defaultValue: false,
    status: 'live',
  },
  {
    id: 'scheduledMessages',
    phase: 3,
    label: 'Scheduled messages',
    description: 'Queue a message to send automatically at a chosen time',
    defaultValue: false,
    status: 'live',
  },
  // Phase 4
  {
    id: 'groupChats',
    phase: 4,
    label: 'Encrypted group chats',
    description: 'Multi-member conversations with per-device E2EE keys',
    defaultValue: false,
    status: 'live',
  },
  {
    id: 'webrtcVoiceCalls',
    phase: 4,
    label: 'Live voice & video calls',
    description: 'Upgrade call alerts to live WebRTC audio and video calling',
    defaultValue: true,
    status: 'live',
  },
  {
    id: 'chatExport',
    phase: 4,
    label: 'Encrypted chat export',
    description: 'Export decrypted conversations locally as JSON or Markdown',
    defaultValue: false,
    status: 'live',
  },
  {
    id: 'chatImport',
    phase: 4,
    label: 'Chat import',
    description: 'Import a Whisper JSON export as a local archive or inline view',
    defaultValue: false,
    status: 'live',
  },
  {
    id: 'appLockBiometric',
    phase: 4,
    label: 'App lock (PIN / biometrics)',
    description: 'Require PIN or device biometrics when reopening Whisper',
    defaultValue: false,
    status: 'live',
  },
];

const FEATURE_FLAGS_STORAGE_KEY = 'whisper-feature-flags-v1';
const FEATURE_FLAG_MAP = new Map(FEATURE_FLAGS.map((f) => [f.id, f]));

function loadSavedFeatureFlags() {
  const result = {};
  let stored = {};
  try {
    const raw = JSON.parse(localStorage.getItem(FEATURE_FLAGS_STORAGE_KEY) || '{}');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) stored = raw;
  } catch {
    // ignore malformed feature flags
  }
  for (const flag of FEATURE_FLAGS) {
    if (flag.status === 'live' && typeof stored[flag.id] === 'boolean') {
      result[flag.id] = stored[flag.id];
    } else {
      result[flag.id] = Boolean(flag.defaultValue);
    }
  }
  return result;
}

export function isFlagEnabled(flagId) {
  const flag = FEATURE_FLAG_MAP.get(flagId);
  if (!flag || flag.status !== 'live') return false;
  return Boolean(state.featureFlags?.[flagId] ?? flag.defaultValue);
}

export function setFeatureFlag(flagId, enabled) {
  const flag = FEATURE_FLAG_MAP.get(flagId);
  if (!flag || flag.status !== 'live') return false;
  if (!state.featureFlags) state.featureFlags = loadSavedFeatureFlags();
  state.featureFlags[flagId] = Boolean(enabled);
  try {
    localStorage.setItem(FEATURE_FLAGS_STORAGE_KEY, JSON.stringify(state.featureFlags));
  } catch {
    // ignore storage errors
  }
  return state.featureFlags[flagId];
}

export function resetFeatureFlags() {
  try {
    localStorage.removeItem(FEATURE_FLAGS_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  state.featureFlags = loadSavedFeatureFlags();
  return state.featureFlags;
}
export const DEFAULT_CHAT_THEME = {
  mineBg: '',
  mineText: '',
  theirsBg: '',
  theirsText: '',
  chatBg: '',
  bgImage: '',
  bgDim: 0.22,
};
export const CHAT_THEME_PRESETS = [
  { id: 'default', label: 'Default', mineBg: '', theirsBg: '', chatBg: '' },
  { id: 'sage', label: 'Sage Glass', mineBg: '#2f7a64', theirsBg: '#f2f7f5', chatBg: '#e8f1ee' },
  { id: 'dusk', label: 'Dusk Slate', mineBg: '#3b6ea5', theirsBg: '#283342', chatBg: '#18202a' },
  { id: 'sand', label: 'Warm Sand', mineBg: '#b86843', theirsBg: '#fbf4ee', chatBg: '#f4ebe1' },
  { id: 'indigo', label: 'Midnight', mineBg: '#5b4dc7', theirsBg: '#23263a', chatBg: '#141624' },
  { id: 'rose', label: 'Rose Quartz', mineBg: '#a64d79', theirsBg: '#fdf2f7', chatBg: '#f7eaf1' },
  { id: 'ocean', label: 'Deep Ocean', mineBg: '#1c7d8c', theirsBg: '#1c2f3b', chatBg: '#0f1c24' },
  { id: 'forest', label: 'Pine Canopy', mineBg: '#2d6e52', theirsBg: '#1f2d27', chatBg: '#121b17' },
];

export const BUILT_IN_THEMES = {
  standard: [
    { id: 'aero', label: 'Windows Aero', tagline: 'Soft teal glass workspace', swatches: ['#e9f2f5', '#ffffff', '#66a7aa'], isDark: false },
    { id: 'minimal', label: 'Minimal Light', tagline: 'Clean neutral surfaces', swatches: ['#f1f2f2', '#ffffff', '#424f4d'], isDark: false },
    { id: 'dark', label: 'Forest Dark', tagline: 'Deep slate green', swatches: ['#151d1c', '#202b29', '#4e987f'], isDark: true },
    { id: 'amoled', label: 'AMOLED Pitch Black', tagline: 'True zero-glow black', swatches: ['#000000', '#0b0f0e', '#348b72'], isDark: true },
    { id: 'nord', label: 'Nordic Frost', tagline: 'Cool arctic slate', swatches: ['#242933', '#3b4252', '#88c0d0'], isDark: true },
    { id: 'rosepine', label: 'Rosé Dusk', tagline: 'Muted plum & lavender', swatches: ['#191724', '#26233a', '#c4a7e7'], isDark: true },
  ],
  overhauls: [
    { id: 'ios', label: 'iOS iMessage', tagline: 'Segmented tabs, Apple sheets & push motion', swatches: ['#f2f2f7', '#ffffff', '#007aff'], isDark: false },
    { id: 'discord', label: 'Discord Cozy', tagline: 'Server dock, @/# channels & flat feed', swatches: ['#1e1f22', '#313338', '#5865f2'], isDark: true },
    { id: 'material', label: 'Material You', tagline: 'M3 pill navbar, tonal cards & spring lift', swatches: ['#e8f2ec', '#f5fbf6', '#006b58'], isDark: false },
    { id: 'whatsapp', label: 'WhatsApp', tagline: 'Teal header, sand canvas & green bubbles', swatches: ['#008069', '#efeae2', '#25d366'], isDark: false },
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
const savedLiquid = localStorage.getItem('whisper-liquid-glass') === 'true' && !savedFrosted;

export const MAX_MONTHLY_STREAK_RESTORES = 3;
const STREAK_RESTORES_KEY = 'whisper-streak-restores-v1';

function loadStreakRestoresMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(STREAK_RESTORES_KEY) || '{}');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  } catch {
    // ignore malformed restore storage
  }
  return {};
}

function saveStreakRestoresMap(map) {
  try {
    localStorage.setItem(STREAK_RESTORES_KEY, JSON.stringify(map || {}));
  } catch {
    // ignore quota errors
  }
}

function streakMonthKey(nowDate = new Date()) {
  const d = nowDate instanceof Date ? nowDate : new Date(nowDate);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function getStreakRestoreRecord(convId) {
  if (!convId) return { restoredDays: [], usedByMonth: {} };
  const all = loadStreakRestoresMap();
  const rec = all[convId];
  return {
    restoredDays: Array.isArray(rec?.restoredDays) ? rec.restoredDays : [],
    usedByMonth: rec?.usedByMonth && typeof rec.usedByMonth === 'object' ? rec.usedByMonth : {},
  };
}

export function getRestoresUsedThisMonth(convId, nowDate = new Date()) {
  const rec = getStreakRestoreRecord(convId);
  return Math.max(0, Number(rec.usedByMonth[streakMonthKey(nowDate)] || 0));
}

export function getRestoresLeftThisMonth(convId, nowDate = new Date()) {
  return Math.max(0, MAX_MONTHLY_STREAK_RESTORES - getRestoresUsedThisMonth(convId, nowDate));
}

export function applyStreakRestore(convId, gapDays, nowDate = new Date()) {
  if (!convId || !Array.isArray(gapDays) || !gapDays.length) {
    return { ok: false, restoresLeft: getRestoresLeftThisMonth(convId, nowDate) };
  }
  const left = getRestoresLeftThisMonth(convId, nowDate);
  if (left <= 0) return { ok: false, restoresLeft: 0 };
  const all = loadStreakRestoresMap();
  const rec = getStreakRestoreRecord(convId);
  const mergedDays = [...new Set([...rec.restoredDays, ...gapDays])].sort().slice(-400);
  const mKey = streakMonthKey(nowDate);
  const nextUsed = { ...rec.usedByMonth, [mKey]: getRestoresUsedThisMonth(convId, nowDate) + 1 };
  all[convId] = { restoredDays: mergedDays, usedByMonth: nextUsed };
  saveStreakRestoresMap(all);
  return { ok: true, restoresLeft: Math.max(0, MAX_MONTHLY_STREAK_RESTORES - nextUsed[mKey]) };
}

const DEV_OPTIONS_KEY = 'whisper-dev-options-v1';
const DEFAULT_DEV_OPTIONS = {
  enabled: false,
  previewStreakPet: false,
  showInspector: false,
  showEventTriggers: false,
  glassOpacity: 26,
  glassBlur: 18,
  liquidRefraction: 22,
};

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function loadDevOptions() {
  try {
    const raw = JSON.parse(localStorage.getItem(DEV_OPTIONS_KEY) || '{}');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return {
        enabled: Boolean(raw.enabled),
        previewStreakPet: Boolean(raw.previewStreakPet),
        showInspector: Boolean(raw.showInspector),
        showEventTriggers: Boolean(raw.showEventTriggers),
        glassOpacity: clampNum(raw.glassOpacity, 8, 75, DEFAULT_DEV_OPTIONS.glassOpacity),
        glassBlur: clampNum(raw.glassBlur, 4, 36, DEFAULT_DEV_OPTIONS.glassBlur),
        liquidRefraction: clampNum(raw.liquidRefraction, 0, 48, DEFAULT_DEV_OPTIONS.liquidRefraction),
      };
    }
  } catch {
    // ignore malformed dev options
  }
  return { ...DEFAULT_DEV_OPTIONS };
}

export function setDevOption(key, value) {
  if (!state.devOptions) state.devOptions = loadDevOptions();
  if (!(key in DEFAULT_DEV_OPTIONS)) return state.devOptions;
  state.devOptions[key] = Boolean(value);
  try {
    localStorage.setItem(DEV_OPTIONS_KEY, JSON.stringify(state.devOptions));
  } catch {
    // ignore quota errors
  }
  return state.devOptions;
}

export function isEventTriggersVisible() {
  return Boolean(state.devOptions?.enabled && state.devOptions?.showEventTriggers);
}

export function setDevNumberOption(key, value, min = 0, max = 100) {
  if (!state.devOptions) state.devOptions = loadDevOptions();
  if (!(key in DEFAULT_DEV_OPTIONS)) return state.devOptions;
  state.devOptions[key] = clampNum(value, min, max, DEFAULT_DEV_OPTIONS[key]);
  try {
    localStorage.setItem(DEV_OPTIONS_KEY, JSON.stringify(state.devOptions));
  } catch {
    // ignore quota errors
  }
  return state.devOptions;
}

export function resetDevGlassOptions() {
  if (!state.devOptions) state.devOptions = loadDevOptions();
  state.devOptions.glassOpacity = DEFAULT_DEV_OPTIONS.glassOpacity;
  state.devOptions.glassBlur = DEFAULT_DEV_OPTIONS.glassBlur;
  state.devOptions.liquidRefraction = DEFAULT_DEV_OPTIONS.liquidRefraction;
  try {
    localStorage.setItem(DEV_OPTIONS_KEY, JSON.stringify(state.devOptions));
  } catch {
    // ignore quota errors
  }
  return state.devOptions;
}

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
  liquidGlass: savedLiquid,
  devOptions: loadDevOptions(),
  featureFlags: loadSavedFeatureFlags(),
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

let serverThemeSyncHandler = null;
const themeSyncTimers = new Map();

export function setServerThemeSyncHandler(fn) {
  serverThemeSyncHandler = typeof fn === 'function' ? fn : null;
}

function scheduleServerThemeSync(scopeKey, payload) {
  if (!serverThemeSyncHandler || !scopeKey) return;
  if (themeSyncTimers.has(scopeKey)) clearTimeout(themeSyncTimers.get(scopeKey));
  themeSyncTimers.set(
    scopeKey,
    setTimeout(() => {
      themeSyncTimers.delete(scopeKey);
      try {
        void serverThemeSyncHandler(scopeKey, payload);
      } catch {
        // non-fatal
      }
    }, 350),
  );
}

export function syncAppPrefsToServer() {
  const ts = Date.now();
  try { localStorage.setItem('whisper-theme-ts', String(ts)); } catch {}
  scheduleServerThemeSync('app_prefs', {
    theme: state.user?.theme || localStorage.getItem('whisper-theme') || 'aero',
    frostedGlass: state.frostedGlass,
    liquidGlass: state.liquidGlass,
    updatedAt: ts,
  });
}

export function setFrostedGlass(enabled) {
  state.frostedGlass = Boolean(enabled);
  try {
    localStorage.setItem('whisper-frosted-glass', state.frostedGlass ? 'true' : 'false');
    if (state.frostedGlass) {
      state.liquidGlass = false;
      localStorage.setItem('whisper-liquid-glass', 'false');
    }
  } catch {}
  syncAppPrefsToServer();
  return state.frostedGlass;
}

export function setLiquidGlass(enabled) {
  state.liquidGlass = Boolean(enabled);
  try {
    localStorage.setItem('whisper-liquid-glass', state.liquidGlass ? 'true' : 'false');
    if (state.liquidGlass) {
      state.frostedGlass = false;
      localStorage.setItem('whisper-frosted-glass', 'false');
    }
  } catch {}
  syncAppPrefsToServer();
  return state.liquidGlass;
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
  void saveWallpaperIdb('custom-themes', next);
  scheduleServerThemeSync('custom_themes', next);
  try {
    localStorage.setItem('whisper-custom-themes-v1', JSON.stringify(next));
  } catch {
    // Stored in IndexedDB wallpapers store when image exceeds localStorage quota
  }
  return clean;
}

export function deleteCustomTheme(themeId) {
  const cleanId = String(themeId || '').replace(/^custom:/, '');
  state.customThemes = (state.customThemes || []).filter((t) => t.id !== cleanId);
  void saveWallpaperIdb('custom-themes', state.customThemes);
  scheduleServerThemeSync('custom_themes', state.customThemes);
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
  void saveWallpaperIdb('per-chat-themes', state.chatThemesById);
  scheduleServerThemeSync(`chat:${chatId}`, next);
  try {
    localStorage.setItem('whisper-chat-themes-v1', JSON.stringify(state.chatThemesById));
  } catch {
    // quota fallback (persisted in IndexedDB)
  }
  return next;
}

export function resetPerChatTheme(chatId) {
  if (!chatId) return resetChatTheme();
  if (state.chatThemesById) delete state.chatThemesById[chatId];
  void saveWallpaperIdb('per-chat-themes', state.chatThemesById || {});
  scheduleServerThemeSync(`chat:${chatId}`, null);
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
  void saveWallpaperIdb('global-chat-theme', next);
  scheduleServerThemeSync('global_chat_theme', next);
  try {
    localStorage.setItem('whisper-chat-theme', JSON.stringify(next));
  } catch {
    // quota fallback if image is huge
  }
  return state.chatTheme;
}

export function resetChatTheme() {
  state.chatTheme = { ...DEFAULT_CHAT_THEME };
  void saveWallpaperIdb('global-chat-theme', null);
  scheduleServerThemeSync('global_chat_theme', null);
  localStorage.removeItem('whisper-chat-theme');
  return state.chatTheme;
}

export function applyServerThemesSnapshot(rows) {
  if (!Array.isArray(rows) || !rows.length) return false;
  let changed = false;
  for (const row of rows) {
    const k = String(row?.scope_key || '');
    const v = row?.theme_json;
    if (!k) continue;
    if (k === 'global_chat_theme') {
      if (v && typeof v === 'object' && Object.keys(v).length) {
        state.chatTheme = { ...DEFAULT_CHAT_THEME, ...v };
        void saveWallpaperIdb('global-chat-theme', state.chatTheme);
        try { localStorage.setItem('whisper-chat-theme', JSON.stringify(state.chatTheme)); } catch {}
        changed = true;
      }
    } else if (k === 'custom_themes' && Array.isArray(v)) {
      state.customThemes = v.filter((t) => t && t.id && t.name);
      void saveWallpaperIdb('custom-themes', state.customThemes);
      try { localStorage.setItem('whisper-custom-themes-v1', JSON.stringify(state.customThemes)); } catch {}
      changed = true;
    } else if (k === 'app_prefs' && v && typeof v === 'object') {
      const serverTs = Number(v.updatedAt || 0);
      let localTs = 0;
      try { localTs = Number(localStorage.getItem('whisper-theme-ts') || 0); } catch {}
      if (v.theme && state.user && serverTs > 0 && serverTs >= localTs) {
        state.user.theme = v.theme;
        try {
          localStorage.setItem('whisper-theme', v.theme);
          localStorage.setItem('whisper-theme-ts', String(serverTs));
        } catch {}
        changed = true;
      } else if (state.user?.theme && (serverTs === 0 || localTs > serverTs)) {
        syncAppPrefsToServer();
      }
      if (typeof v.frostedGlass === 'boolean') {
        state.frostedGlass = v.frostedGlass;
        try { localStorage.setItem('whisper-frosted-glass', v.frostedGlass ? 'true' : 'false'); } catch {}
        changed = true;
      }
      if (typeof v.liquidGlass === 'boolean') {
        state.liquidGlass = v.liquidGlass && !state.frostedGlass;
        try { localStorage.setItem('whisper-liquid-glass', state.liquidGlass ? 'true' : 'false'); } catch {}
        changed = true;
      }
    } else if (k.startsWith('chat:')) {
      const cid = k.slice(5);
      if (!cid) continue;
      if (!state.chatThemesById) state.chatThemesById = {};
      if (v && typeof v === 'object' && Object.keys(v).length) {
        state.chatThemesById[cid] = { ...DEFAULT_CHAT_THEME, ...v };
      } else {
        delete state.chatThemesById[cid];
      }
      void saveWallpaperIdb('per-chat-themes', state.chatThemesById);
      try { localStorage.setItem('whisper-chat-themes-v1', JSON.stringify(state.chatThemesById)); } catch {}
      changed = true;
    }
  }
  return changed;
}

export async function hydrateThemesFromIdb() {
  try {
    const [globalTheme, perChat, custom] = await Promise.all([
      loadWallpaperIdb('global-chat-theme'),
      loadWallpaperIdb('per-chat-themes'),
      loadWallpaperIdb('custom-themes'),
    ]);
    if (globalTheme && typeof globalTheme === 'object' && !state.chatTheme?.bgImage) {
      state.chatTheme = { ...DEFAULT_CHAT_THEME, ...globalTheme };
    }
    if (perChat && typeof perChat === 'object' && !Array.isArray(perChat)) {
      state.chatThemesById = { ...perChat, ...(state.chatThemesById || {}) };
    }
    if (Array.isArray(custom) && custom.length && (!state.customThemes || !state.customThemes.length)) {
      state.customThemes = custom.filter((t) => t && t.id && t.name);
    }
  } catch {
    // non-fatal
  }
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
