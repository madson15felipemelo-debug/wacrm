-- ============================================================
-- 048: Multi-Number / Multi-BM WhatsApp Channels per Account
--
-- Enables an account to connect multiple WhatsApp Business
-- numbers (from the same BM or different BMs / WABAs) inside
-- the same CRM, while remaining 100% backward-compatible with
-- the existing primary number.
--
-- Idempotent — safe to run multiple times in Supabase SQL Editor.
-- ============================================================

-- 1. whatsapp_config: allow multiple rows per account (phone_number_id stays globally UNIQUE)
ALTER TABLE whatsapp_config
  DROP CONSTRAINT IF EXISTS whatsapp_config_account_id_key;

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS label TEXT,
  ADD COLUMN IF NOT EXISTS bm_name TEXT,
  ADD COLUMN IF NOT EXISTS display_phone TEXT,
  ADD COLUMN IF NOT EXISTS is_primary BOOLEAN NOT NULL DEFAULT false;

-- Mark the existing (oldest) config of each account as primary if none is marked yet
UPDATE whatsapp_config wc
SET is_primary = true
WHERE NOT EXISTS (
  SELECT 1
  FROM whatsapp_config existing
  WHERE existing.account_id = wc.account_id
    AND existing.is_primary = true
)
AND wc.id = (
  SELECT oldest.id
  FROM whatsapp_config oldest
  WHERE oldest.account_id = wc.account_id
  ORDER BY oldest.created_at ASC, oldest.id ASC
  LIMIT 1
);

-- Populate friendly default label on existing rows if empty
UPDATE whatsapp_config
SET label = COALESCE(NULLIF(TRIM(label), ''), 'Linha Principal')
WHERE label IS NULL OR TRIM(label) = '';

-- Enforce at most ONE primary channel per account
CREATE UNIQUE INDEX IF NOT EXISTS idx_whatsapp_config_one_primary_per_account
  ON whatsapp_config (account_id)
  WHERE is_primary = true;

CREATE INDEX IF NOT EXISTS idx_whatsapp_config_account_primary
  ON whatsapp_config (account_id, is_primary DESC, created_at ASC);

-- 2. message_templates: scope templates to their owning WhatsApp channel / WABA
ALTER TABLE message_templates
  ADD COLUMN IF NOT EXISTS whatsapp_config_id UUID
    REFERENCES whatsapp_config(id) ON DELETE SET NULL;

-- Backfill existing templates to their account's primary WhatsApp channel
UPDATE message_templates mt
SET whatsapp_config_id = primary_cfg.id
FROM whatsapp_config primary_cfg
WHERE mt.whatsapp_config_id IS NULL
  AND primary_cfg.account_id = mt.account_id
  AND primary_cfg.is_primary = true;

-- Replace legacy per-user unique index with per-(account, channel, name, language)
-- so two different BMs/WABAs in the same CRM can share the same template name cleanly.
DROP INDEX IF EXISTS message_templates_user_name_language_key;

CREATE UNIQUE INDEX IF NOT EXISTS message_templates_account_config_name_lang_key
  ON message_templates (account_id, whatsapp_config_id, name, language);

CREATE INDEX IF NOT EXISTS idx_message_templates_config
  ON message_templates (account_id, whatsapp_config_id);

-- 3. conversations: bind each conversation thread to the channel that received/started it
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS whatsapp_config_id UUID
    REFERENCES whatsapp_config(id) ON DELETE SET NULL;

-- Backfill existing conversations to their account's primary channel
UPDATE conversations c
SET whatsapp_config_id = primary_cfg.id
FROM whatsapp_config primary_cfg
WHERE c.whatsapp_config_id IS NULL
  AND primary_cfg.account_id = c.account_id
  AND primary_cfg.is_primary = true;

CREATE INDEX IF NOT EXISTS idx_conversations_account_config_updated
  ON conversations (account_id, whatsapp_config_id, updated_at DESC);

-- 4. broadcasts: track which WhatsApp channel/BM sent each campaign batch
ALTER TABLE broadcasts
  ADD COLUMN IF NOT EXISTS whatsapp_config_id UUID
    REFERENCES whatsapp_config(id) ON DELETE SET NULL;

UPDATE broadcasts b
SET whatsapp_config_id = primary_cfg.id
FROM whatsapp_config primary_cfg
WHERE b.whatsapp_config_id IS NULL
  AND primary_cfg.account_id = b.account_id
  AND primary_cfg.is_primary = true;

CREATE INDEX IF NOT EXISTS idx_broadcasts_account_config_created
  ON broadcasts (account_id, whatsapp_config_id, created_at DESC);
