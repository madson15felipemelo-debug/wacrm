-- ============================================================
-- 049_broadcast_webhooks.sql
--
-- Adds selective per-broadcast webhook sharing so multi-client
-- operations can stream analytical broadcast data (sent, delivered,
-- read, clicked, replied, failed) ONLY for chosen campaigns/batches
-- to a specific client webhook (e.g. Acroe / Lumax) without ever
-- leaking other clients' broadcasts.
--
-- 100% additive, nullable / safe-defaulted, idempotent.
-- ============================================================

-- 1. Friendly name + selective scope on webhook_endpoints
ALTER TABLE webhook_endpoints
  ADD COLUMN IF NOT EXISTS name TEXT,
  ADD COLUMN IF NOT EXISTS broadcast_scope TEXT NOT NULL DEFAULT 'selected';

-- Constrain broadcast_scope cleanly (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'webhook_endpoints_broadcast_scope_check'
  ) THEN
    ALTER TABLE webhook_endpoints
      ADD CONSTRAINT webhook_endpoints_broadcast_scope_check
      CHECK (broadcast_scope IN ('selected', 'all'));
  END IF;
END $$;

-- 2. Optional target webhook on broadcasts (NULL = do NOT share with any webhook)
ALTER TABLE broadcasts
  ADD COLUMN IF NOT EXISTS webhook_endpoint_id UUID
    REFERENCES webhook_endpoints(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_broadcasts_webhook_endpoint_id
  ON broadcasts (webhook_endpoint_id)
  WHERE webhook_endpoint_id IS NOT NULL;
