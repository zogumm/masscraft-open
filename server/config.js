const path = require('path');

try {
  process.loadEnvFile();
} catch {
  // .env 파일이 없어도 서버는 계속 뜬다.
}

module.exports = {
  PORT: process.env.PORT || 4000,
  // 공개판: 관리자 이메일·세션 비밀값은 .env에 직접 넣는다(.env.example 참고).
  ADMIN_EMAIL: process.env.ADMIN_EMAIL || 'admin@example.com',
  SESSION_SECRET: process.env.SESSION_SECRET || 'change-me',
  UPLOAD_DIR: path.join(__dirname, 'data', 'uploads'),
  DB_PATH: path.join(__dirname, 'data', 'app.db'),
  // ponytail: 영상 이어붙이기(2026-09-11)·6번 영상 탭(2026-09-14)은 영상 전체가 오가서 넉넉히 둔다(로컬 전용).
  // 6번 탭은 8초×20편(≈본문 144MB, Lite 실측 비트레이트 기준)까지 한 번에 보낸다 — 100mb였을 땐 8초 15편부터 413.
  // 더 길게 이어 붙이게 되면 서버에 영상을 두고 id로 주고받는 방식으로 바꿀 것.
  JSON_BODY_LIMIT: '200mb',
  COMFYUI_URL: 'http://127.0.0.1:8188',
  COMFYUI_DIR: 'D:\\ai\\vendor\\ComfyUI',
  COMFYUI_INPUT_DIR: 'D:\\ai\\vendor\\ComfyUI\\input',
  // 공개판: 돈이 나가는 생성 경로는 뺐다. 이 컴퓨터 자원만 쓰는 무료 방식(로컬 ComfyUI·Codex CLI)만 남아 있다.
  AI_RENDER_MAX_REFERENCES: 6,
  AI_RENDER_BATCH_SIZE: 2
};
