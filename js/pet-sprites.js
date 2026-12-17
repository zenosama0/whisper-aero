// Drop-in pixel art sprite catalog for co-op Streak Pets.
// Switch any pet's `sprite.mode` from 'placeholder' to 'spritesheet' or 'frames'
// once you add PNG/GIF/WebP files under assets/pets/<pet_id>/.

export const PET_VARIANTS = [
  { id: 'classic', label: 'Classic', swatch: '#ff7a2f', primary: '#ff7a2f', secondary: '#ffd166', dark: '#8c2f13' },
  { id: 'sakura', label: 'Sakura', swatch: '#f472b6', primary: '#f472b6', secondary: '#fbcfe8', dark: '#9d174d' },
  { id: 'mint', label: 'Mint', swatch: '#34d399', primary: '#34d399', secondary: '#a7f3d0', dark: '#065f46' },
  { id: 'midnight', label: 'Midnight', swatch: '#6366f1', primary: '#6366f1', secondary: '#c7d2fe', dark: '#312e81' },
  { id: 'gold', label: 'Sunburst', swatch: '#f59e0b', primary: '#f59e0b', secondary: '#fef08a', dark: '#92400e' },
];

export const PET_ACCESSORIES = [
  { id: 'none', label: 'None', minStreak: 0, minXp: 0 },
  { id: 'sprout', label: 'Sprout', minStreak: 5, minXp: 0 },
  { id: 'scarf', label: 'Scarf', minStreak: 10, minXp: 80 },
  { id: 'glasses', label: 'Shades', minStreak: 15, minXp: 180 },
  { id: 'crown', label: 'Crown', minStreak: 25, minXp: 320 },
  { id: 'halo', label: 'Halo', minStreak: 25, minXp: 320 },
];

export const PET_BACKDROPS = [
  { id: 'hearth', label: 'Warm Hearth', preview: 'linear-gradient(160deg, #3b1f16, #7c3b20)', minStreak: 5, minXp: 0 },
  { id: 'meadow', label: 'Mossy Glade', preview: 'linear-gradient(160deg, #17352a, #2f6b53)', minStreak: 5, minXp: 0 },
  { id: 'tidepool', label: 'Tidepool', preview: 'linear-gradient(160deg, #113442, #1f6478)', minStreak: 10, minXp: 80 },
  { id: 'night', label: 'Starlit Roof', preview: 'linear-gradient(160deg, #131836, #28346b)', minStreak: 15, minXp: 180 },
];

export function isPetCosmeticUnlocked(item, streakDays = 0, careXp = 0, devPreview = false) {
  if (devPreview) return true;
  if (!item) return true;
  const reqStreak = Number(item.minStreak || 0);
  const reqXp = Number(item.minXp || 0);
  if (reqStreak <= 0 && reqXp <= 0) return true;
  return Number(streakDays || 0) >= reqStreak || (reqXp > 0 && Number(careXp || 0) >= reqXp);
}

