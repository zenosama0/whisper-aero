export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));

export function linkifyEscapedText(value) {
  const safe = esc(value);
  return safe.replace(/https?:\/\/[^\s<>"']+/gi, (rawUrl) => {
    let url = rawUrl;
    let trail = '';
    while (/[.,!?;:)\]]$/.test(url)) {
      if (url.endsWith(')') && (url.match(/\(/g) || []).length >= (url.match(/\)/g) || []).length) break;
      trail = url.slice(-1) + trail;
      url = url.slice(0, -1);
    }
    return `<a class="msg-link" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${trail}`;
  });
}

export function formatRichEscapedText(value, { markdown = true } = {}) {
  let text = esc(value);
  const links = [];
  text = text.replace(/https?:\/\/[^\s<>"']+/gi, (rawUrl) => {
    let url = rawUrl;
    let trail = '';
    while (/[.,!?;:)\]]$/.test(url)) {
      if (url.endsWith(')') && (url.match(/\(/g) || []).length >= (url.match(/\)/g) || []).length) break;
      trail = url.slice(-1) + trail;
      url = url.slice(0, -1);
    }
    const idx = links.length;
    links.push(`<a class="msg-link" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${trail}`);
    return `\u0000L${idx}\u0000`;
  });

  if (markdown) {
    const codeSpans = [];
    text = text.replace(/`([^`\n]+)`/g, (_m, code) => {
      const idx = codeSpans.length;
      codeSpans.push(`<code class="msg-code">${code}</code>`);
      return `\u0000C${idx}\u0000`;
    });
    text = text.replace(/\*\*([^\n*](?:[^\n]*?[^\n*])?)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/~~([^\n~](?:[^\n]*?[^\n~])?)~~/g, '<del>$1</del>');
    text = text.replace(/(^|[\s(>])\*([^\s*][^*\n]*?[^\s*]|[^\s*])\*(?=$|[\s.,!?;:)<])/g, '$1<em>$2</em>');
    text = text.replace(/\u0000C(\d+)\u0000/g, (_m, i) => codeSpans[Number(i)] || '');
  }

  return text.replace(/\u0000L(\d+)\u0000/g, (_m, i) => links[Number(i)] || '');
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (value) => UUID_RE.test(String(value || ''));

export function initials(name) {
  return (name || '?')
    .trim()
    .split(/\s+/)
    .map((part) => part[0] || '')
    .join('')
    .slice(0, 2)
    .toUpperCase() || '?';
}

export function safeImageUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/["'()\\\n\r\t<>]/.test(s)) return '';
  if (/^data:image\/(png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=]+$/i.test(s)) return s;
  if (/^blob:(https?:\/\/|null)/i.test(s)) return s;
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {
    // Reject invalid URLs
  }
  return '';
}

export function sanitizeFieldText(value, maxLen = 48) {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export const AVATAR_THUMB_KEY = 'whisper-avatar-thumbs-v1';

function readThumbStore() {
  try {
    const raw = JSON.parse(localStorage.getItem(AVATAR_THUMB_KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

export function getCachedAvatarThumb(key) {
  if (!key) return '';
  const entry = readThumbStore()[key];
  return typeof entry?.data === 'string' ? entry.data : '';
}

export async function cacheAvatarThumbnail(key, signedUrl, versionTag = '') {
  if (!key || !signedUrl || typeof document === 'undefined') return '';
  const store = readThumbStore();
  const existing = store[key];
  if (
    existing?.data
    && (!versionTag || existing.tag === versionTag)
    && Date.now() - Number(existing.ts || 0) < 12 * 3600 * 1000
  ) {
    return existing.data;
  }
  let objectUrl = '';
  try {
    const res = await fetch(signedUrl);
    if (!res.ok) return '';
    const blob = await res.blob();
    objectUrl = URL.createObjectURL(blob);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = objectUrl;
    });
    const size = 88;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    const w = img.naturalWidth || size;
    const h = img.naturalHeight || size;
    const side = Math.min(w, h);
    const sx = Math.max(0, (w - side) / 2);
    const sy = Math.max(0, (h - side) / 2);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
    const data = canvas.toDataURL('image/jpeg', 0.76);
    if (!data.startsWith('data:image/')) return '';
    const next = readThumbStore();
    next[key] = { data, tag: String(versionTag || ''), ts: Date.now() };
    const entries = Object.entries(next)
      .sort((a, b) => Number(b[1]?.ts || 0) - Number(a[1]?.ts || 0))
      .slice(0, 25);
    localStorage.setItem(AVATAR_THUMB_KEY, JSON.stringify(Object.fromEntries(entries)));
    return data;
  } catch {
    return '';
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

export function avatarMarkup(person, extraClass = '') {
  const safeAvatar = safeImageUrl(person?.avatar) || safeImageUrl(person?.avatarThumb);
  if (safeAvatar) {
    return `<span class="avatar ${extraClass}" style="background-image:url('${esc(safeAvatar)}');background-size:cover;background-position:center" aria-label="${esc(person.name || '')}"></span>`;
  }
  const color = person?.color || '#dce8e2';
  return `<span class="avatar ${extraClass}" style="background:${esc(color)};color:#586d61">${esc(person?.initial || initials(person?.name))}</span>`;
}

export function formatTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function dayKey(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatDayLabel(iso) {
  if (!iso) return 'RECENT';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'RECENT';
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const key = dayKey(iso);
  if (key === dayKey(today.toISOString())) return 'Today';
  if (key === dayKey(yesterday.toISOString())) return 'Yesterday';
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

export function formatLastSeen(iso, isOnline) {
  if (isOnline) return 'online';
  if (!iso) return 'last seen recently';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 'last seen recently';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 90) return 'last seen just now';
  if (diffSec < 3600) return `last seen ${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `last seen today at ${formatTime(iso)}`;
  return `last seen ${formatDayLabel(iso)}`;
}

