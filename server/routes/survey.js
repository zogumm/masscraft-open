const express = require('express');
const db = require('../db');
const { newId } = require('../lib/ids');
const requireAuth = require('../middleware/requireAuth');
const requireApproved = require('../middleware/requireApproved');

const router = express.Router();

router.post('/', requireAuth, requireApproved, (req, res) => {
  const rating = parseInt(req.body.rating, 10);
  const comment = String(req.body.comment || '').trim();

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ error: 'rating은 1~5 사이 정수여야 합니다.' });
  }

  const id = newId();
  db.prepare('INSERT INTO surveys (id, user_id, rating, comment) VALUES (?, ?, ?, ?)')
    .run(id, req.user.id, rating, comment || null);

  res.status(201).json({ survey: db.prepare('SELECT * FROM surveys WHERE id = ?').get(id) });
});

module.exports = router;