export const PET_TYPES = [
  {
    id: 'ember_sprite',
    name: 'Ember Sprite',
    tagline: 'Cozy hearth flame kept warm by daily chats',
    sprite: {
      mode: 'placeholder', // 'placeholder' | 'spritesheet' | 'frames'
      frameWidth: 64,
      frameHeight: 64,
      scale: 2,
      sheetUrl: './assets/pets/ember_sprite/sheet.png',
      animations: {
        idle: { row: 0, frames: 4, fps: 5 },
        eat: { row: 1, frames: 4, fps: 7 },
        shower: { row: 2, frames: 4, fps: 7 },
        sleep: { row: 3, frames: 2, fps: 2 },
        happy: { row: 4, frames: 4, fps: 8 },
      },
      actionUrls: {
        idle: './assets/pets/ember_sprite/idle.png',
        eat: './assets/pets/ember_sprite/eat.png',
        shower: './assets/pets/ember_sprite/shower.png',
        sleep: './assets/pets/ember_sprite/sleep.png',
        happy: './assets/pets/ember_sprite/happy.png',
      },
    },
  },
  {
    id: 'moss_cat',
    name: 'Moss Cat',
    tagline: 'Sleepy pixel tabby that naps on sunlit ledges',
    sprite: {
      mode: 'placeholder',
      frameWidth: 64,
      frameHeight: 64,
      scale: 2,
      sheetUrl: './assets/pets/moss_cat/sheet.png',
      animations: {
        idle: { row: 0, frames: 4, fps: 5 },
        eat: { row: 1, frames: 4, fps: 7 },
        shower: { row: 2, frames: 4, fps: 7 },
        sleep: { row: 3, frames: 2, fps: 2 },
        happy: { row: 4, frames: 4, fps: 8 },
      },
      actionUrls: {
        idle: './assets/pets/moss_cat/idle.png',
        eat: './assets/pets/moss_cat/eat.png',
        shower: './assets/pets/moss_cat/shower.png',
        sleep: './assets/pets/moss_cat/sleep.png',
        happy: './assets/pets/moss_cat/happy.png',
      },
    },
  },
  {
    id: 'cloud_bun',
    name: 'Cloud Bun',
    tagline: 'Bouncy sky bunny with floppy pixel ears',
    sprite: {
      mode: 'placeholder',
      frameWidth: 64,
      frameHeight: 64,
      scale: 2,
      sheetUrl: './assets/pets/cloud_bun/sheet.png',
      animations: {
        idle: { row: 0, frames: 4, fps: 5 },
        eat: { row: 1, frames: 4, fps: 7 },
        shower: { row: 2, frames: 4, fps: 7 },
        sleep: { row: 3, frames: 2, fps: 2 },
        happy: { row: 4, frames: 4, fps: 8 },
      },
      actionUrls: {
        idle: './assets/pets/cloud_bun/idle.png',
        eat: './assets/pets/cloud_bun/eat.png',
        shower: './assets/pets/cloud_bun/shower.png',
        sleep: './assets/pets/cloud_bun/sleep.png',
        happy: './assets/pets/cloud_bun/happy.png',
      },
    },
  },
  {
    id: 'tide_axolotl',
    name: 'Tide Axolotl',
    tagline: 'Cheerful water buddy with frilly pixel gills',
    sprite: {
      mode: 'placeholder',
      frameWidth: 64,
      frameHeight: 64,
      scale: 2,
      sheetUrl: './assets/pets/tide_axolotl/sheet.png',
      animations: {
        idle: { row: 0, frames: 4, fps: 5 },
        eat: { row: 1, frames: 4, fps: 7 },
        shower: { row: 2, frames: 4, fps: 7 },
        sleep: { row: 3, frames: 2, fps: 2 },
        happy: { row: 4, frames: 4, fps: 8 },
      },
      actionUrls: {
        idle: './assets/pets/tide_axolotl/idle.png',
        eat: './assets/pets/tide_axolotl/eat.png',
        shower: './assets/pets/tide_axolotl/shower.png',
        sleep: './assets/pets/tide_axolotl/sleep.png',
        happy: './assets/pets/tide_axolotl/happy.png',
      },
    },
  },
  {
    id: 'star_owl',
    name: 'Starlet Owl',
    tagline: 'Night-owl companion that guards late streaks',
    sprite: {
      mode: 'placeholder',
      frameWidth: 64,
      frameHeight: 64,
      scale: 2,
      sheetUrl: './assets/pets/star_owl/sheet.png',
      animations: {
        idle: { row: 0, frames: 4, fps: 5 },
        eat: { row: 1, frames: 4, fps: 7 },
        shower: { row: 2, frames: 4, fps: 7 },
        sleep: { row: 3, frames: 2, fps: 2 },
        happy: { row: 4, frames: 4, fps: 8 },
      },
      actionUrls: {
        idle: './assets/pets/star_owl/idle.png',
        eat: './assets/pets/star_owl/eat.png',
        shower: './assets/pets/star_owl/shower.png',
        sleep: './assets/pets/star_owl/sleep.png',
        happy: './assets/pets/star_owl/happy.png',
      },
    },
  },
];

export async function loadPetCatalog({ force = false } = {}) {
  if (typeof fetch !== 'function') return null;
  try {
    const resp = await fetch(`./assets/pets/catalog.json${force ? `?t=${Date.now()}` : ''}`);
    if (!resp.ok) return null;
    const cat = await resp.json();
    if (Array.isArray(cat?.variants) && cat.variants.length) {
      PET_VARIANTS.splice(0, PET_VARIANTS.length, ...cat.variants);
    }
    if (Array.isArray(cat?.backdrops) && cat.backdrops.length) {
      PET_BACKDROPS.splice(0, PET_BACKDROPS.length, ...cat.backdrops);
    }
    if (Array.isArray(cat?.types) && cat.types.length) {
      PET_TYPES.splice(0, PET_TYPES.length, ...cat.types);
    }
    return cat;
  } catch {
    return null;
  }
}

export function getPetTypeDef(id) {
  return PET_TYPES.find((p) => p.id === id) || PET_TYPES[0];
}

export function getPetVariantDef(id) {
  return PET_VARIANTS.find((v) => v.id === id) || PET_VARIANTS[0];
}

