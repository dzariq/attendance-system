import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, "..", "data");
const dbPath = path.join(dataDir, "attendance.db");

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

export const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    lan_host TEXT NOT NULL,
    port INTEGER NOT NULL DEFAULT 8060,
    site_id TEXT,
    device_key TEXT,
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
    face_enrolled INTEGER NOT NULL DEFAULT 0,
    passcode_enrolled INTEGER NOT NULL DEFAULT 0,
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
    device_id TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    opened_at TEXT NOT NULL,
    closed_at TEXT,
    FOREIGN KEY (device_id) REFERENCES devices(id)
  );

  CREATE TABLE IF NOT EXISTS punches (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    session_id TEXT,
    modality TEXT NOT NULL,
    recognized_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'accepted',
    dedupe_key TEXT NOT NULL UNIQUE,
    raw_payload TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (student_id) REFERENCES students(id),
    FOREIGN KEY (device_id) REFERENCES devices(id),
    FOREIGN KEY (session_id) REFERENCES attendance_sessions(id)
  );

  CREATE TABLE IF NOT EXISTS device_connector_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id TEXT,
    action TEXT NOT NULL,
    detail TEXT,
    created_at TEXT NOT NULL
  );
`);

export function nowIso() {
  return new Date().toISOString();
}