const { DatabaseSync } = require('node:sqlite');
const { DB_PATH } = require('./config');

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT UNIQUE NOT NULL,
  nickname      TEXT NOT NULL,
  purpose       TEXT,
  role          TEXT NOT NULL DEFAULT 'pending' CHECK(role IN ('pending','user','admin')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  approved_at   TEXT,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS captures (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id),
  title              TEXT,
  address            TEXT,
  zone_name          TEXT,
  parcel_area        REAL,
  bcr                REAL,
  far                REAL,
  floors             INTEGER,
  height             REAL,
  gfa                REAL,
  camera_preset      TEXT,
  style              TEXT,
  time_of_day        TEXT,
  season             TEXT,
  prompt_text        TEXT NOT NULL,
  screenshot_path    TEXT NOT NULL,
  render_image_path  TEXT,
  is_public          INTEGER NOT NULL DEFAULT 0,
  is_deleted         INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT
);
CREATE INDEX IF NOT EXISTS idx_captures_user ON captures(user_id);
CREATE INDEX IF NOT EXISTS idx_captures_public ON captures(is_public, is_deleted);

CREATE TABLE IF NOT EXISTS surveys (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  rating     INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
  comment    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// 점검 24번(2026-11-26): 로그인 비밀번호 칸. 옛 DB엔 없으니 한 번만 붙인다(기존 자료는 그대로).
// 비어 있는 사람은 다음 로그인 때 입력한 비밀번호가 저장된다(routes/auth.js).
if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'password_hash')) {
  db.exec('ALTER TABLE users ADD COLUMN password_hash TEXT');
}

module.exports = db;
