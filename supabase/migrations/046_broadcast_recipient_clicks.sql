-- ============================================================
-- 046_broadcast_recipient_clicks.sql
--
-- Tracks individual URL button clicks per broadcast recipient
-- via our public /r/wa/[phone]?r=<recipient_id> redirect route.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE broadcast_recipients
  ADD COLUMN IF NOT EXISTS clicked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS click_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_clicked_at
  ON broadcast_recipients (clicked_at)
  WHERE clicked_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.record_broadcast_recipient_click(p_recipient_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE broadcast_recipients
  SET
    clicked_at = COALESCE(clicked_at, NOW()),
    click_count = COALESCE(click_count, 0) + 1
  WHERE id = p_recipient_id;
END;
$$;

ALTER FUNCTION public.record_broadcast_recipient_click(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_broadcast_recipient_click(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_broadcast_recipient_click(UUID) TO service_role;
