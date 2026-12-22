export function isNativeAndroid() {
  return typeof window !== 'undefined' && Boolean(window.WhisperNative?.isNative?.());
}

function isTauriDesktop() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI__?.core?.invoke);
}

export function isNativeWindows() {
  return typeof window !== 'undefined' && Boolean(
    window.__TAURI__?.core?.invoke || window.chrome?.webview?.postMessage,
  );
}

if (isTauriDesktop()) {
  window.__TAURI__.core.invoke('whisper_get_state')
    .then((state) => {
      if (!state) return;
      window.__WHISPER_WINDOWS_STATE__ = state;
      if (typeof window.WhisperOnNativeState === 'function') {
        window.WhisperOnNativeState(state);
      }
    })
    .catch(() => {});
}

export function isNativeApp() {
  return isNativeAndroid() || isNativeWindows();
}

export function startNativeGoogleSignIn(webClientId) {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.signInWithGoogle === 'function') {
      window.WhisperNative.signInWithGoogle(String(webClientId || ''));
      return true;
    }
  } catch {
    // Fall back to standard OAuth
  }
  return false;
}

const INITIAL_BUBBLE_CHAT_ID = typeof window !== 'undefined'
  ? (new URLSearchParams(window.location.search).get('chat') || '')
  : '';

export function isBubbleWindow() {
  return typeof window !== 'undefined' && (
    Boolean(window.WhisperNative?.isBubble?.())
    || new URLSearchParams(window.location.search).get('bubble') === '1'
  );
}

export function getBubbleChatId() {
  try {
    const fromNative = window.WhisperNative?.getBubbleChatId?.();
    if (fromNative) return String(fromNative);
  } catch {
    // Ignore
  }
  return INITIAL_BUBBLE_CHAT_ID;
}

export function getNativeStoredSession() {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.getStoredSession === 'function') {
      const raw = window.WhisperNative.getStoredSession();
      return raw ? JSON.parse(raw) : null;
    }
    if (isNativeWindows()) {
      return window.__WHISPER_WINDOWS_STATE__?.storedSession || null;
    }
  } catch {
    // Ignore
  }
  return null;
}

export function getNativeCapabilities() {
  if (isNativeAndroid()) {
    try {
      const raw = window.WhisperNative.getCapabilities?.();
      return raw ? JSON.parse(raw) : { platform: 'android', notificationsGranted: true, backgroundSyncEnabled: false, batteryOptimized: false, bubblesEnabled: true };
    } catch {
      return { platform: 'android', notificationsGranted: true, backgroundSyncEnabled: false, batteryOptimized: false, bubblesEnabled: true };
    }
  }
  if (isNativeWindows()) {
    return window.__WHISPER_WINDOWS_STATE__ || {
      platform: 'windows',
      notificationsGranted: true,
      launchOnStartup: false,
      minimizeToTray: true,
    };
  }
  return null;
}

export function sendNativeNotification({
  conversationId = '',
  title = 'Whisper',
  body = '',
  icon = '',
  tag = 'whisper',
  messageId = '',
} = {}) {
  try {
    if (isNativeAndroid()) {
      const cleanId = String(messageId || '');
      if (typeof window.WhisperNative.showNotificationWithId === 'function') {
        window.WhisperNative.showNotificationWithId(
          String(conversationId || ''),
          String(title || 'Whisper'),
          String(body || ''),
          String(icon || ''),
          String(tag || 'whisper'),
          cleanId,
        );
        return true;
      }
      if (cleanId) {
        return true;
      }
      window.WhisperNative.showNotification(
        String(conversationId || ''),
        String(title || 'Whisper'),
        String(body || ''),
        String(icon || ''),
        String(tag || 'whisper'),
      );
      return true;
    }
    if (isTauriDesktop()) {
      void window.__TAURI__.core.invoke('whisper_notify', {
        title: String(title || 'Whisper'),
        body: String(body || ''),
      }).catch(() => {});
      return true;
    }
    if (isNativeWindows()) {
      window.chrome.webview.postMessage({
        type: 'notify',
        conversationId: String(conversationId || ''),
        title: String(title || 'Whisper'),
        body: String(body || ''),
        icon: String(icon || ''),
        tag: String(tag || 'whisper'),
        messageId: String(messageId || ''),
      });
      return true;
    }
  } catch {
    // Allow fallback to web notifications if host call throws
  }
  return false;
}

export function clearNativeNotification(conversationId = '') {
  try {
    if (isNativeAndroid()) {
      window.WhisperNative.clearNotification?.(String(conversationId || ''));
    } else if (isNativeWindows()) {
      window.chrome.webview.postMessage({
        type: 'clearNotification',
        conversationId: String(conversationId || ''),
      });
    }
  } catch {
    // Ignore
  }
}

export function syncNativeTheme(theme = 'aero') {
  try {
    if (isNativeAndroid()) {
      window.WhisperNative.setTheme?.(String(theme || 'aero'));
    } else if (isTauriDesktop()) {
      void window.__TAURI__.core.invoke('whisper_set_theme', {
        dark: String(theme || 'aero') === 'dark',
      }).catch(() => {});
    } else if (isNativeWindows()) {
      window.chrome.webview.postMessage({
        type: 'theme',
        theme: String(theme || 'aero'),
      });
    }
  } catch {
    // Ignore
  }
}

