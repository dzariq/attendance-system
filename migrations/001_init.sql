CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  lan_host TEXT NOT NULL,
  -- DejaOS access sample listens on :8080 (NOT wiki Vbar :8060).
  port INTEGER NOT NULL DEFAULT 8080,
  site_id TEXT,
  device_key TEXT,
  -- DejaOS web /login password (base.password); default sample value is "password".
  api_password TEXT,
  status TEXT NOT NULL DEFAULT 'registered',
  last_seen_at TEXT,
  sync_state TEXT DEFAULT 'idle',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  class_id TEXT,
  class_name TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  face_enrolled SMALLINT NOT NULL DEFAULT 0,
  passcode_enrolled SMALLINT NOT NULL DEFAULT 0,
  passcode TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attendance_sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  class_id TEXT,
  class_name TEXT,
  site_id TEXT,
  device_id TEXT REFERENCES devices(id),
  status TEXT NOT NULL DEFAULT 'open',
  opened_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE TABLE IF NOT EXISTS punches (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id),
  device_id TEXT NOT NULL REFERENCES devices(id),
  session_id TEXT REFERENCES attendance_sessions(id),
  modality TEXT NOT NULL,
  recognized_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'accepted',
  dedupe_key TEXT NOT NULL UNIQUE,
  raw_payload TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_connector_log (
  id SERIAL PRIMARY KEY,
  device_id TEXT,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);