// 16x16 pixel-grid art templates (C = primary, S = secondary, D = dark outline, E = eye, B = blush, W = white highlight)
const PIXEL_GRIDS = {
  ember_sprite: [
    '.......CC.......',
    '......CCCC......',
    '.....CCSSCC.....',
    '....CCSSSSCC....',
    '...CCCSSSSSCC...',
    '...CCSSSSSSCC...',
    '..CCSSCCCCSSCC..',
    '..CCSCCCCCCSSCC.',
    '..CCSCECCECSSCC.',
    '..CCSBCCCCBSCC..',
    '..CCSSCCCCSSCC..',
    '...CCSSSSSSCC...',
    '...DDCCCCCCDD...',
    '....DDDDDDDD....',
    '................',
    '................',
  ],
  moss_cat: [
    '...DD......DD...',
    '..DCCD....DCCD..',
    '..DCCCDDDDCCCD..',
    '..DCCCCCCCCCCD..',
    '..DCCWCCCCWCCD..',
    '..DCCECCCECCCD..',
    '..DCBCCCCCCBCD..',
    '...DCCCCCCCCD...',
    '...DCCSSSSCCD...',
    '..DDCCSSSSCCDD..',
    '..DCCCSSSSCCCD..',
    '..DCCCSSSSCCCD..',
    '...DDCCCCCCDD...',
    '...DD..DD..DD...',
    '................',
    '................',
  ],
  cloud_bun: [
    '....DD....DD....',
    '...DCCD..DCCD...',
    '...DCSD..DCSD...',
    '...DCCD..DCCD...',
    '...DCCDDDDCCD...',
    '..DCCCCCCCCCCD..',
    '..DCCECCCECCCD..',
    '..DCBCCCCCCBCD..',
    '...DCCCCCCCCD...',
    '..DDCCSSSSCCDD..',
    '..DCCCSSSSCCCD..',
    '...DCCCCCCCCD...',
    '...DD.DDDD.DD...',
    '................',
    '................',
    '................',
  ],
  tide_axolotl: [
    '.DD..........DD.',
    'DSSDD..DD..DDSSD',
    '.DSCCCCCCCCCCSD.',
    'DSSCCCCCCCCCCSSD',
    '..DCCECCCECCCD..',
    '..DCBCCCCCCBCD..',
    '...DCCCCCCCCD...',
    '..DDCCSSSSCCDD..',
    '..DCCCSSSSCCCD..',
    '...DCCCCCCCCD...',
    '...DDCCCCCCDD...',
    '..DD.DD..DD.DD..',
    '................',
    '................',
    '................',
    '................',
  ],
  star_owl: [
    '..DD........DD..',
    '..DCSD....DCSD..',
    '...DCCCCCCCCD...',
    '..DCCWWCCWWCCD..',
    '..DCCEWCCWECCD..',
    '..DCCCCSSCCCCD..',
    '..DCCSSSSSSCCD..',
    '..DCCSSSSSSCCD..',
    '..DDCCSSSSCCDD..',
    '...DDCCCCCCDD...',
    '....DCCCCCCCD...',
    '....SS....SS....',
    '................',
    '................',
    '................',
    '................',
  ],
};
PIXEL_GRIDS.beeg_cat = PIXEL_GRIDS.moss_cat;

function renderAccessoryPixels(acc) {
  if (acc === 'crown') {
    return '<rect x="5" y="0" width="1" height="2" fill="#facc15"/><rect x="8" y="0" width="1" height="2" fill="#facc15"/><rect x="11" y="0" width="1" height="2" fill="#facc15"/><rect x="5" y="2" width="7" height="1" fill="#eab308"/>';
  }
  if (acc === 'sprout') {
    return '<rect x="8" y="1" width="1" height="2" fill="#22c55e"/><rect x="6" y="0" width="2" height="1" fill="#4ade80"/><rect x="9" y="0" width="2" height="1" fill="#4ade80"/>';
  }
  if (acc === 'halo') {
    return '<rect x="5" y="0" width="6" height="1" fill="#fde047"/><rect x="4" y="1" width="1" height="1" fill="#facc15"/><rect x="11" y="1" width="1" height="1" fill="#facc15"/>';
  }
  if (acc === 'scarf') {
    return '<rect x="4" y="10" width="8" height="2" fill="#ef4444"/><rect x="9" y="12" width="2" height="2" fill="#dc2626"/>';
  }
  if (acc === 'glasses') {
    return '<rect x="4" y="5" width="3" height="2" fill="#111827"/><rect x="9" y="5" width="3" height="2" fill="#111827"/><rect x="7" y="5" width="2" height="1" fill="#111827"/>';
  }
  return '';
}

