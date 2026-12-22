// Unlisted admin workbench for Whisper pet sprites, skins, actions, and backdrops.
import { renderPetSpriteHtml } from './pet-sprites.js?v=73';

const DEFAULT_PASS_HASH = '8d48416a50e96572e55e2350c28f5eb9d12382fa4a39dd00d77575a4c9a1875b';
const PASS_STORAGE_KEY = 'whisper-pet-studio-pass-hash-v1';
const SESSION_UNLOCK_KEY = 'whisper-pet-studio-unlocked-v1';
const IDB_NAME = 'whisper-pet-studio-db';
const IDB_STORE = 'handles';
const IDB_HANDLE_KEY = 'repoDir';

const $ = (sel, root = document) => root.querySelector(sel);

let catalog = { version: 1, variants: [], backdrops: [], types: [] };
let selectedPetIdx = 0;
let selectedSkinId = 'base'; // 'base' or variant id
let selectedActionKey = 'idle';
let selectedBackdropIdx = 0;
let activeMainTab = 'pets';

let repoDirHandle = null; // Resolved WhisperAero directory handle
let repoHasGit = false;
const stagedFiles = new Map(); // relPath -> Blob
const previewObjectUrls = new Map(); // relPath -> objectUrl

let sheetImg = null;
let actionStripImg = null;
const actionFrameLists = new Map(); // `${pet.id}::${skinId}::${actionKey}` -> Array<{ img, width, height, thumbUrl }>
let animPlaying = true;
let animFrameIdx = 0;
let animLastTick = 0;

function showToast(msg, ms = 2800) {
  const bar = $('#toast-bar');
  if (!bar) return;
  bar.textContent = msg;
  bar.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => bar.classList.add('hidden'), ms);
}

