-- MARIA COMMAND CENTER — schema D1 (SQLite) cho môi trường vận hành.
-- Bản ghi nghiệp vụ lưu dạng tài liệu JSON theo bảng logic (tbl), có org_id (tenant) và version (optimistic lock).

CREATE TABLE IF NOT EXISTS records (
  tbl        TEXT NOT NULL,
  id         TEXT NOT NULL,
  org_id     TEXT NOT NULL DEFAULT '',
  version    INTEGER NOT NULL,
  data       TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT,
  PRIMARY KEY (tbl, id)
);
CREATE INDEX IF NOT EXISTS idx_records_org ON records (org_id, tbl);

-- Bảng chặn ghi khi lệch version: chèn x=1 sẽ vi phạm CHECK và làm cả batch rollback.
CREATE TABLE IF NOT EXISTS conflict_guard (x INTEGER NOT NULL CHECK (x = 0));

-- Phiên đăng nhập: chỉ lưu SHA-256 của token, không lưu token thô.
CREATE TABLE IF NOT EXISTS sessions (
  id_hash    TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  org_id     TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  ip         TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

-- Trạng thái OIDC tạm (state, nonce, PKCE verifier) — hết hạn sau 10 phút.
CREATE TABLE IF NOT EXISTS oidc_states (
  state      TEXT PRIMARY KEY,
  nonce      TEXT NOT NULL,
  verifier   TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Idempotency cho /api/commit.
CREATE TABLE IF NOT EXISTS idempotency (
  key        TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  response   TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (key, user_id)
);

-- Nhật ký máy chủ append-only: mọi đăng nhập, đăng xuất, commit, từ chối quyền.
CREATE TABLE IF NOT EXISTS audit_trail (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id     TEXT,
  actor_id   TEXT,
  action     TEXT NOT NULL,
  detail     TEXT,
  ip         TEXT,
  at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_trail_org ON audit_trail (org_id, at);
CREATE TRIGGER IF NOT EXISTS audit_trail_no_update BEFORE UPDATE ON audit_trail BEGIN SELECT RAISE(ABORT, 'audit_trail is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_trail_no_delete BEFORE DELETE ON audit_trail BEGIN SELECT RAISE(ABORT, 'audit_trail is append-only'); END;

-- Nhật ký nghiệp vụ trong ứng dụng (bảng logic audit_logs) cũng không được sửa/xoá.
CREATE TRIGGER IF NOT EXISTS audit_logs_no_update BEFORE UPDATE ON records WHEN OLD.tbl = 'audit_logs' BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete BEFORE DELETE ON records WHEN OLD.tbl = 'audit_logs' BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
