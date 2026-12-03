const assert = require('assert');
const { buildWorkflow } = require('./comfyui');
const template = require('../data/comfyui-workflow-template.json');

// 1장(스크린샷만) — 최소 케이스
const w1 = buildWorkflow({ template, promptText: 'test prompt', referenceFilenames: ['a.png'], seed: 1, batchSize: 4 });
assert.deepStrictEqual(w1['100'], { class_type: 'LoadImage', inputs: { image: 'a.png' } });
assert.deepStrictEqual(w1['101'].inputs, { pixels: ['100', 0], vae: ['3', 0] });
assert.deepStrictEqual(w1['102'].inputs, { conditioning: ['4', 0], latent: ['101', 0] });
// 2026-08-27에 FluxGuidance(206)가 참조 체인과 샘플러 사이에 끼어들었다 — 이제 62는 102를
// 직접 보지 않고 206을 본다. 이 검사는 그 뒤로 한 번도 안 돌아서 낡은 채 남아 있었고,
// 2026-09-10에 npm run test:checks를 만들면서 발각됐다. 지금 동작이 맞는 쪽이다.
assert.strictEqual(w1['206'].class_type, 'FluxGuidance');
assert.deepStrictEqual(w1['206'].inputs.conditioning, ['102', 0]);
assert.deepStrictEqual(w1['62'].inputs.positive, ['206', 0]);
assert.strictEqual(w1['4'].inputs.text, 'test prompt');
assert.strictEqual(w1['64'].inputs.batch_size, 4);
assert.strictEqual(w1['63'].inputs.noise_seed, 1);
assert.strictEqual(w1['103'], undefined);

// 3장(스크린샷+업로드 2장, 상한) — 체인이 105가 아니라 108까지 이어지는지
const w3 = buildWorkflow({ template, promptText: 'x', referenceFilenames: ['a.png', 'b.png', 'c.png'], seed: 2, batchSize: 4 });
assert.deepStrictEqual(w3['106'], { class_type: 'LoadImage', inputs: { image: 'c.png' } });
assert.deepStrictEqual(w3['107'].inputs, { pixels: ['106', 0], vae: ['3', 0] });
assert.deepStrictEqual(w3['108'].inputs, { conditioning: ['105', 0], latent: ['107', 0] });
// 참조가 몇 장이든 마지막 한 칸은 FluxGuidance(206)를 거쳐 샘플러로 간다 — 체인의 끝(108)이
// 206에 물리고, 62는 206을 본다.
assert.deepStrictEqual(w3['206'].inputs.conditioning, ['108', 0]);
assert.deepStrictEqual(w3['62'].inputs.positive, ['206', 0]);

// require 캐시로 공유되는 template 원본이 변형되면 동시 요청끼리 서로 오염된다 — 안 건드렸는지 확인
assert.strictEqual(template['100'], undefined);
assert.strictEqual(template['62'].inputs.positive, null);

// 마스크가 없으면 예전 그대로 — 빈 latent에서 새로 그린다
assert.deepStrictEqual(w3['65'].inputs.latent_image, ['64', 0]);
assert.strictEqual(w3['200'], undefined);

// 마스크가 있으면 원본 latent(101)를 장수만큼 복제 → 마스크 씌워서 → 샘플러로 들어간다
const wMask = buildWorkflow({
  template, promptText: 'x', referenceFilenames: ['a.png', 'b.png'],
  seed: 3, batchSize: 4, maskFilename: 'm.png'
});
assert.deepStrictEqual(wMask['200'], { class_type: 'LoadImageMask', inputs: { image: 'm.png', channel: 'red' } });
assert.deepStrictEqual(wMask['201'].inputs.mask, ['200', 0]);
assert.deepStrictEqual(wMask['202'].inputs.mask, ['201', 0]);
assert.deepStrictEqual(wMask['203'].inputs, { samples: ['101', 0], amount: 4 });
assert.deepStrictEqual(wMask['204'].inputs, { samples: ['203', 0], mask: ['202', 0] });
assert.deepStrictEqual(wMask['65'].inputs.latent_image, ['204', 0]);
// 빈 latent는 쓰지 않으므로 남아 있으면 안 된다(남으면 ComfyUI가 헛돈다)
assert.strictEqual(wMask['64'], undefined);
// 마스크를 써도 참조 체인 자체는 그대로여야 한다
assert.deepStrictEqual(wMask['206'].inputs.conditioning, ['105', 0]);
assert.deepStrictEqual(wMask['62'].inputs.positive, ['206', 0]);

// 참조별 영역 → 순차 인페인팅 패스 계획
const { planPasses } = require('./comfyui');
// 영역 참조가 없으면 단일 패스, 합본 마스크 그대로
assert.deepStrictEqual(
  planPasses([{ label: 'a', base64: 'A' }], 'UM'),
  [{ references: [{ label: 'a', base64: 'A' }], maskBase64: 'UM' }]
);
assert.deepStrictEqual(planPasses([], null), [{ references: [], maskBase64: null }]);
// 영역 참조마다 패스 하나 — 전체 적용 참조는 매 패스에 끼고, 각 패스는 자기 영역 마스크를 쓴다
assert.deepStrictEqual(
  planPasses([
    { label: 'shape', base64: 'S' },
    { label: 'material', base64: 'M', maskBase64: 'MM' },
    { label: 'env', base64: 'E', maskBase64: 'EM' }
  ], 'UM'),
  [
    { references: [{ label: 'shape', base64: 'S' }, { label: 'material', base64: 'M' }], maskBase64: 'MM' },
    { references: [{ label: 'shape', base64: 'S' }, { label: 'env', base64: 'E' }], maskBase64: 'EM' }
  ]
);

// 마스크 PNG 헤더에서 가로·세로를 읽어내는지
const { readPngSize } = require('./comfyui');
const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
assert.deepStrictEqual(readPngSize(png1x1), { width: 1, height: 1 });
assert.strictEqual(readPngSize(Buffer.from('not a png at all')), null);

console.log('OK: buildWorkflow checks passed');