export function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  return n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`;
}

let toastTimer = 0;
export function showToast(msg) {
  const clean = String(msg ?? '').trim();
  if (!clean) return;
  if (typeof window !== 'undefined' && typeof window.WhisperNative?.showToast === 'function') {
    try {
      window.WhisperNative.showToast(clean);
      return;
    } catch {
      // Fall back to web toast
    }
  }
  const el = $('#toast');
  if (!el) return;
  el.textContent = clean;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

let uiHistoryDepth = 0;
let suppressPopCount = 0;

export function pushUiLayer(name) {
  try {
    uiHistoryDepth++;
    history.pushState({ whisperLayer: name, depth: uiHistoryDepth }, '');
  } catch {
    // Ignore history push errors in restricted contexts.
  }
}

export function popUiLayer(count = 1) {
  const n = Math.min(count, uiHistoryDepth);
  if (n > 0 && history.state?.whisperLayer) {
    uiHistoryDepth -= n;
    suppressPopCount += n;
    history.go(-n);
  }
}

export function consumePopLayer() {
  if (suppressPopCount > 0) {
    suppressPopCount--;
    return false;
  }
  if (uiHistoryDepth > 0) uiHistoryDepth--;
  return true;
}

let lastModalTrigger = null;
let modalCloseTimer = null;
let modalDragBound = false;

function initModalSheetDrag(modal) {
  if (!modal || modalDragBound) return;
  modalDragBound = true;
  let startY = 0;
  let lastY = 0;
  let lastT = 0;
  let velocity = 0;
  let dragging = false;
  let eligible = false;

  modal.addEventListener('touchstart', (e) => {
    if (!modal.classList.contains('modal-as-page') || window.innerWidth > 700) return;
    if (e.touches.length !== 1) return;
    const card = modal.querySelector('.modal-card');
    if (!card) return;
    const onHeader = !!e.target.closest('.modal-page-bar, .modal-sheet-grab');
    const atTop = card.scrollTop <= 1;
    if (!onHeader && !atTop) return;
    eligible = true;
    dragging = false;
    startY = e.touches[0].clientY;
    lastY = startY;
    lastT = performance.now();
    velocity = 0;
  }, { passive: true });

  modal.addEventListener('touchmove', (e) => {
    if (!eligible || e.touches.length !== 1) return;
    const card = modal.querySelector('.modal-card');
    if (!card) return;
    const y = e.touches[0].clientY;
    const dy = y - startY;
    if (!dragging) {
      if (dy < 8) {
        if (dy < -8) eligible = false;
        return;
      }
      if (!e.target.closest('.modal-page-bar, .modal-sheet-grab') && card.scrollTop > 1) {
        eligible = false;
        return;
      }
      dragging = true;
      modal.style.transition = 'none';
    }
    const now = performance.now();
    const dt = Math.max(1, now - lastT);
    velocity = (y - lastY) / dt;
    lastY = y;
    lastT = now;
    const clamped = Math.max(0, dy);
    modal.style.transform = `translateY(${clamped}px)`;
  }, { passive: true });

  const finishDrag = () => {
    if (!eligible) return;
    const wasDragging = dragging;
    eligible = false;
    dragging = false;
    if (!wasDragging) return;
    const dy = Math.max(0, lastY - startY);
    modal.style.transition = 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)';
    if (dy > 110 || velocity > 0.55) {
      closeModal();
    } else {
      modal.style.transform = '';
      setTimeout(() => { modal.style.transition = ''; }, 210);
    }
  };

  modal.addEventListener('touchend', finishDrag, { passive: true });
  modal.addEventListener('touchcancel', finishDrag, { passive: true });
}

export function openModal(html, { mode = 'compact', title = '' } = {}) {
  const modal = $('#modal');
  const body = $('#modal-body');
  if (!modal || !body) return;
  if (modalCloseTimer) {
    clearTimeout(modalCloseTimer);
    modalCloseTimer = null;
  }
  modal.classList.remove('modal-closing');
  modal.style.transform = '';
  modal.style.transition = '';
  initModalSheetDrag(modal);
  if (!modal.open && document.activeElement instanceof HTMLElement) {
    lastModalTrigger = document.activeElement;
  }
  const isPage = mode === 'page';
  modal.classList.toggle('modal-as-page', isPage);
  modal.classList.toggle('modal-compact', !isPage);
  const pageHeader = isPage
    ? `<div class="modal-page-bar"><span class="modal-sheet-grab" aria-hidden="true"></span><div class="modal-page-bar-row"><button type="button" class="back-btn modal-page-back" data-modal-page-back aria-label="Back"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg></button><span class="modal-page-title">${esc(title)}</span></div></div>`
    : '';
  body.innerHTML = `${pageHeader}${html}`;
  body.querySelector('[data-modal-page-back]')?.addEventListener('click', () => closeModal());
  body.querySelectorAll('[value="cancel"]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      closeModal();
    });
  });
  if (!modal.open) {
    pushUiLayer('modal');
    modal.showModal();
  }
}

export function closeModal(immediate = false) {
  const modal = $('#modal');
  if (!modal) return;
  const finishClose = () => {
    modalCloseTimer = null;
    modal.classList.remove('modal-closing');
    modal.style.transform = '';
    modal.style.transition = '';
    if (modal.open) modal.close();
    const trigger = lastModalTrigger;
    lastModalTrigger = null;
    if (trigger && typeof trigger.focus === 'function' && trigger.isConnected) {
      setTimeout(() => trigger.focus({ preventScroll: true }), 10);
    }
  };
  if (modal.open && !immediate && modal.classList.contains('modal-as-page') && window.innerWidth <= 700) {
    if (modalCloseTimer) return;
    modal.classList.add('modal-closing');
    modal.style.transition = 'transform 0.2s cubic-bezier(0.32, 0.72, 0, 1)';
    modal.style.transform = 'translateY(100%)';
    modalCloseTimer = setTimeout(finishClose, 200);
    return;
  }
  if (modalCloseTimer) {
    clearTimeout(modalCloseTimer);
    modalCloseTimer = null;
  }
  finishClose();
}

export function playNotificationChime(enabled = true, type = 'message') {
  if (!enabled) return;
  if (type !== 'call' && typeof window !== 'undefined' && typeof window.WhisperNative?.playNotificationSound === 'function') {
    try {
      window.WhisperNative.playNotificationSound();
      return;
    } catch {
      // Fall back to WebAudio chime
    }
  }
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(type === 'call' ? 660 : 587.33, ctx.currentTime);
    if (type !== 'call') {
      osc.frequency.exponentialRampToValueAtTime(783.99, ctx.currentTime + 0.09);
    }
    gain.gain.setValueAtTime(0.04, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (type === 'call' ? 0.25 : 0.16));
    osc.start();
    setTimeout(() => {
      osc.stop();
      ctx.close().catch(() => {});
    }, type === 'call' ? 270 : 180);
  } catch {
    // Audio playback may be blocked prior to user interaction.
  }
}

let activeCallRingTimer = 0;

export function stopCallRingtone() {
  if (activeCallRingTimer) {
    clearInterval(activeCallRingTimer);
    activeCallRingTimer = 0;
  }
}

export function startCallRingtone() {
  stopCallRingtone();
  const playBurst = () => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes = [784, 988, 784, 988];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + i * 0.16);
        gain.gain.setValueAtTime(0.001, now + i * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.16 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.16 + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.16);
        osc.stop(now + i * 0.16 + 0.15);
      });
      setTimeout(() => ctx.close().catch(() => {}), 800);
    } catch {
      // Ignore WebAudio restrictions
    }
    haptic([240, 120, 240]);
  };
  playBurst();
  activeCallRingTimer = setInterval(playBurst, 1500);
}

export function haptic(pattern = 15) {
  try {
    if (typeof window !== 'undefined' && typeof window.WhisperNative?.vibrate === 'function') {
      const ms = Array.isArray(pattern) ? (Number(pattern[0]) || 15) : (Number(pattern) || 15);
      window.WhisperNative.vibrate(ms);
      return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Vibration API unavailable or blocked.
  }
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function parseCssColorToRgb(colorStr) {
  const s = String(colorStr || '').trim();
  if (!s || s === 'transparent' || s === 'none') return null;
  if (s.startsWith('#')) {
    let hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      hex = hex.slice(0, 3).split('').map((c) => c + c).join('');
    }
    if (hex.length >= 6) {
      const n = parseInt(hex.slice(0, 6), 16);
      if (Number.isFinite(n)) return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    return null;
  }
  const m = s.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?/i);
  if (m) {
    const a = m[4] !== undefined ? Number(m[4]) : 1;
    if (a < 0.08) return null;
    return [Math.round(Number(m[1])), Math.round(Number(m[2])), Math.round(Number(m[3]))];
  }
  return null;
}

export function relativeLuminance(r, g, b) {
  const toLin = (v) => {
    const c = Math.max(0, Math.min(255, v)) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

export function contrastRatio(rgb1, rgb2) {
  if (!rgb1 || !rgb2) return 1;
  const l1 = relativeLuminance(rgb1[0], rgb1[1], rgb1[2]);
  const l2 = relativeLuminance(rgb2[0], rgb2[1], rgb2[2]);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

export function pickReadableTextColor(
  bgColor,
  preferredColor = '',
  { light = '#f7faf9', dark = '#111917', minRatio = 4.5 } = {},
) {
  const bgRgb = Array.isArray(bgColor) ? bgColor : parseCssColorToRgb(bgColor);
  if (!bgRgb) return preferredColor || '';
  const prefRgb = parseCssColorToRgb(preferredColor);
  if (prefRgb && contrastRatio(bgRgb, prefRgb) >= minRatio) {
    return preferredColor;
  }
  const lightRgb = parseCssColorToRgb(light) || [247, 250, 249];
  const darkRgb = parseCssColorToRgb(dark) || [17, 25, 23];
  return contrastRatio(bgRgb, lightRgb) >= contrastRatio(bgRgb, darkRgb) ? light : dark;
}

const imgLuminanceCache = new Map();

export function estimateImageLuminance(imgSrc) {
  const key = String(imgSrc || '').trim();
  if (!key || typeof document === 'undefined') return Promise.resolve(0.25);
  if (imgLuminanceCache.has(key)) return Promise.resolve(imgLuminanceCache.get(key));
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 16;
        c.height = 16;
        const ctx = c.getContext('2d');
        if (!ctx) return resolve(0.25);
        ctx.drawImage(img, 0, 0, 16, 16);
        const { data } = ctx.getImageData(0, 0, 16, 16);
        let sum = 0;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          sum += relativeLuminance(data[i], data[i + 1], data[i + 2]);
          count++;
        }
        const lum = count ? sum / count : 0.25;
        imgLuminanceCache.set(key, lum);
        resolve(lum);
      } catch {
        resolve(0.25);
      }
    };
    img.onerror = () => resolve(0.25);
    img.src = key;
  });
}
