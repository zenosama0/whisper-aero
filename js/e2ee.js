import { supabase } from './config.js?v=76';
import { loadKeyVaultIdb, saveKeyVaultIdb } from './idb.js?v=76';

export const E2EE_PREFIX = 'e2ee:v1:';
const E2EE_M2_PREFIX = 'e2ee:v1:m2:';
const PBKDF2_ITERATIONS = 310000;
const LOCAL_KEY_PREFIX = 'whisper-e2ee-v1:';
const MAX_HISTORY_KEYS = 128;
const MAX_RECIPIENT_KEYS = 64;

const textEnc = new TextEncoder();
const textDec = new TextDecoder();

let currentUserId = null;
let myKeyEntries = [];
let myFingerprint = '';
let hasCloudBackup = false;
let needsCloudUnlock = false;
let lastPublishAt = 0;

const peerKeyMap = new Map();
const inflightFetches = new Map();
const lastForceRefreshAt = new Map();
const convKeyCache = new Map();

function toB64Url(bufOrBytes) {
  const bytes = bufOrBytes instanceof Uint8Array ? bufOrBytes : new Uint8Array(bufOrBytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromB64Url(str) {
  const clean = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function isEncryptedText(value) {
  return typeof value === 'string' && value.startsWith(E2EE_PREFIX);
}

function keyIdForJwk(jwk) {
  return String(jwk?.x || '').slice(0, 10);
}

async function computeFingerprint(jwk) {
  if (!jwk || !crypto?.subtle) return '';
  try {
    const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
    const digest = await crypto.subtle.digest('SHA-256', textEnc.encode(canonical));
    return [...new Uint8Array(digest)]
      .slice(0, 8)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(':')
      .toUpperCase();
  } catch {
    return '';
  }
}

function mergeKeyHistory(activePubX, ...lists) {
  const seen = new Set();
  if (activePubX) seen.add(activePubX);
  const merged = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const pub = item?.publicJwk;
      const priv = item?.privateJwk;
      if (!pub?.x || !pub?.y || !priv?.d || seen.has(pub.x)) continue;
      seen.add(pub.x);
      merged.push({ publicJwk: pub, privateJwk: priv });
      if (merged.length >= MAX_HISTORY_KEYS) return merged;
    }
  }
  return merged;
}

function loadLocalKeypair(userId) {
  try {
    const raw = localStorage.getItem(`${LOCAL_KEY_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.publicJwk?.x && parsed?.publicJwk?.y && parsed?.privateJwk?.d) {
      return {
        publicJwk: parsed.publicJwk,
        privateJwk: parsed.privateJwk,
        previousKeys: Array.isArray(parsed.previousKeys) ? parsed.previousKeys : [],
      };
    }
  } catch {
    // Ignore corrupt local key entry
  }
  return null;
}

function saveLocalKeypair(userId, publicJwk, privateJwk, previousKeys = []) {
  const cleanPrev = mergeKeyHistory(publicJwk?.x, previousKeys);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        `${LOCAL_KEY_PREFIX}${userId}`,
        JSON.stringify({ publicJwk, privateJwk, previousKeys: cleanPrev, v: 2 }),
      );
    }
  } catch {
    // Ignore storage quota errors
  }
  void saveKeyVaultIdb(userId, { publicJwk, privateJwk, previousKeys: cleanPrev });
  return cleanPrev;
}

async function deriveSelfKeyringWrapKey(privateJwk) {
  const privBytes = textEnc.encode(String(privateJwk?.d || ''));
  const baseKey = await crypto.subtle.importKey('raw', privBytes, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: textEnc.encode('whisper-keyring-vault-v1'),
      info: textEnc.encode('wrap-history'),
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function syncKeyringVaultToCloud(userId, activePair, previousKeys) {
  if (!userId || !supabase || !activePair?.privateJwk?.d || !previousKeys?.length) return;
  try {
    const wrapKey = await deriveSelfKeyringWrapKey(activePair.privateJwk);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = textEnc.encode(JSON.stringify({ previousKeys }));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, plain);
    await supabase.from('user_e2ee_keyrings').upsert({
      user_id: userId,
      wrapped_keyring: `${toB64Url(iv)}.${toB64Url(cipher)}`,
      wrap_kid: keyIdForJwk(activePair.publicJwk),
      updated_at: new Date().toISOString(),
    });
  } catch {
    // Non-fatal cloud keyring sync
  }
}

async function restoreKeyringVaultFromCloud(userId, activePair) {
  if (!userId || !supabase || !activePair?.privateJwk?.d) return [];
  try {
    const { data } = await supabase
      .from('user_e2ee_keyrings')
      .select('wrapped_keyring,wrap_kid')
      .eq('user_id', userId)
      .maybeSingle();
    if (!data?.wrapped_keyring) return [];
    const dot = data.wrapped_keyring.indexOf('.');
    if (dot <= 0) return [];
    const iv = fromB64Url(data.wrapped_keyring.slice(0, dot));
    const ct = fromB64Url(data.wrapped_keyring.slice(dot + 1));
    const wrapKey = await deriveSelfKeyringWrapKey(activePair.privateJwk);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, wrapKey, ct);
    const parsed = JSON.parse(textDec.decode(plainBuf));
    return Array.isArray(parsed?.previousKeys) ? parsed.previousKeys : [];
  } catch {
    return [];
  }
}

async function importEcdhPrivateKey(privateJwk) {
  return crypto.subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );
}

async function importEcdhPublicKey(publicJwk) {
  return crypto.subtle.importKey(
    'jwk',
    publicJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
}

async function generateEcdhJwkPair() {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const [publicJwk, privateJwk] = await Promise.all([
    crypto.subtle.exportKey('jwk', pair.publicKey),
    crypto.subtle.exportKey('jwk', pair.privateKey),
  ]);
  return { publicJwk, privateJwk };
}

async function buildMyKeyEntries(publicJwk, privateJwk, previousKeys = []) {
  const entries = [];
  const primaryPriv = await importEcdhPrivateKey(privateJwk);
  entries.push({
    kid: keyIdForJwk(publicJwk),
    publicJwk,
    privateJwk,
    privateKey: primaryPriv,
  });
  for (const item of mergeKeyHistory(publicJwk.x, previousKeys)) {
    try {
      const priv = await importEcdhPrivateKey(item.privateJwk);
      entries.push({
        kid: keyIdForJwk(item.publicJwk),
        publicJwk: item.publicJwk,
        privateJwk: item.privateJwk,
        privateKey: priv,
      });
    } catch {
      // Skip invalid historical key
    }
  }
  return entries;
}

async function derivePassphraseKey(passphrase, saltBytes, iterations = PBKDF2_ITERATIONS) {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    textEnc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function normalizePeerBundle(row) {
  if (!row) return null;
  const seen = new Set();
  const allJwks = [];
  const pushJwk = (jwk) => {
    if (!jwk?.x || !jwk?.y || seen.has(jwk.x)) return;
    seen.add(jwk.x);
    allJwks.push(jwk);
  };
  pushJwk(row.public_jwk);
  if (Array.isArray(row.public_jwks)) {
    for (const jwk of row.public_jwks) pushJwk(jwk);
  }
  if (!allJwks.length) return null;
  return {
    primaryJwk: row.public_jwk || allJwks[0],
    allJwks,
    keyVersion: Number(row.key_version) || 1,
  };
}

async function publishMyPublicKeys() {
  if (!currentUserId || !supabase || !myKeyEntries.length) return;
  const activePubJwk = myKeyEntries[0].publicJwk;
  const extraJwks = myKeyEntries.slice(1).map((e) => e.publicJwk);
  lastPublishAt = Date.now();

  const { error } = await supabase.rpc('register_e2ee_public_keys', {
    p_active_jwk: activePubJwk,
    p_extra_jwks: extraJwks,
    p_key_version: 2,
  });

  if (error) {
    await supabase.from('user_e2ee_keys').upsert({
      user_id: currentUserId,
      public_jwk: activePubJwk,
      public_jwks: [activePubJwk, ...extraJwks],
      key_version: 2,
      updated_at: new Date().toISOString(),
    });
  }

  await prefetchPeerPublicKeys([currentUserId], { force: true }).catch(() => {});
}

export function getE2eeStatus() {
  return {
    supported: Boolean(crypto?.subtle),
    ready: Boolean(myKeyEntries.length),
    needsUnlock: needsCloudUnlock,
    hasCloudBackup,
    keyMismatch: needsCloudUnlock,
    fingerprint: myFingerprint,
  };
}

export function lockE2eeInMemory() {
  currentUserId = null;
  myKeyEntries = [];
  myFingerprint = '';
  hasCloudBackup = false;
  needsCloudUnlock = false;
  lastPublishAt = 0;
  peerKeyMap.clear();
  inflightFetches.clear();
  lastForceRefreshAt.clear();
  convKeyCache.clear();
}

export async function initE2eeForUser(userId) {
  if (!userId || !supabase || !crypto?.subtle) return getE2eeStatus();
  if (currentUserId === userId && myKeyEntries.length > 0) {
    if (Date.now() - lastPublishAt > 45000) {
      publishMyPublicKeys().catch(() => {});
    }
    return getE2eeStatus();
  }

  lockE2eeInMemory();
  currentUserId = userId;

  let local = loadLocalKeypair(userId);
  const vault = await loadKeyVaultIdb(userId).catch(() => null);
  if (!local && vault?.publicJwk && vault?.privateJwk) {
    local = {
      publicJwk: vault.publicJwk,
      privateJwk: vault.privateJwk,
      previousKeys: Array.isArray(vault.previousKeys) ? vault.previousKeys : [],
    };
    saveLocalKeypair(userId, local.publicJwk, local.privateJwk, local.previousKeys);
  } else if (local && vault?.previousKeys?.length) {
    const merged = mergeKeyHistory(local.publicJwk.x, local.previousKeys, vault.previousKeys);
    if (merged.length > (local.previousKeys?.length || 0)) {
      local.previousKeys = saveLocalKeypair(userId, local.publicJwk, local.privateJwk, merged);
    }
  }
  if (local) {
    try {
      const cloudPrev = await restoreKeyringVaultFromCloud(userId, local);
      if (cloudPrev.length) {
        const merged = mergeKeyHistory(local.publicJwk.x, local.previousKeys, cloudPrev);
        if (merged.length > (local.previousKeys?.length || 0)) {
          local.previousKeys = saveLocalKeypair(userId, local.publicJwk, local.privateJwk, merged);
        }
      }
      myKeyEntries = await buildMyKeyEntries(local.publicJwk, local.privateJwk, local.previousKeys);
    } catch {
      myKeyEntries = [];
    }
  }

  let wasNewlyGenerated = false;
  if (!myKeyEntries.length) {
    wasNewlyGenerated = true;
    const fresh = await generateEcdhJwkPair();
    saveLocalKeypair(userId, fresh.publicJwk, fresh.privateJwk, local?.previousKeys || []);
    local = loadLocalKeypair(userId);
    myKeyEntries = await buildMyKeyEntries(fresh.publicJwk, fresh.privateJwk, local?.previousKeys || []);
  }

  myFingerprint = await computeFingerprint(myKeyEntries[0].publicJwk);

  const backupSync = supabase
    .from('user_e2ee_backups')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle()
    .then(({ data }) => {
      if (currentUserId === userId) hasCloudBackup = Boolean(data);
    })
    .catch(() => {});

  if (wasNewlyGenerated) {
    await Promise.all([backupSync, publishMyPublicKeys().catch(() => {})]);
    if (hasCloudBackup) needsCloudUnlock = true;
  } else {
    void Promise.all([backupSync, publishMyPublicKeys().catch(() => {})]);
  }

  return getE2eeStatus();
}

export async function saveEncryptedKeyBackup(passphrase) {
  if (!currentUserId || !supabase) throw new Error('Sign in to back up your encryption key.');
  const clean = String(passphrase || '');
  if (clean.length < 6 || clean.length > 128) {
    throw new Error('Choose a passphrase between 6 and 128 characters.');
  }
  if (!myKeyEntries.length) throw new Error('Local encryption key is not ready yet.');

  const active = myKeyEntries[0];
  const previousKeys = myKeyEntries.slice(1).map((e) => ({
    publicJwk: e.publicJwk,
    privateJwk: e.privateJwk,
  }));

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrappingKey = await derivePassphraseKey(clean, salt, PBKDF2_ITERATIONS);
  const plainBytes = textEnc.encode(
    JSON.stringify({ publicJwk: active.publicJwk, privateJwk: active.privateJwk, previousKeys }),
  );
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrappingKey, plainBytes);

  const { error } = await supabase.from('user_e2ee_backups').upsert({
    user_id: currentUserId,
    encrypted_private_key: toB64Url(cipherBuf),
    kdf_salt: toB64Url(salt),
    kdf_iv: toB64Url(iv),
    kdf_iterations: PBKDF2_ITERATIONS,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error('Could not save encrypted key backup.');

  hasCloudBackup = true;
  needsCloudUnlock = false;
  await publishMyPublicKeys();
  return getE2eeStatus();
}

export async function unlockWithPassphrase(passphrase) {
  if (!currentUserId || !supabase) throw new Error('Sign in first.');
  const clean = String(passphrase || '');
  if (!clean) throw new Error('Enter your secret chat passphrase.');

  const { data: backup, error } = await supabase
    .from('user_e2ee_backups')
    .select('encrypted_private_key,kdf_salt,kdf_iv,kdf_iterations')
    .eq('user_id', currentUserId)
    .maybeSingle();

  if (error || !backup) throw new Error('No encrypted key backup found for this account.');

  let parsed;
  try {
    const salt = fromB64Url(backup.kdf_salt);
    const iv = fromB64Url(backup.kdf_iv);
    const cipherBytes = fromB64Url(backup.encrypted_private_key);
    const wrappingKey = await derivePassphraseKey(clean, salt, backup.kdf_iterations || PBKDF2_ITERATIONS);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, wrappingKey, cipherBytes);
    parsed = JSON.parse(textDec.decode(plainBuf));
  } catch {
    throw new Error('Incorrect passphrase. Could not unlock encryption key.');
  }

  if (!parsed?.publicJwk?.x || !parsed?.privateJwk?.d) {
    throw new Error('Key backup is malformed.');
  }

  const existingLocal = loadLocalKeypair(currentUserId);
  const backupPrev = Array.isArray(parsed.previousKeys) ? parsed.previousKeys : [];
  const mergedPrev = mergeKeyHistory(
    parsed.publicJwk.x,
    existingLocal
      ? [{ publicJwk: existingLocal.publicJwk, privateJwk: existingLocal.privateJwk }, ...(existingLocal.previousKeys || [])]
      : [],
    backupPrev,
  );

  saveLocalKeypair(currentUserId, parsed.publicJwk, parsed.privateJwk, mergedPrev);
  myKeyEntries = await buildMyKeyEntries(parsed.publicJwk, parsed.privateJwk, mergedPrev);
  myFingerprint = await computeFingerprint(parsed.publicJwk);
  hasCloudBackup = true;
  needsCloudUnlock = false;
  convKeyCache.clear();

  await publishMyPublicKeys();

  if (mergedPrev.length > backupPrev.length) {
    try {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const wrappingKey = await derivePassphraseKey(clean, salt, PBKDF2_ITERATIONS);
      const plainBytes = textEnc.encode(
        JSON.stringify({ publicJwk: parsed.publicJwk, privateJwk: parsed.privateJwk, previousKeys: mergedPrev }),
      );
      const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrappingKey, plainBytes);
      await supabase.from('user_e2ee_backups').upsert({
        user_id: currentUserId,
        encrypted_private_key: toB64Url(cipherBuf),
        kdf_salt: toB64Url(salt),
        kdf_iv: toB64Url(iv),
        kdf_iterations: PBKDF2_ITERATIONS,
        updated_at: new Date().toISOString(),
      });
    } catch {
      // Never block unlock if background keyring backup sync fails
    }
  }

  return getE2eeStatus();
}

export async function resetE2eeKeys() {
  if (!currentUserId || !supabase || !crypto?.subtle) {
    throw new Error('Sign in first.');
  }
  const existingLocal = loadLocalKeypair(currentUserId);
  const vault = await loadKeyVaultIdb(currentUserId).catch(() => null);
  const memoryKeys = myKeyEntries.map((e) => ({ publicJwk: e.publicJwk, privateJwk: e.privateJwk }));
  const fresh = await generateEcdhJwkPair();
  const mergedPrev = mergeKeyHistory(
    fresh.publicJwk.x,
    memoryKeys,
    existingLocal
      ? [{ publicJwk: existingLocal.publicJwk, privateJwk: existingLocal.privateJwk }, ...(existingLocal.previousKeys || [])]
      : [],
    vault
      ? [{ publicJwk: vault.publicJwk, privateJwk: vault.privateJwk }, ...(vault.previousKeys || [])]
      : [],
  );
  saveLocalKeypair(currentUserId, fresh.publicJwk, fresh.privateJwk, mergedPrev);
  myKeyEntries = await buildMyKeyEntries(fresh.publicJwk, fresh.privateJwk, mergedPrev);
  myFingerprint = await computeFingerprint(fresh.publicJwk);
  needsCloudUnlock = false;
  convKeyCache.clear();

  await Promise.all([
    publishMyPublicKeys(),
    syncKeyringVaultToCloud(currentUserId, fresh, mergedPrev),
  ]);
  return getE2eeStatus();
}

export async function exportKeyringForDeviceLink() {
  if (!currentUserId || !myKeyEntries.length) {
    throw new Error('Local encryption key is not ready yet.');
  }
  const active = myKeyEntries[0];
  const previousKeys = myKeyEntries.slice(1).map((e) => ({
    publicJwk: e.publicJwk,
    privateJwk: e.privateJwk,
  }));
  return {
    userId: currentUserId,
    publicJwk: active.publicJwk,
    privateJwk: active.privateJwk,
    previousKeys,
  };
}

export async function importKeyringFromDeviceLink(bundle) {
  if (!currentUserId) throw new Error('Sign in first.');
  if (!bundle?.publicJwk?.x || !bundle?.privateJwk?.d) {
    throw new Error('Linked key bundle is incomplete.');
  }
  if (bundle.userId && bundle.userId !== currentUserId) {
    throw new Error('Key bundle belongs to a different account.');
  }
  const existingLocal = loadLocalKeypair(currentUserId);
  const memoryKeys = myKeyEntries.map((e) => ({ publicJwk: e.publicJwk, privateJwk: e.privateJwk }));
  const mergedPrev = mergeKeyHistory(
    bundle.publicJwk.x,
    Array.isArray(bundle.previousKeys) ? bundle.previousKeys : [],
    memoryKeys,
    existingLocal
      ? [{ publicJwk: existingLocal.publicJwk, privateJwk: existingLocal.privateJwk }, ...(existingLocal.previousKeys || [])]
      : [],
  );
  saveLocalKeypair(currentUserId, bundle.publicJwk, bundle.privateJwk, mergedPrev);
  myKeyEntries = await buildMyKeyEntries(bundle.publicJwk, bundle.privateJwk, mergedPrev);
  myFingerprint = await computeFingerprint(bundle.publicJwk);
  needsCloudUnlock = false;
  convKeyCache.clear();
  await Promise.all([
    publishMyPublicKeys().catch(() => {}),
    syncKeyringVaultToCloud(currentUserId, bundle, mergedPrev),
  ]);
  return getE2eeStatus();
}

export async function prefetchPeerPublicKeys(peerIds, { force = false } = {}) {
  if (!supabase || !peerIds?.length) return;
  const uniqueIds = [...new Set(peerIds.filter(Boolean))];
  const toFetch = uniqueIds.filter((id) => force || !peerKeyMap.has(id));
  if (!toFetch.length) return;

  const waitPromises = [];
  const needQuery = [];
  for (const id of toFetch) {
    const existingFlight = inflightFetches.get(id);
    if (existingFlight && !force) {
      waitPromises.push(existingFlight);
    } else {
      needQuery.push(id);
    }
  }

  if (needQuery.length) {
    const batchPromise = (async () => {
      try {
        const { data } = await supabase
          .from('user_e2ee_keys')
          .select('user_id,public_jwk,public_jwks,key_version')
          .in('user_id', needQuery);
        for (const row of data || []) {
          const bundle = normalizePeerBundle(row);
          if (bundle) {
            peerKeyMap.set(row.user_id, bundle);
          }
        }
      } finally {
        for (const id of needQuery) {
          if (inflightFetches.get(id) === batchPromise) {
            inflightFetches.delete(id);
          }
        }
      }
    })();
    for (const id of needQuery) inflightFetches.set(id, batchPromise);
    waitPromises.push(batchPromise);
  }

  if (waitPromises.length) {
    await Promise.all(waitPromises);
  }
}

export function canEncryptForPeer(peerIdOrIds) {
  if (!myKeyEntries.length || !peerIdOrIds) return false;
  if (Array.isArray(peerIdOrIds)) {
    return peerIdOrIds.some((id) => Boolean(peerKeyMap.get(id)?.allJwks?.length));
  }
  return Boolean(peerKeyMap.get(peerIdOrIds)?.allJwks?.length);
}

async function deriveAesKey(conversationId, privKey, peerJwk, info = 'whisper-e2ee-v1') {
  if (!conversationId || !privKey || !peerJwk) return null;
  try {
    const peerPubKey = await importEcdhPublicKey(peerJwk);
    const sharedBits = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: peerPubKey },
      privKey,
      256,
    );
    const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: textEnc.encode(conversationId),
        info: textEnc.encode(info),
      },
      hkdfBase,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  } catch {
    return null;
  }
}

async function getV1AesKey(conversationId, myEntry, peerJwk) {
  const peerKid = keyIdForJwk(peerJwk);
  const cacheKey = `${conversationId}:${myEntry.kid}:${peerKid}`;
  if (convKeyCache.has(cacheKey)) return convKeyCache.get(cacheKey);
  const aesKey = await deriveAesKey(conversationId, myEntry.privateKey, peerJwk, 'whisper-e2ee-v1');
  if (aesKey) convKeyCache.set(cacheKey, aesKey);
  return aesKey;
}

export async function encryptMessageText(conversationId, peerIdOrIds, plaintext) {
  const plain = String(plaintext ?? '');
  const isGroupTarget = Array.isArray(peerIdOrIds);
  const targetIds = isGroupTarget ? peerIdOrIds.filter(Boolean) : (peerIdOrIds ? [peerIdOrIds] : []);
  if (!plain || !myKeyEntries.length || !conversationId || !targetIds.length) {
    return { body: plain, encrypted: false };
  }

  await prefetchPeerPublicKeys([...targetIds, currentUserId].filter(Boolean));
  const peerBundles = targetIds.map((id) => peerKeyMap.get(id)).filter((b) => b?.allJwks?.length);
  if (!peerBundles.length) {
    await prefetchPeerPublicKeys(targetIds, { force: true });
    for (const id of targetIds) {
      const b = peerKeyMap.get(id);
      if (b?.allJwks?.length) peerBundles.push(b);
    }
  }
  if (!peerBundles.length) return { body: plain, encrypted: false };

  const aad = textEnc.encode(conversationId);
  const useMultiDevice = true;

  if (useMultiDevice) {
    const cekBytes = crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cekKey = await crypto.subtle.importKey('raw', cekBytes, 'AES-GCM', false, ['encrypt']);
    const cipherBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      cekKey,
      textEnc.encode(plain),
    );

    const ephemPair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits'],
    );
    const ephemPubJwk = await crypto.subtle.exportKey('jwk', ephemPair.publicKey);

    const recipientSeen = new Set();
    const recipientJwks = [];
    const addRecipient = (jwk) => {
      if (!jwk?.x || !jwk?.y || recipientSeen.has(jwk.x) || recipientJwks.length >= MAX_RECIPIENT_KEYS) return;
      recipientSeen.add(jwk.x);
      recipientJwks.push(jwk);
    };
    for (const bundle of peerBundles) {
      for (const jwk of bundle.allJwks) addRecipient(jwk);
    }
    const myCloudBundle = currentUserId ? peerKeyMap.get(currentUserId) : null;
    for (const jwk of myCloudBundle?.allJwks || []) addRecipient(jwk);
    for (const entry of myKeyEntries) addRecipient(entry.publicJwk);

    const rk = {};
    await Promise.all(
      recipientJwks.map(async (jwk) => {
        const wrapKey = await deriveAesKey(conversationId, ephemPair.privateKey, jwk, 'whisper-e2ee-v2-wrap');
        if (!wrapKey) return;
        const wIv = crypto.getRandomValues(new Uint8Array(12));
        const wCt = await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv: wIv, additionalData: aad },
          wrapKey,
          cekBytes,
        );
        rk[keyIdForJwk(jwk)] = `${toB64Url(wIv)}.${toB64Url(wCt)}`;
      }),
    );

    const envelope = JSON.stringify({
      e: [ephemPubJwk.x, ephemPubJwk.y],
      i: toB64Url(iv),
      c: toB64Url(cipherBuf),
      k: rk,
    });
    return {
      body: `${E2EE_M2_PREFIX}${toB64Url(textEnc.encode(envelope))}`,
      encrypted: true,
    };
  }

  const aesKey = await getV1AesKey(conversationId, myKeyEntries[0], peerBundles[0].primaryJwk);
  if (!aesKey) return { body: plain, encrypted: false };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    aesKey,
    textEnc.encode(plain),
  );
  return {
    body: `${E2EE_PREFIX}${toB64Url(iv)}:${toB64Url(cipherBuf)}`,
    encrypted: true,
  };
}

async function decryptM2Message(conversationId, raw) {
  if (!myKeyEntries.length) return '🔒 Encrypted message (key unavailable)';
  try {
    const payload = JSON.parse(textDec.decode(fromB64Url(raw.slice(E2EE_M2_PREFIX.length))));
    const [ex, ey] = Array.isArray(payload?.e) ? payload.e : [];
    if (!ex || !ey || !payload?.i || !payload?.c || !payload?.k) {
      return '🔒 Encrypted message (invalid format)';
    }
    const ephemPubJwk = { kty: 'EC', crv: 'P-256', x: ex, y: ey, ext: true };
    const aad = textEnc.encode(conversationId);

    const unwrapWithEntry = async (entry, wrappedVal) => {
      const dot = String(wrappedVal || '').indexOf('.');
      if (dot <= 0) return null;
      const wIv = fromB64Url(wrappedVal.slice(0, dot));
      const wCt = fromB64Url(wrappedVal.slice(dot + 1));
      const wrapKey = await deriveAesKey(conversationId, entry.privateKey, ephemPubJwk, 'whisper-e2ee-v2-wrap');
      if (!wrapKey) return null;
      const cekBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: wIv, additionalData: aad },
        wrapKey,
        wCt,
      );
      return crypto.subtle.importKey('raw', cekBuf, 'AES-GCM', false, ['decrypt']);
    };

    let cekKey = null;
    for (const entry of myKeyEntries) {
      const wrappedVal = payload.k[entry.kid];
      if (!wrappedVal) continue;
      try {
        cekKey = await unwrapWithEntry(entry, wrappedVal);
        if (cekKey) break;
      } catch {
        // Try next key entry
      }
    }

    if (!cekKey) {
      for (const wrappedVal of Object.values(payload.k)) {
        for (const entry of myKeyEntries) {
          try {
            cekKey = await unwrapWithEntry(entry, wrappedVal);
            if (cekKey) break;
          } catch {
            // Try next pair
          }
        }
        if (cekKey) break;
      }
    }

    if (!cekKey) return '🔒 Encrypted message (unable to decrypt)';
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64Url(payload.i), additionalData: aad },
      cekKey,
      fromB64Url(payload.c),
    );
    return textDec.decode(plainBuf);
  } catch {
    return '🔒 Encrypted message (unable to decrypt)';
  }
}

export async function decryptMessageText(conversationId, peerId, rawBody) {
  const raw = String(rawBody ?? '');
  if (!isEncryptedText(raw)) return raw;
  if (raw.startsWith(E2EE_M2_PREFIX)) {
    return decryptM2Message(conversationId, raw);
  }

  if (!myKeyEntries.length) return '🔒 Encrypted message (key unavailable)';
  const rest = raw.slice(E2EE_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep <= 0) return '🔒 Encrypted message (invalid format)';
  const iv = fromB64Url(rest.slice(0, sep));
  const ct = fromB64Url(rest.slice(sep + 1));
  const aad = textEnc.encode(conversationId);

  const tryDecrypt = async (key) => {
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      key,
      ct,
    );
    return textDec.decode(plainBuf);
  };

  const tryAllV1Pairs = async (peerJwks) => {
    for (const entry of myKeyEntries) {
      for (const pJwk of peerJwks) {
        const aesKey = await getV1AesKey(conversationId, entry, pJwk);
        if (!aesKey) continue;
        try {
          return await tryDecrypt(aesKey);
        } catch {
          // Try next key pair
        }
      }
    }
    return null;
  };

  const getCandidatePeerJwks = () => {
    const list = [];
    const seen = new Set();
    const pushAll = (jwks) => {
      for (const jwk of jwks || []) {
        if (!jwk?.x || seen.has(jwk.x)) continue;
        seen.add(jwk.x);
        list.push(jwk);
      }
    };
    pushAll(peerKeyMap.get(peerId)?.allJwks);
    if (currentUserId) pushAll(peerKeyMap.get(currentUserId)?.allJwks);
    return list;
  };

  await prefetchPeerPublicKeys([peerId, currentUserId].filter(Boolean));
  let candidates = getCandidatePeerJwks();
  if (!candidates.length && peerId) {
    await prefetchPeerPublicKeys([peerId], { force: true });
    candidates = getCandidatePeerJwks();
  }
  if (!candidates.length) return '🔒 Encrypted message (key unavailable)';

  const firstAttempt = await tryAllV1Pairs(candidates);
  if (firstAttempt !== null) return firstAttempt;

  if (peerId && Date.now() - (lastForceRefreshAt.get(peerId) || 0) > 4000) {
    lastForceRefreshAt.set(peerId, Date.now());
    await prefetchPeerPublicKeys([peerId], { force: true });
    const refreshedCandidates = getCandidatePeerJwks();
    if (refreshedCandidates.length) {
      const retryAttempt = await tryAllV1Pairs(refreshedCandidates);
      if (retryAttempt !== null) return retryAttempt;
    }
  }

  return '🔒 Encrypted message (unable to decrypt)';
}
