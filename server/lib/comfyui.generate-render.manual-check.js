// 수동 검증용 — ComfyUI가 http://127.0.0.1:8188 에 떠있어야 동작한다.
// Run: node 회사/masscraft/server/lib/comfyui.generate-render.manual-check.js
const fs = require('fs');
const path = require('path');
const { generateRender } = require('./comfyui');

// 64x64 빨간 단색 RGB PNG를 그대로 형태·재질 참조 둘 다로 사용 — 배관(파이프라인)이 도는지만 보는 용도.
// (1x1 픽셀은 두 가지 이유로 이 ComfyUI 설치에서 항상 실패한다: LA모드 인코딩은 LoadImage의
// pyav VideoFromFile 경로에서 버그를 유발하고, RGB로 고쳐도 1x1은 VAE의 3x3 conv 커널보다 작아
// VAEEncode가 실패한다. 그래서 최소 크기의 실제 RGB 이미지를 사용한다.)
const RED_SQUARE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAfElEQVR4nNXOQREAMAjAsK7+PTMRPLhGQd7QJnESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ESJ3ES53Vg6wNShQF/fRSLfgAAAABJRU5ErkJggg==';

(async () => {
  const images = await generateRender({
    screenshotBase64: RED_SQUARE_PNG,
    references: [{ label: '재질', base64: RED_SQUARE_PNG }],
    promptText: 'a simple test image',
    batchSize: 1
  });
  console.log(`받은 이미지 개수: ${images.length}`);
  images.forEach((dataUrl, i) => {
    const buf = Buffer.from(dataUrl.split(',')[1], 'base64');
    const outPath = path.join(__dirname, `manual-check-output-${i}.png`);
    fs.writeFileSync(outPath, buf);
    console.log(`저장됨: ${outPath} (${buf.length} bytes)`);
  });
})().catch(err => {
  console.error('실패:', err);
  process.exit(1);
});
