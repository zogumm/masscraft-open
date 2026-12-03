// 카메라 경로 영상 — 지점을 찍어두면(또는 "한 바퀴"로 자동 생성) 그 길을 따라 카메라가 움직이며 화면을 mp4로 녹화한다.
// 계산은 cam-path-math.js(순수 함수), 여기는 뷰어·DOM·localStorage만 다룬다.
//
// 녹화 원리(실측 2026-09-02): canvas.captureStream + MediaRecorder(mp4/avc1)로 화면을 그대로 받아적는다.
// preserveDrawingBuffer:false여도 captureStream은 합성 시점에 프레임을 가져가므로 검은 화면이 안 나온다.
// 서버·ffmpeg 없이 브라우저가 mp4를 바로 만든다 → 결과는 다운로드로만 나간다(갤러리 저장은 DB 컬럼이 없어 범위 밖).
window.MC = window.MC || {};

(function () {
  const M = MC.campathMath;
  const LS_KEY = 'mc.camPath';
  const PATH_COLOR = '#facc15';   // 대지선과 같은 노랑 — 이 앱의 "편집 보조선" 색. 실선(점선은 정북일조 전용)
  const DEFAULT_SEG = 2;          // 새 구간의 기본 초. ponytail: 고정값 — 취향껏 바꾸는 입력칸이 이미 있어 더 손볼 이유 없음
  let points = [];
  let seq = 0;
  let entities = [];              // 경로선 + 지점 마커. 항상 통째로 지우고 다시 그린다 (누적 add 금지)
  let running = false, cancel = false, rafId = 0;

  const setStatus = MC.util.setStatus;
  const viewer = () => MC.engine.getViewer();
  const mapHidden = () => document.getElementById('appShell').classList.contains('map-hidden');

  // ── 저장/복원 — 기존 mc.* localStorage 관용(try/catch + 복원 시 검증). 애써 찍은 지점이 새로고침에 안 날아가게. ──
  function save() { try { localStorage.setItem(LS_KEY, JSON.stringify(points.map(({ id, ...p }) => p))); } catch { /* 저장 못 해도 동작엔 지장 없음 */ } }
  function load() {
    try {
      const arr = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      if (!Array.isArray(arr)) return;
      points = arr
        .filter(p => p && ['lon', 'lat', 'height', 'heading', 'pitch'].every(k => Number.isFinite(p[k])))
        .map(p => ({
          id: ++seq, lon: p.lon, lat: p.lat, height: p.height, heading: p.heading, pitch: p.pitch,
          seg: Number.isFinite(p.seg) && p.seg > 0 ? p.seg : DEFAULT_SEG   // 구간 초 없는 과거 저장분은 기본값으로 채움
        }));
    } catch { /* 깨진 값은 무시 */ }
  }

  // ── 카메라 상태 읽기/쓰기 — resetNorth()(cesium-engine)가 현재 카메라를 읽어 되돌리는 것과 같은 방식 ──
  function readCamera() {
    const cam = viewer().camera, c = cam.positionCartographic;
    return { lon: Cesium.Math.toDegrees(c.longitude), lat: Cesium.Math.toDegrees(c.latitude), height: c.height, heading: cam.heading, pitch: cam.pitch };
  }
  function applyCamera(p) {
    const v = viewer();
    v.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.height),
      orientation: { heading: p.heading, pitch: p.pitch, roll: 0 }
    });
    v.scene.requestRender();   // requestRenderMode가 켜져 있어 이걸 안 부르면 화면이 안 바뀐다(실측)
  }

  // ── 지도 위 경로 그리기 ──
  function clearEntities() {
    const v = viewer();
    if (v) entities.forEach(e => v.entities.remove(e));
    entities = [];
  }
  function drawPath() {
    clearEntities();
    const v = viewer();
    if (!v) return;
    // 지점 마커 + 번호. 대지 그리기(addDrawPoint)의 점 옵션에서 heightReference를 뺀 것 — 공중에 떠 있어야 한다.
    points.forEach((p, i) => entities.push(v.entities.add({
      position: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.height),
      point: {
        pixelSize: 9, color: Cesium.Color.fromCssColorString(PATH_COLOR),
        outlineColor: Cesium.Color.BLACK, outlineWidth: 1,
        disableDepthTestDistance: Number.POSITIVE_INFINITY
      },
      label: {
        text: String(i + 1), font: 'bold 12px Malgun Gothic, sans-serif', fillColor: Cesium.Color.WHITE,
        backgroundColor: Cesium.Color.fromCssColorString('#0b1210').withAlpha(0.85),
        showBackground: true, backgroundPadding: new Cesium.Cartesian2(6, 4),
        horizontalOrigin: Cesium.HorizontalOrigin.CENTER, verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -10),
        disableDepthTestDistance: Number.POSITIVE_INFINITY, scale: 0.9
      }
    })));
    // 경로선 — 실제 재생과 같은 스플라인을 샘플링하므로 미리보기와 궤적이 어긋날 수 없다.
    // drawSiteOutline의 폴리라인에서 clampToGround/classificationType을 뺀 것 — 붙이면 공중 경로가 땅에 눌어붙는다.
    if (points.length >= 2) {
      const samples = M.samplePath(points, 8);
      entities.push(v.entities.add({
        polyline: {
          positions: samples.map(s => Cesium.Cartesian3.fromDegrees(s.lon, s.lat, s.height)),
          width: 3, material: Cesium.Color.fromCssColorString(PATH_COLOR)
        }
      }));
    }
  }
  // setCaptureClean()은 이 엔티티들을 모르므로 녹화 때 여기서 직접 숨긴다.
  function setPathVisible(on) { entities.forEach(e => { e.show = on; }); }

  // ── 목록 UI — step3-export의 renderAiLayerPanel/wireAiLayerPanel 방식(innerHTML 전체 재생성 + click 위임 1개) ──
  function renderList() {
    const list = document.getElementById('camPathList');
    if (!list) return;
    if (!points.length) {
      list.innerHTML = '<div class="ai-layer-empty">화면을 맞추고 "📍 여기 추가"를 누르면<br>지점이 여기 쌓입니다</div>';
      return;
    }
    list.innerHTML = points.map((p, i) =>
      `<div class="ai-layer-row" data-id="${p.id}" title="클릭하면 이 지점으로 이동">` +
      `<span class="ai-layer-name">${i + 1} · 높이 ${Math.round(p.height)}m · ${M.compassLabel(p.heading)}</span>` +
      (i === 0 ? '<span class="ai-layer-ic" style="width:auto;color:var(--muted)">시작</span>' :
        `<input type="number" class="seg-input" min="0.5" max="60" step="0.5" value="${p.seg}" title="이 지점까지 오는 데 걸리는 초" style="width:40px">초`) +
      `<span class="ai-layer-ic" data-act="up" title="위로" style="${i === 0 ? 'opacity:.3' : ''}">▲</span>` +
      `<span class="ai-layer-ic" data-act="down" title="아래로" style="${i === points.length - 1 ? 'opacity:.3' : ''}">▼</span>` +
      `<span class="ai-layer-ic" data-act="upd" title="지금 화면으로 이 지점 갱신">⟳</span>` +
      `<span class="ai-layer-ic" data-act="del" title="삭제">✕</span></div>`
    ).join('');
    const total = document.getElementById('camPathTotal');
    if (total) total.textContent = points.length >= 2 ? `총 ${M.totalSeconds(points).toFixed(1)}초` : '';
  }
  function commit() { save(); drawPath(); renderList(); }

  function wireUI() {
    load();
    const list = document.getElementById('camPathList');
    if (list) list.addEventListener('click', e => {
      if (e.target.classList.contains('seg-input')) return;   // 입력칸 클릭(포커스)은 이동으로 안 침
      const row = e.target.closest('.ai-layer-row');
      if (!row) return;
      const id = Number(row.dataset.id);
      const act = e.target.dataset.act;
      if (act === 'del') { removePoint(id); return; }
      if (act === 'up') { movePoint(id, -1); return; }
      if (act === 'down') { movePoint(id, 1); return; }
      if (act === 'upd') { updatePoint(id); return; }
      jumpTo(id);
    });
    if (list) list.addEventListener('change', e => {
      if (!e.target.classList.contains('seg-input')) return;
      const row = e.target.closest('.ai-layer-row');
      if (row) setSeg(Number(row.dataset.id), e.target.value);
    });
    renderList();
    // 뷰어는 V-World SDK 콜백으로 나중에 생기므로, 복원한 지점의 경로선은 뷰어가 준비된 뒤 그린다.
    let tries = 0;
    (function tryDraw() {
      if (viewer()) { drawPath(); return; }
      if (++tries < 60) setTimeout(tryDraw, 500);
    })();
  }

  // ── 지점 조작 ──
  function guardMap() {
    if (!viewer()) { setStatus('먼저 지도를 불러오세요.'); return false; }
    if (mapHidden()) { setStatus('갤러리 탭에서는 할 수 없습니다. 3단계 화면에서 하세요.'); return false; }
    return true;
  }
  function addPoint() {
    if (!guardMap()) return;
    if (!MC.engine.getMassCenter()) { setStatus('먼저 대지를 확정하세요.'); return; }
    points.push({ id: ++seq, ...readCamera(), seg: DEFAULT_SEG });
    commit();
    setStatus(`지점 ${points.length}번 추가 — 화면을 옮겨서 다음 지점을 추가하세요.`);
  }
  function removePoint(id) { points = points.filter(p => p.id !== id); commit(); }
  function clearAll() { points = []; commit(); setStatus('지점을 모두 지웠습니다.'); }
  function jumpTo(id) {
    const p = points.find(x => x.id === id);
    if (p && viewer()) applyCamera(p);
  }
  // 순서만 바꾼다 — 위치·각도는 그대로. 경계에서는 조용히 무시.
  function movePoint(id, dir) {
    const i = points.findIndex(p => p.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= points.length) return;
    [points[i], points[j]] = [points[j], points[i]];
    commit();
  }
  // 지점을 지금 카메라 위치·각도로 덮어쓴다 — addPoint와 같은 WYSIWYG 캡처, 대상만 기존 지점. seg(구간 초)는 안 건드림.
  function updatePoint(id) {
    if (!guardMap()) return;
    const p = points.find(x => x.id === id);
    if (!p) return;
    Object.assign(p, readCamera());
    commit();
    setStatus('지점을 지금 화면으로 갱신했습니다.');
  }
  // 이 지점까지 오는 데 걸리는 초를 직접 지정 — 0.5~60초로 자른다.
  function setSeg(id, sec) {
    const p = points.find(x => x.id === id);
    if (!p) return;
    p.seg = Math.min(60, Math.max(0.5, Number(sec) || DEFAULT_SEG));
    commit();
  }

  // 턴테이블 = 지점 생성기. 지금 보는 각도·거리·높이에서 출발해 대지 중심을 한 바퀴 돌고 제자리로.
  function makeTurntable() {
    if (!guardMap()) return;
    const c = MC.engine.getMassCenter();
    if (!c) { setStatus('먼저 대지를 확정하세요.'); return; }
    points = M.turntablePoints({ lon: c[0], lat: c[1] }, readCamera()).map(p => ({ id: ++seq, ...p, seg: DEFAULT_SEG }));
    commit();
    setStatus('지금 보는 각도에서 출발해 대지를 한 바퀴 도는 지점 12개를 만들었습니다. ▶ 미리보기로 확인하세요.');
  }

  // ── 재생 — 미리보기·녹화 공용. 벽시계 기준이라 프레임이 떨어져도 영상 길이는 고른 초와 정확히 같다. ──
  function playPath(durationMs) {
    const f = M.makePath(points);
    return new Promise(done => {
      const t0 = performance.now();
      (function tick() {
        if (cancel) return done();
        const u = (performance.now() - t0) / durationMs;
        if (u >= 1) { applyCamera(f(1)); return done(); }
        applyCamera(f(u));
        rafId = requestAnimationFrame(tick);
      })();
    });
  }
  function totalDurationMs() { return M.totalSeconds(points) * 1000; }

  async function preview() {
    if (running) { cancel = true; return; }
    if (!guardMap()) return;
    if (points.length < 2) { setStatus('지점을 2개 이상 찍어야 미리보기를 할 수 있습니다.'); return; }
    const ssc = viewer().scene.screenSpaceCameraController;
    const btn = document.getElementById('camPathPreviewBtn');
    const bk = { inputs: ssc.enableInputs, btn: btn && btn.textContent };
    running = true; cancel = false;
    try {
      if (btn) btn.textContent = '⏹ 중단';
      ssc.enableInputs = false;
      setStatus('미리보기 재생 중… (다시 누르면 중단)');
      await playPath(totalDurationMs());
      setStatus(cancel ? '미리보기를 중단했습니다.' : '미리보기 끝. 마음에 들면 🎥 영상 녹화를 누르세요.');
    } finally {
      cancelAnimationFrame(rafId);
      ssc.enableInputs = bk.inputs;
      if (btn) btn.textContent = bk.btn;
      running = false;
    }
  }

  async function record() {
    if (running) { cancel = true; return; }
    if (!guardMap()) return;
    if (points.length < 2) { setStatus('지점을 2개 이상 찍어야 녹화할 수 있습니다.'); return; }
    const mime = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm']
      .find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
    if (!mime) { setStatus('이 브라우저는 화면 녹화를 지원하지 않습니다 (Chrome 권장).'); return; }

    const v = viewer();
    const el = document.getElementById('cesiumContainer');
    const btn = document.getElementById('camPathRecordBtn');
    const ssc = v.scene.screenSpaceCameraController;
    const bk = { w: el.style.width, h: el.style.height, inputs: ssc.enableInputs, btn: btn.textContent };
    let stream = null;
    running = true; cancel = false;
    try {
      btn.textContent = '⏹ 녹화 중단';
      // 16:9 고정. 컨테이너에 인라인 px을 주면 Cesium이 다음 프레임에 따라온다(실측). 녹화 중엔 크기가 바뀌면 안 된다.
      const [W, H] = M.fitEven16x9(window.innerWidth - 280, window.innerHeight);
      el.style.width = W + 'px'; el.style.height = H + 'px';
      if (v.resize) v.resize();
      ssc.enableInputs = false;
      MC.engine.setCaptureClean(true);   // 검볼·대지선·치수 라벨
      setPathVisible(false);             // 경로선·번호 (setCaptureClean은 이걸 모른다)

      // 예열 — 각 지점을 한 번 훑어 그 방향 타일을 미리 불러온다. 안 하면 첫 구간에 파란 미로드 타일이 찍힌다.
      for (let i = 0; i < points.length && !cancel; i++) {
        setStatus(`타일 예열 중… ${i + 1}/${points.length}`);
        applyCamera(points[i]); v.render();
        await new Promise(r => setTimeout(r, 400));   // ponytail: 튜닝 노브 — 타일이 느린 대지면 올릴 것
      }
      if (cancel) { setStatus('녹화를 중단했습니다.'); return; }
      await MC.export.waitTiles(v);
      applyCamera(points[0]); v.render();

      const chunks = [];
      stream = v.canvas.captureStream(30);
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8e6 });
      rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      rec.start();
      setStatus('녹화 중… 화면을 건드리지 마세요. (다시 누르면 중단)');
      await playPath(totalDurationMs());
      rec.stop();
      await new Promise(r => { rec.onstop = r; });
      if (cancel) { setStatus('녹화를 중단했습니다.'); return; }

      const blob = new Blob(chunks, { type: mime });
      const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
      const d = new Date(), z = n => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}`;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `masscraft_경로영상_${stamp}.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
      const note = ext === 'webm' ? ' · 이 브라우저는 mp4 녹화를 지원하지 않아 webm으로 저장했습니다' : '';
      // 화면 스타일(스케치 등)은 CSS 필터라 captureStream 밖 — 영상엔 안 담긴다. 조용히 다르게 나오면 안 되니 알린다.
      const style = MC.state.style && MC.state.style !== '포토리얼리스틱' ? ' · 화면 스타일 필터는 영상에 담기지 않습니다' : '';
      setStatus(`영상 저장됨 — ${a.download} · ${W}×${H} · ${(blob.size / 1048576).toFixed(1)}MB${note}${style}`);
    } catch (err) {
      setStatus('녹화 실패: ' + err.message);
    } finally {
      // 어떤 경로로 끝나든 화면은 반드시 원래대로. 하나라도 빠지면 앱이 16:9로 굳거나 마우스가 안 먹는다.
      cancelAnimationFrame(rafId);
      try { v.camera.lookAtTransform(Cesium.Matrix4.IDENTITY); } catch { /* 이미 풀려 있어도 무방 */ }
      ssc.enableInputs = bk.inputs;
      MC.engine.setCaptureClean(false);
      setPathVisible(true);
      el.style.width = bk.w; el.style.height = bk.h;
      try { if (v.resize) v.resize(); v.render(); } catch { /* 뷰어가 사라진 경우 */ }
      if (stream) stream.getTracks().forEach(t => t.stop());
      btn.textContent = bk.btn;
      running = false;
    }
  }

  MC.campath = { addPoint, removePoint, clearAll, jumpTo, movePoint, updatePoint, setSeg, makeTurntable, preview, record, wireUI, getPoints: () => points.map(p => ({ ...p })) };
})();