export function requestNativeNotifications() {
  try {
    if (isNativeAndroid()) {
      window.WhisperNative.requestNotificationPermission?.();
      return true;
    }
    if (isTauriDesktop()) {
      void window.__TAURI__.core.invoke('whisper_test_notification').catch(() => {});
      return true;
    }
    if (isNativeWindows()) {
      window.chrome.webview.postMessage({ type: 'testNotification' });
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function openNativeNotificationSettings() {
  try {
    if (isNativeAndroid()) {
      window.WhisperNative.openNotificationSettings?.();
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function openNativeBubbleSettings() {
  try {
    if (isNativeAndroid()) {
      window.WhisperNative.openBubbleSettings?.();
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function openNativeChatBubble(chat) {
  if (!chat?.id) return false;
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.openChatBubble === 'function') {
      return Boolean(
        window.WhisperNative.openChatBubble(
          String(chat.id),
          String(chat.name || 'Whisper'),
          String(chat.avatar || ''),
        ),
      );
    }
  } catch {
    // Ignore
  }
  return false;
}

export function pushNativeChatShortcuts(chats) {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.pushChatShortcuts === 'function') {
      const ranked = [...(chats || [])]
        .filter((c) => c?.id && !c.isImported)
        .map((c, idx) => {
          const msgCount = Number(c.totalMessages) || 0;
          const favBonus = c.favorite ? 25 : 0;
          const recencyBonus = Math.max(0, 20 - idx * 2);
          return { c, score: msgCount * 10 + favBonus + recencyBonus };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .map(({ c }) => ({
          id: c.id,
          name: c.name || 'Whisper',
          avatar: c.avatar || '',
        }));
      window.WhisperNative.pushChatShortcuts(JSON.stringify(ranked));
    }
  } catch {
    // Ignore
  }
}

export function triggerNativeStreakReminderTest() {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.testStreakReminder === 'function') {
      window.WhisperNative.testStreakReminder();
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function setNativeBackgroundSync(enabled) {
  try {
    if (isNativeAndroid()) {
      window.WhisperNative.setBackgroundSyncEnabled?.(Boolean(enabled));
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function requestIgnoreBatteryOptimizations() {
  try {
    if (isNativeAndroid()) {
      window.WhisperNative.requestIgnoreBatteryOptimizations?.();
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function sendNativeTestNotification() {
  try {
    if (isNativeAndroid()) {
      window.WhisperNative.sendTestNotification?.();
      return true;
    }
    if (isTauriDesktop()) {
      void window.__TAURI__.core.invoke('whisper_test_notification').catch(() => {});
      return true;
    }
    if (isNativeWindows()) {
      window.chrome.webview.postMessage({ type: 'testNotification' });
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function setWindowsStartup(enabled) {
  try {
    if (isTauriDesktop()) {
      void window.__TAURI__.core.invoke('whisper_set_startup', { enabled: Boolean(enabled) })
        .then((actual) => {
          if (window.__WHISPER_WINDOWS_STATE__) {
            window.__WHISPER_WINDOWS_STATE__.launchOnStartup = Boolean(actual);
          }
        })
        .catch(() => {});
      return true;
    }
    if (isNativeWindows()) {
      window.chrome.webview.postMessage({ type: 'setStartup', enabled: Boolean(enabled) });
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function setWindowsMinimizeToTray(enabled) {
  try {
    if (isTauriDesktop()) {
      void window.__TAURI__.core.invoke('whisper_set_minimize_to_tray', { enabled: Boolean(enabled) })
        .then((actual) => {
          if (window.__WHISPER_WINDOWS_STATE__) {
            window.__WHISPER_WINDOWS_STATE__.minimizeToTray = Boolean(actual);
          }
        })
        .catch(() => {});
      return true;
    }
    if (isNativeWindows()) {
      window.chrome.webview.postMessage({ type: 'setMinimizeToTray', enabled: Boolean(enabled) });
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function syncNativeSession(payload) {
  if (!payload?.accessToken || !payload?.userId) return;
  try {
    if (isNativeAndroid()) {
      window.WhisperNative.syncSession?.(JSON.stringify(payload));
    } else if (isNativeWindows()) {
      window.chrome.webview.postMessage({ type: 'syncSession', payload });
    }
  } catch {
    // Ignore
  }
}

export function clearNativeSession() {
  try {
    if (isNativeAndroid()) {
      window.WhisperNative.clearSession?.();
    } else if (isNativeWindows()) {
      window.chrome.webview.postMessage({ type: 'clearSession' });
    }
  } catch {
    // Ignore
  }
}

export function setNativeActiveChat(chatId) {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.setActiveChatId === 'function') {
      window.WhisperNative.setActiveChatId(String(chatId || ''));
    }
  } catch {
    // Ignore
  }
}

export function consumeNativePendingCameraPhoto() {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.consumePendingCameraPhoto === 'function') {
      window.WhisperNative.consumePendingCameraPhoto();
    }
  } catch {
    // Ignore
  }
}

export function getNativeAppVersion() {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.getAppVersion === 'function') {
      return String(window.WhisperNative.getAppVersion() || '').trim();
    }
    if (isNativeWindows()) {
      return String(window.__WHISPER_WINDOWS_STATE__?.appVersion || '').trim();
    }
  } catch {
    // Ignore
  }
  return '';
}

export function startNativeAppUpdate(downloadUrl, version) {
  if (!downloadUrl) return false;
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.installAppUpdate === 'function') {
      window.WhisperNative.installAppUpdate(String(downloadUrl), String(version || 'latest'));
      return true;
    }
    if (isTauriDesktop()) {
      void window.__TAURI__.core.invoke('whisper_install_update', {
        url: String(downloadUrl),
        version: String(version || 'latest'),
      }).catch(() => {});
      return true;
    }
    if (isNativeWindows()) {
      window.chrome.webview.postMessage({
        type: 'installUpdate',
        url: String(downloadUrl),
        version: String(version || 'latest'),
      });
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function nativeCopyText(text) {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.copyToClipboard === 'function') {
      window.WhisperNative.copyToClipboard(String(text || ''));
      return true;
    }
    if (isTauriDesktop()) {
      return false;
    }
    if (isNativeWindows()) {
      window.chrome.webview.postMessage({ type: 'copy', text: String(text || '') });
      return true;
    }
  } catch {
    // Fall back to browser clipboard API
  }
  return false;
}

export function nativeShareText(title, text) {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.shareText === 'function') {
      window.WhisperNative.shareText(String(title || 'Whisper'), String(text || ''));
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function triggerNativeCallAlarm({ conversationId = '', title = 'Whisper contact', icon = '' } = {}) {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.showIncomingCallAlarm === 'function') {
      window.WhisperNative.showIncomingCallAlarm(
        String(conversationId || ''),
        String(title || 'Whisper contact'),
        String(icon || ''),
      );
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function downloadNativeFile(url, fileName, mimeType = '') {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.downloadFile === 'function') {
      window.WhisperNative.downloadFile(
        String(url || ''),
        String(fileName || ''),
        String(mimeType || ''),
      );
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function triggerNativeNotifyNowAlert({
  conversationId = '',
  senderName = 'Whisper',
  pingId = '',
  durationSec = 5,
  icon = '',
} = {}) {
  if (!isNativeAndroid()) {
    return { ok: false, method: 'none', error: 'Not native Android' };
  }
  try {
    if (typeof window.WhisperNative.triggerNotifyNowAlert === 'function') {
      window.WhisperNative.triggerNotifyNowAlert(
        String(conversationId || ''),
        String(senderName || 'Whisper'),
        String(pingId || ''),
        Math.max(5, Math.min(60, Number(durationSec || 5) || 5)),
      );
      return { ok: true, method: 'triggerNotifyNowAlert' };
    }
    if (typeof window.WhisperNative.showIncomingCallAlarm === 'function') {
      window.WhisperNative.showIncomingCallAlarm(
        String(conversationId || ''),
        String(senderName || 'Whisper'),
        String(icon || ''),
      );
      if (typeof window.WhisperNative.playNotificationSound === 'function') {
        window.WhisperNative.playNotificationSound();
      }
      return { ok: true, method: 'showIncomingCallAlarm_fallback' };
    }
    return { ok: false, method: 'missing', error: 'No native alert bridge method found' };
  } catch (err) {
    return { ok: false, method: 'error', error: String(err?.message || err || 'bridge error') };
  }
}

export function showNativeNotifyAckToast(pingId = '', status = 'started', message = '') {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.showNotifyAckToast === 'function') {
      window.WhisperNative.showNotifyAckToast(
        String(pingId || ''),
        String(status || 'started'),
        String(message || ''),
      );
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function getNativeShizukuStatus() {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.getShizukuStatus === 'function') {
      const raw = window.WhisperNative.getShizukuStatus();
      return raw ? JSON.parse(raw) : { installed: false, running: false, granted: false, enabled: false };
    }
  } catch {
    // Ignore
  }
  return { installed: false, running: false, granted: false, enabled: false };
}

export function setNativeShizukuUpdateEnabled(enabled) {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.setShizukuUpdateEnabled === 'function') {
      const raw = window.WhisperNative.setShizukuUpdateEnabled(Boolean(enabled));
      return raw ? JSON.parse(raw) : getNativeShizukuStatus();
    }
  } catch {
    // Ignore
  }
  return getNativeShizukuStatus();
}

export function requestNativeShizukuPermission() {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.requestShizukuPermission === 'function') {
      window.WhisperNative.requestShizukuPermission();
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

export function setNativeCallSpeaker(enabled) {
  try {
    if (isNativeAndroid() && typeof window.WhisperNative.setCallSpeakerEnabled === 'function') {
      window.WhisperNative.setCallSpeakerEnabled(Boolean(enabled));
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}
