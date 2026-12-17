-- Server-side per-user theme sync + deterministic UTC-anchored streak RPC + legacy restore sync RPC.

-- 1. Server-side per-user theme sync table
CREATE TABLE IF NOT EXISTS public.user_chat_themes (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  scope_key text NOT NULL CHECK (char_length(scope_key) BETWEEN 1 AND 80),
  theme_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, scope_key)
);

ALTER TABLE public.user_chat_themes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own chat themes" ON public.user_chat_themes;
CREATE POLICY "Users manage own chat themes"
  ON public.user_chat_themes
  FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 2. Deterministic UTC-anchored get_conversation_streak_days
CREATE OR REPLACE FUNCTION public.get_conversation_streak_days(conv_ids uuid[], tz_offset_minutes integer DEFAULT 0)
RETURNS TABLE(conversation_id uuid, day_key text, mask smallint)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH allowed AS (
    SELECT cm.conversation_id
    FROM public.conversation_members cm
    WHERE cm.user_id = auth.uid()
      AND cm.conversation_id = ANY(COALESCE(conv_ids, '{}'))
  ),
  clamped AS (
    SELECT greatest(-840, least(840, COALESCE(tz_offset_minutes, 0))) AS mins
  ),
  msg_days AS (
    SELECT
      m.conversation_id,
      to_char(((m.created_at AT TIME ZONE 'UTC') + make_interval(mins => c.mins))::date, 'YYYY-MM-DD') AS day_key,
      bit_or(CASE WHEN m.sender_id = auth.uid() THEN 1 ELSE 2 END)::smallint AS mask
    FROM public.messages m
    JOIN allowed a ON a.conversation_id = m.conversation_id
    CROSS JOIN clamped c
    WHERE m.deleted_at IS NULL
      AND m.created_at >= now() - interval '366 days'
    GROUP BY m.conversation_id, ((m.created_at AT TIME ZONE 'UTC') + make_interval(mins => c.mins))::date
  ),
  restore_days AS (
    SELECT
      csr.conversation_id,
      gd AS day_key,
      4::smallint AS mask
    FROM public.conversation_streak_restores csr
    JOIN allowed a ON a.conversation_id = csr.conversation_id
    CROSS JOIN LATERAL unnest(csr.gap_days) AS gd
    WHERE csr.created_at >= now() - interval '366 days'
  ),
  combined AS (
    SELECT conversation_id, day_key, mask FROM msg_days
    UNION ALL
    SELECT conversation_id, day_key, mask FROM restore_days
  )
  SELECT
    conversation_id,
    day_key,
    bit_or(mask)::smallint AS mask
  FROM combined
  GROUP BY conversation_id, day_key;
$function$;

-- 3. Idempotent sync for legacy client-side streak restores -> server truth
CREATE OR REPLACE FUNCTION public.sync_legacy_streak_restores(
  conv_id uuid,
  gap_days_in text[],
  month_key_in text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_missing text[];
  v_used integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.conversation_members cm
    WHERE cm.conversation_id = conv_id
      AND cm.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Not a member of this conversation';
  END IF;

  IF month_key_in IS NULL OR month_key_in !~ '^\d{4}-\d{2}$' THEN
    RAISE EXCEPTION 'Invalid month key';
  END IF;

  PERFORM 1 FROM public.conversations WHERE id = conv_id FOR UPDATE;

  SELECT ARRAY(
    SELECT DISTINCT d
    FROM unnest(COALESCE(gap_days_in, '{}')) AS d
    WHERE d ~ '^\d{4}-\d{2}-\d{2}$'
      AND NOT EXISTS (
        SELECT 1
        FROM public.conversation_streak_restores csr
        WHERE csr.conversation_id = conv_id
          AND d = ANY(csr.gap_days)
      )
    ORDER BY d
    LIMIT 3
  ) INTO v_missing;

  IF COALESCE(array_length(v_missing, 1), 0) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'synced', 0);
  END IF;

  SELECT count(*)::integer INTO v_used
  FROM public.conversation_streak_restores
  WHERE conversation_id = conv_id
    AND month_key = month_key_in;

  IF v_used >= 3 THEN
    RETURN jsonb_build_object('ok', false, 'synced', 0, 'reason', 'monthly_limit');
  END IF;

  INSERT INTO public.conversation_streak_restores (conversation_id, restored_by, month_key, gap_days)
  VALUES (conv_id, auth.uid(), month_key_in, v_missing);

  RETURN jsonb_build_object('ok', true, 'synced', array_length(v_missing, 1));
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_legacy_streak_restores(uuid, text[], text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_legacy_streak_restores(uuid, text[], text) TO authenticated;
