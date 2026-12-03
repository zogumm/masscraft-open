// 카메라 경로 영상 — 순수 계산만. DOM·Cesium 의존이 없어서 Node에서 그대로 검사할 수 있다(cam-path-math.check.js).
// 지점 = { lon, lat, height, heading, pitch } — lon/lat 도(°), height m, heading/pitch 라디안. roll은 항상 0.
//
// Cesium의 CatmullRomSpline/QuaternionSpline을 안 쓰는 이유: 이 앱은 V-World SDK가 싣는 Cesium을 그대로 쓰는데
// 그 버전에 스플라인 클래스가 있는지 확인이 안 됐고(코드베이스에 용례 0건), 필요한 수식은 15줄이면 끝난다.
(function (root) {
  const TAU = Math.PI * 2;
  // 대지 규모(수백 m)에서는 지구를 평면으로 봐도 오차가 mm 단위라 상수로 충분하다.
  const M_PER_DEG_LAT = 110540;
  const M_PER_DEG_LON_EQ = 111320;

  // 5성분 벡터 [lon, lat, height, heading, pitch] 사이를 Catmull-Rom으로 잇는다. p0/p3는 접선용 이웃 지점.
  // 양 끝에서는 호출부가 p0=p1, p3=p2로 복제해 넘긴다 → 지점이 2개뿐이면 자연스럽게 직선이 된다.
  function catmullRom(p0, p1, p2, p3, t) {
    const t2 = t * t, t3 = t2 * t;
    return p1.map((_, i) => 0.5 * (
      2 * p1[i] +
      (-p0[i] + p2[i]) * t +
      (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 +
      (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3
    ));
  }

  // heading 수열을 연속으로 만든다 — 0°→350°를 340° 도는 대신 -10° 돌게. 보간 전에 반드시 거친다.
  function unwrapHeadings(hs) {
    const out = [hs[0]];
    for (let i = 1; i < hs.length; i++) {
      const d = ((hs[i] - hs[i - 1] + Math.PI) % TAU + TAU) % TAU - Math.PI;   // [-π, π)
      out.push(out[i - 1] + d);
    }
    return out;
  }

  // 두 지점 사이 실거리(m) — 로컬 평면 근사.
  function distM(a, b) {
    const lat = ((a.lat + b.lat) / 2) * Math.PI / 180;
    const dx = (b.lon - a.lon) * M_PER_DEG_LON_EQ * Math.cos(lat);
    const dy = (b.lat - a.lat) * M_PER_DEG_LAT;
    return Math.hypot(dx, dy, b.height - a.height);
  }

  // 누적 시간을 [0,1]로 정규화한 시간축.
  // 도착 지점(i>=1)마다 seg(그 구간에 쓸 초)가 다 있으면 그 값을 그대로 쓰고 — 사용자가 구간별 속도를 지정한 경우.
  // 하나라도 없으면(과거 저장분 등) 거리 비례로 등속 배분한다 — 기존 동작 그대로.
  function buildTimeline(points) {
    const useSeg = points.length > 1 && points.slice(1).every(p => Number.isFinite(p.seg) && p.seg > 0);
    const acc = [0];
    for (let i = 1; i < points.length; i++) acc.push(acc[i - 1] + (useSeg ? points[i].seg : distM(points[i - 1], points[i])));
    const total = acc[acc.length - 1] || 1;
    return acc.map(v => v / total);
  }

  // 구간별 seg(초)의 합 = 영상 전체 길이. seg가 없는 지점은 0으로 친다(하위 호환 — 그런 경우 호출부가 별도 길이를 써야 함).
  function totalSeconds(points) {
    if (!points || points.length < 2) return 0;
    return points.slice(1).reduce((s, p) => s + (Number.isFinite(p.seg) && p.seg > 0 ? p.seg : 0), 0);
  }

  // 경로 전체를 함수 하나로: u∈[0,1] → {lon,lat,height,heading,pitch}. 지점이 2개 미만이면 null.
  // 미리보기 선(samplePath)과 실제 재생이 같은 이 함수를 쓰므로 둘이 어긋날 수 없다.
  function makePath(points) {
    if (!points || points.length < 2) return null;
    const hs = unwrapHeadings(points.map(p => p.heading));
    const vecs = points.map((p, i) => [p.lon, p.lat, p.height, hs[i], p.pitch]);
    const times = buildTimeline(points);
    const at = i => vecs[Math.max(0, Math.min(vecs.length - 1, i))];   // 끝점 복제
    return function evaluate(u) {
      u = Math.max(0, Math.min(1, u));
      let k = 0;
      while (k < times.length - 2 && u >= times[k + 1]) k++;
      const span = times[k + 1] - times[k] || 1;
      const v = catmullRom(at(k - 1), at(k), at(k + 1), at(k + 2), (u - times[k]) / span);
      return { lon: v[0], lat: v[1], height: v[2], heading: v[3], pitch: v[4] };
    };
  }

  // 미리보기 선용 샘플 — 구간당 perSeg개. 시간축이 거리 비례라 샘플 간격도 거리 기준으로 고르다.
  function samplePath(points, perSeg = 8) {
    const f = makePath(points);
    if (!f) return [];
    const n = (points.length - 1) * perSeg;
    const out = [];
    for (let i = 0; i <= n; i++) out.push(f(i / n));
    return out;
  }

  // 16:9를 창 안에 맞춘다. H.264는 짝수 해상도만 받으므로 둘 다 짝수로 내린다(실측 2026-09-02:
  // resolutionScale로 키우면 1680×945처럼 홀수가 나와 mp4가 깨진다 — 그래서 컨테이너 px을 직접 잡는다).
  function fitEven16x9(availW, availH) {
    let w = Math.min(availW, Math.floor(availH * 16 / 9));
    w -= w % 2;
    if (w < 640) return [640, 360];
    let h = Math.round(w * 9 / 16);
    h -= h % 2;
    return [w, h];
  }

  // 턴테이블 = 지점 생성기. center 주위를 현재 카메라의 거리·높이·pitch 그대로 유지하며 n등분하고,
  // 마지막에 첫 지점을 한 번 더 붙여 루프를 닫는다(n+1개). 시작 지점 = 지금 카메라 위치.
  function turntablePoints(center, cam, n = 12) {
    const mLon = M_PER_DEG_LON_EQ * Math.cos(center.lat * Math.PI / 180);
    const east = (cam.lon - center.lon) * mLon;
    const north = (cam.lat - center.lat) * M_PER_DEG_LAT;
    const r = Math.max(Math.hypot(east, north), 10);      // 바로 위에서 내려다보는 중이면 최소 반경
    const theta0 = Math.atan2(east, north);              // 중심에서 카메라를 보는 방위 (북=0, 시계방향)
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const th = theta0 + (i % n) * TAU / n;
      pts.push({
        lon: center.lon + r * Math.sin(th) / mLon,
        lat: center.lat + r * Math.cos(th) / M_PER_DEG_LAT,
        height: cam.height,
        heading: ((th + Math.PI) % TAU + TAU) % TAU,      // 중심을 바라봄
        pitch: cam.pitch
      });
    }
    return pts;
  }

  // 목록에 보여줄 8방위 한글 라벨.
  const DIRS = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
  function compassLabel(heading) {
    const h = ((heading % TAU) + TAU) % TAU;
    return DIRS[Math.round(h / (TAU / 8)) % 8];
  }

  const api = { catmullRom, unwrapHeadings, buildTimeline, totalSeconds, makePath, samplePath, fitEven16x9, turntablePoints, compassLabel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;   // Node 검사용
  else { root.MC = root.MC || {}; root.MC.campathMath = api; }
})(typeof window !== 'undefined' ? window : globalThis);