async function sha256Pass(pass) {
  const bytes = new TextEncoder().encode(`whisper-pet-studio:v1:${String(pass || '')}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function getExpectedPassHash() {
  return localStorage.getItem(PASS_STORAGE_KEY) || DEFAULT_PASS_HASH;
}

// IndexedDB persistence for FileSystemDirectoryHandle
function openHandleDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function saveRepoHandle(handle) {
  const db = await openHandleDb();
  if (!db) return;
  await new Promise((resolve) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(handle, IDB_HANDLE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function loadRepoHandle() {
  const db = await openHandleDb();
  if (!db) return null;
  return new Promise((resolve) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(IDB_HANDLE_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  });
}

async function dirHasFile(dirHandle, relParts) {
  try {
    let cur = dirHandle;
    for (let i = 0; i < relParts.length - 1; i += 1) {
      cur = await cur.getDirectoryHandle(relParts[i]);
    }
    await cur.getFileHandle(relParts[relParts.length - 1]);
    return true;
  } catch {
    return false;
  }
}

async function dirHasSubdir(dirHandle, name) {
  try {
    await dirHandle.getDirectoryHandle(name);
    return true;
  } catch {
    return false;
  }
}

async function resolveWhisperRepoDir(pickedHandle) {
  if (!pickedHandle) return null;
  if (await dirHasFile(pickedHandle, ['js', 'pet-sprites.js']) && await dirHasFile(pickedHandle, ['version.json'])) {
    const hasGit = (await dirHasSubdir(pickedHandle, '.git'));
    return { dir: pickedHandle, hasGit };
  }
  try {
    const sub = await pickedHandle.getDirectoryHandle('WhisperAero');
    if (await dirHasFile(sub, ['js', 'pet-sprites.js']) && await dirHasFile(sub, ['version.json'])) {
      const hasGit = (await dirHasSubdir(pickedHandle, '.git')) || (await dirHasSubdir(sub, '.git'));
      return { dir: sub, hasGit };
    }
  } catch {
    // not in WhisperAero subfolder
  }
  return null;
}

async function readTextFromRepo(relPath) {
  if (!repoDirHandle) return null;
  try {
    const parts = relPath.split('/').filter(Boolean);
    let cur = repoDirHandle;
    for (let i = 0; i < parts.length - 1; i += 1) {
      cur = await cur.getDirectoryHandle(parts[i]);
    }
    const fh = await cur.getFileHandle(parts[parts.length - 1]);
    const file = await fh.getFile();
    return await file.text();
  } catch {
    return null;
  }
}

async function readBlobFromRepo(relPath) {
  if (!repoDirHandle) return null;
  try {
    const parts = relPath.replace(/^\.\//, '').split('/').filter(Boolean);
    let cur = repoDirHandle;
    for (let i = 0; i < parts.length - 1; i += 1) {
      cur = await cur.getDirectoryHandle(parts[i]);
    }
    const fh = await cur.getFileHandle(parts[parts.length - 1]);
    return await fh.getFile();
  } catch {
    return null;
  }
}

async function hydrateRepoAssetUrls() {
  if (!repoDirHandle) return;
  const urls = new Set();
  for (const p of catalog.types || []) {
    if (p.sprite?.sheetUrl) urls.add(p.sprite.sheetUrl);
    for (const u of Object.values(p.sprite?.actionUrls || {})) if (u) urls.add(u);
    for (const sk of Object.values(p.sprite?.skins || {})) {
      if (sk?.sheetUrl) urls.add(sk.sheetUrl);
      for (const u of Object.values(sk?.actionUrls || {})) if (u) urls.add(u);
    }
  }
  for (const b of catalog.backdrops || []) {
    if (b?.imageUrl) urls.add(b.imageUrl);
  }
  for (const raw of urls) {
    const clean = String(raw || '').replace(/^\.\//, '');
    if (!clean || previewObjectUrls.has(clean)) continue;
    const file = await readBlobFromRepo(clean);
    if (file) previewObjectUrls.set(clean, URL.createObjectURL(file));
  }
}

async function writeBlobToRepo(relPath, blobOrText) {
  const parts = relPath.split('/').filter(Boolean);
  let cur = repoDirHandle;
  for (let i = 0; i < parts.length - 1; i += 1) {
    cur = await cur.getDirectoryHandle(parts[i], { create: true });
  }
  const fh = await cur.getFileHandle(parts[parts.length - 1], { create: true });
  const writable = await fh.createWritable();
  await writable.write(blobOrText);
  await writable.close();
}

async function copyDirRecursive(srcDir, dstDir) {
  for await (const [name, entry] of srcDir.entries()) {
    if (entry.kind === 'file') {
      const file = await entry.getFile();
      const dstFile = await dstDir.getFileHandle(name, { create: true });
      const w = await dstFile.createWritable();
      await w.write(file);
      await w.close();
    } else if (entry.kind === 'directory') {
      const subDst = await dstDir.getDirectoryHandle(name, { create: true });
      await copyDirRecursive(entry, subDst);
    }
  }
}

async function getSubdirIfExists(rootDir, parts) {
  let cur = rootDir;
  for (const part of parts) {
    try {
      cur = await cur.getDirectoryHandle(part);
    } catch {
      return null;
    }
  }
  return cur;
}

async function moveRepoSubdir(parentParts, oldName, newName) {
  if (!repoDirHandle || !oldName || !newName || oldName === newName) return false;
  const parent = await getSubdirIfExists(repoDirHandle, parentParts);
  if (!parent) return false;
  let oldDir;
  try {
    oldDir = await parent.getDirectoryHandle(oldName);
  } catch {
    return false;
  }
  const newDir = await parent.getDirectoryHandle(newName, { create: true });
  await copyDirRecursive(oldDir, newDir);
  await parent.removeEntry(oldName, { recursive: true });
  return true;
}

async function moveRepoFile(parentParts, oldName, newName) {
  if (!repoDirHandle || !oldName || !newName || oldName === newName) return false;
  const parent = await getSubdirIfExists(repoDirHandle, parentParts);
  if (!parent) return false;
  let oldFile;
  try {
    oldFile = await parent.getFileHandle(oldName);
  } catch {
    return false;
  }
  const file = await oldFile.getFile();
  const newFile = await parent.getFileHandle(newName, { create: true });
  const w = await newFile.createWritable();
  await w.write(file);
  await w.close();
  await parent.removeEntry(oldName);
  return true;
}

function tagDiskIds(cat) {
  for (const p of cat?.types || []) p._diskId = p.id;
  for (const b of cat?.backdrops || []) b._diskId = b.id;
}

function migrateMapPrefix(map, oldPrefix, newPrefix) {
  for (const [k, v] of [...map.entries()]) {
    if (k.startsWith(oldPrefix)) {
      map.delete(k);
      map.set(`${newPrefix}${k.slice(oldPrefix.length)}`, v);
    }
  }
}

function rewritePetPaths(pet, oldId, newId) {
  if (!pet || !oldId || !newId || oldId === newId) return;
  if (!pet.placeholderGrid) pet.placeholderGrid = oldId;
  const swapUrl = (u) => (typeof u === 'string'
    ? u.replace(new RegExp(`(^|\\./)assets/pets/${oldId}/`), `$1assets/pets/${newId}/`)
    : u);
  const sp = pet.sprite;
  if (sp) {
    if (sp.sheetUrl) sp.sheetUrl = swapUrl(sp.sheetUrl);
    for (const [k, u] of Object.entries(sp.actionUrls || {})) sp.actionUrls[k] = swapUrl(u);
    for (const sk of Object.values(sp.skins || {})) {
      if (sk?.sheetUrl) sk.sheetUrl = swapUrl(sk.sheetUrl);
      for (const [k, u] of Object.entries(sk?.actionUrls || {})) sk.actionUrls[k] = swapUrl(u);
    }
  }
  migrateMapPrefix(stagedFiles, `assets/pets/${oldId}/`, `assets/pets/${newId}/`);
  migrateMapPrefix(previewObjectUrls, `assets/pets/${oldId}/`, `assets/pets/${newId}/`);
  migrateMapPrefix(actionFrameLists, `${oldId}::`, `${newId}::`);
}

function rewriteBackdropPaths(bd, oldId, newId) {
  if (!bd || !oldId || !newId || oldId === newId) return;
  const oldRel = `assets/pets/backdrops/${oldId}.png`;
  const newRel = `assets/pets/backdrops/${newId}.png`;
  if (typeof bd.imageUrl === 'string' && bd.imageUrl.replace(/^\.\//, '') === oldRel) {
    bd.imageUrl = `./${newRel}`;
  }
  if (stagedFiles.has(oldRel)) {
    stagedFiles.set(newRel, stagedFiles.get(oldRel));
    stagedFiles.delete(oldRel);
  }
  if (previewObjectUrls.has(oldRel)) {
    previewObjectUrls.set(newRel, previewObjectUrls.get(oldRel));
    previewObjectUrls.delete(oldRel);
  }
}

function updateRepoUi(status, label) {
  const pill = $('#repo-status-pill');
  const txt = $('#repo-status-text');
  const reconBtn = $('#repo-reconnect-btn');
  if (pill) pill.className = `repo-pill ${status}`;
  if (txt) txt.textContent = label;
  if (reconBtn) reconBtn.classList.toggle('hidden', status !== 'prompt');
}

async function connectResolvedHandle(handle, { askPermission = false } = {}) {
  if (!handle) return false;
  let perm = await handle.queryPermission({ mode: 'readwrite' });
  if (perm !== 'granted' && askPermission) {
    perm = await handle.requestPermission({ mode: 'readwrite' });
  }
  if (perm !== 'granted') {
    updateRepoUi('prompt', `Remembered: ${handle.name}`);
    return false;
  }
  const resolved = await resolveWhisperRepoDir(handle);
  if (!resolved) {
    updateRepoUi('disconnected', 'Folder missing js/pet-sprites.js');
    showToast('Selected folder does not match WhisperAero repo');
    return false;
  }
  repoDirHandle = resolved.dir;
  repoHasGit = resolved.hasGit;
  await saveRepoHandle(handle);
  updateRepoUi('connected', `${resolved.dir.name}${repoHasGit ? ' (git)' : ''}`);
  const localCat = await readTextFromRepo('assets/pets/catalog.json');
  if (localCat) {
    try {
      catalog = JSON.parse(localCat);
    } catch {
      // keep fetched catalog
    }
  }
  tagDiskIds(catalog);
  await hydrateRepoAssetUrls();
  renderAll();
  showToast(`Connected to ${resolved.dir.name}`);
  return true;
}

function getCurrentPet() {
  return catalog.types[selectedPetIdx] || catalog.types[0] || null;
}

function getActiveSpriteConfig(pet) {
  if (!pet) return null;
  if (!pet.sprite) pet.sprite = { mode: 'placeholder', frameWidth: 64, frameHeight: 64, scale: 2, animations: {}, actionUrls: {}, skins: {} };
  if (selectedSkinId === 'base') return pet.sprite;
  if (!pet.sprite.skins) pet.sprite.skins = {};
  if (!pet.sprite.skins[selectedSkinId]) {
    pet.sprite.skins[selectedSkinId] = {
      mode: pet.sprite.mode || 'spritesheet',
      frameWidth: pet.sprite.frameWidth || 64,
      frameHeight: pet.sprite.frameHeight || 64,
      sheetUrl: '',
      animations: JSON.parse(JSON.stringify(pet.sprite.animations || {})),
      actionUrls: {},
    };
  }
  return pet.sprite.skins[selectedSkinId];
}

function resolvePreviewUrl(url) {
  if (!url) return '';
  const clean = url.replace(/^\.\//, '');
  if (previewObjectUrls.has(clean)) return previewObjectUrls.get(clean);
  return url;
}

function loadSheetImageForCurrent() {
  const pet = getCurrentPet();
  const sp = getActiveSpriteConfig(pet);
  const effectiveMode = selectedSkinId === 'base' ? (pet?.sprite?.mode || 'placeholder') : (sp?.mode || 'spritesheet');
  const rawUrl = effectiveMode === 'spritesheet' ? (sp?.sheetUrl || '') : '';
  const src = resolvePreviewUrl(rawUrl);
  if (!src) {
    sheetImg = null;
    drawSheetCanvas();
    return;
  }
  const img = new Image();
  img.onload = () => {
    sheetImg = img;
    syncDividerInputsFromImage();
    drawSheetCanvas();
  };
  img.onerror = () => {
    sheetImg = null;
    drawSheetCanvas();
  };
  img.src = src;
}

function syncDividerInputsFromImage() {
  const pet = getCurrentPet();
  const sp = getActiveSpriteConfig(pet);
  if (!sp || !sheetImg) return;
  const fw = Math.max(8, Number(sp.frameWidth || 64));
  const fh = Math.max(8, Number(sp.frameHeight || 64));
  const ox = Number(sp.offsetX || 0);
  const oy = Number(sp.offsetY || 0);
  const gx = Number(sp.gapX || 0);
  const gy = Number(sp.gapY || 0);
  const cols = Math.max(1, Math.floor((sheetImg.width - ox + gx) / (fw + gx)));
  const rows = Math.max(1, Math.floor((sheetImg.height - oy + gy) / (fh + gy)));
  $('#in-cols').value = String(cols);
  $('#in-rows').value = String(rows);
  $('#sheet-meta-readout').textContent = `${sheetImg.width}×${sheetImg.height}px · ${cols}×${rows} grid`;
}

function drawSheetCanvas() {
  const canvas = $('#sheet-canvas');
  const hint = $('#sheet-empty-hint');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const pet = getCurrentPet();
  const sp = getActiveSpriteConfig(pet);
  if (!sheetImg) {
    canvas.width = 480;
    canvas.height = 180;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    hint?.classList.remove('hidden');
    $('#sheet-meta-readout').textContent = 'No sheet loaded';
    return;
  }
  hint?.classList.add('hidden');
  canvas.width = sheetImg.width;
  canvas.height = sheetImg.height;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(sheetImg, 0, 0);

  const fw = Math.max(8, Number(sp?.frameWidth || 64));
  const fh = Math.max(8, Number(sp?.frameHeight || 64));
  const ox = Number(sp?.offsetX || 0);
  const oy = Number(sp?.offsetY || 0);
  const gx = Number(sp?.gapX || 0);
  const gy = Number(sp?.gapY || 0);
  const activeAnim = sp?.animations?.[selectedActionKey];

  ctx.lineWidth = 1;
  let row = 0;
  for (let y = oy; y + fh <= sheetImg.height; y += fh + gy) {
    const isActiveRow = activeAnim && Number(activeAnim.row) === row;
    let col = 0;
    for (let x = ox; x + fw <= sheetImg.width; x += fw + gx) {
      const inFrames = isActiveRow && col < Number(activeAnim.frames || 1);
      ctx.strokeStyle = inFrames ? '#f59e0b' : 'rgba(255,255,255,0.28)';
      ctx.strokeRect(x + 0.5, y + 0.5, fw - 1, fh - 1);
      if (inFrames) {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
        ctx.fillRect(x, y, fw, fh);
      }
      col += 1;
    }
    row += 1;
  }
}

function syncPlaceholderPreviewHost() {
  const host = $('#placeholder-preview-host');
  const canvas = $('#preview-canvas');
  if (!host || !canvas) return;
  const pet = getCurrentPet();
  const sp = getActiveSpriteConfig(pet);
  const effectiveMode = selectedSkinId === 'base' ? (pet?.sprite?.mode || 'placeholder') : (sp?.mode || 'spritesheet');
  const hasSpriteSource = (effectiveMode === 'spritesheet' && sheetImg)
    || (effectiveMode === 'frames' && actionStripImg);
  if (!hasSpriteSource && pet) {
    canvas.classList.add('hidden');
    host.classList.remove('hidden');
    host.innerHTML = renderPetSpriteHtml({
      petType: pet.id,
      colorVariant: selectedSkinId === 'base' ? 'classic' : selectedSkinId,
      action: selectedActionKey,
      size: 136,
    });
  } else {
    host.classList.add('hidden');
    canvas.classList.remove('hidden');
  }
}

function drawPreviewFrame(ts = 0) {
  requestAnimationFrame(drawPreviewFrame);
  const canvas = $('#preview-canvas');
  if (!canvas || activeMainTab !== 'pets') return;
  const ctx = canvas.getContext('2d');
  const pet = getCurrentPet();
  const sp = getActiveSpriteConfig(pet);
  const anim = sp?.animations?.[selectedActionKey] || sp?.animations?.idle || { row: 0, frames: 4, fps: 5 };
  const totalFrames = Math.max(1, Number(anim.frames || 1));
  const fps = Math.max(1, Number(anim.fps || 5));

  if (animPlaying && ts - animLastTick >= 1000 / fps) {
    animLastTick = ts;
    animFrameIdx = (animFrameIdx + 1) % totalFrames;
  }
  const readout = $('#anim-frame-readout');
  if (readout) readout.textContent = `F${(animFrameIdx % totalFrames) + 1}/${totalFrames}`;

  const effectiveMode = selectedSkinId === 'base' ? (pet?.sprite?.mode || 'placeholder') : (sp?.mode || 'spritesheet');
  if (effectiveMode === 'placeholder') return;

  if (effectiveMode === 'frames' && actionStripImg && sp) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;
    const fw = Math.max(1, Math.round(actionStripImg.width / totalFrames));
    const fh = actionStripImg.height;
    const sx = (animFrameIdx % totalFrames) * fw;
    const scale = Math.min(Math.floor(canvas.width / fw), Math.floor(canvas.height / fh)) || 1;
    const dw = fw * scale;
    const dh = fh * scale;
    ctx.drawImage(actionStripImg, sx, 0, fw, fh, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
    return;
  }

  if (!sheetImg || !sp) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = false;

  const fw = Math.max(8, Number(sp.frameWidth || 64));
  const fh = Math.max(8, Number(sp.frameHeight || 64));
  const ox = Number(sp.offsetX || 0);
  const oy = Number(sp.offsetY || 0);
  const gx = Number(sp.gapX || 0);
  const gy = Number(sp.gapY || 0);
  const sx = ox + (animFrameIdx % totalFrames) * (fw + gx);
  const sy = oy + Number(anim.row || 0) * (fh + gy);
  const scale = Math.min(Math.floor(canvas.width / fw), Math.floor(canvas.height / fh)) || 1;
  const dw = fw * scale;
  const dh = fh * scale;
  ctx.drawImage(sheetImg, sx, sy, fw, fh, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
}

function getActionFrameKey(pet, skinId, actionKey) {
  return `${pet?.id || 'pet'}::${skinId || 'base'}::${actionKey || 'idle'}`;
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function renderActionFramesStrip() {
  const strip = $('#action-frames-strip');
  const label = $('#action-frames-label');
  const pet = getCurrentPet();
  if (!strip || !pet) return;
  const key = getActionFrameKey(pet, selectedSkinId, selectedActionKey);
  const list = actionFrameLists.get(key) || [];
  if (label) label.textContent = `${selectedActionKey} · ${list.length} frame${list.length === 1 ? '' : 's'}`;
  if (!list.length) {
    strip.innerHTML = `<div class="frame-empty">No individual frames for <strong>${selectedActionKey}</strong> yet. Click + Add frame PNG(s) or drop PNG files here.</div>`;
    return;
  }
  strip.innerHTML = list.map((f, idx) => `
    <div class="frame-tile">
      <img src="${f.thumbUrl}" alt="Frame ${idx + 1}">
      <div class="frame-tile-bar">
        <button type="button" data-frame-move="-1" data-frame-idx="${idx}" title="Move left">&lt;</button>
        <span>F${idx + 1}</span>
        <button type="button" data-frame-move="1" data-frame-idx="${idx}" title="Move right">&gt;</button>
        <button type="button" data-frame-del="${idx}" title="Remove">×</button>
      </div>
    </div>
  `).join('');

  strip.querySelectorAll('[data-frame-move]').forEach((btn) => {
    btn.onclick = async () => {
      const i = Number(btn.dataset.frameIdx);
      const dir = Number(btn.dataset.frameMove);
      const j = i + dir;
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      await rebuildActionStripFromFrames();
    };
  });
  strip.querySelectorAll('[data-frame-del]').forEach((btn) => {
    btn.onclick = async () => {
      const i = Number(btn.dataset.frameDel);
      list.splice(i, 1);
      await rebuildActionStripFromFrames();
    };
  });
}

async function rebuildActionStripFromFrames() {
  const pet = getCurrentPet();
  const sp = getActiveSpriteConfig(pet);
  if (!pet || !sp) return;
  const key = getActionFrameKey(pet, selectedSkinId, selectedActionKey);
  const list = actionFrameLists.get(key) || [];
  if (!list.length) {
    if (sp.actionUrls) delete sp.actionUrls[selectedActionKey];
    actionStripImg = null;
    renderActionFramesStrip();
    syncPlaceholderPreviewHost();
    return;
  }
  const fw = Math.max(8, ...list.map((f) => f.width));
  const fh = Math.max(8, ...list.map((f) => f.height));
  const off = document.createElement('canvas');
  off.width = fw * list.length;
  off.height = fh;
  const octx = off.getContext('2d');
  octx.imageSmoothingEnabled = false;
  list.forEach((f, idx) => {
    const dx = idx * fw + Math.floor((fw - f.width) / 2);
    const dy = fh - f.height;
    octx.drawImage(f.img, dx, dy);
  });
  const blob = await new Promise((resolve) => off.toBlob(resolve, 'image/png'));
  if (!blob) return;
  const relPath = selectedSkinId === 'base'
    ? `assets/pets/${pet.id}/${selectedActionKey}.png`
    : `assets/pets/${pet.id}/skins/${selectedSkinId}/${selectedActionKey}.png`;
  if (!sp.actionUrls) sp.actionUrls = {};
  sp.actionUrls[selectedActionKey] = stageAssetFile(relPath, blob);
  sp.mode = 'frames';
  if (selectedSkinId === 'base') pet.sprite.mode = 'frames';
  sp.frameWidth = fw;
  sp.frameHeight = fh;
  if (!sp.animations) sp.animations = {};
  if (!sp.animations[selectedActionKey]) sp.animations[selectedActionKey] = { row: 0, frames: list.length, fps: 6 };
  sp.animations[selectedActionKey].frames = list.length;

  actionStripImg = await loadImageElement(resolvePreviewUrl(sp.actionUrls[selectedActionKey]));
  animFrameIdx = 0;
  renderPetRail();
  renderInspector();
  renderActionFramesStrip();
  syncPlaceholderPreviewHost();
  showToast(`Stitched ${list.length} frame${list.length === 1 ? '' : 's'} -> ${relPath}`);
}

async function appendActionFrameFiles(fileList) {
  const pet = getCurrentPet();
  if (!pet || !fileList?.length) return;
  const key = getActionFrameKey(pet, selectedSkinId, selectedActionKey);
  if (!actionFrameLists.has(key)) actionFrameLists.set(key, []);
  const list = actionFrameLists.get(key);
  for (const file of fileList) {
    if (!file.type.startsWith('image/')) continue;
    const objUrl = URL.createObjectURL(file);
    try {
      const img = await loadImageElement(objUrl);
      list.push({ img, width: img.width, height: img.height, thumbUrl: objUrl });
    } catch {
      URL.revokeObjectURL(objUrl);
    }
  }
  await rebuildActionStripFromFrames();
}

async function loadActionFramesForCurrent() {
  const pet = getCurrentPet();
  const sp = getActiveSpriteConfig(pet);
  const effectiveMode = selectedSkinId === 'base' ? (pet?.sprite?.mode || 'placeholder') : (sp?.mode || 'spritesheet');
  if (!pet || !sp || effectiveMode !== 'frames') {
    actionStripImg = null;
    renderActionFramesStrip();
    syncPlaceholderPreviewHost();
    return;
  }
  const key = getActionFrameKey(pet, selectedSkinId, selectedActionKey);
  const rawUrl = sp.actionUrls?.[selectedActionKey] || '';
  const src = resolvePreviewUrl(rawUrl);
  if (!src) {
    actionStripImg = null;
    renderActionFramesStrip();
    syncPlaceholderPreviewHost();
    return;
  }
  try {
    const img = await loadImageElement(src);
    actionStripImg = img;
    if (!actionFrameLists.has(key)) {
      const anim = sp.animations?.[selectedActionKey] || { frames: 1 };
      const count = Math.max(1, Number(anim.frames || 1));
      const fw = Math.max(1, Math.round(img.width / count));
      const fh = img.height;
      const frames = [];
      for (let i = 0; i < count; i += 1) {
        const c = document.createElement('canvas');
        c.width = fw;
        c.height = fh;
        const cx = c.getContext('2d');
        cx.imageSmoothingEnabled = false;
        cx.drawImage(img, i * fw, 0, fw, fh, 0, 0, fw, fh);
        const dataUrl = c.toDataURL('image/png');
        const tileImg = await loadImageElement(dataUrl);
        frames.push({ img: tileImg, width: fw, height: fh, thumbUrl: dataUrl });
      }
      actionFrameLists.set(key, frames);
    }
  } catch {
    actionStripImg = null;
  }
  renderActionFramesStrip();
  syncPlaceholderPreviewHost();
}

function sliceRowToBlob(actionKey) {
  const pet = getCurrentPet();
  const sp = getActiveSpriteConfig(pet);
  if (!sheetImg || !sp) return null;
  const anim = sp.animations?.[actionKey];
  if (!anim) return null;
  const fw = Math.max(8, Number(sp.frameWidth || 64));
  const fh = Math.max(8, Number(sp.frameHeight || 64));
  const frames = Math.max(1, Number(anim.frames || 1));
  const ox = Number(sp.offsetX || 0);
  const oy = Number(sp.offsetY || 0);
  const gx = Number(sp.gapX || 0);
  const gy = Number(sp.gapY || 0);
  const off = document.createElement('canvas');
  off.width = fw * frames;
  off.height = fh;
  const octx = off.getContext('2d');
  octx.imageSmoothingEnabled = false;
  for (let i = 0; i < frames; i += 1) {
    const sx = ox + i * (fw + gx);
    const sy = oy + Number(anim.row || 0) * (fh + gy);
    octx.drawImage(sheetImg, sx, sy, fw, fh, i * fw, 0, fw, fh);
  }
  return new Promise((resolve) => off.toBlob(resolve, 'image/png'));
}

function stageAssetFile(relPath, blob) {
  const clean = relPath.replace(/^\.\//, '');
  stagedFiles.set(clean, blob);
  if (previewObjectUrls.has(clean)) URL.revokeObjectURL(previewObjectUrls.get(clean));
  previewObjectUrls.set(clean, URL.createObjectURL(blob));
  return `./${clean}`;
}

function renderPetRail() {
  const list = $('#pet-list');
  if (!list) return;
  list.innerHTML = catalog.types.map((p, idx) => `
    <button type="button" class="rail-item ${idx === selectedPetIdx ? 'active' : ''}" data-pet-idx="${idx}">
      <strong>${p.name}</strong>
      <small>${p.id} · ${p.sprite?.mode || 'placeholder'}</small>
    </button>
  `).join('');
  list.querySelectorAll('[data-pet-idx]').forEach((btn) => {
    btn.onclick = () => {
      selectedPetIdx = Number(btn.dataset.petIdx);
      selectedSkinId = 'base';
      renderAll();
    };
  });
}

function renderInspector() {
  const pet = getCurrentPet();
  if (!pet) return;
  const sp = getActiveSpriteConfig(pet);
  $('#stage-pet-title').textContent = pet.name;
  $('#stage-dim-readout').textContent = `${sp?.frameWidth || 64}×${sp?.frameHeight || 64}`;

  $('#pet-id-input').value = pet.id || '';
  $('#pet-name-input').value = pet.name || '';
  $('#pet-tagline-input').value = pet.tagline || '';
  $('#pet-mode-select').value = pet.sprite?.mode || 'placeholder';

  $('#in-fw').value = String(sp?.frameWidth || 64);
  $('#in-fh').value = String(sp?.frameHeight || 64);
  $('#in-ox').value = String(sp?.offsetX || 0);
  $('#in-oy').value = String(sp?.offsetY || 0);
  $('#in-gx').value = String(sp?.gapX || 0);
  $('#in-gy').value = String(sp?.gapY || 0);

  // Skin pills + preview select
  const skinPills = $('#skin-pills');
  const skinSelect = $('#preview-skin-select');
  const skinOptions = [{ id: 'base', label: 'Base', swatch: '#8b98a8' }, ...catalog.variants];
  skinPills.innerHTML = skinOptions.map((s) => `
    <button type="button" class="skin-pill ${selectedSkinId === s.id ? 'active' : ''}" data-skin-id="${s.id}">
      <span class="skin-dot" style="background:${s.swatch}"></span>
      ${s.label}
    </button>
  `).join('');
  skinPills.querySelectorAll('[data-skin-id]').forEach((btn) => {
    btn.onclick = () => {
      selectedSkinId = btn.dataset.skinId;
      renderAll();
    };
  });
  skinSelect.innerHTML = skinOptions.map((s) => `<option value="${s.id}" ${selectedSkinId === s.id ? 'selected' : ''}>${s.label}</option>`).join('');
  $('#skin-target-label').textContent = selectedSkinId === 'base' ? 'Editing: Base pet' : `Editing skin: ${selectedSkinId}`;
  $('#clear-skin-btn').classList.toggle('hidden', selectedSkinId === 'base');

  // Actions list + preview select
  const anims = sp?.animations || {};
  const actionKeys = Object.keys(anims);
  if (!actionKeys.includes(selectedActionKey) && actionKeys.length) selectedActionKey = actionKeys[0];
  $('#preview-action-select').innerHTML = actionKeys.map((k) => `<option value="${k}" ${k === selectedActionKey ? 'selected' : ''}>${k}</option>`).join('');

  const actionsList = $('#actions-list');
  actionsList.innerHTML = actionKeys.map((k) => {
    const a = anims[k] || { row: 0, frames: 4, fps: 5 };
    return `
      <div class="action-card ${k === selectedActionKey ? 'active' : ''}" data-act-card="${k}">
        <div class="action-card-top">
          <strong>${k}</strong>
          <button type="button" class="btn small ghost" data-act-del="${k}">Remove</button>
        </div>
        <div class="action-card-grid">
          <label class="num-field">Row<input type="number" min="0" max="64" value="${a.row}" data-act-prop="row" data-act-key="${k}"></label>
          <label class="num-field">Frames<input type="number" min="1" max="64" value="${a.frames}" data-act-prop="frames" data-act-key="${k}"></label>
          <label class="num-field">FPS<input type="number" min="1" max="30" value="${a.fps}" data-act-prop="fps" data-act-key="${k}"></label>
        </div>
      </div>
    `;
  }).join('');

  actionsList.querySelectorAll('[data-act-card]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('input')) return;
      selectedActionKey = card.dataset.actCard;
      animFrameIdx = 0;
      renderInspector();
      drawSheetCanvas();
      void loadActionFramesForCurrent();
    });
  });
  actionsList.querySelectorAll('[data-act-prop]').forEach((inp) => {
    inp.oninput = () => {
      const k = inp.dataset.actKey;
      const prop = inp.dataset.actProp;
      sp.animations[k][prop] = Math.max(prop === 'row' ? 0 : 1, Number(inp.value || 0));
      drawSheetCanvas();
    };
  });
  actionsList.querySelectorAll('[data-act-del]').forEach((btn) => {
    btn.onclick = () => {
      const k = btn.dataset.actDel;
      if (Object.keys(sp.animations).length <= 1) return showToast('Keep at least 1 action');
      delete sp.animations[k];
      if (sp.actionUrls) delete sp.actionUrls[k];
      renderInspector();
      drawSheetCanvas();
    };
  });

  // Backdrops select behind live stage
  const bdSel = $('#preview-backdrop-select');
  bdSel.innerHTML = catalog.backdrops.map((b, i) => `<option value="${i}" ${i === selectedBackdropIdx ? 'selected' : ''}>${b.label}</option>`).join('');
  applyLiveBackdrop();
  syncPlaceholderPreviewHost();
}

function applyLiveBackdrop() {
  const bd = catalog.backdrops[selectedBackdropIdx] || catalog.backdrops[0];
  const stage = $('#live-backdrop-box');
  if (!stage || !bd) return;
  if (bd.imageUrl) {
    stage.style.backgroundImage = `url("${resolvePreviewUrl(bd.imageUrl)}")`;
    stage.style.imageRendering = bd.pixelated !== false ? 'pixelated' : 'auto';
  } else {
    stage.style.backgroundImage = bd.preview || '';
  }
}

function renderBackdropsView() {
  const list = $('#backdrop-list');
  if (!list) return;
  list.innerHTML = catalog.backdrops.map((b, idx) => `
    <button type="button" class="rail-item ${idx === selectedBackdropIdx ? 'active' : ''}" data-bd-idx="${idx}">
      <strong>${b.label}</strong>
      <small>${b.id} · ${b.minStreak || 0}d / ${b.minXp || 0} XP</small>
    </button>
  `).join('');
  list.querySelectorAll('[data-bd-idx]').forEach((btn) => {
    btn.onclick = () => {
      selectedBackdropIdx = Number(btn.dataset.bdIdx);
      renderBackdropsView();
    };
  });

  const bd = catalog.backdrops[selectedBackdropIdx] || catalog.backdrops[0];
  if (!bd) return;
  $('#bd-stage-title').textContent = bd.label;
  $('#bd-path-readout').textContent = bd.imageUrl || 'CSS gradient';
  $('#bd-id-input').value = bd.id || '';
  $('#bd-label-input').value = bd.label || '';
  $('#bd-streak-input').value = String(bd.minStreak ?? 5);
  $('#bd-xp-input').value = String(bd.minXp ?? 0);
  $('#bd-preview-input').value = bd.preview || '';
  $('#bd-pixelated-input').checked = bd.pixelated !== false;

  const previewStage = $('#bd-preview-stage');
  if (bd.imageUrl) {
    previewStage.style.backgroundImage = `url("${resolvePreviewUrl(bd.imageUrl)}")`;
    previewStage.style.imageRendering = bd.pixelated !== false ? 'pixelated' : 'auto';
  } else {
    previewStage.style.backgroundImage = bd.preview || '';
  }
  const petMock = $('#bd-preview-pet');
  const pet = getCurrentPet();
  if (petMock && pet) {
    petMock.innerHTML = renderPetSpriteHtml({
      petType: pet.id,
      colorVariant: selectedSkinId === 'base' ? 'classic' : selectedSkinId,
      action: selectedActionKey,
      size: 88,
    });
  }
  $('#bd-recrop-btn')?.classList.toggle('hidden', !bd.imageUrl);
  const sizeReadout = $('#bd-size-readout');
  if (sizeReadout) {
    sizeReadout.textContent = bd.imageUrl
      ? (bd.width && bd.height ? `Cropped output: ${bd.width}×${bd.height}px` : 'Custom image active')
      : 'Default CSS gradient';
  }
}

function openBackdropCropper(img, bd) {
  const dlg = $('#crop-dialog');
  const canvas = $('#crop-canvas');
  const outWEl = $('#crop-out-w');
  const outHEl = $('#crop-out-h');
  const zoomEl = $('#crop-zoom-input');
  const zoomVal = $('#crop-zoom-val');
  if (!dlg || !canvas || !img || !bd) return;

  $('#crop-src-readout').textContent = `${img.width}×${img.height}px`;
  let outW = Number(bd.width || 640);
  let outH = Number(bd.height || 360);
  outWEl.value = String(outW);
  outHEl.value = String(outH);

  let zoom = 1;
  zoomEl.value = '100';
  zoomVal.textContent = '1.0×';
  let panX = 0;
  let panY = 0;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  const drawCrop = () => {
    outW = Math.max(32, Math.min(2560, Number(outWEl.value || 640)));
    outH = Math.max(32, Math.min(2560, Number(outHEl.value || 360)));
    const maxPreviewW = 480;
    const maxPreviewH = 290;
    const fit = Math.min(maxPreviewW / outW, maxPreviewH / outH);
    canvas.width = Math.max(120, Math.round(outW * fit));
    canvas.height = Math.max(90, Math.round(outH * fit));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = bd.pixelated === false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const coverScale = Math.max(canvas.width / img.width, canvas.height / img.height) * zoom;
    const dw = img.width * coverScale;
    const dh = img.height * coverScale;
    const maxPanX = Math.max(0, (dw - canvas.width) / 2);
    const maxPanY = Math.max(0, (dh - canvas.height) / 2);
    panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
    panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
    const dx = (canvas.width - dw) / 2 + panX;
    const dy = (canvas.height - dh) / 2 + panY;
    ctx.drawImage(img, dx, dy, dw, dh);
  };

  $('#crop-ratio-row').querySelectorAll('[data-crop-ratio]').forEach((btn) => {
    btn.onclick = () => {
      $('#crop-ratio-row').querySelectorAll('[data-crop-ratio]').forEach((b) => b.classList.toggle('active', b === btn));
      const r = btn.dataset.cropRatio;
      const curW = Math.max(64, Number(outWEl.value || 640));
      if (r === 'orig') {
        outWEl.value = String(img.width);
        outHEl.value = String(img.height);
      } else {
        const [rw, rh] = r.split(':').map(Number);
        outHEl.value = String(Math.max(32, Math.round((curW * rh) / rw)));
      }
      drawCrop();
    };
  });

  outWEl.oninput = drawCrop;
  outHEl.oninput = drawCrop;
  zoomEl.oninput = () => {
    zoom = Number(zoomEl.value || 100) / 100;
    zoomVal.textContent = `${zoom.toFixed(1)}×`;
    drawCrop();
  };

  canvas.onpointerdown = (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; canvas.setPointerCapture(e.pointerId); };
  canvas.onpointermove = (e) => {
    if (!dragging) return;
    panX += e.clientX - lastX;
    panY += e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    drawCrop();
  };
  canvas.onpointerup = () => { dragging = false; };

  $('#crop-cancel-btn').onclick = () => dlg.close();
  $('#crop-apply-btn').onclick = () => {
    const off = document.createElement('canvas');
    off.width = outW;
    off.height = outH;
    const octx = off.getContext('2d');
    octx.imageSmoothingEnabled = bd.pixelated === false;
    const previewCover = Math.max(canvas.width / img.width, canvas.height / img.height) * zoom;
    const ratioOut = outW / canvas.width;
    const dw = img.width * previewCover * ratioOut;
    const dh = img.height * previewCover * ratioOut;
    const dx = (outW - dw) / 2 + panX * ratioOut;
    const dy = (outH - dh) / 2 + panY * ratioOut;
    octx.drawImage(img, dx, dy, dw, dh);
    off.toBlob((blob) => {
      if (!blob) return;
      const relPath = `assets/pets/backdrops/${bd.id}.png`;
      bd.imageUrl = stageAssetFile(relPath, blob);
      bd.width = outW;
      bd.height = outH;
      dlg.close();
      renderBackdropsView();
      applyLiveBackdrop();
      showToast(`Cropped ${outW}×${outH}px -> ${relPath}`);
    }, 'image/png');
  };

  drawCrop();
  dlg.showModal();
}

function renderAll() {
  renderPetRail();
  renderInspector();
  loadSheetImageForCurrent();
  void loadActionFramesForCurrent();
  renderBackdropsView();
}

function wireStudioEvents() {
  document.querySelectorAll('[data-main-tab]').forEach((btn) => {
    btn.onclick = () => {
      activeMainTab = btn.dataset.mainTab;
      document.querySelectorAll('[data-main-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      $('#view-pets').classList.toggle('hidden', activeMainTab !== 'pets');
      $('#view-backdrops').classList.toggle('hidden', activeMainTab !== 'backdrops');
    };
  });

  $('#repo-pick-btn').onclick = async () => {
    if (!window.showDirectoryPicker) {
      showToast('Use Chrome/Edge desktop to write directly to your local Git folder');
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ id: 'whisper-aero-repo', mode: 'readwrite' });
      await connectResolvedHandle(handle, { askPermission: true });
    } catch {
      // cancelled
    }
  };

  $('#repo-reconnect-btn').onclick = async () => {
    const saved = await loadRepoHandle();
    if (saved) await connectResolvedHandle(saved, { askPermission: true });
  };

  $('#save-repo-btn').onclick = async () => {
    const catJson = `${JSON.stringify(catalog, (k, v) => (k === '_diskId' ? undefined : v), 2)}\n`;
    if (repoDirHandle) {
      try {
        let renamedCount = 0;
        for (const p of catalog.types || []) {
          if (p._diskId && p._diskId !== p.id) {
            if (await moveRepoSubdir(['assets', 'pets'], p._diskId, p.id)) renamedCount += 1;
          }
        }
        for (const b of catalog.backdrops || []) {
          if (b._diskId && b._diskId !== b.id) {
            if (await moveRepoFile(['assets', 'pets', 'backdrops'], `${b._diskId}.png`, `${b.id}.png`)) renamedCount += 1;
          }
        }
        for (const [relPath, blob] of stagedFiles.entries()) {
          await writeBlobToRepo(relPath, blob);
        }
        await writeBlobToRepo('assets/pets/catalog.json', catJson);
        tagDiskIds(catalog);
        const count = stagedFiles.size + 1;
        stagedFiles.clear();
        const renameNote = renamedCount ? ` · renamed ${renamedCount} folder${renamedCount === 1 ? '' : 's'}` : '';
        showToast(`Saved ${count} file${count === 1 ? '' : 's'} to ${repoDirHandle.name}/assets/pets${renameNote}`);
        return;
      } catch (err) {
        showToast(err?.message || 'Could not write to repo folder');
        return;
      }
    }
    // Fallback download when File System Access API is not connected
    const dlBlob = new Blob([catJson], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(dlBlob);
    a.download = 'catalog.json';
    a.click();
    showToast('Downloaded catalog.json (connect repo folder to auto-place files)');
  };

  // Pet Identity & Mode
  $('#pet-id-input').oninput = (e) => {
    const p = getCurrentPet();
    if (!p) return;
    const oldId = p.id;
    const nextId = e.target.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'pet';
    if (nextId !== oldId) {
      p.id = nextId;
      rewritePetPaths(p, oldId, nextId);
    }
    renderPetRail();
  };
  $('#pet-name-input').oninput = (e) => {
    const p = getCurrentPet();
    if (p) { p.name = e.target.value; $('#stage-pet-title').textContent = p.name; renderPetRail(); }
  };
  $('#pet-tagline-input').oninput = (e) => {
    const p = getCurrentPet();
    if (p) p.tagline = e.target.value;
  };
  $('#pet-mode-select').onchange = (e) => {
    const p = getCurrentPet();
    if (p) { p.sprite.mode = e.target.value; renderPetRail(); loadSheetImageForCurrent(); void loadActionFramesForCurrent(); }
  };

  $('#add-pet-btn').onclick = () => {
    const id = `pet_${Date.now().toString(36).slice(-4)}`;
    catalog.types.push({
      id,
      name: 'New Pet',
      tagline: 'Custom Whisper companion',
      sprite: {
        mode: 'spritesheet',
        frameWidth: 64,
        frameHeight: 64,
        scale: 2,
        sheetUrl: '',
        animations: {
          idle: { row: 0, frames: 4, fps: 5 },
          eat: { row: 1, frames: 4, fps: 7 },
          shower: { row: 2, frames: 4, fps: 7 },
          sleep: { row: 3, frames: 2, fps: 2 },
          happy: { row: 4, frames: 4, fps: 8 },
        },
        actionUrls: {},
        skins: {},
      },
    });
    selectedPetIdx = catalog.types.length - 1;
    selectedSkinId = 'base';
    renderAll();
  };

  $('#delete-pet-btn').onclick = () => {
    if (catalog.types.length <= 1) return showToast('Keep at least 1 pet');
    catalog.types.splice(selectedPetIdx, 1);
    selectedPetIdx = Math.max(0, selectedPetIdx - 1);
    renderAll();
  };

  // Spritesheet upload + drag/drop + divider
  const handleSheetUpload = (file) => {
    const pet = getCurrentPet();
    const sp = getActiveSpriteConfig(pet);
    if (!pet || !sp || !file) return;
    const relPath = selectedSkinId === 'base'
      ? `assets/pets/${pet.id}/sheet.png`
      : `assets/pets/${pet.id}/skins/${selectedSkinId}/sheet.png`;
    sp.sheetUrl = stageAssetFile(relPath, file);
    sp.mode = 'spritesheet';
    if (selectedSkinId === 'base') pet.sprite.mode = 'spritesheet';
    loadSheetImageForCurrent();
    renderInspector();
    showToast(`Staged ${relPath}`);
  };

  $('#sheet-file-input').onchange = (e) => {
    if (e.target.files?.[0]) handleSheetUpload(e.target.files[0]);
    e.target.value = '';
  };
  $('#skin-sheet-input').onchange = (e) => {
    if (e.target.files?.[0]) handleSheetUpload(e.target.files[0]);
    e.target.value = '';
  };
  $('#clear-skin-btn').onclick = () => {
    const pet = getCurrentPet();
    if (pet?.sprite?.skins && selectedSkinId !== 'base') {
      delete pet.sprite.skins[selectedSkinId];
      renderAll();
    }
  };

  const dz = $('#sheet-dropzone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    if (e.dataTransfer?.files?.[0]) handleSheetUpload(e.dataTransfer.files[0]);
  });

  // Per-action frame-by-frame PNG importer
  $('#action-frame-input').onchange = async (e) => {
    if (e.target.files?.length) await appendActionFrameFiles([...e.target.files]);
    e.target.value = '';
  };
  $('#clear-action-frames-btn').onclick = async () => {
    const pet = getCurrentPet();
    if (!pet) return;
    actionFrameLists.delete(getActionFrameKey(pet, selectedSkinId, selectedActionKey));
    await rebuildActionStripFromFrames();
  };
  const framesStrip = $('#action-frames-strip');
  framesStrip.addEventListener('dragover', (e) => { e.preventDefault(); framesStrip.classList.add('dragover'); });
  framesStrip.addEventListener('dragleave', () => framesStrip.classList.remove('dragover'));
  framesStrip.addEventListener('drop', async (e) => {
    e.preventDefault();
    framesStrip.classList.remove('dragover');
    if (e.dataTransfer?.files?.length) await appendActionFrameFiles([...e.dataTransfer.files]);
  });

  // Grid size & divider sync
  const updateGridFromSizes = () => {
    const sp = getActiveSpriteConfig(getCurrentPet());
    if (!sp) return;
    sp.frameWidth = Math.max(8, Number($('#in-fw').value || 64));
    sp.frameHeight = Math.max(8, Number($('#in-fh').value || 64));
    sp.offsetX = Math.max(0, Number($('#in-ox').value || 0));
    sp.offsetY = Math.max(0, Number($('#in-oy').value || 0));
    sp.gapX = Math.max(0, Number($('#in-gx').value || 0));
    sp.gapY = Math.max(0, Number($('#in-gy').value || 0));
    $('#stage-dim-readout').textContent = `${sp.frameWidth}×${sp.frameHeight}`;
    syncDividerInputsFromImage();
    drawSheetCanvas();
  };
  ['#in-fw', '#in-fh', '#in-ox', '#in-oy', '#in-gx', '#in-gy'].forEach((id) => {
    $(id).oninput = updateGridFromSizes;
  });

  const updateSizesFromDivider = () => {
    const sp = getActiveSpriteConfig(getCurrentPet());
    if (!sp || !sheetImg) return;
    const cols = Math.max(1, Number($('#in-cols').value || 1));
    const rows = Math.max(1, Number($('#in-rows').value || 1));
    const ox = Number(sp.offsetX || 0);
    const oy = Number(sp.offsetY || 0);
    const gx = Number(sp.gapX || 0);
    const gy = Number(sp.gapY || 0);
    sp.frameWidth = Math.max(8, Math.floor((sheetImg.width - ox - gx * (cols - 1)) / cols));
    sp.frameHeight = Math.max(8, Math.floor((sheetImg.height - oy - gy * (rows - 1)) / rows));
    $('#in-fw').value = String(sp.frameWidth);
    $('#in-fh').value = String(sp.frameHeight);
    $('#stage-dim-readout').textContent = `${sp.frameWidth}×${sp.frameHeight}`;
    drawSheetCanvas();
  };
  $('#in-cols').oninput = updateSizesFromDivider;
  $('#in-rows').oninput = updateSizesFromDivider;

  $('#sheet-canvas').onclick = (e) => {
    const sp = getActiveSpriteConfig(getCurrentPet());
    if (!sheetImg || !sp) return;
    const rect = e.target.getBoundingClientRect();
    const y = (e.clientY - rect.top) * (sheetImg.height / rect.height);
    const fh = Math.max(8, Number(sp.frameHeight || 64));
    const oy = Number(sp.offsetY || 0);
    const gy = Number(sp.gapY || 0);
    const row = Math.max(0, Math.floor((y - oy) / (fh + gy)));
    if (sp.animations?.[selectedActionKey]) {
      sp.animations[selectedActionKey].row = row;
      renderInspector();
      drawSheetCanvas();
    }
  };

  $('#slice-row-btn').onclick = async () => {
    const pet = getCurrentPet();
    const sp = getActiveSpriteConfig(pet);
    const blob = await sliceRowToBlob(selectedActionKey);
    if (!blob) return showToast('Upload a spritesheet first');
    const relPath = selectedSkinId === 'base'
      ? `assets/pets/${pet.id}/${selectedActionKey}.png`
      : `assets/pets/${pet.id}/skins/${selectedSkinId}/${selectedActionKey}.png`;
    if (!sp.actionUrls) sp.actionUrls = {};
    sp.actionUrls[selectedActionKey] = stageAssetFile(relPath, blob);
    showToast(`Sliced ${selectedActionKey}.png`);
  };

  $('#slice-all-btn').onclick = async () => {
    const pet = getCurrentPet();
    const sp = getActiveSpriteConfig(pet);
    if (!sheetImg || !sp) return showToast('Upload a spritesheet first');
    if (!sp.actionUrls) sp.actionUrls = {};
    let n = 0;
    for (const key of Object.keys(sp.animations || {})) {
      const blob = await sliceRowToBlob(key);
      if (!blob) continue;
      const relPath = selectedSkinId === 'base'
        ? `assets/pets/${pet.id}/${key}.png`
        : `assets/pets/${pet.id}/skins/${selectedSkinId}/${key}.png`;
      sp.actionUrls[key] = stageAssetFile(relPath, blob);
      n += 1;
    }
    showToast(`Sliced ${n} action PNGs ready for Save to Repo`);
  };

  $('#add-skin-btn').onclick = () => {
    const raw = prompt('New skin ID (e.g. cyber, pastel):');
    if (!raw) return;
    const id = raw.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!id || catalog.variants.some((v) => v.id === id)) return showToast('Skin ID already exists');
    const swatch = prompt('Swatch hex color:', '#38bdf8') || '#38bdf8';
    catalog.variants.push({ id, label: raw.trim(), swatch, primary: swatch, secondary: '#ffffff', dark: '#1e293b' });
    selectedSkinId = id;
    renderAll();
  };

  $('#add-action-btn').onclick = () => {
    const raw = prompt('New action name (e.g. dance, wave):');
    if (!raw) return;
    const key = raw.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const sp = getActiveSpriteConfig(getCurrentPet());
    if (!key || !sp) return;
    sp.animations[key] = { row: Object.keys(sp.animations).length, frames: 4, fps: 6 };
    selectedActionKey = key;
    renderInspector();
    drawSheetCanvas();
  };

  $('#preview-skin-select').onchange = (e) => { selectedSkinId = e.target.value; renderAll(); };
  $('#preview-action-select').onchange = (e) => { selectedActionKey = e.target.value; animFrameIdx = 0; renderInspector(); drawSheetCanvas(); void loadActionFramesForCurrent(); };
  $('#preview-backdrop-select').onchange = (e) => { selectedBackdropIdx = Number(e.target.value); applyLiveBackdrop(); };
  $('#anim-play-btn').onclick = () => {
    animPlaying = !animPlaying;
    $('#anim-play-btn').textContent = animPlaying ? 'Pause' : 'Play';
  };
  $('#anim-prev-btn').onclick = () => {
    animPlaying = false;
    const sp = getActiveSpriteConfig(getCurrentPet());
    const total = Math.max(1, Number(sp?.animations?.[selectedActionKey]?.frames || 4));
    animFrameIdx = (animFrameIdx - 1 + total) % total;
    $('#anim-play-btn').textContent = 'Play';
    $('#anim-frame-readout').textContent = `F${animFrameIdx + 1}/${total}`;
  };
  $('#anim-next-btn').onclick = () => {
    animPlaying = false;
    const sp = getActiveSpriteConfig(getCurrentPet());
    const total = Math.max(1, Number(sp?.animations?.[selectedActionKey]?.frames || 4));
    animFrameIdx = (animFrameIdx + 1) % total;
    $('#anim-play-btn').textContent = 'Play';
    $('#anim-frame-readout').textContent = `F${animFrameIdx + 1}/${total}`;
  };

  // Backdrops Manager
  $('#add-backdrop-btn').onclick = () => {
    const id = `backdrop_${Date.now().toString(36).slice(-4)}`;
    catalog.backdrops.push({
      id,
      label: 'New Backdrop',
      preview: 'linear-gradient(160deg, #1b2434, #2d4263)',
      minStreak: 5,
      minXp: 0,
      imageUrl: '',
      pixelated: true,
    });
    selectedBackdropIdx = catalog.backdrops.length - 1;
    renderBackdropsView();
  };
  $('#delete-backdrop-btn').onclick = () => {
    if (catalog.backdrops.length <= 1) return showToast('Keep at least 1 backdrop');
    catalog.backdrops.splice(selectedBackdropIdx, 1);
    selectedBackdropIdx = Math.max(0, selectedBackdropIdx - 1);
    renderBackdropsView();
  };
  $('#bd-id-input').oninput = (e) => {
    const bd = catalog.backdrops[selectedBackdropIdx];
    if (!bd) return;
    const oldId = bd.id;
    const nextId = e.target.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'backdrop';
    if (nextId !== oldId) {
      bd.id = nextId;
      rewriteBackdropPaths(bd, oldId, nextId);
    }
    renderBackdropsView();
  };
  $('#bd-label-input').oninput = (e) => {
    const bd = catalog.backdrops[selectedBackdropIdx];
    if (bd) { bd.label = e.target.value; $('#bd-stage-title').textContent = bd.label; renderBackdropsView(); }
  };
  $('#bd-streak-input').oninput = (e) => {
    const bd = catalog.backdrops[selectedBackdropIdx];
    if (bd) { bd.minStreak = Math.max(0, Number(e.target.value || 0)); renderBackdropsView(); }
  };
  $('#bd-xp-input').oninput = (e) => {
    const bd = catalog.backdrops[selectedBackdropIdx];
    if (bd) { bd.minXp = Math.max(0, Number(e.target.value || 0)); renderBackdropsView(); }
  };
  $('#bd-preview-input').oninput = (e) => {
    const bd = catalog.backdrops[selectedBackdropIdx];
    if (bd) { bd.preview = e.target.value; renderBackdropsView(); }
  };
  $('#bd-pixelated-input').onchange = (e) => {
    const bd = catalog.backdrops[selectedBackdropIdx];
    if (bd) { bd.pixelated = e.target.checked; renderBackdropsView(); }
  };
  $('#bd-file-input').onchange = (e) => {
    const file = e.target.files?.[0];
    const bd = catalog.backdrops[selectedBackdropIdx];
    if (!file || !bd) return;
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      openBackdropCropper(img, bd);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      showToast('Could not read image');
    };
    img.src = objUrl;
    e.target.value = '';
  };
  $('#bd-recrop-btn').onclick = () => {
    const bd = catalog.backdrops[selectedBackdropIdx];
    if (!bd?.imageUrl) return;
    const img = new Image();
    img.onload = () => openBackdropCropper(img, bd);
    img.src = resolvePreviewUrl(bd.imageUrl);
  };
  $('#bd-clear-img-btn').onclick = () => {
    const bd = catalog.backdrops[selectedBackdropIdx];
    if (bd) { bd.imageUrl = ''; delete bd.width; delete bd.height; renderBackdropsView(); applyLiveBackdrop(); }
  };

  // Passcode management
  $('#lock-btn').onclick = () => {
    sessionStorage.removeItem(SESSION_UNLOCK_KEY);
    $('#studio-app').classList.add('hidden');
    $('#auth-gate').classList.remove('hidden');
    $('#passcode-input').value = '';
  };
  $('#change-pass-btn').onclick = () => $('#pass-dialog')?.showModal();
  $('#pass-cancel-btn').onclick = () => $('#pass-dialog')?.close();
  $('#pass-form').onsubmit = async (e) => {
    e.preventDefault();
    const np = $('#new-pass-input').value;
    if (np.length < 6) return;
    localStorage.setItem(PASS_STORAGE_KEY, await sha256Pass(np));
    $('#new-pass-input').value = '';
    $('#pass-dialog').close();
    showToast('Studio passcode updated');
  };
}

async function enterStudio() {
  $('#auth-gate').classList.add('hidden');
  $('#studio-app').classList.remove('hidden');
  try {
    const resp = await fetch('./assets/pets/catalog.json');
    if (resp.ok) {
      catalog = await resp.json();
      tagDiskIds(catalog);
    }
  } catch {
    // fallback empty
  }
  renderAll();
  const savedHandle = await loadRepoHandle();
  if (savedHandle) {
    await connectResolvedHandle(savedHandle, { askPermission: false });
  }
  requestAnimationFrame(drawPreviewFrame);
}

wireStudioEvents();

$('#auth-form').onsubmit = async (e) => {
  e.preventDefault();
  const input = $('#passcode-input');
  const errEl = $('#auth-error');
  const hash = await sha256Pass(input.value);
  if (hash !== getExpectedPassHash()) {
    errEl.textContent = 'Incorrect passcode.';
    errEl.classList.remove('hidden');
    return;
  }
  errEl.classList.add('hidden');
  sessionStorage.setItem(SESSION_UNLOCK_KEY, '1');
  await enterStudio();
};

if (sessionStorage.getItem(SESSION_UNLOCK_KEY) === '1') {
  void enterStudio();
}
