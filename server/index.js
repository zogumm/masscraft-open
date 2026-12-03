const path = require('path');
const express = require('express');
const { PORT, JSON_BODY_LIMIT, UPLOAD_DIR } = require('./config');
const { sessionMiddleware, attachUser } = require('./middleware/session');
const { startComfyUI, stopComfyUI } = require('./lib/comfyui-process');

const authRoutes = require('./routes/auth');
const captureRoutes = require('./routes/captures');
const galleryRoutes = require('./routes/gallery');
const surveyRoutes = require('./routes/survey');
const adminRoutes = require('./routes/admin');
const vworldRoutes = require('./routes/vworld');
const aiRenderRoutes = require('./routes/ai-render');

const app = express();

app.use(express.json({ limit: JSON_BODY_LIMIT }));
app.use(sessionMiddleware);
app.use(attachUser);

// 점검 25번(2026-11-26): 올린 그림도 로그인한 사람만 — 예전엔 주소만 알면 누구나 열 수 있었다.
app.use('/uploads', require('./middleware/requireAuth'), express.static(UPLOAD_DIR));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use('/api/auth', authRoutes);
app.use('/api/captures', captureRoutes);
app.use('/api/gallery', galleryRoutes);
app.use('/api/survey', surveyRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/vworld', vworldRoutes);
app.use('/api/ai-render', aiRenderRoutes);

app.listen(PORT, () => {
  console.log(`MassCraft server running at http://localhost:${PORT}`);
  startComfyUI();
});

function shutdown() {
  stopComfyUI();
  process.exit();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', stopComfyUI);
