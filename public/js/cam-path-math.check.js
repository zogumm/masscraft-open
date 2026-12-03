// cam-path-math.js 셀프체크 — node public/js/cam-path-math.check.js
// 브라우저 API 없이 순수 계산만 검사한다. 하나라도 어긋나면 assert가 터진다.
const assert = require('node:assert/strict');
const M = require('./cam-path-math');

const D = Math.PI / 180;
const approx = (a, b, eps = 1e-6, msg = '') => assert.ok(Math.abs(a - b) < eps, `${msg} expected ${b}, got ${a}`);
const distLocal = (a, b) => Math.hypot((b.lon - a.lon) * 111320 * Math.cos(a.lat * D), (b.lat - a.lat) * 110540);

// catmullRom: t=0이면 p1, t=1이면 p2를 정확히 통과
{
  const p0 = [0, 0, 0, 0, 0], p1 = [1, 2, 3, 4, 5], p2 = [2, 4, 6, 8, 10], p3 = [3, 6, 9, 12, 15];
  assert.deepEqual(M.catmullRom(p0, p1, p2, p3, 0), p1);
  assert.deepEqual(M.catmullRom(p0, p1, p2, p3, 1), p2);
}

// 지점 2개 = 직선: 중간(u=0.5)이 두 지점의 중점, 양 끝은 지점 그대로
{
  const A = { lon: 127, lat: 37, height: 100, heading: 0, pitch: -0.5 };
  const B = { lon: 127.002, lat: 37.001, height: 200, heading: 1, pitch: -0.3 };
  const f = M.makePath([A, B]);
  const mid = f(0.5);
  approx(mid.lon, 127.001, 1e-9, '2점 lon');
  approx(mid.lat, 37.0005, 1e-9, '2점 lat');
  approx(mid.height, 150, 1e-6, '2점 height');
  approx(mid.heading, 0.5, 1e-6, '2점 heading');
  approx(mid.pitch, -0.4, 1e-6, '2점 pitch');
  approx(f(0).lon, A.lon, 1e-12); approx(f(1).lon, B.lon, 1e-12);
  assert.equal(M.makePath([A]), null, '지점 1개면 null');
}

// unwrapHeadings: 0° → 350°는 -10°로 (340° 돌지 않음)
{
  const u = M.unwrapHeadings([0, 350 * D]);
  approx(u[1], -10 * D, 1e-9, 'unwrap');
  const w = M.unwrapHeadings([350 * D, 10 * D]);
  approx(w[1] - w[0], 20 * D, 1e-9, 'unwrap 반대방향');
}

// buildTimeline: 거리 비례 — 300m + 100m 이면 중간 지점이 0.75
{
  const C = { lon: 127, lat: 37, height: 0, heading: 0, pitch: 0 };
  const D1 = { lon: 127, lat: 37 + 300 / 110540, height: 0, heading: 0, pitch: 0 };
  const E = { lon: 127, lat: 37 + 400 / 110540, height: 0, heading: 0, pitch: 0 };
  const tl = M.buildTimeline([C, D1, E]);
  assert.equal(tl[0], 0); approx(tl[1], 0.75, 1e-6, 'timeline'); assert.equal(tl[2], 1);
}

// buildTimeline: seg 필드가 다 있으면 거리 대신 그 값을 직접 씀 (구간별 속도 지정)
{
  const F = { lon: 127, lat: 37, height: 0, heading: 0, pitch: 0 };
  const G = { lon: 127, lat: 37 + 1000 / 110540, height: 0, heading: 0, pitch: 0, seg: 1 };   // 멀지만 seg=1
  const H = { lon: 127, lat: 37 + 1000.001 / 110540, height: 0, heading: 0, pitch: 0, seg: 3 }; // 거의 안 갔지만 seg=3
  const tl2 = M.buildTimeline([F, G, H]);
  approx(tl2[1], 0.25, 1e-6, 'seg 비례(거리 무시)');
  // seg가 하나라도 빠지면 기존 거리비례로 폴백
  const tl3 = M.buildTimeline([F, { ...G, seg: undefined }, H]);
  assert.ok(Math.abs(tl3[1] - 0.25) > 1e-3, 'seg 없으면 거리비례로 폴백');
}

