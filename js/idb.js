const DB_NAME = 'whisper-db';
const DB_VERSION = 1;
const STORES = ['kv', 'messages', 'wallpapers', 'media_blobs', 'outbox', 'key_vault'];

let dbPromise = null;
const memFallback = new Map(STORES.map((s) => [s, new Map()]));

function keyPathForStore(store) {
  switch (store) {
    case 'messages':
      return 'cacheKey';
    case 'media_blobs':
      return 'attachmentId';
    case 'outbox':
      return 'clientId';
    case 'key_vault':
      return 'userId';
    default:
      return 'key';
  }
}

export function openWhisperDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const store of STORES) {
          if (!db.objectStoreNames.contains(store)) {
            const os = db.createObjectStore(store, { keyPath: keyPathForStore(store) });
            if (store === 'outbox') {
              os.createIndex('by_created', 'createdAt', { unique: false });
            } else if (store === 'messages') {
              os.createIndex('by_user', 'userId', { unique: false });
            }
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function idbGet(store, key) {
  if (!key) return null;
  const db = await openWhisperDb();
  if (!db) return memFallback.get(store)?.get(key) ?? null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readonly');
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbSet(store, value) {
  if (!value || typeof value !== 'object') return false;
  const kp = keyPathForStore(store);
  const key = value[kp];
  if (!key) return false;
  const db = await openWhisperDb();
  if (!db) {
    memFallback.get(store)?.set(key, value);
    return true;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbDelete(store, key) {
  if (!key) return false;
  const db = await openWhisperDb();
  if (!db) {
    memFallback.get(store)?.delete(key);
    return true;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbGetAll(store) {
  const db = await openWhisperDb();
  if (!db) return [...(memFallback.get(store)?.values() || [])];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readonly');
      const req = tx.objectStore(store).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export function getDeviceId() {
  const KEY = 'whisper-device-id-v1';
  try {
    let existing = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : '';
    if (existing && existing.length >= 6) return existing;
    const rand = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, rand);
    void idbSet('kv', { key: KEY, value: rand, updatedAt: Date.now() });
    return rand;
  } catch {
    return `dev-ephem-${Date.now().toString(36)}`;
  }
}

export async function saveInboxIdb(userId, chats) {
  if (!userId || !Array.isArray(chats)) return false;
  return idbSet('kv', {
    key: `inbox:${userId}`,
    value: chats,
    updatedAt: Date.now(),
  });
}

export async function loadInboxIdb(userId) {
  if (!userId) return [];
  const rec = await idbGet('kv', `inbox:${userId}`);
  return Array.isArray(rec?.value) ? rec.value : [];
}

export async function saveChatHistoryIdb(userId, conversationId, messages) {
  if (!userId || !conversationId || !Array.isArray(messages)) return false;
  const compact = messages.slice(-250).map((m) => ({
    id: m.id,
    senderId: m.senderId || null,
    from: m.from,
    text: m.text || '',
    time: m.time || '',
    createdAt: m.createdAt || '',
    editedAt: m.editedAt || null,
    deletedAt: m.deletedAt || null,
    replyToId: m.replyToId || null,
    replyPreview: m.replyPreview || null,
    reactions: Array.isArray(m.reactions) ? m.reactions : [],
    file: m.file ? { ...m.file, url: '', thumbUrl: '' } : null,
    callEvent: m.callEvent || null,
    voiceMeta: m.voiceMeta || null,
    stickerId: m.stickerId || null,
  }));
  return idbSet('messages', {
    cacheKey: `${userId}:${conversationId}`,
    userId,
    conversationId,
    messages: compact,
    updatedAt: Date.now(),
  });
}

export async function loadChatHistoryIdb(userId, conversationId) {
  if (!userId || !conversationId) return [];
  const rec = await idbGet('messages', `${userId}:${conversationId}`);
  return Array.isArray(rec?.messages) ? rec.messages : [];
}

export async function searchMessagesIdb(userId, query, limit = 25) {
  const q = String(query || '').trim().toLowerCase();
  if (!userId || q.length < 2) return [];
  const all = await idbGetAll('messages');
  const hits = [];
  for (const row of all) {
    if (!row || row.userId !== userId || !Array.isArray(row.messages)) continue;
    for (let i = row.messages.length - 1; i >= 0; i -= 1) {
      const m = row.messages[i];
      if (!m || m.deletedAt) continue;
      const text = String(m.text || '').trim();
      if (!text || text.startsWith('🔒 Encrypted message')) continue;
      if (text.toLowerCase().includes(q)) {
        hits.push({
          conversationId: row.conversationId,
          messageId: m.id,
          text,
          from: m.from,
          time: m.time || '',
          createdAt: m.createdAt || '',
        });
        if (hits.length >= limit) break;
      }
    }
    if (hits.length >= limit) break;
  }
  hits.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  return hits.slice(0, limit);
}

export async function saveMediaBlobIdb(record) {
  if (!record?.attachmentId || !record?.blob) return false;
  return idbSet('media_blobs', {
    attachmentId: record.attachmentId,
    conversationId: record.conversationId || '',
    sha256: record.sha256 || '',
    mimeType: record.mimeType || 'application/octet-stream',
    fileName: record.fileName || 'file',
    blob: record.blob,
    localPointer: record.localPointer || '',
    savedAt: Date.now(),
  });
}

export async function loadMediaBlobIdb(attachmentId) {
  if (!attachmentId) return null;
  return idbGet('media_blobs', attachmentId);
}

export async function saveKeyVaultIdb(userId, keyRecord) {
  if (!userId || !keyRecord?.publicJwk || !keyRecord?.privateJwk) return false;
  return idbSet('key_vault', {
    userId,
    publicJwk: keyRecord.publicJwk,
    privateJwk: keyRecord.privateJwk,
    previousKeys: Array.isArray(keyRecord.previousKeys) ? keyRecord.previousKeys : [],
    updatedAt: Date.now(),
  });
}

export async function loadKeyVaultIdb(userId) {
  if (!userId) return null;
  return idbGet('key_vault', userId);
}

export async function saveWallpaperIdb(key, value) {
  if (!key) return false;
  return idbSet('wallpapers', { key, value, updatedAt: Date.now() });
}

export async function loadWallpaperIdb(key) {
  const rec = await idbGet('wallpapers', key);
  return rec ? rec.value : null;
}

export async function migrateLegacyLocalStorageToIdb(userId) {
  if (typeof localStorage === 'undefined') return;
  try {
    const marker = await idbGet('kv', `migrated:v1:${userId || 'anon'}`);
    if (marker?.done) return;

    const copyIfPresent = async (lsKey, store, targetKey) => {
      const raw = localStorage.getItem(lsKey);
      if (!raw) return;
      let parsed = raw;
      try {
        parsed = JSON.parse(raw);
      } catch {
        // keep string
      }
      if (store === 'wallpapers') {
        await saveWallpaperIdb(targetKey, parsed);
      } else {
        await idbSet('kv', { key: targetKey, value: parsed, updatedAt: Date.now() });
      }
      if (raw.length > 4096) {
        try {
          localStorage.removeItem(lsKey);
        } catch {
          // ignore
        }
      }
    };

    if (userId) {
      const inboxKey = `whisper-inbox-cache-v1:${userId}`;
      const rawInbox = localStorage.getItem(inboxKey);
      if (rawInbox) {
        try {
          const arr = JSON.parse(rawInbox);
          if (Array.isArray(arr) && arr.length) {
            await saveInboxIdb(userId, arr);
            for (const c of arr) {
              if (c?.id && Array.isArray(c.messages) && c.messages.length) {
                await saveChatHistoryIdb(userId, c.id, c.messages);
              }
            }
          }
        } catch {
          // ignore malformed legacy cache
        }
      }

      const keyPairRaw = localStorage.getItem(`whisper-e2ee-keypair:${userId}`);
      if (keyPairRaw) {
        try {
          const kp = JSON.parse(keyPairRaw);
          if (kp?.publicJwk && kp?.privateJwk) {
            await saveKeyVaultIdb(userId, kp);
          }
        } catch {
          // ignore
        }
      }
    }

    await copyIfPresent('whisper-chat-theme', 'wallpapers', 'global-chat-theme');
    await copyIfPresent('whisper-chat-themes-v1', 'wallpapers', 'per-chat-themes');
    await copyIfPresent('whisper-custom-themes-v1', 'wallpapers', 'custom-themes');
    await copyIfPresent('whisper-avatar-thumbs-v1', 'kv', 'avatar-thumbs');

    await idbSet('kv', { key: `migrated:v1:${userId || 'anon'}`, done: true, updatedAt: Date.now() });
  } catch {
    // Non-fatal migration failure
  }
}
