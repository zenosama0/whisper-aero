-- Phase 1A: Strict RLS hardening, get_inbox_overview RPC, ephemeral media ledger, and E2EE keyring vault.

-- 1. Ensure RLS is enabled on all public tables
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', r.tablename);
  END LOOP;
END $$;

-- Fix conversations update policy to authenticated role only using private.is_conversation_member
DROP POLICY IF EXISTS "conversations_update_member" ON public.conversations;
CREATE POLICY "conversations_update_member"
  ON public.conversations
  FOR UPDATE
  TO authenticated
  USING (private.is_conversation_member(id))
  WITH CHECK (private.is_conversation_member(id));

-- Allow conversation members to update call_invites status (accepted, declined, missed, ended)
DROP POLICY IF EXISTS "Members update call invites" ON public.call_invites;
CREATE POLICY "Members update call invites"
  ON public.call_invites
  FOR UPDATE
  TO authenticated
  USING (private.is_conversation_member(conversation_id))
  WITH CHECK (private.is_conversation_member(conversation_id));

-- Ensure storage buckets are non-public
UPDATE storage.buckets
SET public = false
WHERE id IN ('message-files', 'profile-avatars');

-- 2. Fast single-round-trip inbox overview RPC (replaces global .limit(300) messages query)
CREATE OR REPLACE FUNCTION public.get_inbox_overview()
RETURNS TABLE (
  conversation_id uuid,
  latest_id uuid,
  latest_sender_id uuid,
  latest_body text,
  latest_attachment_id uuid,
  latest_deleted_at timestamptz,
  latest_created_at timestamptz,
  unread_count int
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  RETURN QUERY
  SELECT
    cm.conversation_id,
    latest.id AS latest_id,
    latest.sender_id AS latest_sender_id,
    latest.body AS latest_body,
    latest.attachment_id AS latest_attachment_id,
    latest.deleted_at AS latest_deleted_at,
    latest.created_at AS latest_created_at,
    COALESCE(unread.cnt, 0)::int AS unread_count
  FROM public.conversation_members cm
  LEFT JOIN LATERAL (
    SELECT m.id, m.sender_id, m.body, m.attachment_id, m.deleted_at, m.created_at
    FROM public.messages m
    WHERE m.conversation_id = cm.conversation_id
    ORDER BY m.created_at DESC
    LIMIT 1
  ) latest ON true
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS cnt
    FROM public.messages u
    WHERE u.conversation_id = cm.conversation_id
      AND u.sender_id <> v_uid
      AND u.deleted_at IS NULL
      AND (cm.last_read_at IS NULL OR u.created_at > cm.last_read_at)
  ) unread ON true
  WHERE cm.user_id = v_uid;
END;
$$;

REVOKE ALL ON FUNCTION public.get_inbox_overview() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_inbox_overview() TO authenticated;

-- 3. Ephemeral device-first media columns and device receipt ledger
ALTER TABLE public.attachments
  ADD COLUMN IF NOT EXISTS sha256_hex text,
  ADD COLUMN IF NOT EXISTS enc_algo text,
  ADD COLUMN IF NOT EXISTS purged_at timestamptz;

CREATE TABLE IF NOT EXISTS public.attachment_device_receipts (
  attachment_id uuid NOT NULL REFERENCES public.attachments(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_id text NOT NULL CHECK (char_length(device_id) BETWEEN 6 AND 128),
  sha256_hex text,
  local_pointer text,
  has_local_copy boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (attachment_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_attachment_device_receipts_conv_att
  ON public.attachment_device_receipts (conversation_id, attachment_id);

CREATE INDEX IF NOT EXISTS idx_attachment_device_receipts_user_dev
  ON public.attachment_device_receipts (user_id, device_id);

ALTER TABLE public.attachment_device_receipts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members view attachment device receipts" ON public.attachment_device_receipts;
CREATE POLICY "Members view attachment device receipts"
  ON public.attachment_device_receipts
  FOR SELECT
  TO authenticated
  USING (private.is_conversation_member(conversation_id));

DROP POLICY IF EXISTS "Members insert own attachment device receipts" ON public.attachment_device_receipts;
CREATE POLICY "Members insert own attachment device receipts"
  ON public.attachment_device_receipts
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid() AND private.is_conversation_member(conversation_id));

DROP POLICY IF EXISTS "Members update own attachment device receipts" ON public.attachment_device_receipts;
CREATE POLICY "Members update own attachment device receipts"
  ON public.attachment_device_receipts
  FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid() AND private.is_conversation_member(conversation_id))
  WITH CHECK (user_id = auth.uid() AND private.is_conversation_member(conversation_id));

DROP POLICY IF EXISTS "Users delete own attachment device receipts" ON public.attachment_device_receipts;
CREATE POLICY "Users delete own attachment device receipts"
  ON public.attachment_device_receipts
  FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

-- 4. Encrypted self-keyring vault for non-destructive E2EE key rotation/reset
ALTER TABLE public.user_e2ee_keys
  ADD COLUMN IF NOT EXISTS public_jwks jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS public.user_e2ee_keyrings (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  wrapped_keyring text NOT NULL,
  wrap_kid text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_e2ee_keyrings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own E2EE keyring" ON public.user_e2ee_keyrings;
CREATE POLICY "Users manage own E2EE keyring"
  ON public.user_e2ee_keyrings
  FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