function renderActionOverlay(action) {
  if (action === 'eat') {
    return '<rect x="12" y="9" width="3" height="3" fill="#ef4444"/><rect x="13" y="8" width="1" height="1" fill="#22c55e"/>';
  }
  if (action === 'shower') {
    return '<rect x="2" y="2" width="1" height="2" fill="#38bdf8"/><rect x="13" y="3" width="1" height="2" fill="#7dd3fc"/><rect x="1" y="7" width="2" height="2" fill="#bae6fd"/><rect x="13" y="8" width="2" height="2" fill="#e0f2fe"/>';
  }
  if (action === 'sleep') {
    return '<rect x="12" y="1" width="3" height="1" fill="#e2e8f0"/><rect x="13" y="2" width="1" height="1" fill="#e2e8f0"/><rect x="12" y="3" width="3" height="1" fill="#e2e8f0"/>';
  }
  if (action === 'happy') {
    return '<rect x="1" y="2" width="1" height="1" fill="#fb7185"/><rect x="3" y="2" width="1" height="1" fill="#fb7185"/><rect x="1" y="3" width="3" height="1" fill="#fb7185"/><rect x="2" y="4" width="1" height="1" fill="#fb7185"/>';
  }
  return '';
}

export function renderPetSpriteHtml({
  petType = 'ember_sprite',
  colorVariant = 'classic',
  accessory = 'none',
  action = 'idle',
  size = 112,
} = {}) {
  const def = getPetTypeDef(petType);
  const variant = getPetVariantDef(colorVariant);
  const sp = def.sprite || { mode: 'placeholder' };
  const skinOverride = sp.skins?.[colorVariant] || null;
  const activeMode = skinOverride?.mode || sp.mode || 'placeholder';
  const safeAction = String(action || 'idle');

  const sheetUrl = skinOverride?.sheetUrl || sp.sheetUrl;
  const animMap = skinOverride?.animations || sp.animations;
  if (activeMode === 'spritesheet' && sheetUrl) {
    const anim = animMap?.[safeAction] || animMap?.idle || { row: 0, frames: 4, fps: 5 };
    const fw = Number(skinOverride?.frameWidth || sp.frameWidth || 64);
    const fh = Number(skinOverride?.frameHeight || sp.frameHeight || 64);
    const scale = Math.max(1, Math.round((Number(size) || 112) / fw));
    const dur = (Number(anim.frames || 4) / Math.max(1, Number(anim.fps || 5))).toFixed(2);
    const totalW = fw * Number(anim.frames || 4) * scale;
    const rowY = -(Number(anim.row || 0) * fh * scale);
    return `<div class="pet-pixel-sheet pet-anim-${safeAction}" style="width:${fw * scale}px;height:${fh * scale}px;background-image:url('${sheetUrl}');background-position:0 ${rowY}px;background-size:${totalW}px auto;--pet-sheet-end:-${totalW}px;--pet-sheet-steps:${Number(anim.frames || 4)};--pet-sheet-dur:${dur}s" aria-hidden="true"></div>`;
  }

  const actionUrls = skinOverride?.actionUrls || sp.actionUrls;
  if (activeMode === 'frames' && actionUrls) {
    const src = actionUrls[safeAction] || actionUrls.idle || '';
    if (src) {
      const anim = animMap?.[safeAction] || animMap?.idle || { frames: 1, fps: 5 };
      const frames = Math.max(1, Number(anim.frames || 1));
      if (frames > 1) {
        const fw = Number(skinOverride?.frameWidth || sp.frameWidth || 64);
        const fh = Number(skinOverride?.frameHeight || sp.frameHeight || 64);
        const scale = Math.max(1, Math.round((Number(size) || 112) / fw));
        const dur = (frames / Math.max(1, Number(anim.fps || 5))).toFixed(2);
        const totalW = fw * frames * scale;
        return `<div class="pet-pixel-sheet pet-anim-${safeAction}" style="width:${fw * scale}px;height:${fh * scale}px;background-image:url('${src}');background-position:0 0;background-size:${totalW}px auto;--pet-sheet-end:-${totalW}px;--pet-sheet-steps:${frames};--pet-sheet-dur:${dur}s" aria-hidden="true"></div>`;
      }
      return `<img class="pet-pixel-frame pet-anim-${safeAction}" src="${src}" alt="${def.name}" style="width:${Number(size)}px;height:${Number(size)}px" decoding="async">`;
    }
  }

  const grid = PIXEL_GRIDS[def.placeholderGrid || def.id] || PIXEL_GRIDS[def.id] || PIXEL_GRIDS.ember_sprite;
  const palette = {
    C: variant.primary,
    S: variant.secondary,
    D: variant.dark,
    E: safeAction === 'sleep' ? variant.dark : '#1e1b18',
    B: '#fb7185',
    W: '#ffffff',
  };
  let rects = '';
  for (let y = 0; y < grid.length; y++) {
    const row = grid[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.' || !palette[ch]) continue;
      rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${palette[ch]}"/>`;
    }
  }
  rects += renderAccessoryPixels(accessory);
  rects += renderActionOverlay(safeAction);
  return `<svg class="pet-pixel-svg pet-anim-${safeAction}" width="${Number(size)}" height="${Number(size)}" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
}
