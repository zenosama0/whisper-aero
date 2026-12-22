import { config, supabase } from './config.js?v=77';
import { getDeviceId, loadMediaBlobIdb, saveMediaBlobIdb } from './idb.js?v=77';
import { encryptAttachmentBytes, sha256Hex } from './media-crypto.js?v=77';

const CHUNK_RAW_BYTES = 36 * 1024;
const BROADCAST_DIRECT_MAX_BYTES = 360 * 1024;

let mediaChannel = null;
let mediaUserId = '';
const pendingPulls = new Map();
const activeRelayConvs = new Set();
const convRelayChannels = new Map();
const inflightMediaSaves = new Map();
const savedGalleryIds = new Set();

function bytesToB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export async function hasNativeGalleryMedia(attachmentId) {
  if (!attachmentId || typeof window === 'undefined' || !window.WhisperNative?.saveMediaToGallery) {
    return false;
  }
  try {
    const resp = await fetch(`/__local_media__/${encodeURIComponent(attachmentId)}`);
    if (resp.ok) {
      savedGalleryIds.add(attachmentId);
      return true;
    }
    savedGalleryIds.delete(attachmentId);
  } catch {
    // Ignore probe errors
  }
  return false;
}

export async function saveLocalMediaAndAck({
  attachmentId,
  conversationId,
  blob,
  fileName,
  mimeType,
  sha256,
  skipServerAck = false,
}) {
  if (!attachmentId || !blob) return { savedToGallery: false, alreadyInGallery: false };
  if (inflightMediaSaves.has(attachmentId)) {
    return inflightMediaSaves.get(attachmentId);
  }

  const task = (async () => {
    const buf = await blob.arrayBuffer();
    const actualSha = sha256 || (await sha256Hex(buf));

    await saveMediaBlobIdb({
      attachmentId,
      conversationId: conversationId || '',
      sha256: actualSha,
      mimeType: mimeType || blob.type || 'application/octet-stream',
      fileName: fileName || 'file',
      blob,
      localPointer: typeof window !== 'undefined' && window.WhisperNative?.saveMediaToGallery
        ? `gallery://${attachmentId}`
        : `idb://${attachmentId}`,
    });

    let savedToGallery = false;
    let alreadyInGallery = false;
    if (typeof window !== 'undefined' && window.WhisperNative?.saveMediaToGallery) {
      alreadyInGallery = await hasNativeGalleryMedia(attachmentId);
      if (!alreadyInGallery) {
        try {
          const b64 = bytesToB64(new Uint8Array(buf));
          window.WhisperNative.saveMediaToGallery(
            attachmentId,
            b64,
            fileName || 'whisper-media',
            mimeType || blob.type || 'application/octet-stream',
          );
          savedGalleryIds.add(attachmentId);
          savedToGallery = true;
        } catch {
          // Ignore native gallery save failure; IndexedDB copy still works
        }
      }
    }

    if (!skipServerAck && supabase && config.supabaseUrl) {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.access_token) {
          await fetch(`${config.supabaseUrl}/functions/v1/attachments`, {
            method: 'PATCH',
            headers: {
              apikey: config.supabaseAnonKey,
              Authorization: `Bearer ${session.access_token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              attachmentId,
              deviceId: getDeviceId(),
              sha256: actualSha,
              localPointer: window.WhisperNative?.saveMediaToGallery ? 'android-gallery' : 'idb',
            }),
          });
        }
      } catch {
        // Non-fatal ack failure
      }
    }

    return { savedToGallery, alreadyInGallery };
  })();

  inflightMediaSaves.set(attachmentId, task);
  try {
    return await task;
  } finally {
    inflightMediaSaves.delete(attachmentId);
  }
}

export async function resolveLocalMediaBlob(attachmentId, expectedSha256 = '') {
  if (!attachmentId) return null;

  // 1. Check native Android gallery pointer stream first
  if (typeof window !== 'undefined' && window.WhisperNative?.saveMediaToGallery) {
    try {
      const resp = await fetch(`/__local_media__/${encodeURIComponent(attachmentId)}`);
      if (resp.ok) {
        const blob = await resp.blob();
        if (blob.size > 0) {
          if (expectedSha256) {
            const h = await sha256Hex(await blob.arrayBuffer());
            if (h !== expectedSha256.toLowerCase()) return null;
          }
          return blob;
        }
      }
    } catch {
      // Fall through to IndexedDB
    }
  }

  // 2. Check IndexedDB media_blobs
  const rec = await loadMediaBlobIdb(attachmentId);
  if (rec?.blob) {
    if (expectedSha256) {
      const h = await sha256Hex(await rec.blob.arrayBuffer());
      if (h !== expectedSha256.toLowerCase()) return null;
    }
    return rec.blob;
  }
  return null;
}

async function handleIncomingMediaPullRequest(payload, channel) {
  const { requestId, attachmentId, conversationId, expectedSha256, requesterDeviceId } = payload || {};
  const myDeviceId = getDeviceId();
  if (!requestId || !attachmentId || requesterDeviceId === myDeviceId) return;

  const localBlob = await resolveLocalMediaBlob(attachmentId, expectedSha256);
  if (!localBlob) return;

  const buf = await localBlob.arrayBuffer();
  const actualSha = await sha256Hex(buf);
  if (expectedSha256 && actualSha !== expectedSha256.toLowerCase()) return;

  const bytes = new Uint8Array(buf);
  if (bytes.byteLength <= BROADCAST_DIRECT_MAX_BYTES) {
    const totalChunks = Math.max(1, Math.ceil(bytes.byteLength / CHUNK_RAW_BYTES));
    for (let idx = 0; idx < totalChunks; idx += 1) {
      const slice = bytes.subarray(idx * CHUNK_RAW_BYTES, (idx + 1) * CHUNK_RAW_BYTES);
      await channel.send({
        type: 'broadcast',
        event: 'media-pull-chunk',
        payload: {
          requestId,
          attachmentId,
          idx,
          totalChunks,
          mimeType: localBlob.type || 'application/octet-stream',
          sha256: actualSha,
          dataB64: bytesToB64(slice),
        },
      }).catch(() => {});
    }
    return;
  }

  // Large file (> 360 KB): re-encrypt and reseed ephemerally to attachments Edge Function
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return;
    const enc = await encryptAttachmentBytes(buf);
    const form = new FormData();
    form.set('action', 'reseed');
    form.set('attachmentId', attachmentId);
    form.set('conversationId', conversationId || '');
    form.set('sha256', enc.sha256);
    form.set('file', new Blob([enc.cipherBytes], { type: 'application/octet-stream' }), 'reseed.bin');
    const resp = await fetch(`${config.supabaseUrl}/functions/v1/attachments`, {
      method: 'POST',
      headers: {
        apikey: config.supabaseAnonKey,
        Authorization: `Bearer ${session.access_token}`,
      },
      body: form,
    });
    if (resp.ok) {
      await channel.send({
        type: 'broadcast',
        event: 'media-pull-reseeded',
        payload: {
          requestId,
          attachmentId,
          keyB64: enc.keyB64,
          ivB64: enc.ivB64,
          sha256: enc.sha256,
          mimeType: localBlob.type || 'application/octet-stream',
        },
      }).catch(() => {});
    }
  } catch {
    // Ignore reseed error
  }
}

function attachChannelHandlers(channel) {
  return channel
    .on('broadcast', { event: 'media-pull-req' }, ({ payload }) => {
      void handleIncomingMediaPullRequest(payload, channel);
    })
    .on('broadcast', { event: 'media-pull-chunk' }, ({ payload }) => {
      const pending = pendingPulls.get(payload?.requestId);
      if (!pending) return;
      pending.onChunk?.(payload);
    })
    .on('broadcast', { event: 'media-pull-reseeded' }, ({ payload }) => {
      const pending = pendingPulls.get(payload?.requestId);
      if (!pending) return;
      pending.onReseeded?.(payload);
    });
}

export function initMediaSync(userId, conversationIds = []) {
  if (!supabase || !userId) return;
  if (mediaUserId !== userId) {
    if (mediaChannel) supabase.removeChannel(mediaChannel);
    mediaUserId = userId;
    mediaChannel = attachChannelHandlers(supabase.channel(`whisper-account-media-${userId}`)).subscribe();
  }
  for (const convId of conversationIds) {
    if (!convId || activeRelayConvs.has(convId)) continue;
    activeRelayConvs.add(convId);
    const ch = attachChannelHandlers(supabase.channel(`whisper-conv-media-${convId}`)).subscribe();
    convRelayChannels.set(convId, ch);
  }
}

export function stopMediaSync() {
  if (mediaChannel && supabase) supabase.removeChannel(mediaChannel);
  mediaChannel = null;
  mediaUserId = '';
  for (const ch of convRelayChannels.values()) {
    supabase?.removeChannel(ch);
  }
  convRelayChannels.clear();
  activeRelayConvs.clear();
}

export async function requestPeerMediaSync({
  attachmentId,
  conversationId,
  expectedSha256,
  fileName = 'file',
  mimeType = 'application/octet-stream',
  timeoutMs = 12000,
}) {
  if (!supabase || !attachmentId) return null;
  const convCh = convRelayChannels.get(conversationId) || mediaChannel;
  if (!convCh) return null;

  const requestId = `pull-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const chunks = new Map();
  let expectedTotal = 0;
  let chunkMime = mimeType;

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingPulls.delete(requestId);
      resolve(null);
    }, timeoutMs);

    const finishWithBytes = async (bytes, resolvedMime) => {
      clearTimeout(timer);
      pendingPulls.delete(requestId);
      if (!bytes?.byteLength) {
        resolve(null);
        return;
      }
      if (expectedSha256) {
        const actualSha = await sha256Hex(bytes);
        if (actualSha !== expectedSha256.toLowerCase()) {
          resolve(null);
          return;
        }
      }
      const blob = new Blob([bytes], { type: resolvedMime || mimeType });
      await saveLocalMediaAndAck({
        attachmentId,
        conversationId,
        blob,
        fileName,
        mimeType: resolvedMime || mimeType,
        sha256: expectedSha256,
      });
      resolve(blob);
    };

    pendingPulls.set(requestId, {
      onChunk: async (p) => {
        if (!p?.dataB64) return;
        expectedTotal = Number(p.totalChunks || 1);
        if (p.mimeType) chunkMime = p.mimeType;
        chunks.set(Number(p.idx || 0), b64ToBytes(p.dataB64));
        if (chunks.size >= expectedTotal) {
          let totalLen = 0;
          const ordered = [];
          for (let i = 0; i < expectedTotal; i += 1) {
            const part = chunks.get(i);
            if (!part) return;
            ordered.push(part);
            totalLen += part.byteLength;
          }
          const combined = new Uint8Array(totalLen);
          let off = 0;
          for (const part of ordered) {
            combined.set(part, off);
            off += part.byteLength;
          }
          await finishWithBytes(combined, chunkMime);
        }
      },
      onReseeded: async (p) => {
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (!session?.access_token) return;
          const resp = await fetch(
            `${config.supabaseUrl}/functions/v1/attachments?id=${encodeURIComponent(attachmentId)}`,
            {
              headers: {
                apikey: config.supabaseAnonKey,
                Authorization: `Bearer ${session.access_token}`,
              },
            },
          );
          if (!resp.ok) return;
          const cipherBuf = await resp.arrayBuffer();
          const { decryptAttachmentBytes } = await import('./media-crypto.js?v=77');
          const plainBytes = await decryptAttachmentBytes(cipherBuf, p.keyB64, p.ivB64, expectedSha256 || p.sha256);
          await finishWithBytes(plainBytes, p.mimeType || mimeType);
        } catch {
          clearTimeout(timer);
          pendingPulls.delete(requestId);
          resolve(null);
        }
      },
    });

    const reqPayload = {
      type: 'broadcast',
      event: 'media-pull-req',
      payload: {
        requestId,
        attachmentId,
        conversationId,
        expectedSha256: expectedSha256 || '',
        requesterDeviceId: getDeviceId(),
      },
    };
    void convCh.send(reqPayload).catch(() => {});
    if (mediaChannel && mediaChannel !== convCh) {
      void mediaChannel.send(reqPayload).catch(() => {});
    }
  });
}
