import { idbDelete, idbGetAll, idbSet } from './idb.js?v=61';

let flushInFlight = null;

export function isRetryableNetworkError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('timed out') ||
    msg.includes('timeout')
  );
}

export async function enqueueOutboxItem(item) {
  if (!item?.conversationId) return null;
  const clientId = item.clientId || `outbox-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const record = {
    clientId,
    kind: item.kind || 'message',
    conversationId: item.conversationId,
    userId: item.userId || '',
    peerId: item.peerId || '',
    memberIds: Array.isArray(item.memberIds) ? item.memberIds : [],
    text: item.text || '',
    replyToId: item.replyToId || null,
    fileBlob: item.fileBlob || null,
    fileName: item.fileName || '',
    fileType: item.fileType || '',
    isViewOnce: Boolean(item.isViewOnce),
    emoji: item.emoji || '',
    messageId: item.messageId || '',
    createdAt: item.createdAt || new Date().toISOString(),
    attempts: Number(item.attempts || 0),
  };
  await idbSet('outbox', record);
  return record;
}

export async function listOutboxItems(userId) {
  const all = await idbGetAll('outbox');
  return all
    .filter((item) => !userId || !item.userId || item.userId === userId)
    .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
}

export async function removeOutboxItem(clientId) {
  if (!clientId) return false;
  return idbDelete('outbox', clientId);
}

export async function flushOutbox(userId, senderFn) {
  if (typeof senderFn !== 'function') return { sent: 0, remaining: 0 };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const items = await listOutboxItems(userId);
    return { sent: 0, remaining: items.length };
  }
  if (flushInFlight) return flushInFlight;

  flushInFlight = (async () => {
    let sent = 0;
    try {
      const items = await listOutboxItems(userId);
      for (const item of items) {
        try {
          await senderFn(item);
          await removeOutboxItem(item.clientId);
          sent += 1;
        } catch (err) {
          if (isRetryableNetworkError(err)) {
            await idbSet('outbox', { ...item, attempts: (item.attempts || 0) + 1 });
            break;
          }
          // Non-network permanent failure (e.g., 403/400): drop after marking failed
          await removeOutboxItem(item.clientId);
        }
      }
      const remaining = (await listOutboxItems(userId)).length;
      return { sent, remaining };
    } finally {
      flushInFlight = null;
    }
  })();

  return flushInFlight;
}
