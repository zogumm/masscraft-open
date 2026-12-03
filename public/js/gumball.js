// public/js/gumball.js — 3D 이동/회전/스케일 위젯(검볼). Cesium 표준 엔티티+피킹만 쓰고 외부
// 라이브러리 없음. cesium-engine.js와는 attach/detach/refresh + onDrag 콜백으로만 통신한다.
window.Gumball = (function () {
  let viewer = null;
  let entities = [];
  let onDragCb = null;
  let currentFrame = null;
  let currentExtent = null;
  let handler = null;
  let occluderCb = null;
  let dragState = null;
  let shiftHeld = false;
  document.addEventListener('keydown', e => { if (e.key === 'Shift') shiftHeld = true; });
  document.addEventListener('keyup', e => { if (e.key === 'Shift') shiftHeld = false; });
  window.addEventListener('blur', () => { shiftHeld = false; });
  let cmdHeld = false;
  document.addEventListener('keydown', e => { if (e.key === 'Meta' || e.key === 'Control') cmdHeld = true; });
  document.addEventListener('keyup', e => { if (e.key === 'Meta' || e.key === 'Control') cmdHeld = false; });
  window.addEventListener('blur', () => { cmdHeld = false; });
  let gumballPivotOffset = { x: 0, y: 0, z: 0 };
  let numericPopupEl = null;
  const NUMERIC_KINDS = ['ROTATE', 'ROTATE_X', 'ROTATE_Y', 'SCALE_FWD', 'SCALE_RIGHT', 'SCALE_UP'];

  const HANDLE_COLORS = {
    RIGHT: Cesium.Color.fromCssColorString('#e05c5c'),
    FWD: Cesium.Color.fromCssColorString('#5cc26c'),
    UP: Cesium.Color.fromCssColorString('#5c8ce0'),
    ROTATE: Cesium.Color.fromCssColorString('#e0c85c'),
    ROTATE_X: Cesium.Color.fromCssColorString('#e07c5c'),
    ROTATE_Y: Cesium.Color.fromCssColorString('#8ce05c')
  };
  function colorFor(kind) {
    if (kind.endsWith('RIGHT')) return HANDLE_COLORS.RIGHT;
    if (kind.endsWith('FWD')) return HANDLE_COLORS.FWD;
    if (kind.endsWith('UP')) return HANDLE_COLORS.UP;
    if (kind === 'ROTATE_X') return HANDLE_COLORS.ROTATE_X;
    if (kind === 'ROTATE_Y') return HANDLE_COLORS.ROTATE_Y;
    return HANDLE_COLORS.ROTATE;
  }

  // 회전 링 3개가 공유하는 (평면법선, 각도기준축2개) 테이블. intersectHorizontal/horizontalAngle은
  // 이름과 달리 이미 임의의 축 조합을 받으므로 이 테이블만으로 링 3개를 재사용해서 처리한다.
  const ROTATE_AXES = {
    ROTATE:   { normal: 'up',    basis: ['right', 'fwd'] },   // heading
    ROTATE_X: { normal: 'fwd',   basis: ['right', 'up'] },    // pitch — Cesium HPR.pitch rotates about FWD axis (verified numerically)
    ROTATE_Y: { normal: 'right', basis: ['fwd', 'up'] }       // roll — Cesium HPR.roll rotates about RIGHT axis (verified numerically)
  };

  const PLANE_HANDLES = {
    CONSTRAIN_XY: { normal: 'up', axes: ['right', 'fwd'] },
    CONSTRAIN_YZ: { normal: 'right', axes: ['fwd', 'up'] },
    CONSTRAIN_XZ: { normal: 'fwd', axes: ['right', 'up'] }
  };

  function localToWorld(x, y, z) {
    return Cesium.Matrix4.multiplyByPoint(
      currentFrame,
      new Cesium.Cartesian3(x + gumballPivotOffset.x, y + gumballPivotOffset.y, z + gumballPivotOffset.z),
      new Cesium.Cartesian3()
    );
  }

  function frameAxis(colIndex) {
    // colIndex: 0=RIGHT(local X), 1=FWD(local Y), 2=UP(local Z)
    const col = Cesium.Matrix4.getColumn(currentFrame, colIndex, new Cesium.Cartesian4());
    return Cesium.Cartesian3.normalize(new Cesium.Cartesian3(col.x, col.y, col.z), new Cesium.Cartesian3());
  }

  function frameOrigin() {
    return Cesium.Matrix4.getTranslation(currentFrame, new Cesium.Cartesian3());
  }

  function intersectHorizontal(screenPos, origin, upDir) {
    const ray = viewer.camera.getPickRay(screenPos);
    if (!ray) return null;
    const plane = Cesium.Plane.fromPointNormal(origin, upDir);
    // ⚠ rayPlane은 '교차 지점(Cartesian3)'을 돌려준다 — 광선을 따라간 거리 t가 아니다.
    // 예전 코드는 이걸 t로 착각해 isFinite(t)로 검사했는데, 객체를 숫자로 변환하면 언제나 NaN이라
    // 이 함수가 항상 null을 반환했다. 그 결과 회전(ROTATE*)·평면핸들(CONSTRAIN_*)·수평 이동/스케일
    // 드래그가 통째로 동작하지 않았다(수직 UP 계열만 closestPointOnVertical을 써서 살아 있었음).
    const point = Cesium.IntersectionTests.rayPlane(ray, plane);
    // NaN 좌표가 massOverride.offsetE/N에 누적되면 Cesium 렌더링이 "Invalid array length"로 통째로
    // 멈추므로, 원래 가드의 의도대로 좌표 성분을 직접 검사한다.
    if (!point || !isFinite(point.x) || !isFinite(point.y) || !isFinite(point.z)) return null;
    return point;
  }

  // 마우스 광선과, origin을 지나는 수직선(upDir 방향) 사이의 최근접점.
  // 두 3D 직선 사이 최근접점 공식(대수적으로 유도된 표준식) — a,c는 두 방향벡터가 단위벡터라 1.
  function closestPointOnVertical(screenPos, origin, upDir) {
    const ray = viewer.camera.getPickRay(screenPos);
    if (!ray) return null;
    const w0 = Cesium.Cartesian3.subtract(origin, ray.origin, new Cesium.Cartesian3());
    const b = Cesium.Cartesian3.dot(upDir, ray.direction);
    const d = Cesium.Cartesian3.dot(upDir, w0);
    const e = Cesium.Cartesian3.dot(ray.direction, w0);
    const denom = 1 - b * b;
    if (Math.abs(denom) < 1e-9) return null; // 광선이 UP축과 거의 평행 — 드물지만 이번 틱은 건너뜀
    const t = (b * e - d) / denom;
    if (!isFinite(t)) return null;
    return Cesium.Cartesian3.add(origin, Cesium.Cartesian3.multiplyByScalar(upDir, t, new Cesium.Cartesian3()), new Cesium.Cartesian3());
  }

  function horizontalAngle(worldPoint, origin, rightDir, fwdDir) {
    const delta = Cesium.Cartesian3.subtract(worldPoint, origin, new Cesium.Cartesian3());
    const x = Cesium.Cartesian3.dot(delta, rightDir);
    const y = Cesium.Cartesian3.dot(delta, fwdDir);
    return Math.atan2(x, y);
  }

  // 드래그 시작 시점에 기준 원점/축을 한 번 스냅샷 떠서 dragState에 고정해둔다 — 매 틱마다
  // frameAxis()/frameOrigin()을 다시 읽으면, refresh()가 드래그 도중 currentFrame을 회전시켜
  // 버린(각 틱이 이미 움직인 프레임을 기준으로 각도를 재는) 폭주 버그가 재발한다.
  function startDrag(kind, screenPos) {
    const origin = frameOrigin();
    const right = frameAxis(0);
    const fwd = frameAxis(1);
    const up = frameAxis(2);
    const axesMap = { right, fwd, up };
    dragState = { kind, origin, right, fwd, up, startScreen: { x: screenPos.x, y: screenPos.y }, moved: false };
    if (kind === 'UP' || kind === 'SCALE_UP') {
      dragState.last = closestPointOnVertical(screenPos, origin, up);
      if (kind === 'SCALE_UP' && shiftHeld) dragState.uniformScale = true;
      if (kind === 'UP' && cmdHeld) dragState.widgetOnly = true;
    } else if (ROTATE_AXES[kind]) {
      const { normal, basis } = ROTATE_AXES[kind];
      const pivotOrigin = localToWorld(0, 0, 0); // Cmd로 검볼(위젯)만 옮겼으면 그 위치를 회전 중심으로 써야 그려진 링과 각도 계산이 일치한다
      const p = intersectHorizontal(screenPos, pivotOrigin, axesMap[normal]);
      if (!p) { dragState = null; return; } // 시작점을 못 구하면 드래그 자체를 취소
      dragState.rotateAxes = { origin: pivotOrigin, normal: axesMap[normal], basisA: axesMap[basis[0]], basisB: axesMap[basis[1]] };
      dragState.lastAngle = horizontalAngle(p, pivotOrigin, axesMap[basis[0]], axesMap[basis[1]]);
    } else if (PLANE_HANDLES[kind]) {
      const { normal, axes } = PLANE_HANDLES[kind];
      dragState.planeAxes = { normal: axesMap[normal], a: axes[0], b: axes[1], aVec: axesMap[axes[0]], bVec: axesMap[axes[1]] };
      dragState.last = intersectHorizontal(screenPos, origin, axesMap[normal]);
    } else {
      dragState.last = intersectHorizontal(screenPos, origin, up);
      if (kind.startsWith('SCALE_') && shiftHeld) dragState.uniformScale = true;
      if ((kind === 'FWD' || kind === 'RIGHT') && cmdHeld) dragState.widgetOnly = true;
    }
    viewer.scene.screenSpaceCameraController.enableInputs = false;
  }

  function updateDrag(screenPos) {
    if (!dragState) return;
    if (Math.abs(screenPos.x - dragState.startScreen.x) > 4 || Math.abs(screenPos.y - dragState.startScreen.y) > 4) {
      dragState.moved = true;
    }
    const { kind, origin, right, fwd, up } = dragState;
    if (kind === 'UP' || kind === 'SCALE_UP') {
      const p = closestPointOnVertical(screenPos, origin, up);
      if (!p) return;
      if (dragState.last) {
        const delta = Cesium.Cartesian3.dot(Cesium.Cartesian3.subtract(p, dragState.last, new Cesium.Cartesian3()), up);
        if (dragState.widgetOnly) { gumballPivotOffset.z += delta; draw(); }
        else if (onDragCb) onDragCb(dragState.uniformScale ? kind + '_UNIFORM' : kind, delta);
      }
      dragState.last = p;
    } else if (ROTATE_AXES[kind]) {
      const { origin: pivotOrigin, normal, basisA, basisB } = dragState.rotateAxes;
      const p = intersectHorizontal(screenPos, pivotOrigin, normal);
      if (!p) return;
      const angle = horizontalAngle(p, pivotOrigin, basisA, basisB);
      let delta = angle - dragState.lastAngle;
      if (delta > Math.PI) delta -= Cesium.Math.TWO_PI;
      if (delta < -Math.PI) delta += Cesium.Math.TWO_PI;
      dragState.lastAngle = angle;
      // atan2(x,y)는 시계방향 양수라 부호를 뒤집는다 — heading/pitch/roll 부호는 최종 리뷰에서 대수적으로 전부 재검증 완료.
      if (onDragCb) onDragCb(kind, -Cesium.Math.toDegrees(delta));
    } else if (PLANE_HANDLES[kind]) {
      const { normal, a, b, aVec, bVec } = dragState.planeAxes;
      const p = intersectHorizontal(screenPos, origin, normal);
      if (!p) return;
      if (dragState.last) {
        const diff = Cesium.Cartesian3.subtract(p, dragState.last, new Cesium.Cartesian3());
        const da = Cesium.Cartesian3.dot(diff, aVec);
        const db = Cesium.Cartesian3.dot(diff, bVec);
        // 두 축을 한 번에 반영하되, 첫 콜백은 매스 전체 재생성을 건너뛰고(3번째 인자 true) 두 번째
        // 콜백에서만 갱신 — 매 마우스무브마다 매스+검볼을 두 번씩 다시 그리는 렉을 없앤다.
        if (onDragCb) { onDragCb(a.toUpperCase(), da, true); onDragCb(b.toUpperCase(), db); }
      }
      dragState.last = p;
    } else {
      const p = intersectHorizontal(screenPos, origin, up);
      if (!p) return;
      if (dragState.last) {
        const dir = kind.endsWith('RIGHT') ? right : fwd;
        const delta = Cesium.Cartesian3.dot(Cesium.Cartesian3.subtract(p, dragState.last, new Cesium.Cartesian3()), dir);
        if (dragState.widgetOnly) {
          if (kind === 'RIGHT') gumballPivotOffset.x += delta; else gumballPivotOffset.y += delta;
          draw();
        } else if (onDragCb) onDragCb(dragState.uniformScale ? kind + '_UNIFORM' : kind, delta);
      }
      dragState.last = p;
    }
  }

  function endDrag() {
    if (!dragState) return;
    dragState = null;
    if (viewer) viewer.scene.screenSpaceCameraController.enableInputs = true;
  }

  function removeNumericPopup() {
    if (numericPopupEl) {
      numericPopupEl.remove();
      numericPopupEl = null;
      if (viewer && !dragState) viewer.scene.screenSpaceCameraController.enableInputs = true;
    }
  }

  function showNumericPopup(kind, screenPos) {
    removeNumericPopup();
    const input = document.createElement('input');
    input.type = 'number';
    input.step = kind.startsWith('SCALE') ? '0.1' : '1';
    const r = viewer.scene.canvas.getBoundingClientRect();
    input.style.cssText = `position:fixed;left:${r.left + screenPos.x}px;top:${r.top + screenPos.y}px;width:70px;
      z-index:9999;font-size:12px;padding:2px 4px;border-radius:4px;border:1px solid #888;background:#fff;color:#111`;
    document.body.appendChild(input);
    input.focus();
    input.select();
    if (viewer) viewer.scene.screenSpaceCameraController.enableInputs = false;
    const commit = () => {
      const v = parseFloat(input.value);
      if (isFinite(v) && onDragCb) onDragCb(kind + '_SET', v);
      removeNumericPopup();
    };
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') commit();
      if (e.key === 'Escape') { input.removeEventListener('blur', commit); removeNumericPopup(); }
    });
    input.addEventListener('blur', commit);
    numericPopupEl = input;
  }

  // 검볼은 매스 부피 '안'에 들어가는 부분이 많다 — 화살표 밑동은 매스 중심에서 출발하고, 회전 링도
  // 반지름이 매스 대각선보다 작아 대부분 박스 안쪽에 있다. scene.pick은 그 지점의 '맨 앞' 물체
  // 하나만 돌려주므로 항상 반투명 매스 박스가 먼저 잡혀서 핸들을 쥘 수가 없었다.
  // drillPick으로 그 지점에 겹친 물체들을 앞에서부터 훑어, 매스에 가려져 있어도 검볼 핸들을 찾아낸다.
  // limit=16은 매스 구성 엔티티(박스+층선+라벨 ≈7개)를 넉넉히 넘겨 핸들까지 닿는 값.
  // ⚠ drillPick은 limit을 반드시 준다. limit 없이 부르면 OSM 3D 건물 타일셋까지 끝까지 훑느라
  // 렌더러가 통째로 멈춘다(실측 확인). limit=16이면 실측 ≈13ms로 mousedown 한 번에 충분히 싸다.
  function pickHandleKind(screenPos) {
    // GLB 모델은 벽·창틀 등 한 픽셀에 겹치는 면이 많아 drillPick(제한 16)이 다 못 뚫는다
    // (스케일 핸들만 잡히던 실측 버그 — 스케일 핸들만 모델 바깥에 있어서 안 걸렸었다).
    // 모델을 잠깐 숨기고 한 번 pick하면 핸들이 바로 최전방이 된다 — scene.pick은 화면에
    // 그리지 않고 별도 피킹 패스만 그 자리에서 렌더하므로 눈에 깜빡임 없이 안전하다.
    const occluder = occluderCb && occluderCb();
    if (occluder) {
      const wasShown = occluder.show;
      occluder.show = false;
      const hit = viewer.scene.pick(screenPos);
      occluder.show = wasShown;
      if (hit && hit.id && hit.id.gumballHandle) return hit.id.gumballHandle;
    }
    // 검볼이 매스보다 앞에 있는 흔한 경우는 값싼 scene.pick(실측 ≈3ms)으로 끝내고,
    // 매스에 가려졌을 때만 drillPick(≈13ms)으로 뒤쪽까지 훑는다.
    const front = viewer.scene.pick(screenPos);
    if (front && front.id && front.id.gumballHandle) return front.id.gumballHandle;
    const hits = viewer.scene.drillPick(screenPos, 16);
    for (const h of hits) {
      const kind = h && h.id && h.id.gumballHandle;
      if (kind) return kind;
    }
    return null;
  }

  function setupHandler() {
    if (handler) return;
    handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction(evt => {
      const kind = pickHandleKind(evt.position);
      if (kind) startDrag(kind, evt.position);
    }, Cesium.ScreenSpaceEventType.LEFT_DOWN);
    handler.setInputAction(evt => { if (dragState) updateDrag(evt.endPosition); }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    handler.setInputAction(() => {
      const st = dragState;
      endDrag();
      if (st && !st.moved && NUMERIC_KINDS.includes(st.kind)) {
        showNumericPopup(st.kind, st.startScreen);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_UP);
    // 드래그 중 마우스가 캔버스 밖으로 나가 LEFT_UP을 못 받는 경우의 폴백 —
    // 카메라 조작이 영구히 꺼진 채 남는 사고를 막는다.
    document.addEventListener('mouseup', endDrag);
  }

  function clearEntities() {
    entities.forEach(e => viewer.entities.remove(e));
    entities = [];
  }

  function addArrow(kind, tipLocal) {
    const start = localToWorld(0, 0, currentExtent.midZ);
    const end = localToWorld(tipLocal[0], tipLocal[1], tipLocal[2]);
    // 라이노 검볼처럼 끝을 삼각 화살촉으로 — 별도 tip 엔티티 대신 Cesium 내장
    // PolylineArrowMaterialProperty를 써서 선 자체가 화살촉으로 끝나게 한다.
    const line = viewer.entities.add({
      polyline: {
        positions: [start, end], width: 3,
        material: new Cesium.PolylineArrowMaterialProperty(colorFor(kind)),
        // 매스에 가려진 구간도 어디를 쥐면 되는지 보여야 해서 너무 흐리지 않게 둔다(0.35→0.55).
        depthFailMaterial: new Cesium.PolylineArrowMaterialProperty(colorFor(kind).withAlpha(0.55))
      }
    });
    line.gumballHandle = kind;
    entities.push(line);
  }

  // 원점에서 점선으로 이어진 납작한 사각 핸들(스케일/평면). 화살표와 같은 직선 위에 두면 점선이
  // 화살표 선 밑에 완전히 가려 안 보이므로, 다른 축 성분을 살짝 섞어 각도를 벌린다(draw()에서).
  function addDashedSpoke(worldPos, color) {
    const origin = localToWorld(0, 0, currentExtent.midZ);
    const e = viewer.entities.add({
      polyline: {
        positions: [origin, worldPos], width: 1,
        material: new Cesium.PolylineDashMaterialProperty({ color: color, dashLength: 8 })
      }
    });
    entities.push(e);
  }

  function addScaleHandle(kind, localPos) {
    const pos = localToWorld(localPos[0], localPos[1], localPos[2]);
    addDashedSpoke(pos, colorFor(kind));
    const e = viewer.entities.add({
      position: pos,
      box: { dimensions: new Cesium.Cartesian3(1.6, 1.6, 0.12), material: colorFor(kind), outline: true, outlineColor: Cesium.Color.WHITE, disableDepthTestDistance: Number.POSITIVE_INFINITY }
    });
    e.gumballHandle = kind;
    entities.push(e);
  }

  function addPlaneHandle(kind, localPos) {
    const pos = localToWorld(localPos[0], localPos[1], localPos[2]);
    const grayHandle = Cesium.Color.fromCssColorString('#c8c8c8').withAlpha(0.75);
    addDashedSpoke(pos, grayHandle);
    const e = viewer.entities.add({
      position: pos,
      box: { dimensions: new Cesium.Cartesian3(2, 2, 0.12), material: grayHandle, outline: true, outlineColor: Cesium.Color.WHITE, disableDepthTestDistance: Number.POSITIVE_INFINITY }
    });
    e.gumballHandle = kind;
    entities.push(e);
  }

  // 라이노 검볼처럼 링을 완전한 원이 아니라, 아래로 처지는 절반짜리 활 모양(bowl)으로 그린다 —
  // upDir(로컬 UP축)과 반대 방향으로 가장 많이 치우친 지점을 찾아 그 주변 ~200도만 그린다.
  // 카메라 위치에 따라 실시간으로 다시 계산하지는 않는다(매 프레임 재계산은 추가 성능비용 대비
  // 얻는 게 적다고 판단) — 지도 시점상 대개 위에서 내려다보므로 이 고정 규칙으로도 대부분 맞다.
  function addRotationRing(kind, basisA, basisB, upDir, radius) {
    const n = 64, samples = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Cesium.Math.TWO_PI;
      const localOffset = Cesium.Cartesian3.add(
        Cesium.Cartesian3.multiplyByScalar(basisA, radius * Math.sin(a), new Cesium.Cartesian3()),
        Cesium.Cartesian3.multiplyByScalar(basisB, radius * Math.cos(a), new Cesium.Cartesian3()),
        new Cesium.Cartesian3()
      );
      samples.push({ offset: localOffset, drop: -Cesium.Cartesian3.dot(localOffset, upDir) });
    }
    let nearest = 0;
    for (let j = 1; j < n; j++) if (samples[j].drop > samples[nearest].drop) nearest = j;
    const span = Math.round(n * 0.56);
    const origin = localToWorld(0, 0, currentExtent.midZ);
    const positions = [];
    for (let k = -Math.round(span / 2); k <= Math.round(span / 2); k++) {
      const idx = ((nearest + k) % n + n) % n;
      positions.push(Cesium.Cartesian3.add(origin, samples[idx].offset, new Cesium.Cartesian3()));
    }
    const color = colorFor(kind);
    const e = viewer.entities.add({ polyline: { positions, width: 1.5, material: color, depthFailMaterial: color.withAlpha(0.55) } });
    e.gumballHandle = kind;
    entities.push(e);
  }

  function draw() {
    clearEntities();
    addArrow('FWD', [0, currentExtent.halfDepth + 4, currentExtent.midZ]);
    addArrow('RIGHT', [currentExtent.halfWidth + 4, 0, currentExtent.midZ]);
    addArrow('UP', [0, 0, currentExtent.midZ + currentExtent.halfHeight + 4]);
    const axesMap = { right: frameAxis(0), fwd: frameAxis(1), up: frameAxis(2) };
    // 링 반지름을 전체 최대 치수(halfWidth/halfDepth/halfHeight 중 최대)가 아니라 그 링이 실제로
    // 걸쳐 있는 두 축의 평균으로 잡는다 — 안 그러면 세로로 긴 건물의 가로면 회전 링이 필요 이상
    // 크게 부풀어 "검볼이 건물보다 훨씬 크다"는 인상을 준다.
    const extentFor = { right: currentExtent.halfWidth, fwd: currentExtent.halfDepth, up: currentExtent.halfHeight };
    for (const [kind, { basis }] of Object.entries(ROTATE_AXES)) {
      const radius = (extentFor[basis[0]] + extentFor[basis[1]]) / 2 + 1.5;
      addRotationRing(kind, axesMap[basis[0]], axesMap[basis[1]], axesMap.up, radius);
    }
    addScaleHandle('SCALE_FWD', [currentExtent.halfWidth * 0.5, currentExtent.halfDepth + 2, currentExtent.midZ]);
    addScaleHandle('SCALE_RIGHT', [currentExtent.halfWidth + 2, 0, currentExtent.midZ + currentExtent.halfHeight * 0.55]);
    addScaleHandle('SCALE_UP', [0, -currentExtent.halfDepth * 0.5, currentExtent.midZ + currentExtent.halfHeight + 2]);
    // 매스 부피 안쪽에 두면 박스 본체에 가려 피킹이 잘 안 돼서(클릭이 안 먹음), 세 핸들 다
    // 박스 바깥 모서리 쪽으로 뺀다.
    addPlaneHandle('CONSTRAIN_XY', [currentExtent.halfWidth * 1.15, currentExtent.halfDepth * 1.15, currentExtent.midZ]);
    addPlaneHandle('CONSTRAIN_YZ', [0, currentExtent.halfDepth * 1.15, currentExtent.midZ + currentExtent.halfHeight * 1.15]);
    addPlaneHandle('CONSTRAIN_XZ', [currentExtent.halfWidth * 1.15, 0, currentExtent.midZ + currentExtent.halfHeight * 1.15]);
    // 다시 그릴 때마다 새 엔티티라 숨김이 풀린다 — "검볼 숨기기" 상태를 여기서 다시 입힌다.
    if (!visible) entities.forEach(e => { e.show = false; });
  }

  function attach(v, frame, extent, onDrag, getOccluder) {
    viewer = v;
    currentFrame = frame;
    currentExtent = extent;
    onDragCb = onDrag;
    occluderCb = getOccluder || null;
    if (!frame || !extent) return;
    draw();
    setupHandler();
  }

  function detach() {
    endDrag();
    removeNumericPopup();
    if (handler) { handler.destroy(); handler = null; document.removeEventListener('mouseup', endDrag); }
    if (viewer) clearEntities();
    viewer = null; currentFrame = null; currentExtent = null; onDragCb = null; occluderCb = null;
    gumballPivotOffset = { x: 0, y: 0, z: 0 };
  }

  function refresh(frame, extent) {
    if (!viewer) return;
    currentFrame = frame;
    if (extent) currentExtent = extent;
    if (!currentFrame || !currentExtent) return;
    draw();
  }

  // 캡처 순간에만 검볼을 잠깐 숨기는 용도 — attach 상태는 그대로 유지된다.
  let visible = true;
  function setVisible(v) {
    visible = v;
    entities.forEach(e => { e.show = v; });
  }

  return { attach, detach, refresh, setVisible };
})();
