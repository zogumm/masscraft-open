const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { decodeDataUrl } = require('./files');
const { newId } = require('./ids');

// Codex CLI(코딩 에이전트, 이 컴퓨터에 별도 설치돼 있음) 안에 내장된 image_gen 스킬을 부른다.
// API 키 없이, 이 컴퓨터에 로그인돼 있는 Codex 계정으로 돈다.
//
// 서버가 이 컴퓨터에 이미 설치된 codex 실행 파일을 자식 프로세스로 부르는 방식이라, 이 앱을
// 다른 컴퓨터/클라우드로 옮기면 이 provider는 못 쓴다(comfyui처럼 로컬 자원에 기대는 provider로 취급 —
// 그래서 참조 이미지도 안 받는다, 아래 참고).
//
// 참조사진(재질·조명·부분샷)은 이 경로에서 아예 안 받는다 — 2026-09-17 A/B/C 실측에서 참조를 넣었더니
// Codex가 오히려 원본을 덜 바꾸는 쪽으로 보수적이 됐다(비판 검증 때 예상했던 위험이 실제로 나타남).
//
// ponytail: Codex 자체의 "생성한 파일을 작업폴더로 복사하기" 단계는 이 PC의 Windows 샌드박스 버그
// (CreateProcessAsUserW 1920, PowerShell 프로세스를 못 띄움)로 매번 실패한다 — 그래서 Codex에겐
// 복사를 아예 안 시키고, 우리가 직접 $CODEX_HOME/generated_images 폴더를 훑어서 방금 생긴 파일을
// 가져온다. Codex 버전이 올라가 이 버그가 고쳐지면 이 우회는 안 써도 될 수 있다.
const CODEX_HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const GENERATED_DIR = path.join(CODEX_HOME, 'generated_images');
const TIMEOUT_MS = 180000; // 실측 30~150초 — 여유 있게 3분

// root(기본 GENERATED_DIR)를 재귀로 훑어 sinceMs 이후 생긴 이미지 중 가장 최근 것 1개를 찾는다.
function findNewestImageSince(sinceMs, root = GENERATED_DIR) {
  let best = null;
  const walk = dir => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(png|jpe?g|webp)$/i.test(e.name)) {
        const st = fs.statSync(p);
        if (st.mtimeMs >= sinceMs && (!best || st.mtimeMs > best.mtimeMs)) best = { path: p, mtimeMs: st.mtimeMs };
      }
    }
  };
  walk(root);
  return best;
}

// screenshotBase64(형태, 1장) + promptText를 받아 Codex 내장 image_gen으로 편집한 이미지 1장을
// data URL로 반환한다. references는 받지 않는다(위 설명 참고).
// extraImages(선택): 원본 뒤에 순서대로 붙일 data URL들 — AI수정 전용 페이지(edit.html)만 넘긴다.
// 2026-10-26 실측: "이 위치에 이 건물 넣기"는 참조를 넣어야 되고 결과도 좋았다(위 09-17 보수화와 다른 용도).
async function generateRender({ screenshotBase64, promptText, extraImages = [] }) {
  const { ext, buffer } = decodeDataUrl(screenshotBase64);
  const workDir = path.join(os.tmpdir(), 'masscraft-codex-' + newId());
  fs.mkdirSync(workDir, { recursive: true });
  const imgPath = path.join(workDir, `input.${ext}`);
  fs.writeFileSync(imgPath, buffer);
  const imgArgs = ['-i', imgPath];
  extraImages.forEach((dataUrl, i) => {
    const extra = decodeDataUrl(dataUrl);
    const p = path.join(workDir, `ref${i + 1}.${extra.ext}`);
    fs.writeFileSync(p, extra.buffer);
    imgArgs.push('-i', p);
  });

  const task = [
    // 공개판: Codex에게 주는 고정 지시문은 빼 두었다 — 직접 채울 것
    '',
    '---',
    promptText
  ].join('\n');

  const since = Date.now() - 2000; // 시계 오차 대비 2초 여유
  let log = '';
  try {
    await new Promise((resolve) => {
      let timer;
      const child = execFile('codex', [
        'exec', ...imgArgs,
        '--sandbox', 'workspace-write',
        '--cd', workDir,
        '--skip-git-repo-check',
        '-'
      ], { maxBuffer: 1024 * 1024 * 20, shell: true }, (_err, stdout, stderr) => {
        clearTimeout(timer);
        log = `${stdout || ''}\n${stderr || ''}`;
        resolve();
      });
      // execFile의 timeout은 shell:true로 띄운 겉 cmd만 끄고 안의 codex는 남긴다(점검 14번, 11-13) —
      // 남은 작업의 그림이 다음 사람 결과로 끼어들 수 있어서, 시간이 넘으면 자식까지 통째로 끈다.
      timer = setTimeout(() => {
        execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {});
      }, TIMEOUT_MS);
      // exec 자체가 실패 종료 코드를 내도(예: 복사 관련 로그가 섞여도) 이미지가 실제로 생겼을 수 있으니
      // 여기서 reject하지 않는다 — 최종 판단은 밑에서 "파일이 실제로 생겼는가"로 한다.
      child.stdin.write(task, 'utf8');
      child.stdin.end();
    });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  // 점검 13번(11-13): 폴더 전체에서 "가장 최근 그림"을 집으면 동시에 돌린 다른 사람(다른 창)의 그림을
  // 가져온다(11-18 장천리 01i 실제 사고). 그림은 generated_images/<session id>/ 아래 생기므로
  // 이번 실행 로그의 session id 폴더에서만 집는다. id를 못 읽었을 때만 예전 방식으로 찾는다.
  const sid = (log.match(/session id:\s*([0-9a-f-]{8,})/i) || [])[1];
  const found = sid ? findNewestImageSince(0, path.join(GENERATED_DIR, sid)) : findNewestImageSince(since);
  if (!found) throw new Error('Codex가 이미지를 만들지 못했습니다(생성 결과를 찾지 못함). codex doctor로 로그인 상태를 확인하세요.');
  const outBuf = fs.readFileSync(found.path);
  const outExt = path.extname(found.path).slice(1).toLowerCase();
  return `data:image/${outExt === 'jpg' ? 'jpeg' : outExt};base64,${outBuf.toString('base64')}`;
}

module.exports = { generateRender };
