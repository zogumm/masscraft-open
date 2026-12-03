const express = require('express');
const db = require('../db');
const requireAuth = require('../middleware/requireAuth');
const requireAdmin = require('../middleware/requireAdmin');

const router = express.Router();
router.use(requireAuth, requireAdmin);

const listUsersByRole = db.prepare('SELECT id, email, nickname, purpose, role, created_at, approved_at FROM users WHERE role = ? ORDER BY created_at DESC');
const listAllUsers = db.prepare('SELECT id, email, nickname, purpose, role, created_at, approved_at, password_hash IS NOT NULL AS has_password FROM users ORDER BY created_at DESC');
const getUser = db.prepare('SELECT id, email, nickname, purpose, role, created_at, approved_at FROM users WHERE id = ?');
const clearPassword = db.prepare('UPDATE users SET password_hash = NULL WHERE id = ?');
const approveUser = db.prepare(`UPDATE users SET role = 'user', approved_at = datetime('now') WHERE id = ?`);

router.get('/users', (req, res) => {
  const { status } = req.query;
  const rows = status ? listUsersByRole.all(status) : listAllUsers.all();
  res.json({ users: rows });
});

router.post('/users/:id/approve', (req, res) => {
  const user = getUser.get(req.params.id);
  if (!user) return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  if (user.role === 'admin') return res.status(400).json({ error: '이미 관리자입니다.' });
  approveUser.run(user.id);
  res.json({ user: getUser.get(user.id) });
});

// 점검 24번(2026-11-26): 비밀번호를 잊은 직원 — 지우면 그 사람이 다음 로그인 때 새로 정한다.
router.post('/users/:id/reset-password', (req, res) => {
  const user = getUser.get(req.params.id);
  if (!user) return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' });
  clearPassword.run(user.id);
  res.json({ ok: true });
});

// v1 스키마에는 조회수 등 통계 컬럼이 없어 리셋할 대상이 없음 — 향후 통계 컬럼 추가 시 여기에 구현
router.post('/stats/reset', (req, res) => {
  res.json({ ok: true, note: '현재 버전에는 초기화할 통계 항목이 없습니다.' });
});

router.get('/surveys', (req, res) => {
  const surveys = db.prepare(`
    SELECT surveys.*, users.nickname FROM surveys
    JOIN users ON users.id = surveys.user_id
    ORDER BY surveys.created_at DESC
  `).all();
  const avg = db.prepare('SELECT AVG(rating) as avgRating, COUNT(*) as total FROM surveys').get();
  res.json({ surveys, avgRating: avg.avgRating, total: avg.total });
});

module.exports = router;
