-- =========================================================================
-- DAKH SALES HUB — NON-DESTRUCTIVE D1 MIGRATION (RECONCILED TO LIVE SCHEMA)
-- Database: dakh-sales-hub (ID: 3f222ea5-ede5-4d7f-ad66-17165272ec8d)
-- Zero DROP TABLE statements; zero existing rows deleted.
-- =========================================================================

-- 1. Non-destructive columns on business_leads
ALTER TABLE business_leads ADD COLUMN phone_normalized TEXT;
ALTER TABLE business_leads ADD COLUMN customer_requirements TEXT;
ALTER TABLE business_leads ADD COLUMN do_not_call INTEGER DEFAULT 0;
ALTER TABLE business_leads ADD COLUMN assigned_to_auth_id TEXT;
ALTER TABLE business_leads ADD COLUMN assigned_to_email TEXT;
ALTER TABLE business_leads ADD COLUMN assigned_to_name TEXT;
ALTER TABLE business_leads ADD COLUMN import_batch_id INTEGER;
ALTER TABLE business_leads ADD COLUMN last_called_at TEXT;
ALTER TABLE business_leads ADD COLUMN updated_at TEXT;

-- 2. Non-destructive columns on call_logs, follow_ups, contact_preferences
ALTER TABLE call_logs ADD COLUMN caller_email TEXT;
ALTER TABLE call_logs ADD COLUMN caller_name TEXT;

ALTER TABLE follow_ups ADD COLUMN caller_email TEXT;
ALTER TABLE follow_ups ADD COLUMN updated_at TEXT;

ALTER TABLE contact_preferences ADD COLUMN phone_normalized TEXT;
ALTER TABLE contact_preferences ADD COLUMN email_normalized TEXT;
ALTER TABLE contact_preferences ADD COLUMN reason TEXT;

-- 3. Audit log table
CREATE TABLE IF NOT EXISTS sales_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_auth_id TEXT,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  details TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- 4. Performance & lookup indexes (idempotent)
CREATE INDEX IF NOT EXISTS idx_business_leads_assignee ON business_leads (assigned_to_auth_id, status);
CREATE INDEX IF NOT EXISTS idx_business_leads_phone_norm ON business_leads (phone_normalized);
CREATE INDEX IF NOT EXISTS idx_call_logs_lead ON call_logs (lead_id, called_at);
CREATE INDEX IF NOT EXISTS idx_follow_ups_lead ON follow_ups (lead_id, status);
CREATE INDEX IF NOT EXISTS idx_follow_ups_caller ON follow_ups (caller_id, status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_contact_prefs_phone ON contact_preferences (phone_normalized);
CREATE INDEX IF NOT EXISTS idx_contact_prefs_email ON contact_preferences (email_normalized);
