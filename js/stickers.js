export const STICKER_TAG = '[whisper-sticker]';

export const WHISPER_STICKERS = [
  {
    id: 'wave',
    label: 'Hey!',
    svg: '<svg viewBox="0 0 96 96"><circle cx="48" cy="48" r="40" fill="#ffd97d"/><circle cx="35" cy="42" r="5" fill="#2c241b"/><circle cx="61" cy="42" r="5" fill="#2c241b"/><path d="M34 57q14 14 28 0" fill="none" stroke="#2c241b" stroke-width="4.5" stroke-linecap="round"/><path d="M72 24c8-6 14 4 7 12l-6 7" fill="none" stroke="#ff8a4c" stroke-width="5" stroke-linecap="round"/></svg>',
  },
  {
    id: 'love',
    label: 'Love',
    svg: '<svg viewBox="0 0 96 96"><path d="M48 82S14 60 14 34a19 19 0 0 1 34-11 19 19 0 0 1 34 11c0 26-34 48-34 48z" fill="#ff5c7c"/><ellipse cx="33" cy="30" rx="6" ry="3.5" transform="rotate(-25 33 30)" fill="#fff" opacity=".5"/></svg>',
  },
  {
    id: 'laugh',
    label: 'Haha',
    svg: '<svg viewBox="0 0 96 96"><circle cx="48" cy="48" r="40" fill="#ffe066"/><path d="M29 40q6-7 12 0M55 40q6-7 12 0" fill="none" stroke="#2c241b" stroke-width="4.5" stroke-linecap="round"/><path d="M30 53h36q-2 18-18 18t-18-18z" fill="#2c241b"/><path d="M37 64q11 6 22 0" fill="#ff6b8b"/></svg>',
  },
  {
    id: 'spark',
    label: 'Hype',
    svg: '<svg viewBox="0 0 96 96"><path d="M48 10l9 26 27 4-20 18 5 28-21-14-21 14 5-28-20-18 27-4z" fill="#ff9f43" stroke="#d35400" stroke-width="3" stroke-linejoin="round"/></svg>',
  },
  {
    id: 'cozy',
    label: 'Cozy',
    svg: '<svg viewBox="0 0 96 96"><rect x="20" y="34" width="46" height="42" rx="12" fill="#84d2c5"/><path d="M66 42h9a8 8 0 0 1 0 16h-9" fill="none" stroke="#84d2c5" stroke-width="6"/><path d="M34 23q4-8 0-14M48 23q4-8 0-14" fill="none" stroke="#a6c4bd" stroke-width="3.5" stroke-linecap="round"/></svg>',
  },
  {
    id: 'cool',
    label: 'Cool',
    svg: '<svg viewBox="0 0 96 96"><circle cx="48" cy="48" r="40" fill="#70d6ff"/><rect x="20" y="34" width="24" height="14" rx="5" fill="#18222d"/><rect x="52" y="34" width="24" height="14" rx="5" fill="#18222d"/><path d="M44 39h8" stroke="#18222d" stroke-width="4"/><path d="M36 62q12 9 24 0" fill="none" stroke="#18222d" stroke-width="4.5" stroke-linecap="round"/></svg>',
  },
  {
    id: 'sleepy',
    label: 'Zzz',
    svg: '<svg viewBox="0 0 96 96"><circle cx="48" cy="52" r="36" fill="#b8b5ff"/><path d="M30 48q6 5 12 0M54 48q6 5 12 0" fill="none" stroke="#282357" stroke-width="4" stroke-linecap="round"/><circle cx="48" cy="64" r="5" fill="#282357"/><path d="M66 16h12l-10 12h12" fill="none" stroke="#6c63ff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  },
  {
    id: 'cheers',
    label: 'GG',
    svg: '<svg viewBox="0 0 96 96"><rect x="14" y="28" width="68" height="42" rx="18" fill="#5d9b84"/><circle cx="34" cy="49" r="5" fill="#fff"/><path d="M26 49h16M34 41v16" stroke="#1e3b31" stroke-width="3.5" stroke-linecap="round"/><circle cx="64" cy="43" r="4" fill="#ffe066"/><circle cx="56" cy="54" r="4" fill="#ff7096"/></svg>',
  },
];

export function getStickerById(id) {
  return WHISPER_STICKERS.find((s) => s.id === id) || null;
}

export function extractStickerId(text) {
  const raw = String(text || '').trim();
  if (!raw.startsWith(STICKER_TAG)) return '';
  return raw.slice(STICKER_TAG.length).trim();
}
