// V-World WebGL 3D 지도 API + Cesium 엔진 — 대지 선택/그리기, 3D 건물 끄기, 매스 배치
// 기존 d:/ai/vworld_3d_review.html의 로직을 MassCraft 네임스페이스로 이식/확장한 것.
//
// V-World의 vw.Map SDK는 내부적으로 순정 Cesium.Viewer를 그대로 감싸서 쓰지만,
// 공개 접근자가 없어 map._wsViewer로 직접 꺼내야 한다(실측 확인 — SDK 내부 필드명이라
// 향후 SDK 버전이 올라가면 깨질 수 있음, 그때는 map 객체를 콘솔에 찍어 다시 찾을 것).
window.MC = window.MC || {};

(function () {
  const API_KEY = 'YOUR_VWORLD_API_KEY';
  const FLOOR_HEIGHT = 3; // 층고 입력이 비어있을 때의 기본값(m)

  let viewer = null;
  let vwMap = null;
  let massEntities = [];
  let massEntity = null; // 본체 매스만 (카메라 프리셋 대상)
  let baseLayerRef = null;
  let cadastralLayerRef = null;
  let hiddenBuildingFeatures = [];
  const massOverride = { rotation: 0, pitch: 0, roll: 0, offsetE: 0, offsetN: 0, offsetZ: 0, source: 'box', scale: 1 };
  let glbModel = null;
  let glbFileName = null;
  let glbLoading = false;
  let glbLocalCenter = null; // 모델 원본 좌표계에서의 중심(라이노/스케치업 내보내기 원점이 건물과 동떨어진 경우 보정용)
  let gumballAttached = false;
  let stackedMassData = null; // handoff 매스 재렌더용 원본(rings/floorRefs/fh/center) — 이동/회전 시 다시 씀

  let captureMode = '현재뷰';
  let siteMode = 'select'; // 'select' | 'draw'
  // 지도 클릭이 "대지 만들기" 편집에 쓰이는 동안만 true. 대지 확정을 누르면 false가 되어
  // 이후의 지도 클릭(카메라 조작, 건물 확인 등)이 대지 편집과 섞이지 않는다 — 레이어 분리의 핵심.
  let siteEditing = false;
  let clickHideMode = false; // 켜져 있으면 지도 클릭으로 건물을 하나씩 숨긴다 (② 레이어 전용)
  let siteEntity = null;
  let siteOutlineEntity = null;
  let siteGeometry = null; // {type:'Polygon', coordinates:[[[lon,lat],...]]}
  let siteAddress = null;
  let siteVisible = true;
  let gumballVisible = true;
  let pendingParcelFeature = null; // '대지 선택' 모드에서 마지막으로 조회된 후보 필지
  let drawPoints = []; // '대지 그리기' 모드에서 찍은 점들 [[lon,lat],...]
  let drawPreviewEntities = [];

  // 다른 단계(step2/step3)가 참조할 공유 상태
  MC.state = {
    address: null, zoneName: null, area: 0, bcr: 0, far: 0,
    floors: 0, height: 0, gfa: 0, footprint: 0, captureMode: '현재뷰',
    editingCaptureId: null
  };

  const $ = id => document.getElementById(id);

  function init() {
    const options = {
      mapId: 'cesiumContainer',
      initPosition: new vw.CameraPosition(
        new vw.CoordZ(127.6, 36.3, 900000),
        new vw.Direction(0, -90, 0)
      ),
      logo: false,
      navigation: false // 우리가 만든 우측 커스텀 툴바(방위·확대·전체화면)로 대체 — SDK 기본 네비게이션 클러스터와 위치가 겹쳐 클릭이 가로채이는 문제가 있었음
    };

    vw.ws3dInitCallBack = onViewerReady;

    vwMap = new vw.Map();
    vwMap.setOption(options);
    vwMap.start();
  }

  function onViewerReady() {
    // vw.Map은 순정 Cesium.Viewer를 내부적으로 감싸서 쓰는데 공개 접근자가 없어
    // map._wsViewer로 직접 꺼낸다 (실측 확인, SDK 버전 업 시 재확인 필요 — 상단 주석 참고).
    viewer = vwMap._wsViewer;

    cadastralLayerRef = viewer.imageryLayers.addImageryProvider(
      new Cesium.WebMapServiceImageryProvider({
        url: `/api/vworld/wms`,
        layers: 'lp_pa_cbnd_bubun',
        parameters: { transparent: true, format: 'image/png', key: API_KEY, version: '1.3.0' }
      })
    );
    cadastralLayerRef.alpha = 0.55;

    $('btn-base').classList.remove('active');
    $('btn-sat').classList.add('active');

    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction(async evt => {
      if (captureMode !== '건물합성') return;

      // ② 레이어: 클릭으로 끄기 모드가 켜져 있으면 클릭한 건물을 하나씩 숨긴다.
      if (clickHideMode) { hideBuildingAtScreenPos(evt.position); return; }

      // ① 레이어: 대지 편집 중일 때만 지도 클릭을 소비한다. 확정 후에는 클릭이 대지에
      // 영향을 주지 않아 건물 끄기·매스 단계와 꼬이지 않는다.
      if (!siteEditing) { handleMassClick(evt.position); return; }

      const lonlat = pickGroundLonLat(evt.position);
      if (!lonlat) return;
      const [lon, lat] = lonlat;

      if (siteMode === 'draw') addDrawPoint(lon, lat);
      else await pickParcelCandidate(lon, lat);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    $('searchInput').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
    $('searchInput').addEventListener('focus', () => { if (!$('searchInput').value.trim()) showRecentDropdown(); });
    document.addEventListener('click', e => {
      if (!e.target.closest('.search-row') && !e.target.closest('#searchDropdown')) closeDropdown();
    });

    viewer.scene.postRender.addEventListener(updateCompass);

    // ③ 매스 입력값(가로/세로/층수/층고/회전)을 바꾸면 이미 올라간 매스가 즉시 갱신되게
    ['massWidth', 'massDepth', 'massManualFloors', 'massFloorHeight', 'massRotation', 'massPitch', 'massRoll'].forEach(id => {
      const el = $(id);
      if (el) el.addEventListener('input', refreshMassIfPlaced);
    });

    // 회전 슬라이더는 사이드바 폭(280px)에 눌려 있어 드래그 1px당 약 1.3도씩 튀어 정밀 조작이
    // 어렵다. 휠을 얹으면 트랙 폭과 무관하게 1도씩 정확히 돌아가도록 별도 리스너를 둔다.
    const rotationInput = $('massRotation');
    if (rotationInput) {
      rotationInput.addEventListener('wheel', e => {
        e.preventDefault();
        const cur = parseInt(rotationInput.value, 10) || 0;
        const next = (cur + (e.deltaY < 0 ? 1 : -1) + 360) % 360;
        rotationInput.value = next;
        const valEl = $('massRotationVal');
        if (valEl) valEl.textContent = next;
        massOverride.rotation = next;
        refreshMassIfPlaced();
      }, { passive: false });
    }

    // 건축법규검토에서 "masscraft에서 보기"로 넘어온 매스가 있으면 여기서 받는다.
    // viewer가 준비된 뒤여야 하므로(엔티티 생성·지형고도 조회에 필요) init()이 아니라 여기에 둔다.
    readHandoffFromUrl();
  }

  // ── 캡처 방식 / 대지 만들기 모드 전환 ──────────────────────────
  function setCaptureMode(mode) {
    captureMode = mode;
    MC.state.captureMode = mode;
    const composite = mode === '건물합성';

    $('captureModeHint').textContent = composite
      ? '대지선과 매스를 합성 위치·스케일 가이드로 사용합니다.'
      : '현재 화면을 캡처하고 스타일만 씌웁니다. 대지·매스 입력은 필요 없습니다.';
    $('sectionSiteBuilder').style.display = composite ? 'block' : 'none';
    $('sectionSiteLineToggle').style.display = composite ? 'none' : 'block';
    // 건물 끄기·매스 크기 섹션은 대지 확정 여부와 무관하게 건물합성 모드면 항상 노출한다
    // (버튼을 눌렀을 때 대지가 없으면 상태바 안내로 유도). 대지 정보 섹션만 확정 후 표시.
    $('sectionBuildingHide').style.display = composite ? 'block' : 'none';
    $('sectionMassSize').style.display = composite ? 'block' : 'none';
    $('sectionSiteInfo').style.display = (composite && siteGeometry) ? 'block' : 'none';
    // 건물합성에 들어왔고 아직 대지가 없으면 곧바로 편집 상태로 시작한다.
    setClickHideMode(false);
    siteEditing = composite && !siteGeometry;
    updateSiteEditingUI();
  }

  function setSiteMode(mode) {
    siteMode = mode;
    pendingParcelFeature = null;
    clearDrawPreview();
    drawPoints = [];
    siteEditing = true; // 대지 선택/그리기 버튼을 누르면 (재)편집 시작
    setClickHideMode(false); // 대지 편집과 건물 클릭 끄기가 동시에 켜져 클릭이 꼬이지 않게
    $('siteModeHint').textContent = mode === 'draw'
      ? '지도에서 대지 외곽 꼭짓점을 3개 이상 찍은 뒤 대지 확정을 누르세요.'
      : '지도에서 건물을 클릭하면 외곽선을 대지로 가져옵니다. 경계가 없거나 비어 있으면 대지 그리기로 직접 입력하세요.';
    updateConfirmButtonLabel();
    updateSiteEditingUI();
  }

  // 편집 중인지 아닌지를 패널에서 바로 알 수 있게 대지 만들기 섹션에 표시한다.
  function updateSiteEditingUI() {
    const badge = $('siteEditingBadge');
    if (!badge) return;
    badge.textContent = siteEditing ? '● 편집 중 — 지도를 클릭하세요' : '지도 클릭 잠김 — 수정하려면 위 버튼을 다시 누르세요';
    badge.style.color = siteEditing ? 'var(--accent-strong)' : 'var(--muted)';
  }

  // 건물 끄기·매스 크기 섹션은 setCaptureMode()가 모드 기준으로 항상 켜므로 여기서는
  // 대지 확정 여부에 따라 바뀌는 대지 정보 섹션만 다룬다.
  function showSiteSections(show) {
    $('sectionSiteInfo').style.display = show ? 'block' : 'none';
  }

  // camera.pickEllipsoid()는 카메라 광선을 매끈한 WGS84 타원체와 교차시키기 때문에 건물이
  // 화면을 가리는 오블리크 뷰에서는 실제로 클릭한 지점과 동떨어진(건물 위/안쪽처럼 보이는)
  // 좌표를 돌려줄 수 있다. scene.globe.pick()은 3D 건물 타일셋을 무시하고 지형면만 골라내므로
  // 대지 그리기/선택 모두 이 함수로 항상 "지도(지면) 위의" 좌표를 얻는다.
  function pickGroundLonLat(screenPos) {
    const ray = viewer.camera.getPickRay(screenPos);
    if (!ray) return null;
    let cartesian = viewer.scene.globe.pick(ray, viewer.scene);
    if (!cartesian) cartesian = viewer.camera.pickEllipsoid(screenPos, viewer.scene.globe.ellipsoid);
    if (!cartesian) return null;
    const carto = Cesium.Cartographic.fromCartesian(cartesian);
    return [Cesium.Math.toDegrees(carto.longitude), Cesium.Math.toDegrees(carto.latitude)];
  }

  // ── 필지 조회 (WFS) ─────────────────────────────────────────────
  // 지정 좌표 주변의 필지 피처를 조회해서 그 좌표를 포함하는 필지(없으면 가장 가까운 후보)를 돌려준다.
  async function fetchParcelAt(lon, lat) {
    const d = 0.0002;
    // WFS 2.0.0 + EPSG:4326은 OGC 축 순서 규정에 따라 bbox를 (lat,lon) 순서로 받는다 (lon,lat 아님).
    const bbox = `${lat - d},${lon - d},${lat + d},${lon + d}`;
    // count는 넉넉하게 — V-World는 결과를 거리순으로 안 주므로, 좁은 범위 안에 필지가 촘촘한
    // 지역(오래된 주택가 등)에서는 실제 대상 필지가 상위 10개 밖으로 밀려날 수 있다(실측 확인:
    // 반경 22m 안에 필지 19개가 있던 사례에서 count=10이면 정작 찾던 필지가 빠졌었음).
    const url = `/api/vworld/wfs?service=WFS&version=2.0.0&request=GetFeature`
      + `&typeName=lp_pa_cbnd_bubun&count=50&srsName=EPSG:4326`
      + `&bbox=${bbox},EPSG:4326&outputFormat=application/json&key=${API_KEY}`;
    const res = await fetch(url);
    const data = await res.json();
    const features = data.features || [];
    if (!features.length) return null;
    const containing = features.find(f => pointInGeom(lon, lat, f.geometry));
    if (containing) return containing;
    // 포함하는 필지가 없으면 중심점이 가장 가까운 후보를 고른다 — features[0]은 거리와
    // 무관한 임의 순서라 실제로는 "가장 가까운" 게 아니었다(위 주석과 달리 진짜 버그였음).
    let nearest = null, nearestDist = Infinity;
    for (const f of features) {
      const center = getCenter(f.geometry);
      if (!center) continue;
      const dist = (center[0] - lon) ** 2 + (center[1] - lat) ** 2;
      if (dist < nearestDist) { nearest = f; nearestDist = dist; }
    }
    return nearest || features[0];
  }

  // ── 대지 선택 (기존 필지 클릭) ──────────────────────────────────
  async function pickParcelCandidate(lon, lat) {
    setStatus('필지 조회 중...');
    try {
      const feature = await fetchParcelAt(lon, lat);
      if (!feature) {
        setStatus('필지를 찾을 수 없습니다 — 지적도가 없는 지역이거나 대지 그리기를 이용하세요');
        return;
      }
      pendingParcelFeature = feature;
      updateConfirmButtonLabel();
      setStatus('필지를 선택했습니다 — 대지 확정을 누르세요');
    } catch (err) {
      setStatus('WFS 오류: ' + err.message);
    }
  }

  // ── 검색 결과 선택 시 자동 대지 확정 ─────────────────────────────
  // 지번을 검색해서 결과를 고르면 해당 지점의 필지를 바로 노란색 대지로 확정한다
  // (예전에는 카메라 이동만 하고 선택은 안 해서, 건물 끄기·매스가 "대지 없음"으로 막혔음).
  async function autoSelectParcel(lon, lat) {
    setStatus('검색 위치의 필지 조회 중...');
    try {
      const feature = await fetchParcelAt(lon, lat);
      if (!feature) {
        setStatus('이동 완료 — 이 지점의 필지를 찾지 못했습니다. 대지 선택/그리기로 직접 지정하세요');
        return;
      }
      pendingParcelFeature = feature;
      const props = feature.properties || {};
      applySite(getCoords(feature.geometry), props.addr || props.pnu || '주소 정보 없음');
      setStatus(`검색한 필지를 대지로 선택했습니다 · ${MC.state.area.toFixed(0)} m² — 다른 필지로 바꾸려면 대지 선택 버튼을 누르고 지도를 클릭하세요`);
    } catch (err) {
      setStatus('필지 자동 선택 실패: ' + err.message);
    }
  }

  // ── 대지 그리기 (수동 꼭짓점 입력) ──────────────────────────────
  function addDrawPoint(lon, lat) {
    drawPoints.push([lon, lat]);
    const pointE = viewer.entities.add({
      position: Cesium.Cartesian3.fromDegrees(lon, lat),
      point: {
        pixelSize: 8, color: Cesium.Color.fromCssColorString('#facc15'),
        outlineColor: Cesium.Color.BLACK, outlineWidth: 1,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND
      }
    });
    drawPreviewEntities.push(pointE);

    if (drawPoints.length > 1) {
      const positions = drawPoints.map(([x, y]) => Cesium.Cartesian3.fromDegrees(x, y));
      const lineE = viewer.entities.add({
        polyline: {
          positions, width: 2, material: Cesium.Color.fromCssColorString('#facc15'),
          clampToGround: true,
          // 지형에만 입히고 3D 건물 위로는 선이 타고 올라가지 않게 한다
          classificationType: Cesium.ClassificationType.TERRAIN
        }
      });
      drawPreviewEntities.push(lineE);
    }

    updateConfirmButtonLabel();
    setStatus(`대지 그리기: ${drawPoints.length}개 점 찍음 (3개 이상 찍고 확정하세요)`);
  }

  function clearDrawPreview() {
    drawPreviewEntities.forEach(e => viewer.entities.remove(e));
    drawPreviewEntities = [];
  }

  function updateConfirmButtonLabel() {
    const btn = $('btnConfirmSite');
    if (!btn) return;
    let n = 0;
    if (siteMode === 'draw') n = drawPoints.length;
    else if (pendingParcelFeature) n = Math.max(0, getCoords(pendingParcelFeature.geometry).length - 1);
    btn.textContent = `대지 확정 (꼭짓점 ${n}개)`;
  }

  // ── 대지 확정 / 초기화 ──────────────────────────────────────────
  function confirmSite() {
    let coords, address;

    if (siteMode === 'draw') {
      if (drawPoints.length < 3) { setStatus('대지 그리기: 3개 이상의 점을 찍어주세요'); return; }
      coords = [...drawPoints, drawPoints[0]];
      address = '직접 그린 대지';
    } else {
      if (!pendingParcelFeature) { setStatus('대지 선택: 지도에서 건물이나 필지를 먼저 클릭하세요'); return; }
      coords = getCoords(pendingParcelFeature.geometry);
      const props = pendingParcelFeature.properties || {};
      address = props.addr || props.pnu || '주소 정보 없음';
    }

    applySite(coords, address);
    setStatus(`대지 확정 완료 · ${MC.state.area.toFixed(0)} m² · ${address} — 이제 건물 끄기·매스 만들기를 진행하세요`);

    const center = getCenter(siteGeometry);
    if (center) flyTo(center[0], center[1], 160);
  }

  // 대지 확정의 공통 처리 — 수동 확정(confirmSite)과 검색 자동 선택(autoSelectParcel)이 함께 쓴다.
  function applySite(coords, address) {
    siteGeometry = { type: 'Polygon', coordinates: [coords] };
    siteAddress = address;
    clearDrawPreview();
    drawPoints = [];
    drawSiteOutline();

    const area = calcArea(siteGeometry);
    Object.assign(MC.state, { address, area });
    $('site-addr').textContent = address;
    $('site-area').textContent = area.toFixed(1) + ' m²';
    showSiteSections(captureMode === '건물합성');
    updateConfirmButtonLabel();
    siteEditing = false; // 확정과 동시에 지도 클릭을 대지 편집에서 해제 — 다음 단계와 안 섞이게
    updateSiteEditingUI();
  }

  function resetSiteSelection() {
    if (siteEntity) { viewer.entities.remove(siteEntity); siteEntity = null; }
    if (siteOutlineEntity) { viewer.entities.remove(siteOutlineEntity); siteOutlineEntity = null; }
    siteGeometry = null;
    siteAddress = null;
    pendingParcelFeature = null;
    clearDrawPreview();
    drawPoints = [];
    restoreHiddenBuildings();
    updateConfirmButtonLabel();
    showSiteSections(false);
    clearMass();
    setClickHideMode(false);
    siteEditing = true; // 초기화하면 다시 편집 상태로
    updateSiteEditingUI();
    setStatus('대지 선택 초기화됨 — 지도를 클릭해 다시 시작하세요');
  }

  // 대지는 반투명 채움(폴리곤)과 굵은 노란 선(폴리라인) 두 엔티티로 표현한다.
  // 둘 다 classificationType TERRAIN이라 지형에만 입혀지고 3D 건물에는 그려지지 않는다.
  function drawSiteOutline() {
    if (siteEntity) { viewer.entities.remove(siteEntity); siteEntity = null; }
    if (siteOutlineEntity) { viewer.entities.remove(siteOutlineEntity); siteOutlineEntity = null; }

    const coords = getCoords(siteGeometry);
    const positions = coords.map(([x, y]) => Cesium.Cartesian3.fromDegrees(x, y));
    const closedPositions = [...positions, positions[0]];

    siteEntity = viewer.entities.add({
      polygon: {
        hierarchy: new Cesium.PolygonHierarchy(positions),
        material: Cesium.Color.fromCssColorString('#facc15').withAlpha(0.18),
        height: 0, classificationType: Cesium.ClassificationType.TERRAIN
      }
    });
    siteOutlineEntity = viewer.entities.add({
      polyline: {
        positions: closedPositions, width: 4,
        material: Cesium.Color.fromCssColorString('#facc15'), clampToGround: true,
        // 지형에만 입히고 3D 건물 위로는 선이 타고 올라가지 않게 한다 (건물에 선이 그려지는 문제 수정)
        classificationType: Cesium.ClassificationType.TERRAIN
      }
    });
    siteEntity.show = siteVisible;
    siteOutlineEntity.show = siteVisible;
  }

  function toggleSiteLineVisibility() {
    siteVisible = !siteVisible;
    if (siteEntity) siteEntity.show = siteVisible;
    if (siteOutlineEntity) siteOutlineEntity.show = siteVisible;
    $('btnToggleSiteLine').textContent = siteVisible ? '대지라인 숨기기' : '대지라인 보이기';
  }

  function toggleGumballVisibility() {
    gumballVisible = !gumballVisible;
    if (window.Gumball && window.Gumball.setVisible) window.Gumball.setVisible(gumballVisible);
    $('btnToggleGumball').textContent = gumballVisible ? '검볼 숨기기' : '검볼 보이기';
  }

  // AI 캡처 순간에만 화면 보조요소(검볼·대지경계선·매스 치수 라벨)를 잠깐 숨긴다 —
  // 캡처에 섞여 들어가면 AI가 결과에 링/노란선/글자를 그대로 그려넣는다(2026-08-26 실측).
  // off로 되돌릴 땐 사용자가 켜둔 상태(siteVisible)를 존중한다.
  function setCaptureClean(on) {
    const siteShow = on ? false : siteVisible;
    if (siteEntity) siteEntity.show = siteShow;
    if (siteOutlineEntity) siteOutlineEntity.show = siteShow;
    if (window.Gumball && window.Gumball.setVisible) window.Gumball.setVisible(on ? false : gumballVisible);
    massEntities.forEach(e => { if (e.label) e.label.show = !on; });
  }

  // ── 지도 우측 툴바 ──────────────────────────────────────────────
  function updateCompass() {
    const el = $('compassNeedle');
    if (!el) return;
    const headingDeg = Cesium.Math.toDegrees(viewer.camera.heading);
    el.style.transform = `rotate(${-headingDeg}deg)`;

    // 하단 우측 카메라 정보 (PlotEye 스타일: 내려다보는 높이·각도)
    const camEl = $('camInfo');
    if (camEl) {
      const h = viewer.camera.positionCartographic.height;
      const hTxt = h >= 1000 ? (h / 1000).toFixed(1) + ' km' : Math.round(h) + ' m';
      const angle = Math.abs(Math.round(Cesium.Math.toDegrees(viewer.camera.pitch)));
      const txt = `내려다보는 높이 ${hTxt} · 각도 ${angle}°`;
      if (camEl.textContent !== txt) camEl.textContent = txt; // 매 프레임 DOM 갱신 방지
    }
  }

  function resetView() {
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(127.6, 36.3, 900000),
      orientation: { heading: 0, pitch: Cesium.Math.toRadians(-90), roll: 0 },
      duration: 1.5
    });
  }

  function resetNorth() {
    viewer.camera.flyTo({
      destination: viewer.camera.positionWC.clone(),
      orientation: { heading: 0, pitch: viewer.camera.pitch, roll: 0 },
      duration: 0.8
    });
  }

  function locateMe() {
    if (!navigator.geolocation) { setStatus('이 브라우저는 위치 조회를 지원하지 않습니다'); return; }
    setStatus('현재 위치 확인 중...');
    navigator.geolocation.getCurrentPosition(
      pos => flyTo(pos.coords.longitude, pos.coords.latitude, 400),
      err => setStatus('위치를 가져올 수 없습니다: ' + err.message)
    );
  }

  function zoomIn() { viewer.camera.zoomIn(viewer.camera.positionCartographic.height * 0.4); }
  function zoomOut() { viewer.camera.zoomOut(viewer.camera.positionCartographic.height * 0.6); }

  function toggleFullscreen() {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen();
    else document.exitFullscreen();
  }

  // 상하좌우 이동 버튼 패드 — V-World SDK가 이미 제공하는 기능을 그대로 재사용한다
  // (navigation:false로 기본 네비게이션 클러스터는 껐지만 이 개별 기능은 살아있음, 실측 확인).
  function toggleMoveControl() {
    if (window.vw && vw.NavigationZoom && typeof vw.NavigationZoom.showMoveControl === 'function') {
      vw.NavigationZoom.showMoveControl();
    } else {
      setStatus('방향 이동 컨트롤을 불러올 수 없습니다');
    }
  }

  // 실제 측정 로직은 다음 작업에서 채운다 — 지금은 UI/버튼만 맞춰둔다.
  function measurePlaceholder(kind) { setStatus(`${kind} 측정 기능은 곧 추가됩니다`); }

  // ── 3D 건물 끄기/켜기 ────────────────────────────────────────────
  // "건물 끄기 확정" 클릭 한 번으로 확정된 대지 영역과 겹치는 기존 3D 건물을 모두 찾아 숨긴다.
  // 3D 타일에는 "이 영역과 겹치는 피처 목록"을 직접 질의하는 API가 없어, 대지 폴리곤을 현재
  // 화면 좌표계로 투영한 뒤 그 안쪽을 촘촘한 격자로 스캔(각 격자점의 지면 좌표가 대지 안인지
  // 확인 후 해당 화면 픽셀을 pick)하는 방식으로 화면에 보이는 건물 피처를 모아 숨긴다.
  // ── 클릭으로 건물 하나씩 끄기 ───────────────────────────────────
  // 예전의 "대지 안 건물 한꺼번에 끄기"(화면 격자 스캔)는 어떤 건물이 꺼질지 예측이 안 되고
  // 복원도 들쭉날쭉해 제거했다 — 클릭한 건물만 하나씩 끄는 단일 방식으로 통일.
  function setClickHideMode(on) {
    clickHideMode = on;
    const btn = $('btnBuildingHideMode');
    if (btn) {
      btn.classList.toggle('active', on);
      btn.textContent = on ? '건물 끄기 중 — 종료' : '건물 끄기';
    }
  }

  function toggleClickHideMode() {
    setClickHideMode(!clickHideMode);
    if (clickHideMode) {
      siteEditing = false; // 클릭이 대지 편집으로 새지 않게
      updateSiteEditingUI();
      setStatus('건물 끄기 켜짐 — 지도의 건물을 클릭하면 하나씩 숨겨집니다. 버튼을 다시 누르면 종료');
    } else {
      setStatus('건물 끄기 종료');
    }
  }

  function hideBuildingAtScreenPos(screenPos) {
    // drillPick으로 픽셀에 겹친 것들을 앞에서부터 훑어, 우리 엔티티(.id 있음)는 건너뛰고
    // 첫 번째 3D 건물 피처를 숨긴다 — 대지라인·매스가 건물 앞을 덮고 있어도 동작.
    const picked = viewer.scene.drillPick(screenPos, 6)
      .find(p => p && !p.id && typeof p.show !== 'undefined' && p.show !== false);
    if (picked) {
      picked.show = false;
      if (!hiddenBuildingFeatures.includes(picked)) hiddenBuildingFeatures.push(picked);
      updateRestoreButtonLabel();
      setStatus(`건물 1개를 숨겼습니다 (총 ${hiddenBuildingFeatures.length}개) — 계속 클릭하거나 버튼을 다시 눌러 종료`);
    } else {
      setStatus('클릭한 지점에서 3D 건물을 찾지 못했습니다');
    }
  }

  function restoreHiddenBuildings() {
    hiddenBuildingFeatures.forEach(f => { try { f.show = true; } catch { /* 타일이 이미 언로드됐을 수 있음 */ } });
    hiddenBuildingFeatures = [];
    updateRestoreButtonLabel();
  }

  function restoreHiddenBuildingsUI() {
    restoreHiddenBuildings();
    setStatus('숨겼던 건물을 복원했습니다');
  }

  function updateRestoreButtonLabel() {
    const btn = $('btnRestoreBuildings');
    if (btn) btn.textContent = `건물 복원 (${hiddenBuildingFeatures.length})`;
  }

  // ── 최근 검색어 (브라우저 로컬 저장, 서버에는 안 남음) ──────────────────
  const RECENT_SEARCH_KEY = 'mc_recent_searches';
  function getRecentSearches() {
    try { return JSON.parse(localStorage.getItem(RECENT_SEARCH_KEY)) || []; }
    catch { return []; }
  }
  function saveRecentSearch(q) {
    const list = [q, ...getRecentSearches().filter(x => x !== q)].slice(0, 8);
    try { localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(list)); } catch {}
  }
  function showRecentDropdown() {
    const list = getRecentSearches();
    if (!list.length) return;
    const el = $('searchDropdown');
    el.innerHTML = '<div class="drop-item-heading">최근 검색</div>';
    list.forEach(q => {
      const div = document.createElement('div');
      div.className = 'drop-item';
      div.textContent = q;
      div.onclick = () => { $('searchInput').value = q; closeDropdown(); doSearch(); };
      el.appendChild(div);
    });
    el.style.display = 'block';
  }

  // ── 주소 검색 (카메라 이동 전용 — 대지 확정은 별도 대지 선택/그리기로 수행) ──
  async function doSearch() {
    const q = $('searchInput').value.trim();
    if (!q) return;
    saveRecentSearch(q);
    setStatus('주소 검색 중...');
    closeDropdown();

    const attempts = [
      { type: 'address', category: 'PARCEL' },
      { type: 'address', category: 'ROAD' },
      { type: 'place', category: '' }
    ];

    for (const { type, category } of attempts) {
      const params = new URLSearchParams({
        service: 'search', request: 'search', version: '2.0',
        crs: 'EPSG:4326', size: '10', page: '1',
        query: q, type, format: 'json', errorformat: 'json', key: API_KEY
      });
      if (category) params.set('category', category);

      try {
        const res = await fetch(`/api/vworld/search?${params}`);
        const data = await res.json();
        if (data.response?.status !== 'OK') continue;
        // V-World 응답의 items 구조가 키/버전에 따라 배열(items:[...]) 또는
        // XML 변환 래퍼(items:{item:...}) 두 가지로 나뉘어 둘 다 처리한다.
        const items = data.response.result?.items;
        const raw = Array.isArray(items) ? items : items?.item;
        if (raw) {
          const arr = Array.isArray(raw) ? raw : [raw];
          if (arr.length > 0) {
            showDropdown(arr);
            setStatus(`검색 결과 ${arr.length}건 — 목록에서 선택하면 해당 위치로 이동합니다`);
            return;
          }
        }
      } catch (err) {
        setStatus('검색 중 오류가 발생했습니다: ' + err.message);
        return;
      }
    }
    setStatus('검색 결과 없음');
  }

  function showDropdown(items) {
    const el = $('searchDropdown');
    el.innerHTML = '';
    items.forEach(item => {
      const addr = item.address || {};
      const pt = item.point || {};
      const title = item.title || addr.parcel || addr.road || '주소 없음';
      const sub = [addr.parcel, addr.road].filter(Boolean).join(' | ');
      const div = document.createElement('div');
      div.className = 'drop-item';
      div.innerHTML = `<div>${title}</div>${sub ? `<div class="sub">${sub}</div>` : ''}`;
      div.onclick = () => {
        closeDropdown();
        if (pt.x && pt.y) {
          flyTo(+pt.x, +pt.y, 250);
          autoSelectParcel(+pt.x, +pt.y); // 검색한 지번의 필지를 곧바로 노란색 대지로 확정
        }
      };
      el.appendChild(div);
    });
    el.style.display = 'block';
  }

  function closeDropdown() { $('searchDropdown').style.display = 'none'; }

  // ── 매스 배치 (가로/세로/층수/회전+피치+롤 + 동서남북 오프셋) ──────────────
  function placeMassOnParcel() {
    if (!siteGeometry) { setStatus('먼저 대지를 확정하세요'); return; }
    if (!getCenter(siteGeometry)) return;

    const width = parseFloat($('massWidth').value) || 20;
    const depth = parseFloat($('massDepth').value) || 15;
    const floors = Math.max(1, parseInt($('massManualFloors').value, 10) || 5);
    const floorHeight = parseFloat($('massFloorHeight').value) || FLOOR_HEIGHT;
    massOverride.rotation = parseFloat($('massRotation').value) || 0;
    const pitchEl = $('massPitch'), rollEl = $('massRoll');
    massOverride.pitch = pitchEl ? (parseFloat(pitchEl.value) || 0) : 0;
    massOverride.roll = rollEl ? (parseFloat(rollEl.value) || 0) : 0;

    renderMassVolume(width, depth, floors, floorHeight, `${width.toFixed(0)}×${depth.toFixed(0)}m`);

    Object.assign(MC.state, {
      floors, height: floors * floorHeight, gfa: width * depth * floors, footprint: width * depth
    });
    setStatus(`매스 배치 완료 · ${width}×${depth}m · ${floors}층 · 회전 ${massOverride.rotation}°`);
  }

  // 이동은 지도 방위(동서남북)가 아니라 매스 자신의 회전(heading+pitch+roll) 기준으로 움직인다 —
  // ENU 접평면 위에서 회전행렬만 적용하면 되므로 지구좌표 변환은 필요 없다. 회전이 전부 0이면
  // 기존 2D 공식과 정확히 같은 값이 나와 회귀가 없다. 검볼 드래그(gumballOnDrag)는 화면에 그려진
  // 화살표가 이 축을 따라 그려지므로 계속 이 기준을 쓴다.
  function getLocalAxisVectorENU(kind) {
    const hpr = new Cesium.HeadingPitchRoll(
      Cesium.Math.toRadians(-massOverride.rotation),
      Cesium.Math.toRadians(massOverride.pitch),
      Cesium.Math.toRadians(massOverride.roll)
    );
    const rot = Cesium.Matrix3.fromHeadingPitchRoll(hpr, new Cesium.Matrix3());
    const local = {
      FWD: [0, 1, 0], BACK: [0, -1, 0], LEFT: [-1, 0, 0], RIGHT: [1, 0, 0], UP: [0, 0, 1]
    }[kind];
    return Cesium.Matrix3.multiplyByVector(rot, new Cesium.Cartesian3(local[0], local[1], local[2]), new Cesium.Cartesian3());
  }

  // 패널의 ↑↓←→ 버튼은 매스 회전이 아니라 "지금 보고 있는 화면" 기준으로 움직여야 직관적이다.
  // 매스 회전값(기본 0=북쪽)을 기준으로 하면, 카메라가 비스듬히 내려다보고 있을 때 ↑을 눌러도
  // 화면에서는 대각선으로 움직이는 것처럼 보인다(실측 문제). 카메라의 heading만 가져와 쓰고
  // 피치/롤은 무시한다 — 바닥 평면 위의 수평 이동이라 매스의 기울기와는 무관해야 한다.
  function getCameraAxisVectorENU(kind) {
    const hpr = new Cesium.HeadingPitchRoll(viewer.camera.heading, 0, 0);
    const rot = Cesium.Matrix3.fromHeadingPitchRoll(hpr, new Cesium.Matrix3());
    const local = {
      FWD: [0, 1, 0], BACK: [0, -1, 0], LEFT: [-1, 0, 0], RIGHT: [1, 0, 0], UP: [0, 0, 1]
    }[kind];
    return Cesium.Matrix3.multiplyByVector(rot, new Cesium.Cartesian3(local[0], local[1], local[2]), new Cesium.Cartesian3());
  }

  function nudgeMass(dir, meters = 1, skipRefresh = false, frame = 'mass') {
    if (dir === 'UP') massOverride.offsetZ += meters;
    else if (dir === 'DOWN') massOverride.offsetZ -= meters;
    else if (dir === 'origin') { massOverride.offsetE = 0; massOverride.offsetN = 0; massOverride.offsetZ = 0; }
    else {
      const v = frame === 'camera' ? getCameraAxisVectorENU(dir) : getLocalAxisVectorENU(dir);
      if (v) {
        massOverride.offsetE += v.x * meters;
        massOverride.offsetN += v.y * meters;
        massOverride.offsetZ += v.z * meters;
      }
    }
    updateOffsetDisplay();
    if (!skipRefresh) refreshMassIfPlaced(); // 누를 때마다 매스가 바로 움직이게(단, 배치 드래그의 첫 콜백에서는 건너뜀)
  }

  // 검볼 드래그 콜백 — 값 하나(미터 또는 도)를 받아 기존 massOverride/패널 입력에 그대로 반영한다.
  // 패널 버튼(nudgeMass)과 똑같은 상태를 건드리므로 두 입력 방식이 항상 일치한다.
  function gumballOnDrag(kind, value, suppressRefresh) {
    if (kind.endsWith('_SET')) {
      const base = kind.slice(0, -4);
      if (base === 'ROTATE') {
        const v = ((value % 360) + 360) % 360;
        $('massRotation').value = v; $('massRotationVal').textContent = Math.round(v);
        massOverride.rotation = v;
      } else if (base === 'ROTATE_X' || base === 'ROTATE_Y') {
        const el = $(base === 'ROTATE_X' ? 'massPitch' : 'massRoll');
        const valEl = $(base === 'ROTATE_X' ? 'massPitchVal' : 'massRollVal');
        const v = Math.max(-45, Math.min(45, value));
        if (el) el.value = v; if (valEl) valEl.textContent = Math.round(v);
        if (base === 'ROTATE_X') massOverride.pitch = v; else massOverride.roll = v;
      } else if (base === 'SCALE_FWD' || base === 'SCALE_RIGHT') {
        if (massOverride.source === 'box') {
          $(base === 'SCALE_FWD' ? 'massDepth' : 'massWidth').value = Math.max(1, value).toFixed(2);
        } else if (massOverride.source === 'glb') {
          massOverride.scale = Math.max(0.0001, value);
        }
      } else if (base === 'SCALE_UP') {
        if (massOverride.source === 'box') {
          const floors = Math.max(1, parseInt($('massManualFloors').value, 10) || 5);
          $('massFloorHeight').value = Math.max(2, value / floors).toFixed(2);
        } else if (massOverride.source === 'glb') {
          massOverride.scale = Math.max(0.0001, value);
        }
      }
      refreshMassIfPlaced();
      return;
    }
    if (kind === 'FWD' || kind === 'RIGHT') { nudgeMass(kind, value, suppressRefresh); return; }
    if (kind === 'UP') {
      // 검볼의 파란 UP 화살표는 매스의 실제 로컬 UP축(피치/롤이 걸려 있으면 기울어진 방향)을 따라
      // 그려지므로, 패널의 위/아래 버튼(항상 월드 수직, nudgeMass 안의 별도 UP/DOWN 분기 — 그대로 둠)과
      // 다르게 여기서만 getLocalAxisVectorENU로 기울어진 축을 반영한다. 안 그러면 화면에 그려진
      // 화살표 방향과 실제로 매스가 움직이는 방향이 피치/롤이 0이 아닐 때 서로 어긋난다.
      const v = getLocalAxisVectorENU('UP');
      massOverride.offsetE += v.x * value;
      massOverride.offsetN += v.y * value;
      massOverride.offsetZ += v.z * value;
      updateOffsetDisplay();
      if (!suppressRefresh) refreshMassIfPlaced();
      return;
    }
    if (kind === 'ROTATE') {
      const rotEl = $('massRotation');
      const next = (((parseFloat(rotEl.value) || 0) + value) % 360 + 360) % 360;
      rotEl.value = next;
      const valEl = $('massRotationVal'); if (valEl) valEl.textContent = Math.round(next);
      massOverride.rotation = next;
      refreshMassIfPlaced();
      return;
    }
    if (kind === 'ROTATE_X' || kind === 'ROTATE_Y') {
      const el = $(kind === 'ROTATE_X' ? 'massPitch' : 'massRoll');
      if (!el) return;
      const next = Math.max(-45, Math.min(45, (parseFloat(el.value) || 0) + value));
      el.value = next;
      const valEl = $(kind === 'ROTATE_X' ? 'massPitchVal' : 'massRollVal');
      if (valEl) valEl.textContent = Math.round(next);
      if (kind === 'ROTATE_X') massOverride.pitch = next; else massOverride.roll = next;
      refreshMassIfPlaced();
      return;
    }
    if (kind === 'SCALE_UP_UNIFORM' || kind === 'SCALE_FWD_UNIFORM' || kind === 'SCALE_RIGHT_UNIFORM') {
      if (massOverride.source === 'glb' && glbModel) {
        const r = glbModel.boundingSphere.radius;
        if (r > 0.001) massOverride.scale = Math.max(0.0001, massOverride.scale * (Math.max(0.01, r + value) / r));
      } else if (massOverride.source === 'box') {
        const wEl = $('massWidth'), dEl = $('massDepth'), fhEl = $('massFloorHeight');
        const w = parseFloat(wEl.value) || 1, d = parseFloat(dEl.value) || 1, fh = parseFloat(fhEl.value) || 2;
        const floors = Math.max(1, parseInt($('massManualFloors').value, 10) || 5);
        let ratio;
        if (kind === 'SCALE_UP_UNIFORM') {
          const height = floors * fh;
          ratio = Math.max(0.05, (height + value) / height);
        } else if (kind === 'SCALE_RIGHT_UNIFORM') {
          ratio = Math.max(0.05, (w + value * 2) / w);
        } else {
          ratio = Math.max(0.05, (d + value * 2) / d);
        }
        wEl.value = Math.max(1, w * ratio).toFixed(2);
        dEl.value = Math.max(1, d * ratio).toFixed(2);
        fhEl.value = Math.max(2, fh * ratio).toFixed(2);
      }
      refreshMassIfPlaced();
      return;
    }
    // SCALE_FWD / SCALE_RIGHT / SCALE_UP
    if (massOverride.source === 'glb' && glbModel) {
      const r = glbModel.boundingSphere.radius;
      if (r > 0.001) massOverride.scale = Math.max(0.0001, massOverride.scale * (Math.max(0.01, r + value) / r));
    } else if (massOverride.source === 'box') {
      if (kind === 'SCALE_UP') {
        const floors = Math.max(1, parseInt($('massManualFloors').value, 10) || 5);
        const el = $('massFloorHeight');
        if (el) el.value = Math.max(2, (parseFloat(el.value) || 2) + value / floors).toFixed(2);
      } else {
        const fieldId = kind === 'SCALE_FWD' ? 'massDepth' : 'massWidth';
        const el = $(fieldId);
        if (el) el.value = Math.max(1, (parseFloat(el.value) || 1) + value * 2).toFixed(2);
      }
    }
    refreshMassIfPlaced();
  }

  // 매스/모델이 화면에 올라오면 검볼을 붙인다. 이 앱은 매스가 항상 하나뿐이라 "선택"이라는 개념이
  // 사실상 없어서, 예전처럼 매스를 클릭해야만 뜨게 할 이유가 없다 — 올라온 순간부터 계속 붙어 있는다.
  // (handoff 매스는 층별 정북일조 사선컷 형태라 회전/스케일이 의미가 없어 여전히 제외한다.)
  // 이미 붙어 있으면 새로 attach하지 않고 refresh만 한다 — 슬라이더 조작마다 placeMassOnParcel()이
  // 다시 도는데, 그때마다 검볼 엔티티를 전부 새로 만들지 않게 하려는 것.
  function attachGumballToMass() {
    if (massOverride.source === 'handoff') return;
    if (massOverride.source === 'box' && !massEntities.length) return;
    if (massOverride.source === 'glb' && !glbModel) return;
    const frame = getMassWorldFrame();
    if (!frame) return;
    if (gumballAttached) { window.Gumball.refresh(frame, getMassExtent()); return; }
    gumballAttached = true;
    // GLB 모델은 벽·창틀·바닥 등 한 화면픽셀에 겹치는 면이 수십 겹이라, 화살표/회전링처럼
    // 모델 부피 "안"에서 시작하는 핸들은 drillPick(제한 16)이 그 겹침을 다 못 뚫고 놓친다
    // (스케일 핸들만 잡히던 실측 버그 — 스케일 핸들은 모델 바깥에 있어서 안 걸림).
    // 클릭 순간에만 모델을 잠깐 숨기고 pick하면 한 번에 핸들이 최전방으로 나온다.
    window.Gumball.attach(viewer, frame, getMassExtent(), gumballOnDrag,
      () => (massOverride.source === 'glb' ? glbModel : null));
  }

  // 대지 편집 중이 아닐 때 지도 클릭 — 매스를 클릭하면 (혹시 안 붙어 있었다면) 검볼을 붙인다.
  // 빈 곳을 클릭해도 떼지 않는다: 매스가 하나뿐이라 선택 해제가 할 일이 없고, 지도를 한 번
  // 잘못 클릭했다고 검볼이 사라져 다시 찾아 클릭해야 하는 게 오히려 불편했다.
  function handleMassClick(screenPos) {
    const picked = viewer.scene.pick(screenPos);
    if (picked && picked.id && picked.id.gumballHandle) return; // 검볼 핸들 클릭/짧은 드래그는 무시
    const hitMass = picked && (
      (massOverride.source === 'box' && massEntities.includes(picked.id)) ||
      (massOverride.source === 'glb' && picked.primitive === glbModel)
    );
    if (hitMass) attachGumballToMass();
  }

  // 매스가 이미 올라가 있으면 입력값 변경 즉시 다시 그린다 (없으면 "매스 올리기"를 눌러야 최초 생성).
  // source별로 다른 경로를 쓴다 — 'handoff'(건축법규검토 계단형 매스)는 이동+좌우회전만 지원한다.
  function refreshMassIfPlaced() {
    if (massOverride.source === 'glb') {
      const rotEl = $('massRotation'), pitchEl = $('massPitch'), rollEl = $('massRoll');
      if (rotEl) massOverride.rotation = parseFloat(rotEl.value) || 0;
      if (pitchEl) massOverride.pitch = parseFloat(pitchEl.value) || 0;
      if (rollEl) massOverride.roll = parseFloat(rollEl.value) || 0;
      applyGlbTransform();
      refreshGumballIfAttached();
      return;
    }
    if (massOverride.source === 'handoff') {
      // 층별 평면(rings)은 이미 정북일조 사선컷이 반영된 모양이라 피치/롤은 의미가 없어 계속
      // 막아두지만, 전체를 하나의 덩어리로 보고 평행이동+좌우회전(heading)만은 적용할 수 있다.
      if (!stackedMassData) return;
      const rotEl = $('massRotation');
      if (rotEl) massOverride.rotation = parseFloat(rotEl.value) || 0;
      renderStackedMass(stackedMassData.rings, stackedMassData.floorRefs, stackedMassData.fh, stackedMassData.center);
      return;
    }
    if (massEntities.length && siteGeometry) { placeMassOnParcel(); refreshGumballIfAttached(); }
  }

  // 검볼이 떠 있는 동안 패널(슬라이더/버튼/숫자입력)로 매스를 조작해도 검볼이 같이 따라오게 한다.
  function refreshGumballIfAttached() {
    if (!gumballAttached) return;
    const frame = getMassWorldFrame();
    if (frame) window.Gumball.refresh(frame, getMassExtent());
  }

  function updateOffsetDisplay() {
    const el = $('massOffsetDisplay');
    const r1 = n => Math.round(n * 10) / 10;
    if (el) el.textContent = `동 ${r1(massOverride.offsetE)}m / 북 ${r1(massOverride.offsetN)}m / 높이 ${r1(massOverride.offsetZ)}m`;
  }

  // polygon의 height/extrudedHeight는 지형이 아니라 WGS84 타원체 기준 절대고도라서, 0으로
  // 두면 실제 지표면이 타원체보다 높은 지역(서울 대부분)에서는 매스가 지표 아래에 파묻혀
  // 안 보이게 된다. globe.getHeight()로 실제 지표 고도를 구해 그 위에서부터 쌓아 올린다.
  function getGroundHeight(lon, lat) {
    const carto = Cesium.Cartographic.fromDegrees(lon, lat);
    const h = viewer.scene.globe.getHeight(carto);
    return typeof h === 'number' ? h : 0;
  }

  // 매스 볼륨(본체+층 구분선+라벨)을 오리엔티드 박스 엔티티로 그린다 — heading/pitch/roll을
  // 전부 표현하려면 항상 수직인 "평면 압출" 방식으로는 안 되고, position+orientation(쿼터니언)을
  // 쓰는 box 그래픽이어야 한다. 배치 영역 자체는 대지 확정 시 그려지는 노란 대지라인(siteEntity)이
  // 이미 표시하므로 여기서는 매스 본체만 그린다.
  function renderMassVolume(width, depth, floors, fh, labelSubtext) {
    massEntities.forEach(e => viewer.entities.remove(e));
    massEntities = [];
    massEntity = null;

    const frame = getMassWorldFrame();
    if (!frame) return;
    const frameOrigin = Cesium.Matrix4.getTranslation(frame, new Cesium.Cartesian3());
    const localToWorld = (x, y, z) => Cesium.Matrix4.multiplyByPoint(frame, new Cesium.Cartesian3(x, y, z), new Cesium.Cartesian3());

    const height = floors * fh;
    // 점검 26번(11-26 그멩님 승인): 넘어온 매스(renderStackedMass)와 같은 흰 매스 + 진한 층 선.
    // 예전엔 층수별 초록~노랑 반투명이라 두 매스 모양이 달랐다. AI 문장(local.js INTRO_DEFAULT)도 함께 "흰색 매스"로.
    const massColor = Cesium.Color.WHITE;
    const floorLineColor = Cesium.Color.fromCssColorString('#3a3f47');

    const hpr = new Cesium.HeadingPitchRoll(
      Cesium.Math.toRadians(-massOverride.rotation),
      Cesium.Math.toRadians(massOverride.pitch),
      Cesium.Math.toRadians(massOverride.roll)
    );
    const orientation = Cesium.Transforms.headingPitchRollQuaternion(frameOrigin, hpr);

    massEntity = viewer.entities.add({
      position: localToWorld(0, 0, height / 2),
      orientation,
      box: {
        dimensions: new Cesium.Cartesian3(width, depth, height),
        material: massColor, outline: true, outlineColor: floorLineColor,
        outlineWidth: 1, shadows: Cesium.ShadowMode.ENABLED
      }
    });
    massEntities.push(massEntity);

    const step = Math.max(1, Math.ceil(floors / 30));
    for (let f = step; f < floors; f += step) {
      const localZ = f * fh;
      const line = viewer.entities.add({
        position: localToWorld(0, 0, localZ),
        orientation,
        box: {
          dimensions: new Cesium.Cartesian3(width, depth, 0.05),
          material: Cesium.Color.WHITE.withAlpha(0.06), outline: true,
          outlineColor: floorLineColor, outlineWidth: 1
        }
      });
      massEntities.push(line);
    }

    const labelE = viewer.entities.add({
      position: localToWorld(0, 0, height + 8),
      label: {
        text: `${floors}F · ${height.toFixed(0)}m\n${labelSubtext}`,
        font: 'bold 13px Malgun Gothic, sans-serif', fillColor: Cesium.Color.WHITE,
        backgroundColor: Cesium.Color.fromCssColorString('#0b1210').withAlpha(0.85),
        showBackground: true, backgroundPadding: new Cesium.Cartesian2(8, 5),
        horizontalOrigin: Cesium.HorizontalOrigin.CENTER, verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        disableDepthTestDistance: Number.POSITIVE_INFINITY, scale: 0.9
      }
    });
    massEntities.push(labelE);
    // 카메라는 매스 생성 전 위치를 그대로 유지한다 (의도적으로 flyTo 없음 — 이전엔 반대편 이상한 각도로
    // 튀는 문제가 있었음). 각도를 바꾸고 싶으면 2단계의 카메라 프리셋을 쓰면 된다.
    attachGumballToMass(); // 매스가 올라오면 클릭 없이 바로 검볼이 붙는다
  }

  // ── GLB 모델 불러오기 (라이노/스케치업에서 내보낸 파일) ──────────────
  async function loadGlbFile(file) {
    if (glbLoading) { setStatus('이미 GLB를 불러오는 중입니다'); return; }
    if (!siteGeometry) { setStatus('먼저 대지를 확정하세요'); return; }
    if (!file || !/\.(glb|gltf)$/i.test(file.name)) {
      setStatus('glb 또는 gltf 파일만 불러올 수 있습니다');
      return;
    }
    glbLoading = true;
    try {
      clearMass(); // 기존 박스/넘어온 매스/이전 GLB를 정리하고 'box' 상태로 리셋한 뒤 다시 올린다

      const scaleEl = $('glbScale');
      const scaleInput = scaleEl ? parseFloat(scaleEl.value) : NaN;
      massOverride.scale = scaleInput > 0 ? scaleInput : 1;

      const url = URL.createObjectURL(file);
      let model;
      try {
        model = Cesium.Model.fromGltf({ url });
        viewer.scene.primitives.add(model);
        await model.readyPromise;
        glbModel = model;
        glbFileName = file.name;
        massOverride.source = 'glb';
        // 이 시점의 modelMatrix는 아직 기본값(identity)이므로 boundingSphere.center가 곧
        // 모델 원본 좌표계에서의 중심이다. 내보내기 프로그램의 원점이 건물과 멀리 떨어져
        // 있어도(라이노/스케치업에서 흔함) 이 중심을 대지 위치로 옮기면 항상 대지 근처에 놓인다.
        glbLocalCenter = Cesium.Cartesian3.clone(model.boundingSphere.center);
        applyGlbTransform();
        updateImportedMassUI();
        // 모델의 실제 배치 좌표를 몰라도(스케일·원점 문제로 대지에서 멀리 떨어져 있어도) 카메라가
        // 실제 렌더된 위치로 날아가므로 "불러왔는데 안 보임" 문제가 바로 눈에 보이게 드러난다.
        viewer.camera.flyToBoundingSphere(model.boundingSphere, { duration: 1.5 });
        attachGumballToMass(); // 모델이 올라오면 클릭 없이 바로 검볼이 붙는다
        setStatus(`GLB 모델을 불러왔습니다: ${file.name}`);
      } catch (err) {
        console.error('GLB 로드 실패', err);
        if (model) { viewer.scene.primitives.remove(model); glbModel = null; }
        setStatus('GLB 파일을 불러오지 못했습니다 — 콘솔에서 자세한 오류를 확인하세요');
      } finally {
        URL.revokeObjectURL(url);
      }
    } finally {
      glbLoading = false;
    }
  }

  // 매스(박스든 GLB든)의 현재 위치+회전을 나타내는 월드 프레임. 검볼이 핸들을 그 자리에 그리는 데도,
  // GLB의 modelMatrix를 만드는 데도 이 프레임 하나를 공유한다(중복 계산 방지).
  function getMassWorldFrame() {
    if (!siteGeometry) return null;
    const center = getCenter(siteGeometry);
    if (!center) return null;
    // 의도적으로 대지 "원래" 중심에서만 지형고도를 샘플링한다 — offsetE/offsetN 이동은 그 위
    // 접평면(tangent plane)에서 평행이동만 시켜 처리하고, 이동한 위치에서 지형고도를 다시
    // 샘플링하지 않는다. GLB modelMatrix와 검볼도 이 프레임을 그대로 공유하므로, 검볼로
    // 매스를 드래그하는 동안 지형 기복 때문에 높이가 들쭉날쭉 튀지 않게 하기 위함이다
    // (구 폴리곤압출 코드는 이동된 위치에서 다시 샘플링했었음 — 오프셋이 0일 때는 결과가 같다).
    const ground = getGroundHeight(center[0], center[1]) + massOverride.offsetZ;
    const baseOrigin = Cesium.Cartesian3.fromDegrees(center[0], center[1], ground);
    const enuFrame = Cesium.Transforms.eastNorthUpToFixedFrame(baseOrigin);
    const shiftedOrigin = Cesium.Matrix4.multiplyByPoint(
      enuFrame, new Cesium.Cartesian3(massOverride.offsetE, massOverride.offsetN, 0), new Cesium.Cartesian3()
    );
    const hpr = new Cesium.HeadingPitchRoll(
      Cesium.Math.toRadians(-massOverride.rotation),
      Cesium.Math.toRadians(massOverride.pitch),
      Cesium.Math.toRadians(massOverride.roll)
    );
    return Cesium.Transforms.headingPitchRollToFixedFrame(shiftedOrigin, hpr);
  }

  // 검볼 핸들 배치 크기 기준 — 박스는 숫자 입력에서, GLB는 실제 렌더된 바운딩스피어에서 가져온다.
  function getMassExtent() {
    if (massOverride.source === 'glb' && glbModel) {
      const r = glbModel.boundingSphere.radius;
      return { halfWidth: r, halfDepth: r, halfHeight: r, midZ: 0 };
    }
    const width = parseFloat($('massWidth').value) || 20;
    const depth = parseFloat($('massDepth').value) || 15;
    const floors = Math.max(1, parseInt($('massManualFloors').value, 10) || 5);
    const floorHeight = parseFloat($('massFloorHeight').value) || FLOOR_HEIGHT;
    const halfHeight = (floors * floorHeight) / 2;
    return { halfWidth: width / 2, halfDepth: depth / 2, halfHeight, midZ: halfHeight };
  }

  // massOverride의 rotation/offsetE/offsetN/offsetZ/scale을 GLB 모델의 modelMatrix에 반영한다.
  function applyGlbTransform() {
    if (!glbModel || !siteGeometry) return;
    const modelFrame = getMassWorldFrame();
    if (!modelFrame) return;
    const scaleMatrix = Cesium.Matrix4.fromUniformScale(massOverride.scale);
    // 원본 파일의 원점이 아니라 모델 형태의 실제 중심(glbLocalCenter)이 대지 위치로 오도록
    // 먼저 그만큼 되돌린 뒤 스케일/회전/이동을 적용한다.
    const recenter = glbLocalCenter
      ? Cesium.Matrix4.fromTranslation(Cesium.Cartesian3.negate(glbLocalCenter, new Cesium.Cartesian3()))
      : Cesium.Matrix4.IDENTITY;
    const localMatrix = Cesium.Matrix4.multiply(scaleMatrix, recenter, new Cesium.Matrix4());
    glbModel.modelMatrix = Cesium.Matrix4.multiply(modelFrame, localMatrix, new Cesium.Matrix4());
  }

  // ── 건축법규검토에서 넘어온 매스 (층마다 평면이 다른 계단형) ────────────────
  // 위의 renderMassVolume()은 아래에서 위까지 같은 단면인 상자 하나를 뽑아 올리는 구조라
  // 층마다 평면이 다른 매스(정북일조 사선컷)를 표현할 수 없다. 그래서 상자 경로는 그대로 두고
  // (기존 기능 회귀 방지) 층마다 슬래브를 한 장씩 쌓는 별도 경로를 둔다.
  // 데이터 형식은 아래 applyHandoff()의 주석과 건축법규검토/CLAUDE.md 참고.
  function renderStackedMass(rings, floorRefs, fh, center) {
    massEntities.forEach(e => viewer.entities.remove(e));
    massEntities = [];
    massEntity = null;

    // 지형고도는 대지 "원래" 중심에서만 샘플링한다(박스 매스의 getMassWorldFrame과 같은 이유 —
    // 이동한 위치에서 다시 샘플링하면 버튼을 누를 때마다 지형 기복으로 높이가 들쭉날쭉해진다).
    const ground = getGroundHeight(center[0], center[1]) + massOverride.offsetZ;
    const floors = floorRefs.length;
    const height = floors * fh;
    // 흰 매스 + 층 경계마다 진한 선(2026-11-05 그멩님 요청 — 예전엔 층수별 초록~노랑 반투명 + 층 사이 틈).
    const massColor = Cesium.Color.WHITE;
    const floorLineColor = Cesium.Color.fromCssColorString('#3a3f47');

    // 층별 평면(rings)은 이미 정북일조 사선컷이 반영된 절대 lon/lat이라 피치/롤로 개별 왜곡할 수
    // 없다 — 대신 대지 중심의 ENU 접평면에서 전체를 하나의 덩어리로 평행이동+좌우회전만 적용한다.
    // getLocalAxisVectorENU/getMassWorldFrame(박스·GLB)와 똑같이 Matrix3.fromHeadingPitchRoll의
    // 부호규약(-massOverride.rotation)을 써야 한다 — 다른 부호를 쓰면 방향 버튼이 미는 방향과
    // 화면에서 실제로 도는 방향이 반대가 되어, 회전시킨 뒤 버튼을 누르면 건물 기준이 아니라
    // 지도 방위(동서남북) 기준으로 움직이는 것처럼 보인다.
    const centerOrigin = Cesium.Cartesian3.fromDegrees(center[0], center[1]);
    const enuFrame = Cesium.Transforms.eastNorthUpToFixedFrame(centerOrigin);
    const invFrame = Cesium.Matrix4.inverseTransformation(enuFrame, new Cesium.Matrix4());
    const headingRot = Cesium.Matrix3.fromHeadingPitchRoll(
      new Cesium.HeadingPitchRoll(Cesium.Math.toRadians(-massOverride.rotation), 0, 0), new Cesium.Matrix3()
    );
    const transformRing = ring => ring.map(([lon, lat]) => {
      const local = Cesium.Matrix4.multiplyByPoint(invFrame, Cesium.Cartesian3.fromDegrees(lon, lat), new Cesium.Cartesian3());
      const rotated = Cesium.Matrix3.multiplyByVector(headingRot, new Cesium.Cartesian3(local.x, local.y, 0), new Cesium.Cartesian3());
      return Cesium.Matrix4.multiplyByPoint(enuFrame, new Cesium.Cartesian3(rotated.x + massOverride.offsetE, rotated.y + massOverride.offsetN, 0), new Cesium.Cartesian3());
    });

    floorRefs.forEach((ringIdx, f) => {
      const ring = rings[ringIdx];
      if (!ring || ring.length < 3) return;
      const positions = transformRing(ring);
      const base = ground + f * fh;
      const e = viewer.entities.add({
        polygon: {
          hierarchy: new Cesium.PolygonHierarchy(positions),
          material: massColor, outline: true, outlineColor: floorLineColor,
          outlineWidth: 1,
          // 층고 그대로 붙여 쌓는다(틈 없음) — 층 경계는 윗면·아랫면 윤곽선이 층고 선이 된다.
          // ⚠ getMassWallQuads()의 z1도 같은 높이를 써야 AI 렌더 밑그림과 안 어긋난다.
          height: base, extrudedHeight: base + fh,
          shadows: Cesium.ShadowMode.ENABLED
        }
      });
      massEntities.push(e);
      if (f === 0) massEntity = e; // 2단계 카메라 프리셋(flyTo 대상)이 참조하는 엔티티
    });

    const labelPos = Cesium.Matrix4.multiplyByPoint(enuFrame, new Cesium.Cartesian3(massOverride.offsetE, massOverride.offsetN, 0), new Cesium.Cartesian3());
    const labelCarto = Cesium.Cartographic.fromCartesian(labelPos);
    const labelE = viewer.entities.add({
      position: Cesium.Cartesian3.fromDegrees(Cesium.Math.toDegrees(labelCarto.longitude), Cesium.Math.toDegrees(labelCarto.latitude), ground + height + 8),
      label: {
        text: `${floors}F · ${height.toFixed(0)}m\n건축법규검토 매스`,
        font: 'bold 13px Malgun Gothic, sans-serif', fillColor: Cesium.Color.WHITE,
        backgroundColor: Cesium.Color.fromCssColorString('#0b1210').withAlpha(0.85),
        showBackground: true, backgroundPadding: new Cesium.Cartesian2(8, 5),
        horizontalOrigin: Cesium.HorizontalOrigin.CENTER, verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        disableDepthTestDistance: Number.POSITIVE_INFINITY, scale: 0.9
      }
    });
    massEntities.push(labelE);
  }

  // ── 건축법규검토 → masscraft 핸드오프 ──────────────────────────────────────
  // 주소창의 ?mass=<JSON> 으로 넘어온다. 형식(v1):
  //   { v:1, src, addr, zone, fh, footprint, gfa,
  //     site:[[lon,lat],...],            // 대지 외곽선
  //     rings:[[[lon,lat],...], ...],    // 서로 다른 층 평면들(같은 모양은 한 번만 실림)
  //     floors:[0,0,0,1,2,...] }         // 층별로 위 rings의 몇 번을 쓰는지 (아래층부터)
  // ⚠ 이 형식은 건축법규검토와의 "약속"이다. 한쪽만 고치면 에러 없이 조용히 안 넘어온다 —
  // 그래서 v가 다르면 무시하지 말고 반드시 사용자에게 보이게 알린다.
  const HANDOFF_V = 1;
  let importedMass = null;

  function readHandoffFromUrl() {
    const raw = new URLSearchParams(location.search).get('mass');
    if (!raw) return;
    // 적용 후 주소창을 정리한다 — 새로고침할 때마다 같은 매스가 되살아나 혼란스럽지 않게.
    history.replaceState(null, '', location.pathname);
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch (err) {
      setStatus('건축법규검토에서 넘어온 데이터를 읽지 못했습니다 (형식 오류): ' + err.message);
      return;
    }
    if (payload.v !== HANDOFF_V) {
      setStatus(`건축법규검토와 데이터 형식 버전이 다릅니다 (넘어온 v${payload.v} ≠ masscraft v${HANDOFF_V}) — 양쪽 중 한쪽만 업데이트된 상태입니다. 개발자에게 알려주세요.`);
      return;
    }
    applyHandoff(payload);
  }

  // 페이지가 막 떴을 때 매스를 바로 그리면 두 가지가 조용히 틀어진다(둘 다 실측 확인, 2026-08-08):
  //  ① V-World SDK가 start() 직후 initPosition(전국 뷰, 900km)으로 카메라를 덮어써서, 우리 flyTo가
  //     먼저 나가면 무시되고 매스가 전국 뷰 어딘가에 점으로만 남는다.
  //  ② 지형 타일이 아직 안 올라와 globe.getHeight()가 실제 표고를 못 준다. 청담동(실제 36m)을
  //     17m로 답해서 매스가 땅속 19m에 묻힌 채 그려졌다. 에러는 한 줄도 안 난다.
  // 그래서 "카메라가 실제로 대지에 도착"하고 "지형이 다 올라온" 것을 확인한 뒤에 매스를 그린다.
  function flyToAndConfirm(lon, lat, alt) {
    return new Promise(resolve => {
      let tries = 0;
      const go = () => {
        flyTo(lon, lat, alt);
        setTimeout(() => {
          const c = viewer.camera.positionCartographic;
          const dLon = Math.abs(Cesium.Math.toDegrees(c.longitude) - lon);
          const dLat = Math.abs(Cesium.Math.toDegrees(c.latitude) - lat);
          const arrived = c.height < 5000 && dLon < 0.01 && dLat < 0.01;
          if (arrived || ++tries >= 3) resolve(arrived);
          else go(); // SDK의 초기 카메라에 밀렸다 — 다시 보낸다
        }, 1600);
      };
      go();
    });
  }

  function waitForGround(lon, lat) {
    return new Promise(resolve => {
      const carto = Cesium.Cartographic.fromDegrees(lon, lat);
      let tries = 0;
      const tick = () => {
        const h = viewer.scene.globe.getHeight(carto);
        // tilesLoaded까지 봐야 한다 — 거친 저해상도 타일만 올라온 상태에서도 getHeight는 숫자를
        // 돌려주지만 실제 표고와 20m 가까이 차이 난다(위 ②의 17m vs 36m가 정확히 이 경우).
        if ((typeof h === 'number' && viewer.scene.globe.tilesLoaded) || ++tries > 40) return resolve();
        setTimeout(tick, 250);
      };
      tick();
    });
  }

  async function applyHandoff(payload) {
    if (!payload.site || payload.site.length < 3 || !payload.rings || !payload.floors || !payload.floors.length) {
      setStatus('건축법규검토에서 넘어온 매스가 비어 있습니다 (대지 또는 층 정보 없음)');
      return;
    }
    // 넘어온 매스는 대지선·매스를 합성 가이드로 쓰는 "건물합성" 모드에서만 의미가 있다.
    setCaptureMode('건물합성');
    document.querySelectorAll('#captureModePicker .chip-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.captureMode === '건물합성');
    });

    const site = payload.site.slice();
    if (site[0][0] !== site[site.length - 1][0] || site[0][1] !== site[site.length - 1][1]) site.push(site[0]);
    applySite(site, payload.addr || '건축법규검토에서 넘어온 대지');

    const center = getCenter(siteGeometry);
    const fh = payload.fh || FLOOR_HEIGHT;
    const floors = payload.floors.length;

    setStatus(`건축법규검토에서 매스를 가져오는 중… ${payload.addr || ''} 로 이동합니다`);
    showHandoffOverlay(`${payload.addr || '대지'}로 이동 중…`);
    let arrived;
    // 점검 17번(11-13): 넘어온 자료가 이상해 아래 어디서든 오류가 나면 가림막이 영영 안 걷혔다 —
    // 무슨 일이 있어도 걷고, 오류는 상태바에 알린다.
    try {
      arrived = await flyToAndConfirm(center[0], center[1], Math.max(160, floors * fh * 4));
      await waitForGround(center[0], center[1]);
      massOverride.rotation = 0; massOverride.offsetE = 0; massOverride.offsetN = 0; massOverride.offsetZ = 0;
      const rotEl0 = $('massRotation'), rotVal0 = $('massRotationVal');
      if (rotEl0) rotEl0.value = 0;
      if (rotVal0) rotVal0.textContent = '0';
      stackedMassData = { rings: payload.rings, floorRefs: payload.floors, fh, center };
      renderStackedMass(payload.rings, payload.floors, fh, center);
      updateOffsetDisplay();
    } catch (err) {
      setStatus('건축법규검토에서 넘어온 매스를 그리지 못했습니다: ' + err.message);
      return;
    } finally {
      hideHandoffOverlay();
    }

    importedMass = payload;
    massOverride.source = 'handoff';
    // 면적은 건축법규검토가 화면에 띄웠던 값을 그대로 쓴다 — 여기서 다시 계산하면 투영식 차이로
    // 숫자가 미묘하게 달라져 "어느 쪽이 맞나" 헷갈리게 된다.
    Object.assign(MC.state, {
      floors, height: floors * fh,
      gfa: payload.gfa != null ? payload.gfa : 0,
      footprint: payload.footprint != null ? payload.footprint : 0,
      zoneName: payload.zone || MC.state.zoneName
    });
    updateImportedMassUI();
    setStatus(`건축법규검토에서 매스를 가져왔습니다 · ${payload.addr || ''} · ${floors}층 · 건축면적 ${payload.footprint}㎡ / 연면적 ${payload.gfa}㎡`
      + (arrived ? '' : ' · ⚠ 지도 이동에 실패했습니다 — 주소 검색으로 직접 찾아가세요'));
  }

  function showHandoffOverlay(text) {
    const el = $('handoffOverlay');
    if (!el) return;
    $('handoffOverlayText').textContent = text;
    el.style.display = 'flex';
  }

  function hideHandoffOverlay() {
    const el = $('handoffOverlay');
    if (el) el.style.display = 'none';
  }

  // 넘어온 매스나 GLB가 올라가 있는 동안에는 가로/세로/층수/층고 같은 상자 입력이 아무 효과가
  // 없다. 조용히 안 먹는 것처럼 보이지 않게, 입력을 잠그고 왜 잠겼는지 배지로 알린다.
  function updateImportedMassUI() {
    const badge = $('importedMassBadge');
    const on = !!importedMass;
    if (badge) {
      badge.style.display = on ? 'block' : 'none';
      if (on) {
        // 예전엔 "정북일조 컷이 반영된 층별 평면"이라고 **무조건** 적었다. 넘기는 쪽이 V1
        // 대지캔버스(3D 매싱)뿐이던 때는 맞는 말이었지만, 2026-08-31부터 법규검토 V2의 ④ 개요
        // 화면도 매스를 넘긴다 — 그쪽은 3D 매싱이 없어 대지 외곽선을 건폐율만큼 줄여 쌓은
        // 개략 상자다. 그대로 두면 "정북일조 반영"이라는 거짓 표시가 되므로 payload가 스스로
        // 밝히게 했다(approx/note는 선택 필드라 V1이 보내는 기존 payload는 그대로 동작한다).
        $('importedMassInfo').textContent =
          `${importedMass.addr || '건축법규검토'} · ${importedMass.floors.length}층 · `
          + (importedMass.approx
              ? (importedMass.note || '개략 매스 — 정북일조·이격 미반영')
              : '정북일조 컷이 반영된 층별 평면');
      }
    }
    const boxLocked = massOverride.source !== 'box';
    ['massWidth', 'massDepth', 'massManualFloors', 'massFloorHeight'].forEach(id => {
      const el = $(id);
      if (el) el.disabled = boxLocked;
    });
    // 회전(heading)은 handoff 매스도 층 전체를 덩어리로 돌릴 수 있어 잠그지 않는다 — 피치/롤만
    // 잠근다(층별 평면이 이미 정북일조 사선컷으로 서로 다른 모양이라 기울이면 의미가 없음).
    const pitchEl = $('massPitch'), rollEl = $('massRoll');
    if (pitchEl) pitchEl.disabled = (massOverride.source === 'handoff');
    if (rollEl) rollEl.disabled = (massOverride.source === 'handoff');
    const placeBtn = $('btnPlaceMass');
    if (placeBtn) placeBtn.disabled = boxLocked;

    const glbBadge = $('glbBadge');
    if (glbBadge) {
      const glbOn = massOverride.source === 'glb';
      glbBadge.style.display = glbOn ? 'block' : 'none';
      if (glbOn) $('glbInfo').textContent = `${glbFileName} · 스케일 ${massOverride.scale}`;
    }
  }

  function setBaseMap(type) {
    const ext = type === 'Satellite' ? 'jpeg' : 'png';
    if (baseLayerRef) viewer.imageryLayers.remove(baseLayerRef);
    baseLayerRef = viewer.imageryLayers.addImageryProvider(
      new Cesium.UrlTemplateImageryProvider({
        url: `https://api.vworld.kr/req/wmts/1.0.0/${API_KEY}/${type}/{z}/{y}/{x}.${ext}`,
        maximumLevel: 19, credit: '© VWorld'
      })
    );
    viewer.imageryLayers.lowerToBottom(baseLayerRef);
    ['Base', 'Satellite', 'Hybrid'].forEach(t => {
      const m = { Base: 'btn-base', Satellite: 'btn-sat', Hybrid: 'btn-hyb' };
      $(m[t]).classList.toggle('active', t === type);
    });
  }

  function clearMass() {
    if (gumballAttached) { gumballAttached = false; window.Gumball.detach(); }
    massEntities.forEach(e => viewer.entities.remove(e));
    massEntities = [];
    massEntity = null;
    if (glbModel) { viewer.scene.primitives.remove(glbModel); glbModel = null; glbFileName = null; glbLocalCenter = null; }

    const wasImported = !!importedMass;
    const wasGlb = massOverride.source === 'glb';
    importedMass = null;
    stackedMassData = null;
    massOverride.source = 'box';
    // 이전 매스의 이동/회전값이 남아있으면 다음에 올리는 매스(박스든 GLB든)가 그 잔여값을
    // 그대로 물려받는다 — 방향 버튼을 눌렀는데 대각선으로 튀는 것처럼 보이는 원인이었다.
    massOverride.rotation = 0; massOverride.pitch = 0; massOverride.roll = 0;
    massOverride.offsetE = 0; massOverride.offsetN = 0; massOverride.offsetZ = 0;
    [['massRotation', 'massRotationVal'], ['massPitch', 'massPitchVal'], ['massRoll', 'massRollVal']].forEach(([id, valId]) => {
      const el = $(id), valEl = $(valId);
      if (el) el.value = 0;
      if (valEl) valEl.textContent = '0';
    });
    updateOffsetDisplay();
    updateImportedMassUI();
    setStatus(wasGlb
      ? 'GLB 모델을 해제했습니다 — 이제 가로·세로·층수로 직접 매스를 올릴 수 있습니다'
      : wasImported
        ? '넘어온 매스를 해제했습니다 — 이제 가로·세로·층수로 직접 매스를 올릴 수 있습니다'
        : '매스 초기화됨');
  }

  function getCoords(geom) {
    if (!geom) return [];
    if (geom.type === 'Polygon') return geom.coordinates[0];
    if (geom.type === 'MultiPolygon') return geom.coordinates[0][0];
    return [];
  }

  function getCenter(geom) {
    const coords = getCoords(geom);
    if (!coords.length) return null;
    const lon = coords.reduce((s, c) => s + c[0], 0) / coords.length;
    const lat = coords.reduce((s, c) => s + c[1], 0) / coords.length;
    return [lon, lat];
  }

  function calcArea(geom) {
    const coords = getCoords(geom);
    if (coords.length < 3) return 0;
    let area = 0;
    const n = coords.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      area += coords[i][0] * coords[j][1];
      area -= coords[j][0] * coords[i][1];
    }
    area = Math.abs(area) / 2;
    const avgLat = coords.reduce((s, c) => s + c[1], 0) / coords.length;
    const latM = 111000, lonM = 111000 * Math.cos(avgLat * Math.PI / 180);
    return area * latM * lonM;
  }

  function pointInRing(lon, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  // 도로(도) 지목 필지는 감싼 블록마다 구멍(내부 링)이 뚫린 MultiPolygon으로 온다 — 바깥
  // 링만 보면 그 블록 안 모든 필지가 "도로 안"으로 잘못 판정된다(2026-09-15 실측: 한남동
  // 737-21 검색 시 옆 도로 필지 743-28이 84,698㎡ 대지로 잘못 선택됨). 외곽 링 안이면서
  // 그 폴리곤의 구멍 링 어디에도 안 들어갈 때만 포함으로 친다.
  function pointInGeom(lon, lat, geom) {
    if (!geom) return false;
    const polys = geom.type === 'Polygon' ? [geom.coordinates]
      : geom.type === 'MultiPolygon' ? geom.coordinates : [];
    return polys.some(rings =>
      pointInRing(lon, lat, rings[0]) && !rings.slice(1).some(hole => pointInRing(lon, lat, hole)));
  }

  function flyTo(lon, lat, alt = 500) {
    // camera.flyTo({destination})은 좌표를 "카메라 위치"로만 쓰기 때문에 pitch가 -90이 아니면
    // 실제 목표 지점이 화면 중앙에서 벗어나 보인다. flyToBoundingSphere + offset으로 목표 지점을
    // 항상 화면 중앙에 고정한다.
    const target = new Cesium.BoundingSphere(Cesium.Cartesian3.fromDegrees(lon, lat, 0), 20);
    viewer.camera.flyToBoundingSphere(target, {
      offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-55), alt),
      duration: 1.2
    });
  }

  function setStatus(msg) { $('statusBar').textContent = msg; }

  // ── 매스 벽면을 "지금 화면 기준 0~1 좌표"로 뽑기 ─────────────────────────────
  // AI 렌더 밑그림에서 벽돌을 벽면 방향·원근에 맞춰 깔기 위한 것. 지금까지는 화면 수평으로
  // 도배하고 실루엣으로 오려내서 "재질 한 장을 그냥 얹은" 그림이 됐다(실측 2026-08-28 — 이
  // 모델은 밑그림을 거의 그대로 재현하므로, 원하는 그림은 밑그림에서 만들어야 한다).
  //
  // 반드시 캡처하는 그 순간에 불러야 한다 — 카메라가 조금이라도 움직이면 좌표가 어긋난다.
  // 반환: [{ pts:[{x,y}×4 · 좌하→우하→우상→좌상], wm, hm, depth }] · 먼 면부터(그리는 순서)
  function getMassWallQuads() {
    if (!viewer || !stackedMassData) return [];   // 박스·GLB 매스는 아직 미지원
    const { rings, floorRefs, fh, center } = stackedMassData;
    const canvas = viewer.canvas;
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    if (!cw || !ch) return [];
    const toWin = Cesium.SceneTransforms.worldToWindowCoordinates
      || Cesium.SceneTransforms.wgs84ToWindowCoordinates;
    const camPos = viewer.scene.camera.positionWC;

    // 층 폴리곤을 만들 때와 똑같은 변환(이동·회전)을 써야 화면과 어긋나지 않는다.
    const ground = getGroundHeight(center[0], center[1]) + massOverride.offsetZ;
    const centerOrigin = Cesium.Cartesian3.fromDegrees(center[0], center[1]);
    const enuFrame = Cesium.Transforms.eastNorthUpToFixedFrame(centerOrigin);
    const invFrame = Cesium.Matrix4.inverseTransformation(enuFrame, new Cesium.Matrix4());
    const headingRot = Cesium.Matrix3.fromHeadingPitchRoll(
      new Cesium.HeadingPitchRoll(Cesium.Math.toRadians(-massOverride.rotation), 0, 0), new Cesium.Matrix3()
    );
    const transformRing = ring => ring.map(([lon, lat]) => {
      const local = Cesium.Matrix4.multiplyByPoint(invFrame, Cesium.Cartesian3.fromDegrees(lon, lat), new Cesium.Cartesian3());
      const rotated = Cesium.Matrix3.multiplyByVector(headingRot, new Cesium.Cartesian3(local.x, local.y, 0), new Cesium.Cartesian3());
      return Cesium.Matrix4.multiplyByPoint(enuFrame, new Cesium.Cartesian3(rotated.x + massOverride.offsetE, rotated.y + massOverride.offsetN, 0), new Cesium.Cartesian3());
    });
    // 바닥 높이의 점을 원하는 절대고도로 올린다(폴리곤의 height/extrudedHeight와 같은 기준).
    const atHeight = (cart, h) => {
      const c = Cesium.Cartographic.fromCartesian(cart);
      return Cesium.Cartesian3.fromRadians(c.longitude, c.latitude, h);
    };

    const faces = [];
    floorRefs.forEach((ringIdx, f) => {
      const ring = rings[ringIdx];
      if (!ring || ring.length < 3) return;
      const flat = transformRing(ring);
      const z0 = ground + f * fh, z1 = z0 + fh;   // 렌더(renderStackedMass)와 같은 높이 — 층 사이 틈 없음
      // 층 평면의 중심 — 벽면이 바깥쪽 어디를 보는지 판단하는 기준점.
      const mid = flat.reduce((t, q) => Cesium.Cartesian3.add(t, q, new Cesium.Cartesian3()), new Cesium.Cartesian3());
      Cesium.Cartesian3.divideByScalar(mid, flat.length, mid);
      for (let i = 0; i < flat.length; i++) {
        const a = flat[i], b = flat[(i + 1) % flat.length];
        // 카메라를 등진 벽(뒷면)은 뺀다. 안 빼면 계단형에서 위층이 물러난 자리로 뒷벽이 그대로
        // 보이고, 그 벽은 벽돌이 반대 방향으로 깔려서 "어디는 평평하고 어디는 삐딱한" 그림이 된다
        // (실측 2026-08-30). 판정은 감기 방향과 무관하게: 층 중심 → 벽면 중심 방향이 바깥쪽이므로,
        // 그 방향이 카메라 쪽을 향하면 앞면이다.
        const faceMid = Cesium.Cartesian3.midpoint(a, b, new Cesium.Cartesian3());
        const outward = Cesium.Cartesian3.subtract(faceMid, mid, new Cesium.Cartesian3());
        const toCam = Cesium.Cartesian3.subtract(camPos, faceMid, new Cesium.Cartesian3());
        if (Cesium.Cartesian3.dot(outward, toCam) <= 0) continue;
        const world = [atHeight(a, z0), atHeight(b, z0), atHeight(b, z1), atHeight(a, z1)];
        const win = world.map(w => toWin(viewer.scene, w));
        if (win.some(q => !q)) continue;               // 카메라 뒤 등 투영 불가
        faces.push({
          pts: win.map(q => ({ x: q.x / cw, y: q.y / ch })),
          wm: Cesium.Cartesian3.distance(a, b),        // 벽면 실제 가로(m)
          hm: fh,                                      // 벽면 실제 세로(m) — z1과 같은 층고
          depth: world.reduce((t, w) => t + Cesium.Cartesian3.distance(camPos, w), 0) / 4
        });
      }
    });
    // 먼 면부터 그린다 — 뒷면을 앞면이 덮으므로 앞뒤 판정을 따로 안 해도 된다(화가 알고리즘).
    return faces.sort((p, q) => q.depth - p.depth);
  }

  MC.engine = {
    init, doSearch, setBaseMap, getMassWallQuads,
    setCaptureMode, setSiteMode, confirmSite, resetSiteSelection, toggleSiteLineVisibility, toggleGumballVisibility, setCaptureClean,
    restoreHiddenBuildingsUI, toggleClickHideMode,
    placeMassOnParcel, nudgeMass, clearMass, loadGlbFile,
    resetView, resetNorth, locateMe, zoomIn, zoomOut, toggleFullscreen, toggleMoveControl, measurePlaceholder,
    getViewer: () => viewer,
    getMassEntity: () => massEntity,
    getMassCenter: () => (siteGeometry ? getCenter(siteGeometry) : null),
    getMassHeight: () => MC.state.height
  };
})();
