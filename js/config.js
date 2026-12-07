const createClient = window.supabase?.createClient;

export const config = window.WHISPER_CONFIG || {};
export const configured = Boolean(createClient && config.supabaseUrl && config.supabaseAnonKey);
export const supabase = configured
  ? createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