// totalSeconds: 구간 seg의 합. 지점 1개 이하면 0.
{
  const pts = [
    { lon: 127, lat: 37, height: 0, heading: 0, pitch: 0 },
    { lon: 127.001, lat: 37, height: 0, heading: 0, pitch: 0, seg: 2 },
    { lon: 127.002, lat: 37, height: 0, heading: 0, pitch: 0, seg: 3.5 }
  ];
  approx(M.totalSeconds(pts), 5.5, 1e-9, 'totalSeconds 합');
  assert.equal(M.totalSeconds([pts[0]]), 0, '지점 1개면 0');
}

// samplePath: 구간당 8개 → 지점 3개면 17개, 첫/끝이 지점과 일치
{
  const pts = [
    { lon: 127, lat: 37, height: 100, heading: 0, pitch: -0.5 },
    { lon: 127.001, lat: 37.001, height: 150, heading: 1, pitch: -0.5 },
    { lon: 127.002, lat: 37, height: 100, heading: 2, pitch: -0.5 }
  ];
  const s = M.samplePath(pts, 8);
  assert.equal(s.length, 17);
  approx(s[0].lon, pts[0].lon, 1e-12); approx(s[16].lon, pts[2].lon, 1e-12);
}

// fitEven16x9: 항상 짝수, 창 안, 비율 16:9
for (const [aw, ah] of [[1640, 1080], [3000, 400], [300, 200], [1121, 631], [1120, 900]]) {
  const [w, h] = M.fitEven16x9(aw, ah);
  assert.equal(w % 2, 0, `짝수 w ${aw}x${ah}`); assert.equal(h % 2, 0, `짝수 h ${aw}x${ah}`);
  if (aw >= 640 && ah >= 360) { assert.ok(w <= aw, 'w 초과'); assert.ok(h <= ah, 'h 초과'); }
  assert.ok(Math.abs(w / h - 16 / 9) < 0.01, `비율 ${w}x${h}`);
}
assert.deepEqual(M.fitEven16x9(1120, 900), [1120, 630], '실측 2026-09-02와 일치');

// turntablePoints: 13개, 시작=현재 카메라, 전부 같은 반경, 첫=끝, heading이 중심을 향함, 한 바퀴가 2π
{
  const center = { lon: 127, lat: 37 };
  const cam = { lon: 127.001, lat: 37.0005, height: 150, pitch: -0.5 };
  const tp = M.turntablePoints(center, cam);
  assert.equal(tp.length, 13);
  approx(tp[0].lon, cam.lon, 1e-9, '시작 lon'); approx(tp[0].lat, cam.lat, 1e-9, '시작 lat');
  approx(tp[12].lon, tp[0].lon, 1e-12); approx(tp[12].lat, tp[0].lat, 1e-12);
  const r0 = distLocal(center, tp[0]);
  for (const p of tp) {
    approx(distLocal(center, p), r0, 0.5, '반경');
    assert.equal(p.height, 150); assert.equal(p.pitch, -0.5);
    const east = (center.lon - p.lon) * 111320 * Math.cos(37 * D);
    const north = (center.lat - p.lat) * 110540;
    let bearing = Math.atan2(east, north); if (bearing < 0) bearing += 2 * Math.PI;
    approx(bearing, p.heading, 1e-6, '중심을 향함');
  }
  const f = M.makePath(tp);
  approx(f(1).heading - f(0).heading, 2 * Math.PI, 1e-6, '한 바퀴 = 2π (언랩 후 연속)');
}

// compassLabel
assert.equal(M.compassLabel(0), '북');
assert.equal(M.compassLabel(90 * D), '동');
assert.equal(M.compassLabel(-45 * D), '북서');

console.log('cam-path-math.check: OK');
