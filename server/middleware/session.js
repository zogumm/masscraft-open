const cookieSession = require('cookie-session');
const db = require('../db');
const { SESSION_SECRET } = require('../config');

const sessionMiddleware = cookieSession({
  name: 'masscraft_session',
  keys: [SESSION_SECRET],
  maxAge: 30 * 24 * 60 * 60 * 1000 // 30일
});

// 비밀번호 칸(password_hash, 점검 24번)은 req.user에 싣지 않는다 — /me·화면으로 새 나가지 않게.
const getUserById = db.prepare('SELECT id, email, nickname, purpose, role, created_at, approved_at, last_login_at FROM users WHERE id = ?');

// 2026-11-26 그멩님 "아이디 없게": 다른 PC(사내 LAN)에서 오면 로그인 없이 공용 손님 계정으로 쓴다.
// 이 PC(localhost)는 예전처럼 로그인 — 관리자 화면·e2e 점검이 그대로 돌게.
// ponytail: 손님은 한 계정이라 서로의 캡처가 보인다. 사람별로 나눠야 하면 이 블록을 지우면 원래대로.
db.prepare(`INSERT OR IGNORE INTO users (id, email, nickname, purpose, role, approved_at)
  VALUES ('guest', 'guest@masscraft.local', '손님', '사내 공용', 'user', datetime('now'))`).run();
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function attachUser(req, res, next) {
  const userId = req.session && req.session.userId;
  req.user = userId ? getUserById.get(userId) || null : null;
  if (!req.user && !LOOPBACK.has(req.socket.remoteAddress)) req.user = getUserById.get('guest');
  next();
}

module.exports = { sessionMiddleware, attachUser };
