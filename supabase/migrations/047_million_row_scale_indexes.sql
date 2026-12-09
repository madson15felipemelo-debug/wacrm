-- ============================================================
-- 047_million_row_scale_indexes.sql
--
-- Composite B-Tree indexes tailored for million-row scale across
-- broadcasts, analytical/executive reports, dashboard queries,
-- and inbound webhook reply attribution.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- Broadcast recipients: date-range scans, per-contact webhook reply
-- lookup (flagBroadcastReplyIfAny), and failed-delivery hygiene report.
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_created_id
  ON broadcast_recipients (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_contact_created
  ON broadcast_recipients (contact_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_status_created
  ON broadcast_recipients (status, created_at DESC);

-- Conversations: date-range scans on dashboard & analytical reports.
CREATE INDEX IF NOT EXISTS idx_conversations_account_updated_id
  ON conversations (account_id, updated_at DESC, id DESC);

-- Messages: per-conversation chronological scans by sender_type
-- (first customer reply, TME, TMR) and inbound date scans.
CREATE INDEX IF NOT EXISTS idx_messages_conv_sender_created
  ON messages (conversation_id, sender_type, created_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_messages_sender_created
  ON messages (sender_type, created_at DESC, id DESC);

-- Deals: per-conversation / per-contact lookups & date-range scans.
CREATE INDEX IF NOT EXISTS idx_deals_conversation_id
  ON deals (conversation_id);

CREATE INDEX IF NOT EXISTS idx_deals_contact_id
  ON deals (contact_id);

CREATE INDEX IF NOT EXISTS idx_deals_account_updated
  ON deals (account_id, updated_at DESC, id DESC);

-- Flow runs: per-conversation lookup in 360° reports.
CREATE INDEX IF NOT EXISTS idx_flow_runs_conversation_id
  ON flow_runs (conversation_id);

-- Broadcasts & distribution audit logs: date-range scans per account.
CREATE INDEX IF NOT EXISTS idx_broadcasts_account_created
  ON broadcasts (account_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_distribution_audit_account_created
  ON distribution_audit_logs (account_id, created_at DESC, id DESC);

-- Custom values: per-contact lookup in reports and broadcasts.
CREATE INDEX IF NOT EXISTS idx_contact_custom_values_contact
  ON contact_custom_values (contact_id);
