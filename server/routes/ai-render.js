const express = require('express');
const requireAuth = require('../middleware/requireAuth');
const requireApproved = require('../middleware/requireApproved');
const { AI_RENDER_MAX_REFERENCES } = require('../config');
const comfyui = require('../lib/comfyui');
const codexRender = require('../lib/codex-render');

// 공개판: 이 서버가 도는 컴퓨터의 자원만 쓰는 방식 두 가지만 남겼다 —
// local(로컬 GPU의 ComfyUI)·codex(이 컴퓨터의 Codex CLI).
const ALLOWED_PROVIDERS = ['local', 'codex'];
const ALLOWED_MODES = ['preserve-shape', 'replace-building'];
const ALLOWED_COUNTS = [1, 2, 4];
const ALLOWED_ASPECT_RATIOS = ['auto', '1:1', '3:4', '4:3', '2:3', '3:2', '9:16', '16:9', '21:9'];
const ALLOWED_RESOLUTIONS = ['1k', '2k', '4k'];
// ponytail: 로컬 GPU(8GB급)에서 참조 여러 장과 함께 돌리면 진짜 2048/3840은 비현실적이라,
// "2K"/"4K"라는 이름은 유지하되 실제 긴 변 픽셀은 안전한 값으로 낮춰둔다.
const LOCAL_RESOLUTION_LONG_EDGE = { '1k': 1024, '2k': 1280, '4k': 1536 };

// 화면비 문자열(가로:세로)을 실제 width/height 픽셀로 바꾼다 — 로컬 ComfyUI 워크플로우의
// 잠재/출력 크기(width/height)에 그대로 들어간다. Flux2가 8의 배수를 기대해서 16단위로 반올림.
function localSizeFor(resolution, aspectRatio) {
  const long = LOCAL_RESOLUTION_LONG_EDGE[resolution] || LOCAL_RESOLUTION_LONG_EDGE['1k'];
  const [rw, rh] = (aspectRatio && aspectRatio !== 'auto') ? aspectRatio.split(':').map(Number) : [1, 1];
  const round16 = n => Math.round(n / 16) * 16;
  const width = rw >= rh ? long : Math.round(long * rw / rh);
  const height = rw >= rh ? Math.round(long * rh / rw) : long;
  return { width: round16(width), height: round16(height) };
}

const router = express.Router();
router.use(requireAuth, requireApproved);

router.post('/', async (req, res) => {
  const b = req.body || {};
  if (!b.screenshot_base64 || !b.prompt_text) {
    return res.status(400).json({ error: 'screenshot_base64와 prompt_text는 필수입니다.' });
  }
  const provider = ALLOWED_PROVIDERS.includes(b.provider) ? b.provider : 'local';
  const mode = ALLOWED_MODES.includes(b.mode) ? b.mode : 'preserve-shape';
  const references = Array.isArray(b.references) ? b.references : [];
  // 빈 값이 섞이면 아래 ref.role에서 던지고, async 핸들러라 Express 4가 못 잡아 서버가 꺼진다.
  if (!references.every(r => r && typeof r === 'object')) {
    return res.status(400).json({ error: '참조 이미지 형식이 잘못됐습니다.' });
  }

  if (references.length > AI_RENDER_MAX_REFERENCES) {
    return res.status(400).json({ error: `참조 이미지는 최대 ${AI_RENDER_MAX_REFERENCES}장까지입니다.` });
  }

  // 장수는 사용자가 고른 값(1/2/4)을 쓰되, 목록에 없는 값이면 가장 빠른 1장으로 떨어뜨린다.
  const count = ALLOWED_COUNTS.includes(Number(b.count)) ? Number(b.count) : 1;
  const aspectRatio = ALLOWED_ASPECT_RATIOS.includes(b.aspect_ratio) ? b.aspect_ratio : 'auto';
  const resolution = ALLOWED_RESOLUTIONS.includes(b.resolution) ? b.resolution : '1k';

  try {
    let images;
    if (provider === 'local') {
      const { width, height } = localSizeFor(resolution, aspectRatio);
      images = await comfyui.generateRender({
        screenshotBase64: b.screenshot_base64,
        references: references.map(ref => ({
          label: ref.role || '',
          base64: ref.base64,
          // 참조별로 그린 영역 마스크(흰=이 참조를 적용할 곳) — 있으면 그 참조는 그 영역에만 걸린다.
          maskBase64: typeof ref.mask_base64 === 'string' ? ref.mask_base64 : null,
          // 화면에서 영역 안에 재질/사진을 미리 발라 보냈으면 그 패스는 일부만 다시 그린다
          // (숫자가 작을수록 더 많이 새로 그림 — 재질은 2, 새 건물 통째로 넣기는 6).
          seedStep: typeof ref.seed_step === 'number' ? ref.seed_step : null
        })),
        promptText: b.prompt_text,
        batchSize: count,
        width,
        height,
        // 영역을 그렸을 때만 들어온다 — 있으면 그 영역만 다시 그리고 나머지는 원본을 남긴다.
        maskBase64: typeof b.mask_base64 === 'string' ? b.mask_base64 : null
      });
    } else {
      // 참조사진은 기본으로 버린다(codex-render.js 설명 참고). AI수정 전용 페이지만 codex_use_refs로 켠다.
      const image = await codexRender.generateRender({
        screenshotBase64: b.screenshot_base64,
        promptText: b.prompt_text,
        extraImages: b.codex_use_refs === true ? references.map(r => r.base64).filter(Boolean) : []
      });
      images = [image];
    }
    res.json({ images, provider, mode });
  } catch (err) {
    res.status(502).json({ error: `AI 렌더 생성 실패 (${provider}): ` + err.message });
  }
});

module.exports = router;
