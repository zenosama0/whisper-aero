const createClient = window.supabase?.createClient;

export const config = window.WHISPER_CONFIG || {};
const isBubble = typeof window !== 'undefined' && (
  Boolean(window.WhisperNative?.isBubble?.())
  || new URLSearchParams(window.location.search).get('bubble') === '1'
);

// Sync fresher native tokens into localStorage before createClient boots auto-refresh.
if (typeof window !== 'undefined' && config.supabaseUrl && typeof window.WhisperNative?.getStoredSession === 'function') {
  try {
    const rawNative = window.WhisperNative.getStoredSession();
    const stored = rawNative ? JSON.parse(rawNative) : null;
    if (stored?.accessToken && stored?.refreshToken && stored?.userId) {
      const ref = new URL(config.supabaseUrl).hostname.split('.')[0];
      const storageKey = ref ? `sb-${ref}-auth-token` : '';
      if (storageKey) {
        const rawLocal = localStorage.getItem(storageKey);
        const parsed = rawLocal ? JSON.parse(rawLocal) : null;
        const sess = parsed?.currentSession || parsed?.session || parsed;
        if (sess?.user?.id === stored.userId && Number(stored.expiresAt || 0) > Number(sess.expires_at || 0)) {
          sess.access_token = stored.accessToken;
          sess.refresh_token = stored.refreshToken;
          sess.expires_at = Number(stored.expiresAt);
          localStorage.setItem(storageKey, JSON.stringify(parsed));
        }
      }
    }
  } catch {}
}

export const configured = Boolean(createClient && config.supabaseUrl && config.supabaseAnonKey);
export const supabase = configured
  ? createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: !isBubble,
        detectSessionInUrl: true,
      },
    })
  : null;
