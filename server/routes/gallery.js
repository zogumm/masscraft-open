const express = require('express');
const db = require('../db');
const requireAuth = require('../middleware/requireAuth');
const requireApproved = require('../middleware/requireApproved');

const router = express.Router();
router.use(requireAuth, requireApproved);

router.get('/', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 30, 100);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

  const rows = db.prepare(`
    SELECT captures.*, users.nickname AS author_nickname
    FROM captures
    JOIN users ON users.id = captures.user_id
    WHERE captures.is_public = 1 AND captures.is_deleted = 0
    ORDER BY captures.created_at DESC
    LIMIT ? OFFSET ?
  `).all(limit, offset);

  res.json({ captures: rows });
});

module.exports = router;
