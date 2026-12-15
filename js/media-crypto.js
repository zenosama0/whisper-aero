export const FILE_KEY_TAG = '[whisper-file-key]';

function toB64Url(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromB64Url(str) {
  const clean = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256Hex(bufOrBytes) {
  const bytes = bufOrBytes instanceof ArrayBuffer
    ? bufOrBytes
    : bufOrBytes instanceof Uint8Array
      ? bufOrBytes.buffer.slice(bufOrBytes.byteOffset, bufOrBytes.byteOffset + bufOrBytes.byteLength)
      : new Uint8Array(bufOrBytes).buffer;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function encryptAttachmentBytes(plainBuffer) {
  const plain = plainBuffer instanceof ArrayBuffer
    ? plainBuffer
    : plainBuffer.buffer.slice(plainBuffer.byteOffset, plainBuffer.byteOffset + plainBuffer.byteLength);
  const sha256 = await sha256Hex(plain);
  const keyBytes = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plain);
  return {
    cipherBytes: new Uint8Array(cipherBuf),
    keyB64: toB64Url(keyBytes),
    ivB64: toB64Url(iv),
    sha256,
  };
}

export async function decryptAttachmentBytes(cipherBuffer, keyB64, ivB64, expectedSha256 = '') {
  if (!keyB64 || !ivB64) {
    throw new Error('Missing attachment decryption key');
  }
  const keyBytes = fromB64Url(keyB64);
  const iv = fromB64Url(ivB64);
  const aesKey = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, cipherBuffer);
  if (expectedSha256) {
    const actual = await sha256Hex(plainBuf);
    if (actual !== expectedSha256.toLowerCase()) {
      throw new Error('IntegrityError: Attachment SHA-256 mismatch');
    }
  }
  return new Uint8Array(plainBuf);
}

export function embedFileKeyTag(caption, meta) {
  const cleanCaption = String(caption || '').trim();
  const payload = `${FILE_KEY_TAG}${JSON.stringify({
    k: meta.keyB64,
    iv: meta.ivB64,
    sha256: meta.sha256,
    mime: meta.mime || 'application/octet-stream',
    name: meta.name || 'file',
  })}`;
  return cleanCaption ? `${cleanCaption}\n${payload}` : payload;
}

export function extractFileKeyTag(text) {
  const raw = String(text || '');
  const idx = raw.indexOf(FILE_KEY_TAG);
  if (idx < 0) return { cleanText: raw, fileKeyMeta: null };
  const before = raw.slice(0, idx).trimEnd();
  const afterRaw = raw.slice(idx + FILE_KEY_TAG.length);
  const newline = afterRaw.indexOf('\n');
  const jsonPart = (newline >= 0 ? afterRaw.slice(0, newline) : afterRaw).trim();
  const tail = newline >= 0 ? afterRaw.slice(newline + 1).trim() : '';
  let fileKeyMeta = null;
  try {
    const parsed = JSON.parse(jsonPart);
    if (parsed?.k && parsed?.iv) {
      fileKeyMeta = {
        keyB64: parsed.k,
        ivB64: parsed.iv,
        sha256: String(parsed.sha256 || '').toLowerCase(),
        mime: parsed.mime || 'application/octet-stream',
        name: parsed.name || 'file',
      };
    }
  } catch {
    fileKeyMeta = null;
  }
  const cleanText = [before, tail].filter(Boolean).join('\n').trim();
  return { cleanText, fileKeyMeta };
}
