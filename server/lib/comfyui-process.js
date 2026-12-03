const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { COMFYUI_URL, COMFYUI_DIR } = require('../config');

let child = null;

function isComfyUiUp() {
  return new Promise(resolve => {
    const req = http.get(COMFYUI_URL, res => { res.resume(); resolve(true); });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => { req.destroy(); resolve(false); });
  });
}

// masscraft 서버가 뜰 때 로컬 ComfyUI(무료 AI 렌더 엔진)도 같이 띄운다. 이미 켜져 있으면
// 중복 실행하지 않는다. 로그는 콘솔을 어지럽히지 않도록 ComfyUI 폴더 안 파일로 돌린다.
async function startComfyUI() {
  if (process.env.COMFYUI_AUTOSTART === '0') return; // 테스트 등에서 자동 실행 끄기
  if (await isComfyUiUp()) {
    console.log('ComfyUI가 이미 실행 중입니다.');
    return;
  }
  const logPath = path.join(COMFYUI_DIR, 'masscraft-comfyui.log');
  const logFd = fs.openSync(logPath, 'a');
  child = spawn('python', ['main.py'], { cwd: COMFYUI_DIR, stdio: ['ignore', logFd, logFd] });
  child.on('exit', code => { console.log(`ComfyUI 프로세스 종료 (code ${code})`); child = null; });
  child.on('error', err => console.error('ComfyUI 실행 실패:', err.message));
  console.log(`ComfyUI를 시작합니다 (로그: ${logPath})`);
}

function stopComfyUI() {
  if (child && !child.killed) child.kill();
}

module.exports = { startComfyUI, stopComfyUI };
