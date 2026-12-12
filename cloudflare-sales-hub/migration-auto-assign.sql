CREATE TABLE IF NOT EXISTS sales_hub_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  auto_assign_enabled INTEGER NOT NULL DEFAULT 0,
  daily_assignment_limit INTEGER,
  require_verified_permission INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT,
  updated_at TEXT
);

INSERT OR IGNORE INTO sales_hub_settings (
  id, auto_assign_enabled, daily_assignment_limit, require_verified_permission, updated_by, updated_at
) VALUES (1, 0, NULL, 1, 'system', datetime('now'));

CREATE TABLE IF NOT EXISTS sales_callers (
  auth_id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  full_name TEXT,
  role TEXT,
  sales_enabled INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT,
  updated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_sales_callers_email ON sales_callers (email);

CREATE TABLE IF NOT EXISTS sales_assignment_locks (
  lock_key TEXT PRIMARY KEY,
  locked_by TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_leads_assigned_status ON business_leads (assigned_to_auth_id, status);
CREATE INDEX IF NOT EXISTS idx_lead_assignments_date ON lead_assignments (assigned_to, assigned_at);
