// node public/js/edit/compose.check.js — compose.js 원근·문장 계산 검사.
// 기준값은 2026-10-26 송도 사진(2048×1152)에서 흰 저택 직선을 OpenCV로 검출해 손으로 계산한 값:
// 눈높이 y≈623px(54.1%), 왼쪽 소실점 x≈-5127px, 오른쪽 소실점 x≈1382px(67.5%) → 새 건물 박스(54.4~85.1%) 안 = 정면.
const assert = require('assert');
const C = require('./compose.js');
const W = 2048, H = 1152, P = (x, y) => ({ x: x / W, y: y / H });

const datum = {
  eave: [P(514, 402.4), P(1026, 382.4)],      // 지붕 줄눈·처마 계열(-2.24°)
  base: [P(403, 583.5), P(536, 582.5)],       // 아래쪽 수평선(-0.41°)
  side: [P(1014, 559.3), P(1146, 584.3)]      // 옆면 선(+10.7°)
};
const target = { x: 0.544, w: 0.307 };

const p = C.perspective(datum, target, W, H);
assert(Math.abs(p.horizon * H - 623) < 6, '눈높이 ' + p.horizon * H);
assert(Math.abs(p.vpL.x * W + 5127) < 400, '왼쪽 소실점 ' + p.vpL.x * W);
assert(Math.abs(p.vpR.x * W - 1382) < 30, '오른쪽 소실점 ' + p.vpR.x * W);
assert.strictEqual(p.sideView, 'front');
// 비율 1이면 처마 목표선 = 그은 처마선 연장
const x = 0.7;
assert(Math.abs(p.lines.eave(x) - C.yAt(datum.eave, x, W, H)) < 1e-9);

// 옆 건물 7m → 새 건물 8m: 처마 목표선이 바닥에서 8/7배 높이(사진에선 위 = y 작아짐)
const p2 = C.perspective({ ...datum, neighborM: 7, newM: 8 }, target, W, H);
const h1 = p.lines.base(x) - p.lines.eave(x), h2 = p2.lines.base(x) - p2.lines.eave(x);
assert(Math.abs(h2 / h1 - 8 / 7) < 1e-9 && p2.lines.eave(x) < p.lines.eave(x));

// 옆면 선이 박스 밖 왼쪽에서 모이면 → 왼쪽 옆벽이 보임
const p3 = C.perspective({ ...datum, side: [P(600, 520), P(700, 540)] }, target, W, H);
assert.strictEqual(p3.sideView, 'left', 'sideView ' + p3.sideView + ' vpR ' + (p3.vpR && p3.vpR.x));

// 문장: 첨부 번호·L1 짝·원근 지시·연결 안 한 카드 제외
const prompt = C.buildPrompt({
  layers: [{ name: 'L1', bbox: { x: 0.544, y: 0.177, w: 0.307, h: 0.439 }, refs: ['shape'] }],
  sent: [{ key: 'shape', label: '형태', target: '', use: 'link' }],
  persp: p, datum, userText: '옆 건물과 스케일 비슷하게', hasMarker: true
});
assert(prompt.includes('첨부 이미지 2: 원본에'));
assert(prompt.includes('첨부 이미지 3: 참조 사진 — 형태'));
assert(prompt.includes('L1(빨강, 가로 54~85%·세로 18~62%): 이미지 3(형태)의 건물을 넣거나'));
assert(prompt.includes('정면이 카메라를 거의 똑바로'));
assert(!prompt.includes('이미지 4'));
console.log('compose.check.js 통과 — 눈높이 %spx, 소실점 L %spx / R %spx', Math.round(p.horizon * H), Math.round(p.vpL.x * W), Math.round(p.vpR.x * W));
