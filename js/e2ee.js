import { supabase } from './config.js';

export const E2EE_PREFIX = 'e2ee:v1:';
const PBKDF2_ITERATIONS = 310000;
const LOCAL_KEY_PREFIX = 'whisper-e2ee-v1:';

const textEnc = new TextEncoder();
const textDec = new TextDecoder();

let currentUserId = null;
let myPrivateKey = null;
let myPublicJwk = null;
let myFingerprint = '';
let hasCloudBackup = false;
let needsUnlock = false;
let keyMismatch = false;

const peerPubJwkCache = new Map();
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

function loadLocalKeypair(userId) {
  try {
    const raw = localStorage.getItem(`${LOCAL_KEY_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.publicJwk && parsed?.privateJwk) return parsed;
  } catch {
    // Ignore corrupt local key entry
  }
  return null;
}

function saveLocalKeypair(userId, publicJwk, privateJwk) {
  try {
    localStorage.setItem(
      `${LOCAL_KEY_PREFIX}${userId}`,
      JSON.stringify({ publicJwk, privateJwk, v: 1 }),
    );
  } catch {
    // Ignore storage quota errors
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

export function getE2eeStatus() {
  return {
    supported: Boolean(crypto?.subtle),
    ready: Boolean(myPrivateKey && myPublicJwk),
    needsUnlock,
    hasCloudBackup,
    keyMismatch,
    fingerprint: myFingerprint,
  };
}

export function lockE2eeInMemory() {
  currentUserId = null;
  myPrivateKey = null;
  myPublicJwk = null;
  myFingerprint = '';
  hasCloudBackup = false;
  needsUnlock = false;
  keyMismatch = false;
  peerPubJwkCache.clear();
  convKeyCache.clear();
}

export async function initE2eeForUser(userId) {
  if (!userId || !supabase || !crypto?.subtle) return getE2eeStatus();
  if (currentUserId === userId && myPrivateKey) return getE2eeStatus();

  lockE2eeInMemory();
  currentUserId = userId;

  const local = loadLocalKeypair(userId);
  const [{ data: pubRow }, { data: backupRow }] = await Promise.all([
    supabase.from('user_e2ee_keys').select('public_jwk').eq('user_id', userId).maybeSingle(),
    supabase.from('user_e2ee_backups').select('user_id').eq('user_id', userId).maybeSingle(),
  ]);

  hasCloudBackup = Boolean(backupRow);

  if (local) {
    const serverHasDifferentKey = Boolean(pubRow?.public_jwk?.x && pubRow.public_jwk.x !== local.publicJwk.x);
    if (serverHasDifferentKey) {
      keyMismatch = true;
      if (hasCloudBackup) {
        needsUnlock = true;
        return getE2eeStatus();
      }
    }
    try {
      myPrivateKey = await importEcdhPrivateKey(local.privateJwk);
      myPublicJwk = local.publicJwk;
      myFingerprint = await computeFingerprint(myPublicJwk);
      needsUnlock = false;
      if (!pubRow?.public_jwk) {
        await supabase.from('user_e2ee_keys').upsert({
          user_id: userId,
          public_jwk: myPublicJwk,
          key_version: 1,
          updated_at: new Date().toISOString(),
        });
      }
      return getE2eeStatus();
    } catch {
      myPrivateKey = null;
      myPublicJwk = null;
    }
  }

  if (hasCloudBackup) {
    needsUnlock = true;
    return getE2eeStatus();
  }

  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const [pubJwk, privJwk] = await Promise.all([
    crypto.subtle.exportKey('jwk', pair.publicKey),
    crypto.subtle.exportKey('jwk', pair.privateKey),
  ]);
  saveLocalKeypair(userId, pubJwk, privJwk);
  myPrivateKey = await importEcdhPrivateKey(privJwk);
  myPublicJwk = pubJwk;
  myFingerprint = await computeFingerprint(pubJwk);
  needsUnlock = false;

  await supabase.from('user_e2ee_keys').upsert({
    user_id: userId,
    public_jwk: pubJwk,
    key_version: 1,
    updated_at: new Date().toISOString(),
  });

  return getE2eeStatus();
}

export async function saveEncryptedKeyBackup(passphrase) {
  if (!currentUserId || !supabase) throw new Error('Sign in to back up your encryption key.');
  const clean = String(passphrase || '');
  if (clean.length < 6 || clean.length > 128) {
    throw new Error('Choose a passphrase between 6 and 128 characters.');
  }
  const local = loadLocalKeypair(currentUserId);
  if (!local) throw new Error('Local encryption key is not ready yet.');

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrappingKey = await derivePassphraseKey(clean, salt, PBKDF2_ITERATIONS);
  const plainBytes = textEnc.encode(JSON.stringify({ publicJwk: local.publicJwk, privateJwk: local.privateJwk }));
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

  if (!parsed?.publicJwk || !parsed?.privateJwk) {
    throw new Error('Key backup is malformed.');
  }

  saveLocalKeypair(currentUserId, parsed.publicJwk, parsed.privateJwk);
  myPrivateKey = await importEcdhPrivateKey(parsed.privateJwk);
  myPublicJwk = parsed.publicJwk;
  myFingerprint = await computeFingerprint(myPublicJwk);
  needsUnlock = false;
  hasCloudBackup = true;
  keyMismatch = false;
  peerPubJwkCache.clear();
  convKeyCache.clear();

  await supabase.from('user_e2ee_keys').upsert({
    user_id: currentUserId,
    public_jwk: myPublicJwk,
    key_version: 1,
    updated_at: new Date().toISOString(),
  });

  return getE2eeStatus();
}

export async function resetE2eeKeys() {
  if (!currentUserId || !supabase || !crypto?.subtle) {
    throw new Error('Sign in first.');
  }
  await supabase.from('user_e2ee_backups').delete().eq('user_id', currentUserId);
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const [pubJwk, privJwk] = await Promise.all([
    crypto.subtle.exportKey('jwk', pair.publicKey),
    crypto.subtle.exportKey('jwk', pair.privateKey),
  ]);
  saveLocalKeypair(currentUserId, pubJwk, privJwk);
  myPrivateKey = await importEcdhPrivateKey(privJwk);
  myPublicJwk = pubJwk;
  myFingerprint = await computeFingerprint(pubJwk);
  needsUnlock = false;
  hasCloudBackup = false;
  keyMismatch = false;
  peerPubJwkCache.clear();
  convKeyCache.clear();

  const { error } = await supabase.from('user_e2ee_keys').upsert({
    user_id: currentUserId,
    public_jwk: pubJwk,
    key_version: 1,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error('Could not update public encryption key.');
  return getE2eeStatus();
}

export async function prefetchPeerPublicKeys(peerIds, { force = false } = {}) {
  if (!supabase || !peerIds?.length) return;
  const missing = [
    ...new Set(peerIds.filter((id) => id && (force || !peerPubJwkCache.get(id)))),
  ];
  if (!missing.length) return;
  const { data } = await supabase
    .from('user_e2ee_keys')
    .select('user_id,public_jwk')
    .in('user_id', missing);
  const found = new Map((data || []).map((r) => [r.user_id, r.public_jwk]));
  for (const id of missing) {
    const jwk = found.get(id);
    if (jwk) {
      peerPubJwkCache.set(id, jwk);
    } else {
      peerPubJwkCache.delete(id);
    }
  }
}

export function canEncryptForPeer(peerId) {
  return Boolean(myPrivateKey && peerId && peerPubJwkCache.get(peerId));
}

async function getConversationKey(conversationId, peerId, { forceRefresh = false } = {}) {
  if (!conversationId || !peerId || !myPrivateKey) return null;
  const cacheKey = `${conversationId}:${peerId}`;
  if (forceRefresh) {
    convKeyCache.delete(cacheKey);
    peerPubJwkCache.delete(peerId);
  } else if (convKeyCache.has(cacheKey)) {
    return convKeyCache.get(cacheKey);
  }

  let peerJwk = peerPubJwkCache.get(peerId);
  if (!peerJwk) {
    await prefetchPeerPublicKeys([peerId], { force: true });
    peerJwk = peerPubJwkCache.get(peerId);
  }
  if (!peerJwk) return null;

  try {
    const peerPubKey = await importEcdhPublicKey(peerJwk);
    const sharedBits = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: peerPubKey },
      myPrivateKey,
      256,
    );
    const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
    const aesKey = await crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: textEnc.encode(conversationId),
        info: textEnc.encode('whisper-e2ee-v1'),
      },
      hkdfBase,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
    convKeyCache.set(cacheKey, aesKey);
    return aesKey;
  } catch {
    return null;
  }
}

export async function encryptMessageText(conversationId, peerId, plaintext) {
  const plain = String(plaintext ?? '');
  if (!plain || !myPrivateKey || !conversationId || !peerId) {
    return { body: plain, encrypted: false };
  }
  const aesKey = await getConversationKey(conversationId, peerId);
  if (!aesKey) return { body: plain, encrypted: false };

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: textEnc.encode(conversationId) },
    aesKey,
    textEnc.encode(plain),
  );
  return {
    body: `${E2EE_PREFIX}${toB64Url(iv)}:${toB64Url(cipherBuf)}`,
    encrypted: true,
  };
}

export async function decryptMessageText(conversationId, peerId, rawBody) {
  const raw = String(rawBody ?? '');
  if (!isEncryptedText(raw)) return raw;
  if (needsUnlock) {
    return '🔒 Encrypted message — enter your Secret Passphrase in Settings to read';
  }
  const rest = raw.slice(E2EE_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep <= 0) return '🔒 Encrypted message (invalid format)';
  const iv = fromB64Url(rest.slice(0, sep));
  const ct = fromB64Url(rest.slice(sep + 1));

  let aesKey = await getConversationKey(conversationId, peerId);
  if (!aesKey) {
    aesKey = await getConversationKey(conversationId, peerId, { forceRefresh: true });
  }
  if (!aesKey) return '🔒 Encrypted message (key unavailable)';

  const tryDecrypt = async (key) => {
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: textEnc.encode(conversationId) },
      key,
      ct,
    );
    return textDec.decode(plainBuf);
  };

  try {
    return await tryDecrypt(aesKey);
  } catch {
    try {
      const freshKey = await getConversationKey(conversationId, peerId, { forceRefresh: true });
      if (freshKey) return await tryDecrypt(freshKey);
    } catch {
      // Fall through to fallback label
    }
    return '🔒 Encrypted message (unable to decrypt)';
  }
}
