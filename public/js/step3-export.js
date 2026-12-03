// 3단계: 화면 캡처 · AI 프롬프트 생성 · 클립보드 복사 · Before/After 비교 · 갤러리 저장
window.MC = window.MC || {};

(function () {
  const setStatus = MC.util.setStatus;

  function buildPrompt() {
    return MC.promptTemplates.buildLockPrompt(MC.state);
  }

  // 타일이 덜 올라온 채로 캡처하면 건물이 미로드 타일 기본색(파란색)으로 찍힌다.
  // globe.tilesLoaded로 기다려봐도 실사용에서 계속 파랗게 찍히는 걸 확인함 — V-World SDK가
  // 감싼 뷰어라 이 플래그가 실제 로딩 상태를 못 따라가고 거의 항상 true를 주는 것으로 보인다.
  // 그래서 플래그를 믿지 않고 무조건 최소 1.2초를 기다린 뒤, 혹시 몰라 플래그 대기도 보너스로 더 한다.
  // 캡처(captureScreen)와 경로 영상 녹화(cam-path.js)가 같이 쓴다.
  // ponytail: V-World 쪽에 "이 타일까지 다 그려졌다"를 알려주는 진짜 신호가 있다면 그걸로 교체할 것.
  async function waitTiles(viewer) {
    setStatus('타일을 마저 불러오는 중...');
    await new Promise(resolve => setTimeout(resolve, 1200));
    if (viewer.scene.globe.tilesLoaded) return;
    await new Promise(resolve => {
      let tries = 0;
      let stable = 0;
      const tick = () => {
        stable = viewer.scene.globe.tilesLoaded ? stable + 1 : 0;
        if (stable >= 2 || ++tries > 40) return resolve();
        setTimeout(tick, 250);
      };
      tick();
    });
  }

  async function captureScreen() {
    const viewer = MC.engine.getViewer();
    if (!viewer) { setStatus('먼저 지도를 불러오세요.'); return; }

    await waitTiles(viewer);

    // 캡처에 검볼·대지경계선·치수 라벨이 섞이면 AI가 결과에 그대로 그려넣는다 — 잠깐 숨기고 찍는다
    MC.engine.setCaptureClean(true);
    // AI 인페인팅에 넘어가는 실제 픽셀 수를 키운다 — 화면 그대로 찍으면 건물이 화면의 일부만
    // 차지해서 벽돌 줄눈·창틀 같은 디테일이 그려질 픽셀 자체가 없다(실측 2026-08-27). 캔버스를
    // 늘려 찍는 게 아니라 resolutionScale을 올려 Cesium이 실제로 그 해상도로 다시 그리게 한다
    // (진짜 디테일이 더 그려짐 — 찍은 뒤 늘리는 것과 다르다). 1.6배까지만 — 그 이상은 낮은 GPU에서
    // 프레임이 눈에 띄게 느려진다.
    const AI_CAPTURE_SCALE = 1.6;
    const prevResolutionScale = viewer.resolutionScale;
    let dataUrl;
    // 도중에 오류가 나도 대지선·검볼·해상도는 반드시 되돌린다(cam-path.js 녹화와 같은 방식).
    try {
      viewer.resolutionScale = AI_CAPTURE_SCALE;
      // 캔버스 렌더 직후 프레임에서 캡처해야 검은 화면이 잡히지 않는다 — 두 번 그려서 확실히 한다
      viewer.render();
      viewer.render();
      // JPEG는 압축 자국이 재질 경계에 그대로 반영돼 결과가 지저분해진다 — 캡처는 무손실 PNG로.
      dataUrl = viewer.canvas.toDataURL('image/png');
      // 벽면의 화면 좌표는 반드시 지금(카메라가 캡처와 같은 상태일 때) 뽑아둔다 — AI 밑그림에서
      // 벽돌을 벽면 방향대로 깔 때 쓴다. 나중에 카메라가 움직이면 다시 구할 방법이 없다.
      MC.state.massWalls = MC.engine.getMassWallQuads ? MC.engine.getMassWallQuads() : [];
    } finally {
      viewer.resolutionScale = prevResolutionScale;
      MC.engine.setCaptureClean(false);
    }
    viewer.render();
    MC.state.screenshotDataUrl = dataUrl;
    // 앞 캡처로 고른 AI 결과는 이 새 캡처의 짝이 아니다 — 남겨 두면 저장할 때 새 화면에 옛 결과가 붙는다.
    MC.state.renderDataUrl = null;
    document.getElementById('compareWrap').style.display = 'none';

    const thumb = document.getElementById('captureThumb');
    thumb.src = dataUrl;
    document.getElementById('captureThumbWrap').style.display = 'block';

    document.getElementById('promptText').value = buildPrompt();

    const compareBefore = document.getElementById('compareBefore');
    if (compareBefore) compareBefore.src = dataUrl;

    setStatus('화면을 캡처했습니다. 이미지를 클립보드에 복사하는 중...');
    copyImage();
  }

  // 저장해 둔 캡처 dataUrl(JPEG)을 클립보드용 PNG blob으로 바꾼다.
  // 클립보드 이미지 붙여넣기는 브라우저가 image/png만 안정적으로 받아서 다시 인코딩한다
  // (저장용 dataUrl은 용량 때문에 JPEG 그대로 두고, 여긴 복사 전용으로 따로 만든다).
  function screenshotToPngBlob(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext('2d').drawImage(img, 0, 0);
        canvas.toBlob(b => b ? resolve(b) : reject(new Error('이미지 변환 실패')), 'image/png');
      };
      img.onerror = () => reject(new Error('캡처 이미지를 읽지 못했습니다'));
      img.src = dataUrl;
    });
  }

  // 캡처된 이미지를 클립보드에 복사(ChatGPT 등에 바로 붙여넣기용).
  async function copyImage() {
    // 라이브 WebGL 캔버스를 다시 읽으면 안 된다 — preserveDrawingBuffer가 꺼져 있어서 화면에
    // 합성되고 나면 그리기 버퍼가 비워진다. 그래서 캡처 직후가 아닌 시점(=버튼을 누른 순간)에
    // 읽으면 검은 이미지가 그대로 클립보드에 들어간다. 캡처 때 떠 둔 dataUrl만 쓴다.
    const dataUrl = MC.state.screenshotDataUrl;
    if (!dataUrl) { setStatus('먼저 화면을 캡처하세요.'); return; }
    try {
      // clipboard.write는 브라우저의 "방금 클릭했다" 판정이 살아있는 동안에만 허용된다 —
      // await로 blob을 먼저 만들고 나서 write를 부르면 그 판정이 이미 끝나버려 조용히 실패한다.
      // ClipboardItem에 Promise를 그대로 넘기면 write 호출 자체는 즉시(동기) 실행되고 blob 생성은
      // 나중에 끝나도 되므로 이 판정 안에 들어간다.
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': screenshotToPngBlob(dataUrl) })
      ]);
      setStatus('캡처 이미지를 클립보드에 복사했습니다. ChatGPT 탭에서 Ctrl+V로 붙여넣으세요.');
    } catch (err) {
      setStatus('이미지 클립보드 복사 실패: ' + err.message + ' — "🖼 이미지 복사" 버튼으로 다시 시도해보세요.');
    }
  }

  async function copyPrompt() {
    const text = document.getElementById('promptText').value;
    if (!text) { setStatus('먼저 화면을 캡처해 프롬프트를 생성하세요.'); return; }
    try {
      await navigator.clipboard.writeText(text);
      setStatus('프롬프트를 클립보드에 복사했습니다.');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setStatus('프롬프트를 클립보드에 복사했습니다.');
    }
  }

  // 비교 슬라이더는 ui/compare.js로 옮겼다(AI 워크벤치와 공용). 이름은 그대로 쓴다.
  const { wireCompareDrag, showCompare, openMainCompare, closeMainCompare } = MC.compare;

  function wireRenderUpload() {
    document.getElementById('renderUpload').addEventListener('change', e => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        showCompare(reader.result);
        setStatus('렌더링 이미지를 업로드했습니다.');
      };
      reader.readAsDataURL(file);
    });
  }

  // AI 워크벤치는 ai/workbench-legacy.js로 옮겼다. 저장 흐름에서 한 번 부르는 이 함수만
  // 늦게 묶어서(호출 시점에 찾아서) 쓴다 — 그 파일이 이 파일보다 나중에 로드되기 때문.
  const closeAiRenderOverlay = (...args) => MC.export.closeAiRenderOverlay(...args);

  // 갤러리에서 재수정 흐름으로 들어왔을 때만 쓰는 저장 함수 — 원본 캡처를 덮어쓰지 않고
  // 원본의 대지/용도지역 등 메타데이터를 그대로 물려받은 새 캡처를 만든다.
  async function saveForkCapture() {
    const s = MC.state;
    const forkStatusEl = document.getElementById('aiForkSaveStatus');
    if (!s.editingCaptureId) return;
    if (!s.renderDataUrl) {
      setStatus('먼저 결과 이미지를 하나 선택하세요.');
      forkStatusEl.textContent = '먼저 결과 이미지를 하나 선택하세요.';
      return;
    }

    // 참조 이미지만으로 생성하면 이 칸이 비어 있다 — 그때는 생성에 실제로 쓴 문장을 남긴다.
    const promptText = document.getElementById('aiOverlayPrompt').value
      || s.lastAiPrompt || '참조 이미지로 생성 (프롬프트 없음)';
    try {
      await MC.api.post(`/api/captures/${s.editingCaptureId}/fork`, {
        prompt_text: promptText,
        render_image_base64: s.renderDataUrl
      });
      setStatus('새 카드로 갤러리에 저장했습니다.');
      forkStatusEl.textContent = '새 카드로 갤러리에 저장했습니다.';
      if (MC.gallery && MC.gallery.refreshMine) MC.gallery.refreshMine();
      closeAiRenderOverlay();
    } catch (err) {
      setStatus('저장 실패: ' + err.message);
      forkStatusEl.textContent = '저장 실패: ' + err.message;
    }
  }

  async function saveCapture() {
    const s = MC.state;
    if (!s.screenshotDataUrl) { setStatus('먼저 화면을 캡처하세요.'); return; }

    // 이 함수는 3단계(검토·내보내기)의 저장 버튼 전용이다 — AI 수정 오버레이의 프롬프트칸
    // (aiOverlayPrompt)이 아니라 3단계 자신의 프롬프트칸(promptText)을 읽어야 한다. AI 수정
    // 오버레이를 한 번도 안 열었으면 aiOverlayPrompt는 계속 빈 문자열이라, 그걸 읽으면
    // 서버가 필수값 누락으로 저장을 거부한다(실측 문제).
    const promptText = document.getElementById('promptText').value;
    try {
      await MC.api.post('/api/captures', {
        address: s.address, zone_name: s.zoneName, parcel_area: s.area, bcr: s.bcr, far: s.far,
        floors: s.floors, height: s.height, gfa: s.gfa,
        camera_preset: s.cameraPreset, style: s.style, time_of_day: `${s.hour}시(${MC.view2.timeLabel(s.hour)})`,
        season: s.season, prompt_text: promptText,
        screenshot_base64: s.screenshotDataUrl,
        render_image_base64: s.renderDataUrl || undefined
      });
      setStatus('갤러리에 저장했습니다.');
      if (MC.gallery && MC.gallery.refreshMine) MC.gallery.refreshMine();
    } catch (err) {
      setStatus('저장 실패: ' + err.message);
    }
  }

  MC.export = { buildPrompt, captureScreen, waitTiles, copyPrompt, copyImage, saveCapture, saveForkCapture, wireCompareDrag, wireRenderUpload, openMainCompare, closeMainCompare };
})();
