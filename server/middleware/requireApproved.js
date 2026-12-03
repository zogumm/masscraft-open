module.exports = function requireApproved(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '로그인이 필요합니다.' });
  if (req.user.role === 'pending') {
    return res.status(403).json({ error: '아직 관리자 승인 대기 중입니다.' });
  }
  next();
};
