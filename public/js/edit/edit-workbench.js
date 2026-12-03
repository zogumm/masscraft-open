// 출처: js/ai/workbench-legacy.js 2026-10-26 사본 — AI수정 전용 페이지(edit.html)용. 원본은 v1 동결이라 손대지 않고
// 여기서만 고친다(docs/v2/2026-10-26_AI수정페이지/0단계_이식범위표.md). 레거시가 지워지면 이 파일이 정본이 된다.
// v1 AI 워크벤치(5단계) — step3-export.js에서 내용 변경 없이 그대로 떼어낸 것이다.
// 설계문서 3단계("기계적 분리"): 이 파일이 붙어 있던 자리에서 떨어져 나와도 e2e가
// 그대로 통과하면, 3단계(내보내기)와 5단계(AI 수정)의 경계가 옳다는 뜻이다.
// v2 워크벤치(ai/workbench.js)가 완성되면 이 파일은 통째로 지운다.
//
// 원래 한 클로저에 있어서 그냥 부르던 두 개만 위에서 별칭으로 받아온다 — 아래 본문은 무변경.
window.MC = window.MC || {};

(function () {
  const setStatus = MC.util.setStatus;
  const showCompare = MC.compare.showCompare;

  const AI_REF_ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
  const AI_RENDER_MAX_REFERENCES_LOCAL = 6;
  // 파일 → data URL 변환은 ui/util.js가 소유한다(v2 워크벤치도 같은 함수를 써야 서버로 가는
  // 바이트가 같다). 이름과 기본값은 그대로라 아래 호출부는 손대지 않았다.
  const AI_BASE_FILE_MAX_DIMENSION = MC.util.BASE_FILE_MAX_DIMENSION;
  const fileToDataUrl = MC.util.fileToDataUrl;

  let aiProvider = 'local';
  let aiQuality = 'medium';
  let aiMode = 'preserve-shape';
  let aiCount = 1;
  let aiAspectRatio = 'auto';
  let aiResolution = '1k';
  let aiBaseImage = null; // 가운데에 보이는 기본 이미지(렌더 결과 우선, 없으면 지도 캡처)
  // 워크벤치를 열 때 3단계 프롬프트칸에서 그대로 복사해 온 문장. "사용자가 직접 쓴 것"과
  // 구분하려고 들고 있는다 — 아래 generateAiRender에서 참조가 붙었을 때만 쓴다.
  let aiInheritedPrompt = '';
  // 가운데 기본 이미지가 "이미 사진처럼 렌더된 결과"인지, "초록 매스가 그대로인 지도 캡처"인지.
  // composeAiPrompt의 초록 제거 지시를 켤지 말지가 여기서 갈린다.
  // 가운데 기본 이미지가 뭐냐에 따라 프롬프트 첫 문장이 달라진다.
  //   mass  — 지도에서 캡처한 초록 매스(초록 박스를 지우라고 말해야 함)
  //   render— 이미 사진처럼 렌더된 이미지(그대로 두라고 말해야 함)
  //   model — 내 파일에서 불러온 모델링 화면(초록 박스는 없지만 사진처럼 바꿔야 함)
  let aiBaseKind = 'mass';

  const AI_PROVIDER_HINTS = {
    local: `참조 이미지를 연결하면 형태는 가운데 이미지 그대로 두고 지정한 부위만 바꿔서 생성합니다(무료, 로컬 ComfyUI가 켜져 있어야 함, 참조 이미지 최대 ${AI_RENDER_MAX_REFERENCES_LOCAL}장).`,
  };
  // 프롬프트칸 안내문. 클라우드는 유튜브(Magnific) 방식 — 번호로 이미지를 가리키는 예시를 보여준다.
  const AI_PROMPT_PLACEHOLDERS = {
    local: '이 에셋을 어떻게 편집하고 싶은지 설명해주세요\n\n비워두면 연결한 참조 이미지만 보고 생성합니다.',
    cloud: '프롬프트를 직접 쓰세요.\n\n1번 = 가운데 기본 이미지, 2번부터 = 카드에 붙은 번호'
  };

  const AI_PROVIDER_LABELS = { local: '로컬(무료)', codex: 'Codex(무료)' };
  AI_PROVIDER_HINTS.codex = '이 컴퓨터의 Codex(ChatGPT 구독)로 생성합니다 — 추가 비용 없음, 1장에 1~2분. 쓴 문장이 그대로 갑니다.';

  // 토글 버튼 하나 + 그 아래 펼쳐지는 항목 패널 — 모델과 화면비가 같은 동작을 공유한다.
  // (해상도·퀄리티는 접히지 않는 버튼 행이라 이 패턴을 쓰지 않는다.)
  // openDisplay는 펼쳤을 때 쓸 display 값 — 화면비는 3열 그리드라 flex를 넣으면 배치가 깨진다.
  function toggleSelectPanel(panelId, openDisplay) {
    const panel = document.getElementById(panelId);
    panel.style.display = panel.style.display === 'none' ? openDisplay : 'none';
  }
  function toggleAiModelPanel() { toggleSelectPanel('aiProviderRow', 'flex'); }
  function toggleAiRatioPanel() { toggleSelectPanel('aiRatioGrid', 'grid'); }

  // 퀄리티는 OpenAI에서만 쓰는 값이라 그때만 보인다(Advanced와는 무관 — Advanced는 화면비만 연다).
  function syncAiQualityVisibility() {
    const show = aiProvider === 'openai';
    document.getElementById('aiQualityLabel').style.display = show ? 'block' : 'none';
    document.getElementById('aiQualityRow').style.display = show ? 'flex' : 'none';
  }

  function setAiProvider(provider) {
    aiProvider = provider;
    document.querySelectorAll('.ai-select-opt[data-provider]').forEach(btn => {
      btn.classList.toggle('selected', btn.dataset.provider === provider);
    });
    document.getElementById('aiModelToggleLabel').textContent = AI_PROVIDER_LABELS[provider];
    document.getElementById('aiProviderRow').style.display = 'none';
    const showMode = provider !== 'local';
    document.getElementById('aiModeRow').style.display = showMode ? 'flex' : 'none';
    document.getElementById('aiModeLabel').style.display = showMode ? 'block' : 'none';
    document.getElementById('aiRenderHint').textContent = AI_PROVIDER_HINTS[provider];
    syncAiQualityVisibility();
    // 클라우드는 자동문장이 없으니 번호로 가리키는 예시를 안내문으로 보여준다.
    const promptEl = document.getElementById('aiOverlayPrompt');
    if (promptEl) promptEl.placeholder = AI_PROMPT_PLACEHOLDERS[provider === 'local' ? 'local' : 'cloud'];
    // Gemini는 서버가 마스크를 읽지 않는다(ai-render.js Gemini 분기) — 영역 도구를 숨겨 "되는 척"을 없앤다.
    // 그린 영역 데이터는 지우지 않아 로컬/OpenAI로 돌아오면 그대로 산다.
    const overlay = document.getElementById('aiRenderOverlay');
    // AI수정 페이지: Gemini·Codex도 영역을 "색·번호 표시 사진"으로 받으므로(edit-page.js) 영역 도구를 숨기지 않는다.
    if (overlay) overlay.classList.remove('ai-cloud-noregion');
    if (provider === 'gemini' && aiArmedRegionKey) armAiRegion(null);
  }

  // 생성 장수·해상도·퀄리티 세 행이 같은 .ai-count-btn 모양을 공유한다 — 반드시 각자의
  // data 속성으로 범위를 좁혀야 서로의 선택 표시를 지우지 않는다.
  function setAiQuality(quality) {
    aiQuality = quality;
    document.querySelectorAll('.ai-count-btn[data-quality]').forEach(btn => {
      btn.classList.toggle('selected', btn.dataset.quality === quality);
    });
  }

  function setAiCount(count) {
    aiCount = count;
    document.querySelectorAll('.ai-count-btn[data-count]').forEach(btn => {
      btn.classList.toggle('selected', Number(btn.dataset.count) === count);
    });
  }

  function setAiMode(mode) {
    aiMode = mode;
    document.querySelectorAll('.ai-mode-btn').forEach(btn => {
      btn.classList.toggle('selected', btn.dataset.mode === mode);
    });
  }

  // Advanced 스위치는 화면비 선택만 열고 닫는다 — 해상도·퀄리티는 항상 그대로 보인다.
  function toggleAiAdvanced() {
    const btn = document.getElementById('aiAdvancedToggle');
    const on = !btn.classList.contains('selected');
    btn.classList.toggle('selected', on);
    document.getElementById('aiRatioRow').style.display = on ? 'block' : 'none';
  }

  function setAiResolution(resolution) {
    aiResolution = resolution;
    document.querySelectorAll('.ai-count-btn[data-resolution]').forEach(btn => {
      btn.classList.toggle('selected', btn.dataset.resolution === resolution);
    });
  }

  function setAiAspectRatio(ratio) {
    aiAspectRatio = ratio;
    document.querySelectorAll('.ai-ratio-btn[data-ratio]').forEach(btn => {
      btn.classList.toggle('selected', btn.dataset.ratio === ratio);
    });
    document.getElementById('aiRatioToggleLabel').textContent = ratio === 'auto' ? 'Auto' : ratio;
    document.getElementById('aiRatioGrid').style.display = 'none';
  }

  const AI_CARD_W = 132;   // .ai-ref-card 너비 (app.css와 같아야 한다)
  const AI_CARD_GAP = 16;
  // 카드가 이 위로는 못 올라간다 — 위로 끌면 "참조 이미지 연결" 헤더를 덮어버려서 막는다.
  const AI_ZONE_TOP = 44;

  // 카드마다 색을 하나씩 줘서, 이미지 위에 그린 영역이 어느 참조 것인지 한눈에 보이게 한다.
  const AI_REF_TONES = ['#e0a458', '#8fd694', '#6ec5d9', '#d98fb0', '#c9a9e0', '#e0d47a'];

  // 참조 카드에 붙는 한국어 자동문장은 ai/providers/local.js가 소유한다 — 실측으로 굳은
  // 문장이라 사본이 두 벌이 되면 한쪽만 고쳐져 어긋난다(그래서 v2에서 한 곳으로 모았다).

  let aiRefSlots = [];
  let aiExtraSeq = 0;
  let aiMaterialSeq = 1; // 기본 '재질' 카드가 1번 — "+재질 추가"로 만들면 2번부터
  let aiArmedRegionKey = null; // 지금 이미지 위에 영역을 그리려고 대기 중인 참조

  // key는 id 접미사이자 서버로 보내는 role.
  function defaultAiRefSlots() {
    return [
      { key: 'material', label: '재질', tone: AI_REF_TONES[0] },
      { key: 'environment', label: '주변환경', tone: AI_REF_TONES[1] },
      { key: 'shape', label: '형태', tone: AI_REF_TONES[2] }
    ];
  }

  const escapeHtml = MC.util.escapeHtml;

  function refSuffix(key) {
    return key.charAt(0).toUpperCase() + key.slice(1);
  }

  // 어디에 적용할지를 프롬프트 문구로 만든다. 직접 쓴 부위 이름("외벽")과 그린 영역(좌표)은
  // 역할이 다르다 — 이름은 AI가 알아듣는 말이고, 영역은 어디인지를 정확히 짚어준다. 둘 다
  // 있으면 같이 넣는 게 제일 잘 먹는다.
  function refRegionPhrase(slot) {
    const target = (slot.target || '').trim();
    const r = slot.bbox;
    if (!r) return target || '이미지 전체';
    const pct = v => Math.round(v * 100);
    const coords = `이미지의 가로 ${pct(r.x)}~${pct(r.x + r.w)}%, 세로 ${pct(r.y)}~${pct(r.y + r.h)}% 영역`;
    return target ? `${target}(${coords})` : coords;
  }

  function buildAiRefCard(slot) {
    const suffix = refSuffix(slot.key);
    const card = document.createElement('div');
    card.id = 'aiRefRow' + suffix;
    card.className = 'ai-ref-card empty';
    card.style.setProperty('--tone', slot.tone);
    // 버튼은 썸네일 위에 얹는다 — 이름 옆에 두면 가로로 40px 넘게 잡아먹어서 카드를 좁힐 수 없다.
    // <label> 바깥에 둬야 아이콘을 눌렀을 때 파일 선택창이 같이 열리지 않는다.
    card.innerHTML = `<div class="ai-ref-thumbwrap">
        <label class="ai-ref-thumb empty" id="aiRefThumb${suffix}" for="aiRef${suffix}">
          <input type="file" id="aiRef${suffix}" accept="image/*" class="file-input-hidden">
        </label>
        <span class="ai-ref-num" id="aiRefNum${suffix}" title="프롬프트에서 이 사진을 가리키는 번호"></span>
        <div class="ai-ref-icons">
          <button type="button" class="ai-ref-draw" id="aiRefDraw${suffix}" title="영역 그리기" aria-label="영역 그리기"><span class="box"></span></button>
          <button type="button" class="ai-ref-remove" title="이 참조 삭제" aria-label="이 참조 삭제">×</button>
        </div>
      </div>
      <div class="ai-ref-meta">
        <div class="ai-ref-name-row">
          <span class="ai-ref-swatch"></span>
          <input type="text" class="ai-ref-label-input" id="aiRefLabel${suffix}" value="${escapeHtml(slot.label)}" title="칸 이름 바꾸기">
        </div>
        <input type="text" class="ai-ref-target" id="aiRefTarget${suffix}" value="${escapeHtml(slot.target || '')}" placeholder="예: 외벽, 지붕" title="이 참조를 어디에 적용할지(비워도 됩니다)">
      </div>`;
    return card;
  }

  function wireAiRefCard(card, slot) {
    const suffix = refSuffix(slot.key);
    document.getElementById('aiRef' + suffix).addEventListener('change', async e => {
      const file = e.target.files[0];
      const thumb = document.getElementById('aiRefThumb' + suffix);
      if (!file) {
        thumb.style.backgroundImage = '';
        thumb.classList.add('empty');
        refreshAiConnectors();
        return;
      }
      if (!AI_REF_ALLOWED_TYPES.includes(file.type)) {
        setStatus(`지원하지 않는 이미지 형식입니다(PNG/JPEG/WEBP만 가능): ${file.name}`);
        e.target.value = '';
        thumb.style.backgroundImage = '';
        thumb.classList.add('empty');
        refreshAiConnectors();
        return;
      }
      const dataUrl = await fileToDataUrl(file);
      thumb.style.backgroundImage = `url(${dataUrl})`;
      thumb.classList.remove('empty');
      refreshAiConnectors();
      if (slot.key.indexOf('material') === 0) {
        const m = tileMetersFromName(file.name);
        if (m) { setAiTileMeters(m); setStatus(`재질 사진 한 장을 실제 벽 ${AI_TILE_METERS}m로 놓고 깝니다(파일 이름에서 읽음).`); }
      }
    });
    const labelInput = document.getElementById('aiRefLabel' + suffix);
    labelInput.addEventListener('change', () => {
      slot.label = labelInput.value.trim() || slot.label;
      labelInput.value = slot.label;
      paintAiRegions();
    });
    const targetInput = document.getElementById('aiRefTarget' + suffix);
    targetInput.addEventListener('change', () => {
      slot.target = targetInput.value.trim();
      paintAiRegions();
    });
    document.getElementById('aiRefDraw' + suffix).addEventListener('click', () => armAiRegion(slot.key));
    card.querySelector('.ai-ref-remove').addEventListener('click', () => removeAiRefSlot(slot.key));
    wireAiRefCardDrag(card, slot);
  }

  // 카드를 연결 영역 안 어디로든 끌어다 놓는다(라이노 그래스호퍼식 노드 연출).
  function wireAiRefCardDrag(card, slot) {
    card.addEventListener('pointerdown', e => {
      // 이름칸·버튼은 그대로 눌리게 둔다(드래그로 가로채면 편집·클릭이 안 된다).
      if (e.target.closest('.ai-ref-label-input, .ai-ref-target, .ai-ref-draw, .ai-ref-remove')) return;
      const zone = document.getElementById('aiLinkZone');
      if (!zone) return;
      const startX = e.clientX, startY = e.clientY;
      const startLeft = slot.x, startTop = slot.y;
      let dragging = false;

      function move(ev) {
        const dx = ev.clientX - startX, dy = ev.clientY - startY;
        if (!dragging && Math.hypot(dx, dy) < 4) return;
        // 실제로 드래그가 시작된 순간에만 포인터를 캡처한다 — 단순 클릭(썸네일 눌러
        // 파일 선택창 열기)까지 캡처해버리면 네이티브 label→input 클릭이 깨진다.
        if (!dragging) {
          dragging = true;
          card.classList.add('dragging');
          card.setPointerCapture(e.pointerId);
        }
        slot.x = Math.max(0, Math.min(startLeft + dx, zone.clientWidth - card.offsetWidth));
        slot.y = Math.max(AI_ZONE_TOP, Math.min(startTop + dy, zone.clientHeight - card.offsetHeight));
        card.style.left = slot.x + 'px';
        card.style.top = slot.y + 'px';
        redrawAiConnectors();
      }
      function up() {
        try { card.releasePointerCapture(e.pointerId); } catch (err) {}
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        if (dragging) {
          card.classList.remove('dragging');
          // 드래그로 놓인 직후 발생하는 클릭이 그대로 파일 선택창을 열지 않도록 한 번만 막는다.
          const swallowClick = ce => { ce.preventDefault(); ce.stopPropagation(); };
          card.addEventListener('click', swallowClick, { capture: true, once: true });
        }
      }
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  // 아직 자리를 안 잡은 카드는 이미지를 사이에 두고 좌·우로 번갈아 놓는다.
  function placeNewSlot(slot, index, zoneWidth) {
    const onLeft = index % 2 === 0;
    slot.x = onLeft ? AI_CARD_GAP : Math.max(AI_CARD_GAP, zoneWidth - AI_CARD_W - AI_CARD_GAP);
    slot.y = AI_ZONE_TOP + 12 + Math.floor(index / 2) * 172;
  }

  // 이미 만들어진 카드는 절대 다시 만들지 않는다 — 다시 만들면 붙여둔 파일이 날아간다.
  function renderAiRefSlots() {
    const free = document.getElementById('aiRefFree');
    const zone = document.getElementById('aiLinkZone');
    if (!free || !zone) return;
    // 오버레이가 아직 안 보이면 폭이 0이라 좌·우 배치를 계산할 수 없다 — 자리 잡기는 미루고
    // (openAiRenderOverlay가 화면에 띄운 뒤 다시 부른다) 카드 생성만 해둔다.
    const zoneWidth = zone.clientWidth;
    aiRefSlots.forEach((slot, i) => {
      let card = document.getElementById('aiRefRow' + refSuffix(slot.key));
      if (!card) {
        card = buildAiRefCard(slot);
        free.appendChild(card);
        // wireAiRefCard는 반드시 문서에 붙인 뒤에 — 떨어진 노드 안에서는 getElementById가 못 찾는다.
        wireAiRefCard(card, slot);
      }
      if (slot.x == null && zoneWidth > 0) placeNewSlot(slot, i, zoneWidth);
      if (slot.x != null) {
        card.style.left = slot.x + 'px';
        card.style.top = slot.y + 'px';
      }
    });
    refreshAiConnectors();
  }

  function addAiRefSlot() {
    aiExtraSeq++;
    aiRefSlots.push({
      key: 'extra' + aiExtraSeq,
      label: '참조 ' + aiExtraSeq,
      tone: AI_REF_TONES[aiRefSlots.length % AI_REF_TONES.length]
    });
    renderAiRefSlots();
  }

  // key가 'material'로 시작하는 카드는 전부 재질 취급(타일링·벽돌 크기·전용 프롬프트 문구)을
  // 받는다 — "+참조 추가" 카드나 이름만 "재질2"로 바꾼 카드는 key가 그대로라 이 취급을 못 받는다.
  function addAiMaterialSlot() {
    aiMaterialSeq++;
    aiRefSlots.push({
      key: 'material' + aiMaterialSeq,
      label: '재질' + aiMaterialSeq,
      tone: AI_REF_TONES[aiRefSlots.length % AI_REF_TONES.length]
    });
    renderAiRefSlots();
  }

  function removeAiRefSlot(key) {
    const card = document.getElementById('aiRefRow' + refSuffix(key));
    if (card) card.remove();
    aiRefSlots = aiRefSlots.filter(s => s.key !== key);
    if (aiArmedRegionKey === key) armAiRegion(null);
    // 이 카드에만 붙어 있던 영역은 같이 사라지고, 다른 카드도 붙은 영역은 그 연결만 빠진다.
    removeLayers(aiLayers.filter(l => l.refs.length === 1 && l.refs[0] === key));
    aiLayers.forEach(l => { l.refs = l.refs.filter(k => k !== key); });
    syncSlotMasks();
    renderAiRefSlots();
  }

  function aiRefHasFile(slot) {
    const input = document.getElementById('aiRef' + refSuffix(slot.key));
    return !!(input && input.files.length > 0);
  }

  function aiSlotOf(key) {
    return aiRefSlots.find(s => s.key === key) || null;
  }
  // ── 영역 선택 ───────────────────────────────────────────────────────
  // 사각형·올가미·매직완드는 전부 "같은 마스크를 만드는 서로 다른 방법"일 뿐이다.
  // 그래서 도형을 따로 저장하지 않고 슬롯마다 흑백 마스크 캔버스 하나(slot.mask)만 들고,
  // 셋 다 거기에 흰색을 칠한다. bbox는 연결선 끝점과 이름표 자리를 잡는 데만 쓴다.
  const AI_MASK_MAX_PIXELS = 2200000; // 너무 큰 원본은 줄여서 작업한다(매직완드가 느려짐)
  const AI_MASK_MIN_EDGE = 256;       // 너무 작은 원본은 키워서 작업한다(영역이 1픽셀 미만이 되는 걸 막음)

  const AI_TOOL_HINTS = {
    rect: '드래그해서 네모로 영역을 그리세요',
    lasso: '마우스를 눌러 테두리를 따라 그리세요',
    lassoPoly: '클릭으로 꼭짓점을 찍고, 처음 점을 다시 클릭(또는 더블클릭)하면 닫힙니다',
    lassoMagnet: '테두리를 따라 그리면 선이 또렷한 경계에 달라붙습니다',
    wand: '바꾸고 싶은 곳을 클릭하세요 — 비슷한 색 덩어리가 경계에서 멈추며 잡힙니다. 건물 안에 색이 갈려서 일부만 잡혔으면, 놓친 곳을 이어서 몇 번 더 클릭하세요(계속 합쳐집니다)'
  };

  function aiToolHint() {
    return baseToolHint() + (aiZoom > 1 ? ' · 스페이스+드래그: 화면 이동' : '');
  }
  function baseToolHint() {
    if (aiRegionTool !== 'lasso') return AI_TOOL_HINTS[aiRegionTool];
    if (aiLassoMode === 'poly') return AI_TOOL_HINTS.lassoPoly;
    if (aiLassoMode === 'magnet') return AI_TOOL_HINTS.lassoMagnet;
    return AI_TOOL_HINTS.lasso;
  }

  let aiRegionTool = 'rect';   // rect | lasso | wand
  let aiLassoMode = 'free';    // 올가미 종류: free(자유) | poly(다각형) | magnet(자석)
  let aiWandTolerance = 28;    // 매직완드가 "비슷한 색"으로 볼 범위
  let aiBasePixels = null;     // 매직완드용 원본 픽셀 캐시 { data, w, h, src }
  // 가운데 캔버스 확대/이동 — 좌표 계산이 전부 getBoundingClientRect 기반이라 CSS transform으로
  // 키워도 그리기 좌표는 저절로 맞는다(늘어난 사각형 기준으로 비율을 재므로).
  let aiZoom = 1, aiPanX = 0, aiPanY = 0, aiPanDrag = null;
  let aiEnhanceSurroundings = false;
  function setAiEnhanceSurroundings(v) { aiEnhanceSurroundings = !!v; }

  // 마스크 작업 해상도 — 원본 비율 그대로, 너무 크면 줄이고 너무 작으면 키운다.
  // 최소 크기가 필요한 이유: 원본이 아주 작으면(예: 8px 썸네일) 그린 영역이 1픽셀도 안 돼서
  // 통째로 사라진다. 마스크는 어차피 내보낼 때 원본 크기로 늘리므로 키워도 손해가 없다.
  function aiMaskSize() {
    const img = document.getElementById('aiCanvasImg');
    const nw = img && img.naturalWidth, nh = img && img.naturalHeight;
    if (!nw || !nh) return null;
    let scale = Math.min(1, Math.sqrt(AI_MASK_MAX_PIXELS / (nw * nh)));
    const longEdge = Math.max(nw, nh) * scale;
    if (longEdge < AI_MASK_MIN_EDGE) scale *= AI_MASK_MIN_EDGE / longEdge;
    return { w: Math.max(1, Math.round(nw * scale)), h: Math.max(1, Math.round(nh * scale)) };
  }

  function newMaskCanvas(size) {
    const c = document.createElement('canvas');
    c.width = size.w;
    c.height = size.h;
    return c;
  }

  // 마스크(칠해진 부분)를 감싸는 최소 사각형을 0~1 비율로 구한다. 아무것도 없으면 null.
  function maskBBox(canvas) {
    const w = canvas.width, h = canvas.height;
    const d = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3] > 8) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return null;
    return { x: x0 / w, y: y0 / h, w: (x1 - x0 + 1) / w, h: (y1 - y0 + 1) / h };
  }

  function setSlotMask(slot, canvas) {
    const bbox = canvas && maskBBox(canvas);
    if (!bbox) { clearSlotMask(slot); return; }
    slot.mask = canvas;
    slot.bbox = bbox;
  }

  function clearSlotMask(slot) {
    slot.mask = null;
    slot.bbox = null;
  }

  // ── 영역 레이어 ─────────────────────────────────────────────────────
  // 영역은 카드가 소유하지 않는다. 독립 레이어 목록(aiLayers)이 진짜 데이터고, 카드는 refs로
  // 연결만 한다 — 한 카드에 영역 여러 개(같은 재질을 여러 건물에), 한 영역에 카드 여러 개
  // (재질+형태)가 다 된다. 생성·씨앗·프롬프트 쪽은 예전처럼 slot.mask/bbox만 보므로,
  // 레이어가 바뀔 때마다 syncSlotMasks()가 카드별 합본 마스크를 다시 만들어 넣는다.
  // 레이어 = { id, name, pts: [{x,y,h1,h2}]|null, mask: canvas, bbox, refs:[key], color, locked, hidden, group }
  //   pts  — 점편집 되는 도형(사각형·다각형). h1/h2가 있으면 곡선점(양쪽 손잡이 대칭).
  //   null이면 래스터(자유올가미·자석·매직완드·병합) — 마스크만 있고 점편집은 안 된다.
  let aiLayers = [];
  // 폴더 = 순서만 담는 껍데기 { id, name, open, hidden, locked }. 레이어는 l.folder로 소속을 가리킨다
  // (트리로 중첩하지 않는다 — 마스크·연결선 코드가 전부 평평한 aiLayers를 훑기 때문).
  let aiFolders = [];
  let aiLayerSeq = 0, aiGroupSeq = 0, aiFolderSeq = 0;
  let aiSelectedLayers = new Set();
  let aiEditLayer = null;   // 점편집 중인 레이어
  // 다음에 클릭하는 영역과 무엇을 할지 대기 중인 상태 — { op: 'merge'|'subtract', layer }.
  // 합치기와 빼기가 흐름이 같아서(시작점을 고르고 상대를 클릭) 한 변수로 쓴다.
  let aiPickOp = null;
  let aiWandLayer = null;   // 매직완드가 이어서 칠하는 레이어(카드를 바꾸면 새로 시작)
  let aiShift = false;      // Shift 누르면 다각형 점이 직교(수평/수직)로 찍힌다
  let aiSpace = false;      // 스페이스를 누르고 있는 동안은 좌클릭 드래그가 그리기가 아니라 화면 이동

  function layerById(id) { return aiLayers.find(l => l.id === id) || null; }
  function folderById(id) { return aiFolders.find(f => f.id === id) || null; }
  function folderOf(layer) { return layer.folder ? folderById(layer.folder) : null; }
  function folderLayers(f) { return aiLayers.filter(l => l.folder === f.id); }
  // 폴더의 잠금·숨김은 안에 든 레이어에 그대로 내려간다(포토샵과 같다).
  function layerLocked(l) { const f = folderOf(l); return !!(l.locked || (f && f.locked)); }
  function layerHidden(l) { const f = folderOf(l); return !!(l.hidden || (f && f.hidden)); }
  function layerTone(layer) {
    if (layer.color) return layer.color;
    const slot = layer.refs.length ? aiSlotOf(layer.refs[0]) : null;
    return slot ? slot.tone : '#ffffff';
  }
  function layerReady(layer) {
    return layer.refs.some(k => { const s = aiSlotOf(k); return !!(s && aiRefHasFile(s)); });
  }
  function layerCenter(layer) {
    const r = layer.bbox;
    return r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : { x: 0.5, y: 0.5 };
  }

  // 점 목록을 캔버스 경로로. 곡선점은 베지어로 잇는다 — 화면(SVG)과 마스크가 같은 규칙을 쓴다.
  function tracePts(ctx, pts, w, h) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x * w, pts[0].y * h);
    for (let i = 1; i <= pts.length; i++) {
      const a = pts[i - 1], b = pts[i % pts.length];
      if (a.h2 || b.h1) {
        const c1 = a.h2 || a, c2 = b.h1 || b;
        ctx.bezierCurveTo(c1.x * w, c1.y * h, c2.x * w, c2.y * h, b.x * w, b.y * h);
      } else ctx.lineTo(b.x * w, b.y * h);
    }
    ctx.closePath();
  }
  function ptsToSvgPath(pts, close) {
    const f = v => (v * 100).toFixed(2);
    let d = `M ${f(pts[0].x)} ${f(pts[0].y)}`;
    for (let i = 1; i < pts.length + (close ? 1 : 0); i++) {
      const a = pts[i - 1], b = pts[i % pts.length];
      if (a.h2 || b.h1) {
        const c1 = a.h2 || a, c2 = b.h1 || b;
        d += ` C ${f(c1.x)} ${f(c1.y)}, ${f(c2.x)} ${f(c2.y)}, ${f(b.x)} ${f(b.y)}`;
      } else d += ` L ${f(b.x)} ${f(b.y)}`;
    }
    return close ? d + ' Z' : d;
  }
  function bezierAt(a, b, t) {
    const c1 = a.h2 || a, c2 = b.h1 || b, u = 1 - t;
    return {
      x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
      y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y
    };
  }
  function rasterizePts(pts, size) {
    const c = newMaskCanvas(size);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    tracePts(ctx, pts, size.w, size.h);
    ctx.fill();
    return c;
  }
  // 테두리 위 점 표본(0~1) — 연결선이 붙을 자리를 고를 때 쓴다. 래스터는 bbox 테두리로 대신한다.
  function layerBoundary(layer) {
    const out = [];
    if (layer.pts) {
      const pts = layer.pts;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        for (let t = 0; t < 1; t += 0.05) out.push(bezierAt(a, b, t));
      }
      return out;
    }
    const r = layer.bbox;
    if (!r) return out;
    for (let t = 0; t < 1; t += 0.05) {
      out.push({ x: r.x + r.w * t, y: r.y }, { x: r.x + r.w, y: r.y + r.h * t },
        { x: r.x + r.w * (1 - t), y: r.y + r.h }, { x: r.x, y: r.y + r.h * (1 - t) });
    }
    return out;
  }
  function refreshLayerMask(layer) {
    if (layer.pts) {
      const size = aiMaskSize();
      if (size) layer.mask = rasterizePts(layer.pts, size);
    }
    layer.bbox = layer.mask ? maskBBox(layer.mask) : null;
  }
  const hitCtx = document.createElement('canvas').getContext('2d');
  function pointInLayer(layer, p) {
    if (layer.pts) {
      tracePts(hitCtx, layer.pts, 1000, 1000);
      return hitCtx.isPointInPath(p.x * 1000, p.y * 1000);
    }
    if (!layer.mask) return false;
    const x = Math.floor(p.x * layer.mask.width), y = Math.floor(p.y * layer.mask.height);
    return layer.mask.getContext('2d').getImageData(x, y, 1, 1).data[3] > 8;
  }
  // 맨 위(나중에 만든) 레이어부터 — 잠긴/숨긴 레이어는 클릭이 통과한다.
  function hitLayer(p) {
    for (let i = aiLayers.length - 1; i >= 0; i--) {
      const l = aiLayers[i];
      if (!layerLocked(l) && !layerHidden(l) && pointInLayer(l, p)) return l;
    }
    return null;
  }

  function syncSlotMasks() {
    const size = aiMaskSize();
    aiRefSlots.forEach(slot => {
      const mine = aiLayers.filter(l => l.refs.includes(slot.key) && l.mask && !layerHidden(l));
      if (!mine.length || !size) { clearSlotMask(slot); return; }
      const c = newMaskCanvas(size);
      const ctx = c.getContext('2d');
      mine.forEach(l => ctx.drawImage(l.mask, 0, 0, size.w, size.h));
      setSlotMask(slot, c);
    });
  }
  // 레이어를 건드린 뒤엔 항상 이걸 부른다 — 카드 합본 마스크, 카드 버튼 상태, 이미지 위 그림,
  // 레이어 패널, 연결선이 전부 같은 데이터를 보게 된다.
  function commitLayers() {
    syncSlotMasks();
    syncArmUi();
    paintAiRegions();
    redrawAiConnectors();
  }

  function addLayer(fields) {
    const layer = Object.assign({
      id: 0, name: '', pts: null, mask: null, bbox: null, refs: [], color: null, locked: false, hidden: false, group: null, folder: null
    }, fields);
    refreshLayerMask(layer);
    if (!layer.bbox) return null; // 픽셀 하나도 안 남는 영역은 만들지 않는다
    aiLayerSeq++;
    layer.id = aiLayerSeq;
    layer.name = layer.name || ('L' + aiLayerSeq);
    aiLayers.push(layer);
    aiSelectedLayers = new Set([layer.id]);
    return layer;
  }
  function groupOf(layer) { return layer.group ? aiLayers.filter(l => l.group === layer.group) : [layer]; }
  function selectedLayers() { return aiLayers.filter(l => aiSelectedLayers.has(l.id)); }
  function selectLayer(layer, additive) {
    if (!layer) { if (!additive) aiSelectedLayers.clear(); return; }
    if (additive) {
      if (aiSelectedLayers.has(layer.id)) groupOf(layer).forEach(l => aiSelectedLayers.delete(l.id));
      else groupOf(layer).forEach(l => aiSelectedLayers.add(l.id));
    } else aiSelectedLayers = new Set(groupOf(layer).map(l => l.id));
  }
  // 연결된(⛓) 레이어끼리는 카드도 같이 붙고 같이 떨어진다.
  function linkLayer(layer, key) {
    groupOf(layer).forEach(l => { if (!l.refs.includes(key)) l.refs.push(key); });
  }
  function unlinkLayer(layer, key) {
    const grp = groupOf(layer);
    grp.forEach(l => { l.refs = l.refs.filter(k => k !== key); });
    // 연결이 하나도 안 남은 레이어는 사라진다(카드 자체는 그대로).
    removeLayers(grp.filter(l => !l.refs.length));
  }
  function removeLayers(list) {
    if (!list.length) return;
    aiLayers = aiLayers.filter(l => !list.includes(l));
    list.forEach(l => aiSelectedLayers.delete(l.id));
    if (list.includes(aiEditLayer)) setEditLayer(null);
    if (list.includes(aiWandLayer)) aiWandLayer = null;
    if (aiPickOp && list.includes(aiPickOp.layer)) aiPickOp = null;
  }
  // 여러 레이어를 하나로 — 마스크를 합쳐 래스터가 되므로 점편집은 더 안 된다(합치기 전에 끝낼 것).
  function mergeLayers(list) {
    if (list.length < 2) { setStatus('두 개 이상 골라야 병합됩니다 (Shift+클릭으로 여러 개 선택)'); return; }
    const size = aiMaskSize();
    if (!size) return;
    const [keep, ...rest] = list;
    const c = newMaskCanvas(size);
    const ctx = c.getContext('2d');
    list.forEach(l => { if (l.mask) ctx.drawImage(l.mask, 0, 0, size.w, size.h); });
    keep.pts = null;
    keep.mask = c;
    keep.bbox = maskBBox(c);
    rest.forEach(r => r.refs.forEach(k => { if (!keep.refs.includes(k)) keep.refs.push(k); }));
    if (aiEditLayer === keep) setEditLayer(null);
    removeLayers(rest);
    aiSelectedLayers = new Set([keep.id]);
    setStatus(`${list.map(l => l.name).join(' + ')} → ${keep.name}로 병합했습니다.`);
  }
  // 빼기 — 기준 레이어의 마스크에서 다른 레이어가 겹친 부분을 도려낸다. 마스크 픽셀 연산이라
  // 결과는 래스터가 되고 점편집은 더 안 된다(합치기와 같다). 빼는 쪽 레이어는 지우지 않는다 —
  // 창문처럼 다른 카드에 따로 붙여 쓰고 싶은 경우가 많아서다. 지우려면 휴지통.
  function subtractLayers(base, others) {
    const size = aiMaskSize();
    const parts = others.filter(l => l && l !== base && l.mask);
    if (!size || !base.mask || !parts.length) return;
    const c = newMaskCanvas(size);
    const ctx = c.getContext('2d');
    ctx.drawImage(base.mask, 0, 0, size.w, size.h);
    ctx.globalCompositeOperation = 'destination-out';
    parts.forEach(l => ctx.drawImage(l.mask, 0, 0, size.w, size.h));
    const bbox = maskBBox(c);
    // 통째로 지워지면 되돌린다 — 레이어가 소리 없이 사라지는 게 제일 헷갈린다.
    if (!bbox) { setStatus(`${base.name}이(가) 통째로 덮여서 남는 게 없습니다 — 빼기를 취소했습니다.`); return; }
    base.pts = null;
    base.mask = c;
    base.bbox = bbox;
    if (aiEditLayer === base) setEditLayer(null);
    setStatus(`${base.name}에서 ${parts.map(l => l.name).join('·')}이(가) 겹친 부분을 뺐습니다.`);
  }

  function groupLayers(list) {
    if (list.length < 2) { setStatus('두 개 이상 골라야 연결됩니다 (Shift+클릭으로 여러 개 선택)'); return; }
    aiGroupSeq++;
    const refs = [];
    list.forEach(l => l.refs.forEach(k => { if (!refs.includes(k)) refs.push(k); }));
    // 연결하면 카드도 서로 같아진다.
    list.forEach(l => { l.group = aiGroupSeq; l.refs = refs.slice(); });
  }
  function duplicateLayers(list) {
    list.forEach(l => {
      const mv = p => p && { x: p.x + 0.03, y: p.y + 0.03 };
      const copy = addLayer({
        name: l.name + ' 복사',
        pts: l.pts ? l.pts.map(p => ({ x: p.x + 0.03, y: p.y + 0.03, h1: mv(p.h1), h2: mv(p.h2) })) : null,
        mask: l.pts ? null : shiftedMask(l.mask, 0.03),
        refs: l.refs.slice(), color: l.color, folder: l.folder
      });
      if (!copy) setStatus('복제할 자리가 없습니다.');
    });
  }
  function shiftedMask(mask, d) {
    const c = newMaskCanvas({ w: mask.width, h: mask.height });
    c.getContext('2d').drawImage(mask, Math.round(d * mask.width), Math.round(d * mask.height));
    return c;
  }
  function setEditLayer(layer) {
    aiEditLayer = layer && layer.pts && !layerLocked(layer) ? layer : null;
    const frame = document.getElementById('aiCanvasFrame');
    if (frame) frame.classList.toggle('editing', !!aiEditLayer);
    const hint = document.getElementById('aiRegionHint');
    if (hint) hint.textContent = aiEditLayer
      ? '점편집 중 — 점을 끌어 옮기세요 · 선 우클릭: 점추가 · 점 우클릭: 곡선/점삭제 · ESC로 끝내기'
      : aiToolHint();
  }
  // "+ 새 레이어" — 이미지 가운데 빈 사각형. 점편집으로 모양을 잡고 +로 카드를 붙인다.
  function addAiLayer() {
    const layer = addLayer({ pts: [{ x: 0.4, y: 0.4 }, { x: 0.6, y: 0.4 }, { x: 0.6, y: 0.6 }, { x: 0.4, y: 0.6 }].map(p => ({ ...p, h1: null, h2: null })) });
    if (!layer) { setStatus('먼저 이미지를 불러오세요.'); return; }
    setEditLayer(layer);
    commitLayers();
  }

  // ── 우클릭 메뉴(공용) ─ items: [label, fn|null, subItems?] 또는 '-'. fn 없고 subItems도 없으면 회색.
  let aiMenuEl = null;
  function closeAiMenu() { if (aiMenuEl) { aiMenuEl.remove(); aiMenuEl = null; } }
  function showAiMenu(x, y, items) {
    closeAiMenu();
    const el = document.createElement('div');
    el.className = 'ai-ctx-menu';
    const build = (parent, list) => list.forEach(it => {
      if (it === '-') { parent.appendChild(document.createElement('hr')); return; }
      const d = document.createElement('div');
      d.className = 'item' + (it[2] ? ' has-sub' : '') + (!it[1] && !it[2] ? ' dim' : '');
      d.textContent = it[0];
      if (it[2]) {
        const sub = document.createElement('div');
        sub.className = 'sub';
        build(sub, it[2]);
        d.appendChild(sub);
      } else {
        d.addEventListener('click', ev => { ev.stopPropagation(); if (!it[1]) return; closeAiMenu(); it[1](); });
      }
      parent.appendChild(d);
    });
    build(el, items);
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    document.body.appendChild(el);
    aiMenuEl = el;
    const r = el.getBoundingClientRect();
    if (r.right > window.innerWidth) el.style.left = Math.max(0, x - r.width) + 'px';
    if (r.bottom > window.innerHeight) el.style.top = Math.max(0, y - r.height) + 'px';
  }
  document.addEventListener('pointerdown', e => { if (aiMenuEl && !aiMenuEl.contains(e.target)) closeAiMenu(); }, true);

  // 레이어 패널(오른쪽 아래)의 우클릭 메뉴 — 선택된 것 전부에 적용된다.
  function layerPanelMenu(x, y) {
    const L = selectedLayers();
    if (!L.length) return;
    const one = L.length === 1 ? L[0] : null, multi = L.length > 1, grouped = L.some(l => l.group);
    const allLocked = L.every(l => l.locked), allHidden = L.every(l => l.hidden);
    const setColor = c => () => { L.forEach(l => { l.color = c; }); commitLayers(); };
    // 빼기는 방향이 있다 — 먼저 고른 게 기준(남는 쪽)이라 메뉴에 이름을 그대로 적어 헷갈리지 않게 한다.
    const picked = [...aiSelectedLayers].map(layerById).filter(Boolean);
    const subLabel = picked.length > 1
      ? `${picked[0].name}에서 ${picked.slice(1).map(l => l.name).join('·')} 빼기`
      : '빼기 — 2개 이상 골라야 합니다(먼저 고른 게 기준)';
    const sub = picked.length > 1 ? () => { subtractLayers(picked[0], picked.slice(1)); commitLayers(); } : null;
    // 포토샵 레이어 메뉴처럼 평평하게 편다 — 병합을 하위 메뉴에 숨기면 한 번 더 들어가야 보인다.
    // 목록이 길어지는 항목(폴더/색상)만 하위 메뉴로 남긴다.
    showAiMenu(x, y, [
      ['새 레이어', addAiLayer],
      ['새 폴더 — 고른 레이어 담기', addAiFolder],
      ['레이어 복제', () => { duplicateLayers(L); commitLayers(); }],
      ['레이어 삭제', () => { removeLayers(L); commitLayers(); }],
      '-',
      ['레이어 병합' + (multi ? ` (${L.length}개)` : ' — 2개 이상 골라야 합니다'), multi ? () => { mergeLayers(L); commitLayers(); } : null],
      [subLabel, sub],
      ['겹치는 부분만 남기기 (나중에)', null],
      '-',
      [grouped ? '레이어 연결 해제' : '레이어 연결' + (multi ? '' : ' — 2개 이상 골라야 합니다'),
        grouped ? () => { L.forEach(l => { l.group = null; }); commitLayers(); } : (multi ? () => { groupLayers(L); commitLayers(); } : null)],
      [allLocked ? '레이어 잠금 해제' : '레이어 잠그기', () => { L.forEach(l => { l.locked = !allLocked; }); if (aiEditLayer && layerLocked(aiEditLayer)) setEditLayer(null); commitLayers(); }],
      [allHidden ? '레이어 보이기' : '레이어 숨기기', () => { L.forEach(l => { l.hidden = !allHidden; }); commitLayers(); }],
      ['레이어 이름 바꾸기' + (one ? '' : ' — 1개만 고르세요'), one ? () => { const n = window.prompt('레이어 이름', one.name); if (n && n.trim()) { one.name = n.trim(); commitLayers(); } } : null],
      '-',
      ['폴더로 옮기기', null, aiFolders.length
        ? aiFolders.map(f => [f.name, () => { L.forEach(l => { l.folder = f.id; }); commitLayers(); }])
          .concat([['폴더에서 빼기', () => { L.forEach(l => { l.folder = null; }); commitLayers(); }]])
        : [['새 폴더를 만들어 담기', () => addAiFolder()]]],
      ['색상', null, [
        ['카드 색 따라가기(기본)', setColor(null)],
        ['빨강', setColor('#ff5c5c')], ['노랑', setColor('#ffd166')], ['보라', setColor('#c58cff')], ['하양', setColor('#ffffff')],
        ['직접 고르기… (줄 앞의 색 네모 클릭)', null]
      ]]
    ]);
  }

  const AI_FOLDER_ICO = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M1.9 12.7V3.7h3.8l1.3 1.6h7.1v7.4a.8.8 0 0 1-.8.8H2.7a.8.8 0 0 1-.8-.8Z"/></svg>';

  // 새 폴더 — 지금 고른 레이어들을 담는다(아무것도 안 골랐으면 빈 폴더). 포토샵의 그룹 만들기와 같다.
  function addAiFolder() {
    aiFolderSeq++;
    const f = { id: aiFolderSeq, name: '폴더 ' + aiFolderSeq, open: true, hidden: false, locked: false };
    aiFolders.push(f);
    const picked = selectedLayers();
    picked.forEach(l => { l.folder = f.id; });
    setStatus(picked.length ? `${f.name}에 레이어 ${picked.length}개를 담았습니다.` : `${f.name}을 만들었습니다 — 레이어를 고르고 우클릭 → 폴더로 옮기기.`);
    commitLayers();
  }

  function removeFolder(f, withLayers) {
    if (withLayers) removeLayers(folderLayers(f));
    else folderLayers(f).forEach(l => { l.folder = null; });
    aiFolders = aiFolders.filter(x => x !== f);
  }

  // 휴지통 — 고른 레이어를 지운다. 폴더 줄을 골랐으면 그 폴더 안 레이어가 전부 골라져 있으므로 같이 지워진다.
  function trashSelected() {
    const L = selectedLayers();
    if (!L.length) { setStatus('지울 레이어를 먼저 고르세요 — 줄을 클릭(여러 개는 Shift+클릭).'); return; }
    removeLayers(L);
    // 안이 빈 폴더는 남겨둔다(실수로 다 지웠을 때 다시 담을 자리) — 폴더 우클릭으로 지울 수 있다.
    commitLayers();
  }

  function folderMenu(x, y, f) {
    showAiMenu(x, y, [
      ['이름 바꾸기', () => { const n = window.prompt('폴더 이름', f.name); if (n && n.trim()) { f.name = n.trim(); commitLayers(); } }],
      ['안의 레이어 모두 고르기', () => { aiSelectedLayers = new Set(folderLayers(f).map(l => l.id)); commitLayers(); }],
      [f.locked ? '잠금 해제' : '잠금(안의 레이어까지)', () => { f.locked = !f.locked; if (aiEditLayer && layerLocked(aiEditLayer)) setEditLayer(null); commitLayers(); }],
      '-',
      ['폴더만 없애기 (레이어는 남김)', () => { removeFolder(f, false); commitLayers(); }],
      ['폴더 + 안의 레이어 삭제', () => { removeFolder(f, true); commitLayers(); }]
    ]);
  }

  // 목록에 그릴 줄 순서 — 폴더가 먼저(열려 있으면 그 안 레이어를 들여써서), 그 다음 폴더에 안 든 레이어.
  function layerDisplayRows() {
    const rows = [];
    aiFolders.forEach(f => {
      rows.push({ folder: f });
      if (f.open) folderLayers(f).forEach(l => rows.push({ layer: l, inFolder: true }));
    });
    aiLayers.forEach(l => { if (!folderOf(l)) rows.push({ layer: l }); });
    return rows;
  }

  function layerRowHtml(l, inFolder) {
    const chips = l.refs.map(k => {
      const s = aiSlotOf(k);
      return s ? `<span class="chip" style="--c:${s.tone}" data-act="unlink" data-key="${k}" title="클릭하면 이 카드와의 연결을 끊습니다">${escapeHtml(s.label)}</span>` : '';
    }).join('');
    // 자물쇠·눈은 폴더에서 내려온 상태면 흐리게 보여준다(그 줄에서 직접 못 푸는 상태라는 표시).
    const f = folderOf(l);
    const byFolder = !!(f && (f.locked || f.hidden));
    return `<div class="ai-layer-row${aiSelectedLayers.has(l.id) ? ' sel' : ''}${layerLocked(l) ? ' locked' : ''}${layerHidden(l) ? ' hidden' : ''}${inFolder ? ' in-folder' : ''}${byFolder ? ' by-folder' : ''}" data-id="${l.id}">
      <input type="color" class="ai-layer-color" value="${layerTone(l)}" title="레이어 색 고르기" data-act="color">
      <span class="ai-layer-name">${escapeHtml(l.name)}${l.pts ? '' : '<small>(래스터)</small>'}${l.group ? `<small>⛓${l.group}</small>` : ''}</span>
      <span class="ai-layer-chips">${chips}<span class="chip add" data-act="link" title="다른 카드도 연결">+</span></span>
      <span class="ai-layer-ic" data-act="lock" title="${l.locked ? '잠금 해제' : '잠금'}">${layerLocked(l) ? '🔒' : '🔓'}</span>
      <span class="ai-layer-ic" data-act="eye" title="${l.hidden ? '보이기' : '숨기기 — 화면에서도 빠지고 생성에도 안 들어갑니다'}">${layerHidden(l) ? '◌' : '👁'}</span>
    </div>`;
  }

  function folderRowHtml(f) {
    const n = folderLayers(f).length;
    return `<div class="ai-layer-row folder${f.locked ? ' locked' : ''}${f.hidden ? ' hidden' : ''}" data-fid="${f.id}">
      <span class="ai-layer-twist" data-act="twist" title="${f.open ? '접기' : '펴기'}">${f.open ? '▾' : '▸'}</span>
      <span class="ai-layer-fico">${AI_FOLDER_ICO}</span>
      <span class="ai-layer-name">${escapeHtml(f.name)}<small>${n}개</small></span>
      <span class="ai-layer-ic" data-act="flock" title="${f.locked ? '잠금 해제' : '잠금(안의 레이어까지)'}">${f.locked ? '🔒' : '🔓'}</span>
      <span class="ai-layer-ic" data-act="feye" title="${f.hidden ? '보이기' : '숨기기(안의 레이어까지)'}">${f.hidden ? '◌' : '👁'}</span>
    </div>`;
  }

  function renderAiLayerPanel() {
    const list = document.getElementById('aiLayerList');
    if (!list) return;
    const count = document.getElementById('aiLayerCount');
    if (count) count.textContent = aiLayers.length + '개' + (aiFolders.length ? ` · 폴더 ${aiFolders.length}` : '');
    const rows = layerDisplayRows();
    if (!rows.length) {
      list.innerHTML = '<div class="ai-layer-empty">카드의 ✎를 누르고 이미지 위에 영역을 그리면<br>여기에 레이어로 쌓입니다</div>';
      return;
    }
    list.innerHTML = rows.map(r => r.folder ? folderRowHtml(r.folder) : layerRowHtml(r.layer, r.inFolder)).join('');
  }

  function wireAiLayerPanel() {
    const list = document.getElementById('aiLayerList');
    if (!list) return;
    const rowOf = e => {
      const row = e.target.closest('.ai-layer-row');
      if (!row) return null;
      return row.dataset.fid ? { folder: folderById(Number(row.dataset.fid)) } : { layer: layerById(Number(row.dataset.id)) };
    };
    list.addEventListener('click', e => {
      const hit = rowOf(e);
      if (!hit) return;
      const act = e.target.dataset.act;
      if (hit.folder) {
        const f = hit.folder;
        if (!f) return;
        if (act === 'twist') { f.open = !f.open; commitLayers(); return; }
        if (act === 'flock') { f.locked = !f.locked; if (aiEditLayer && layerLocked(aiEditLayer)) setEditLayer(null); commitLayers(); return; }
        if (act === 'feye') { f.hidden = !f.hidden; commitLayers(); return; }
        // 폴더 줄을 클릭하면 그 안 레이어가 통째로 골라진다 — 휴지통·우클릭이 폴더 단위로 먹는다.
        const ids = folderLayers(f).map(l => l.id);
        if (e.shiftKey) ids.forEach(id => aiSelectedLayers.add(id));
        else aiSelectedLayers = new Set(ids);
        commitLayers();
        return;
      }
      const layer = hit.layer;
      if (!layer) return;
      if (act === 'unlink') { unlinkLayer(layer, e.target.dataset.key); commitLayers(); return; }
      if (act === 'link') {
        const free = aiRefSlots.filter(s => !layer.refs.includes(s.key));
        showAiMenu(e.clientX, e.clientY, free.length
          ? free.map(s => [s.label + ' 연결', () => { linkLayer(layer, s.key); commitLayers(); }])
          : [['모든 카드가 이미 연결됨', null]]);
        return;
      }
      if (act === 'lock') { layer.locked = !layer.locked; if (layer.locked && aiEditLayer === layer) setEditLayer(null); commitLayers(); return; }
      if (act === 'eye') { layer.hidden = !layer.hidden; commitLayers(); return; }
      if (act === 'color') return; // 색 선택창은 input 이벤트로
      selectLayer(layer, e.shiftKey);
      paintAiRegions();
      redrawAiConnectors();
    });
    list.addEventListener('input', e => {
      if (e.target.dataset.act !== 'color') return;
      const hit = rowOf(e);
      if (hit && hit.layer) { hit.layer.color = e.target.value; paintAiRegions(); redrawAiConnectors(); }
    });
    list.addEventListener('contextmenu', e => {
      const hit = rowOf(e);
      if (!hit) return;
      e.preventDefault();
      if (hit.folder) { folderMenu(e.clientX, e.clientY, hit.folder); return; }
      if (!hit.layer) return;
      if (!aiSelectedLayers.has(hit.layer.id)) selectLayer(hit.layer, false);
      paintAiRegions();
      layerPanelMenu(e.clientX, e.clientY);
    });

    // 아래 아이콘 줄(포토샵식) — 새 폴더 / 새 레이어 / 휴지통
    const btn = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    btn('aiLayerNewFolder', addAiFolder);
    btn('aiLayerNewLayer', addAiLayer);
    btn('aiLayerTrash', trashSelected);
    wireAiLayerResize(list);
    // AI수정 전용 페이지: 레이어·출력은 오른쪽 탭에 고정이라 떼어내기(도킹)는 끈다 — .ai-output-pane이 없다.
  }

  // 레이어 칸 높이 조절 — 위쪽 손잡이를 끌면 줄 단위로 늘고 준다. 위 출력 칸은 flex:1이라
  // 남는 공간을 먹으므로, 레이어가 커지면 출력 칸이 그만큼 저절로 줄어든다.
  function wireAiLayerResize(list) {
    const grip = document.getElementById('aiLayerGrip');
    if (!grip || !list) return;
    const ROW = 32, DEFAULT_H = ROW * 5;
    const setH = h => { list.style.height = h + 'px'; };
    const saved = Number(localStorage.getItem('mc.aiLayerHeight'));
    if (saved >= ROW) setH(saved);
    const store = () => {
      try { localStorage.setItem('mc.aiLayerHeight', String(Math.round(list.getBoundingClientRect().height))); } catch (err) {}
    };
    // 위쪽 한계 — 출력 칸에 지금 남아 있는 여유를 직접 재서 그만큼만 가져온다(90px는 남긴다).
    // 칸 높이에서 여백을 빼는 식으로 어림하면 padding·머리줄을 이중으로 못 빼서 출력이 뭉개진다(실측).
    const OUTPUT_MIN = 90;
    const maxH = () => {
      const cur = list.getBoundingClientRect().height;
      const empty = document.getElementById('aiEmptyOutput');
      const panel = document.getElementById('aiLayerPanel');
      const shown = empty && getComputedStyle(empty).display !== 'none' && !(panel && panel.classList.contains('floating'));
      // 결과 이미지가 있을 땐 출력 칸이 알아서 스크롤되므로 넉넉히 허용한다.
      const spare = shown ? Math.max(0, empty.getBoundingClientRect().height - OUTPUT_MIN) : ROW * 8;
      return Math.max(ROW, Math.floor((cur + spare) / ROW) * ROW);
    };
    grip.addEventListener('pointerdown', e => {
      e.preventDefault();
      const startY = e.clientY, startH = list.getBoundingClientRect().height, cap = maxH();
      const move = ev => setH(Math.max(ROW, Math.min(cap, Math.round((startH - (ev.clientY - startY)) / ROW) * ROW)));
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        store();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    grip.addEventListener('dblclick', () => { setH(Math.min(DEFAULT_H, maxH())); store(); });
  }

  // 포토샵식 떼었다 붙이기 — 출력 카드와 레이어 패널 둘 다. 머리줄을 끌면 화면 위로 떠나오고,
  // 떠 있는 걸 끌어서 오른쪽 칸(출력 열) 위에 놓으면 제자리로 붙는다(드롭 도킹). ⇱ 버튼과
  // 머리줄 더블클릭으로도 붙였다 뗐다 한다. «는 머리줄만 남기고 접는다.
  function makeDockable(card, head, key) {
    const zone = document.querySelector('.ai-output-pane');
    if (!card || !head || !zone) return;
    const floating = () => card.classList.contains('floating');
    const save = () => {
      try {
        localStorage.setItem(key, JSON.stringify({
          float: floating(), collapsed: card.classList.contains('collapsed'),
          x: parseInt(card.style.left, 10) || 0, y: parseInt(card.style.top, 10) || 0,
          w: parseInt(card.style.width, 10) || 0, h: parseInt(card.style.height, 10) || 0
        }));
      } catch (err) {}
    };
    // 화면 밖으로 내보내지 않는다 — 한 번 놓치면 다시 못 잡는다.
    const place = (x, y) => {
      const w = card.offsetWidth || 336;
      card.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, x)) + 'px';
      card.style.top = Math.max(4, Math.min(window.innerHeight - 44, y)) + 'px';
    };
    // 떠 있는 카드는 오른쪽 칸 밖(오버레이 직속)으로 옮긴다 — 칸이 접혀 display:none이 되면
    // 그 안의 자식은 position:fixed여도 통째로 안 그려져서 카드가 사라진다(실측 2026-08-27).
    const toOverlay = () => (document.getElementById('aiRenderOverlay') || document.body).appendChild(card);
    const undock = (x, y) => {
      if (!floating()) {
        const r = card.getBoundingClientRect();
        card.classList.add('floating');
        card.style.width = Math.round(r.width) + 'px';
        toOverlay();
        place(x == null ? r.left : x, y == null ? r.top : y);
        syncDockLayout();
      } else place(x, y);
    };
    // 붙일 땐 원래 순서대로 — 출력 카드가 위, 레이어 패널이 아래(레이어 패널은 margin-top:auto라 바닥에 붙는다).
    const dock = () => {
      card.classList.remove('floating');
      // 붙을 땐 떠 있을 때 잡아둔 크기를 버린다 — 칸이 크기를 정한다.
      card.style.left = card.style.top = card.style.width = card.style.height = '';
      const layerPanel = document.getElementById('aiLayerPanel');
      if (card === layerPanel) zone.appendChild(card);
      else if (layerPanel && layerPanel.parentElement === zone && !layerPanel.classList.contains('floating')) zone.insertBefore(card, layerPanel);
      else zone.appendChild(card);
      zone.classList.remove('dock-target');
      syncDockLayout();
      save();
    };
    const body = () => document.querySelector('.ai-render-body') || document.body;
    const overZone = (x, y) => {
      if (getComputedStyle(zone).display === 'none') return false;
      const z = zone.getBoundingClientRect();
      return x >= z.left && x <= z.right && y >= z.top && y <= z.bottom;
    };
    const syncBtn = () => {
      const b = head.querySelector('[data-dock]');
      if (b) { b.textContent = floating() ? '⇲' : '⇱'; b.title = floating() ? '오른쪽 칸에 다시 붙이기 (끌어다 놓아도 됩니다)' : '떼어내기 — 머리줄을 끌어도 됩니다'; }
    };
    const db = head.querySelector('[data-dock]');
    if (db) db.addEventListener('click', () => { floating() ? dock() : undock(); syncBtn(); save(); });
    const cb = head.querySelector('[data-collapse]');
    if (cb) cb.addEventListener('click', () => { card.classList.toggle('collapsed'); save(); });
    head.addEventListener('dblclick', e => { if (e.target.closest('button')) return; floating() ? dock() : undock(); syncBtn(); });
    head.addEventListener('pointerdown', e => {
      if (e.target.closest('button, input')) return;
      e.preventDefault();
      const r = card.getBoundingClientRect();
      const offX = e.clientX - r.left, offY = e.clientY - r.top;
      // 붙어 있을 땐 12px 넘게 끌어야 떨어진다 — 살짝 눌린 걸로 카드가 튀어나오지 않게.
      let dragging = floating();
      const move = ev => {
        if (!dragging && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 12) return;
        dragging = true;
        undock(ev.clientX - offX, ev.clientY - offY);
        // 오른쪽 칸이 접혀 있으면 끄는 동안만 다시 띄워 붙일 자리를 보여준다.
        body().classList.add('docking');
        zone.classList.toggle('dock-target', overZone(ev.clientX, ev.clientY));
      };
      const up = ev => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        if (!dragging) return;
        // 오른쪽 칸 위에서 놓으면 붙는다 — 포토샵에서 패널을 도크에 끌어다 놓는 것과 같다.
        const drop = overZone(ev.clientX, ev.clientY);
        body().classList.remove('docking');
        if (drop) dock(); else { syncDockLayout(); save(); }
        zone.classList.remove('dock-target');
        syncBtn();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    try {
      const st = JSON.parse(localStorage.getItem(key) || 'null');
      if (st) {
        if (st.collapsed) card.classList.add('collapsed');
        if (st.float) {
          card.classList.add('floating');
          toOverlay();
          // 크기까지 되살린다 — 안 넣으면 position:fixed가 내용 크기로 쪼그라들어 카드가 좁아진다(실측).
          card.style.width = (st.w || 320) + 'px';
          if (st.h) card.style.height = st.h + 'px';
          place(st.x, st.y);
        }
      }
    } catch (err) {}
    wireCardResize(card);
    card.addEventListener('ai-card-resized', save); // 크기 조절도 기억한다
    syncBtn();
  }

  // 오른쪽 칸에 붙어 있는 카드가 하나도 없으면 칸을 접는다 — 그 자리가 가운데(렌더 이미지) 배경으로 넘어간다.
  function syncDockLayout() {
    const body = document.querySelector('.ai-render-body');
    const zone = document.querySelector('.ai-output-pane');
    if (!body || !zone) return;
    const docked = [...zone.children].some(el => !el.classList.contains('floating'));
    body.classList.toggle('output-empty', !docked);
    redrawAiConnectors(); // 가운데 칸 폭이 바뀌면 연결선 좌표도 다시 재야 한다
  }

  // 떠 있는 카드의 오른쪽 아래 모서리 — 끌어서 크기를 바꾼다(붙어 있을 땐 칸이 크기를 정하므로 무시).
  function wireCardResize(card) {
    const grip = document.createElement('div');
    grip.className = 'ai-dock-resize';
    grip.title = '끌어서 크기 조절';
    card.appendChild(grip);
    grip.addEventListener('pointerdown', e => {
      if (!card.classList.contains('floating')) return;
      e.preventDefault();
      e.stopPropagation();
      const r = card.getBoundingClientRect();
      const startX = e.clientX, startY = e.clientY, w0 = r.width, h0 = r.height;
      const move = ev => {
        card.style.width = Math.max(220, Math.min(window.innerWidth - r.left - 8, w0 + ev.clientX - startX)) + 'px';
        card.style.height = Math.max(120, Math.min(window.innerHeight - r.top - 8, h0 + ev.clientY - startY)) + 'px';
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        card.dispatchEvent(new CustomEvent('ai-card-resized'));
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  function wireAiPanelDock() {
    makeDockable(document.getElementById('aiLayerPanel'), document.getElementById('aiLayerHead'), 'mc.aiLayerPanel');
    makeDockable(document.getElementById('aiOutputCard'), document.querySelector('#aiOutputCard .ai-output-head'), 'mc.aiOutputCard');
    syncDockLayout();
  }

  // 그린 영역들을 하나의 흑백 마스크 그림으로 만든다(흰색=바꿀 곳, 검정=그대로 둘 곳).
  // ComfyUI가 이걸 받아서 흰 부분만 다시 그리므로, 나머지는 원본 픽셀이 그대로 남는다.
  // 영역을 그린 참조가 하나도 없으면 null — 그때는 마스크 없이 전체를 새로 생성한다.
  // provider마다 "바꿀 곳"을 표시하는 규칙이 정반대다:
  //   로컬(ComfyUI) — 흰 곳을 바꾼다(검정은 그대로)
  //   OpenAI        — 투명한 곳을 바꾼다(불투명은 그대로)
  // 서버에서 그림을 뒤집으려면 이미지 라이브러리가 필요해서, 규칙에 맞는 모양을
  // 화면(캔버스)에서 바로 만들어 보낸다.
  function buildAiMaskDataUrl(provider) {
    const drawn = aiRefSlots.filter(slot => slot.mask && aiRefHasFile(slot));
    if (!drawn.length) return null;
    const img = document.getElementById('aiCanvasImg');
    const w = img && img.naturalWidth, h = img && img.naturalHeight;
    if (!w || !h) return null;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    // 여러 참조가 각자 영역을 그렸으면 전부 합친 하나의 마스크가 된다 — 한 번 생성으로
    // 그 영역들만 바뀌고, 어느 참조가 어디인지는 프롬프트 문장이 알려준다.
    // 작업 해상도가 원본보다 작을 수 있어 여기서 원본 크기로 늘린다(경계는 어차피 흐려진다).
    const drawAll = () => drawn.forEach(slot => ctx.drawImage(slot.mask, 0, 0, w, h));

    if (provider === 'local') {
      drawAll();
      // 칠해진 곳을 순백으로 굳히고, 빈 곳은 검정으로 채운다.
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);
    } else {
      // 전체를 불투명하게 덮은 뒤, 칠한 자리를 파내 구멍(투명)으로 만든다.
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'destination-out';
      drawAll();
    }
    return canvas.toDataURL('image/png');
  }

  // 참조 하나의 그린 영역만으로 만든 흑백 마스크(흰=이 참조를 적용할 곳). 로컬(ComfyUI)이
  // 참조별 영역 조건에 쓴다 — 전체 합본 마스크(buildAiMaskDataUrl)와는 별개로 참조마다 하나씩 간다.
  function slotMaskDataUrl(slot) {
    if (!slot.mask) return null;
    const img = document.getElementById('aiCanvasImg');
    const w = img && img.naturalWidth, h = img && img.naturalHeight;
    if (!w || !h) return null;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(slot.mask, 0, 0, w, h);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    return canvas.toDataURL('image/png');
  }

  function loadImageEl(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('이미지를 읽지 못했습니다'));
      img.src = src;
    });
  }

  // 마스크만 주고 말로 "완전히 바꿔줘"라고 시키면, 그 영역이 화면의 "주인공"(메인 매스)이
  // 아닐 때 모델이 아예 손을 안 대는 실측 문제가 나왔다(2026-08-26 — 옆 건물을 통째로 다른
  // 건물 사진으로 바꾸려 했는데 마스크·프롬프트·참조 이미지 다 정상인데도 결과가 원본과
  // 완전히 동일했음, 크고 중앙에 가까운 이웃 건물로 바꿔봐도 마찬가지). 재질과 마찬가지로
  // 생성 전에 참조 사진을 직접 그 자리에 발라두면 확실히 바뀐다.
  // - 'tile'(재질류): 참조 사진이 반복되는 무늬라 타일처럼 깔아준다.
  // - 'fit'(새 건물 통째로 넣기): 참조 사진이 그 자체로 하나의 완결된 그림이라 타일 대신
  //   영역 크기에 맞춰 한 장을 꽉 채워 넣는다(반복하면 건물 하나가 여러 조각으로 잘려 보인다).
  function seedKindFor(slot) {
    if (slot.key.indexOf('material') === 0) return 'tile';
    if (slot.key.indexOf('extra') === 0) return 'fit';
    return null;
  }
  // 밑그림에 얼마나 강하게 발라 넣었는지에 따라 서버가 되돌릴(다시 그릴) 양을 다르게 잡아야
  // 한다 — 재질(타일)은 색·무늬만 씨앗으로 남기고 창문·입체감을 거의 새로 그려야 하니 많이
  // 되돌리고(2단계만 건너뜀=거의 새로 그림), 새 건물 사진(fit)은 이미 완성된 그림이라 빛·구도만
  // 자연스럽게 다듬으면 되니 적게 되돌린다(더 많이 건너뜀=원본 사진을 더 많이 유지).
  function seedStepFor(kind) { return kind === 'tile' ? 2 : 6; }

  // 참조 재질 사진 한 장이 실제 벽에서 차지하는 가로 길이(m). 벽돌 크기를 정하는 유일한 숫자다 —
  // 사진에 벽돌이 가로로 4장쯤 찍혔으면 0.8, 10장쯤이면 2.0. 결과가 크면 올리고 작으면 내린다.
  let AI_TILE_METERS = 1.0;
  function setAiTileMeters(v) { AI_TILE_METERS = Math.max(0.1, Math.min(10, Number(v) || 1)); }
  // 재질 사진 파일 이름에 "_1.2m"처럼 적어두면 그 숫자를 벽돌 크기로 자동으로 쓴다.
  // 사진마다 벽돌 크기가 다른데 매번 손으로 넣기 번거로워서다. 없으면 지금 값을 그대로 둔다.
  function tileMetersFromName(name) {
    const m = /(\d+(?:\.\d+)?)m(?![a-z])/i.exec(name || '');
    return m ? Number(m[1]) : null;
  }

  // 정사각형(0~1) → 화면 사각형 원근변환. 벽면은 평면이라 이 변환 하나로 정확히 맞는다.
  function squareToQuad(q) {
    const [x0,y0]=q[0], [x1,y1]=q[1], [x2,y2]=q[2], [x3,y3]=q[3];
    const dx1=x1-x2, dx2=x3-x2, dx3=x0-x1+x2-x3, dy1=y1-y2, dy2=y3-y2, dy3=y0-y1+y2-y3;
    const den = dx1*dy2 - dx2*dy1;
    let g = 0, h = 0;
    if (den && (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9)) {
      g = (dx3*dy2 - dx2*dy3) / den;
      h = (dx1*dy3 - dx3*dy1) / den;
    }
    const a=x1-x0+g*x1, b=x3-x0+h*x3, c=x0, d=y1-y0+g*y1, e=y3-y0+h*y3, f=y0;
    return (u, v) => { const wgt = g*u + h*v + 1; return [(a*u+b*v+c)/wgt, (d*u+e*v+f)/wgt]; };
  }

  // 텍스처 삼각형 하나를 아핀으로 붙인다. 격자를 잘게 쪼개면 원근처럼 보인다(캔버스2D는 원근
  // 변환을 직접 못 한다). 셀 경계에 머리카락 틈이 생기므로 무게중심에서 살짝 부풀려 겹친다.
  function texTri(ctx, img, sp, dp) {
    const [u0,v0]=sp[0], [u1,v1]=sp[1], [u2,v2]=sp[2];
    const [x0,y0]=dp[0], [x1,y1]=dp[1], [x2,y2]=dp[2];
    const det = (u1-u0)*(v2-v0) - (u2-u0)*(v1-v0);
    if (!det) return;
    const a=((x1-x0)*(v2-v0)-(x2-x0)*(v1-v0))/det, b=((y1-y0)*(v2-v0)-(y2-y0)*(v1-v0))/det;
    const c=((x2-x0)*(u1-u0)-(x1-x0)*(u2-u0))/det, d=((y2-y0)*(u1-u0)-(y1-y0)*(u2-u0))/det;
    const gx=(x0+x1+x2)/3, gy=(y0+y1+y2)/3;
    const grow = (px, py) => { const l = Math.hypot(px-gx, py-gy) || 1; return [px+(px-gx)/l*0.8, py+(py-gy)/l*0.8]; };
    const e0=grow(x0,y0), e1=grow(x1,y1), e2=grow(x2,y2);
    ctx.save();
    ctx.beginPath(); ctx.moveTo(e0[0],e0[1]); ctx.lineTo(e1[0],e1[1]); ctx.lineTo(e2[0],e2[1]); ctx.closePath();
    ctx.clip();
    ctx.transform(a, b, c, d, x0 - a*u0 - c*v0, y0 - b*u0 - d*v0);
    ctx.drawImage(img, 0, 0);
    ctx.restore();
  }

  // 벽면 한 장 분량의 텍스처 — 참조 사진을 실제 치수(m) 기준으로 반복해서 채운다.
  // 그래서 긴 벽이든 짧은 벽이든 벽돌 크기가 같다(Cesium 재질로는 이게 안 된다 — 실측 2026-08-28).
  function faceTexture(ref, wm, hm, pxW, pxH) {
    const c = document.createElement('canvas');
    c.width = Math.max(8, Math.round(pxW)); c.height = Math.max(8, Math.round(pxH));
    const ctx = c.getContext('2d');
    const tileW = Math.max(4, c.width * AI_TILE_METERS / Math.max(0.1, wm));
    const tileH = tileW * ref.naturalHeight / ref.naturalWidth;
    const t = document.createElement('canvas');
    t.width = Math.max(4, Math.round(tileW)); t.height = Math.max(4, Math.round(tileH));
    t.getContext('2d').drawImage(ref, 0, 0, t.width, t.height);
    ctx.fillStyle = ctx.createPattern(t, 'repeat');
    ctx.fillRect(0, 0, c.width, c.height);
    return c;
  }

  // 벽면마다 원근에 맞춰 벽돌을 깐다. 먼 면부터 그려 앞면이 뒷면을 덮는다(엔진이 이미 정렬해 줌).
  function paintWallBricks(ctx, ref, walls, w, h) {
    const N = 6; // 격자 분할 — 6이면 원근 오차가 눈에 안 띈다
    walls.forEach(f => {
      const P = f.pts.map(p => [p.x * w, p.y * h]);
      const xs = P.map(p => p[0]), ys = P.map(p => p[1]);
      const bw = Math.max(...xs) - Math.min(...xs), bh = Math.max(...ys) - Math.min(...ys);
      if (bw < 2 || bh < 2) return;                       // 화면에서 선 하나로 보이는 면은 건너뛴다
      const px = Math.min(1024, Math.max(32, bw)), py = Math.min(1024, Math.max(32, bh));
      const tex = faceTexture(ref, f.wm, f.hm, px, py);
      // pts는 좌하→우하→우상→좌상. 정사각형 (0,0)=좌상 기준이므로 순서를 맞춰 넣는다.
      const map = squareToQuad([P[3], P[2], P[1], P[0]]);
      for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
        const u0=i/N, u1=(i+1)/N, v0=j/N, v1=(j+1)/N;
        const D = [map(u0,v0), map(u1,v0), map(u1,v1), map(u0,v1)];
        const S = [[u0*tex.width,v0*tex.height],[u1*tex.width,v0*tex.height],[u1*tex.width,v1*tex.height],[u0*tex.width,v1*tex.height]];
        texTri(ctx, tex, [S[0],S[1],S[2]], [D[0],D[1],D[2]]);
        texTri(ctx, tex, [S[0],S[2],S[3]], [D[0],D[2],D[3]]);
      }
    });
  }

  async function paintReferenceSeed(baseDataUrl, slots) {
    const targets = slots.filter(slot => seedKindFor(slot) && slot.mask && aiRefHasFile(slot));
    if (!targets.length) return null;
    const base = await loadImageEl(baseDataUrl);
    const w = base.naturalWidth, h = base.naturalHeight;
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const ctx = out.getContext('2d');
    ctx.drawImage(base, 0, 0, w, h);
    for (const slot of targets) {
      const kind = seedKindFor(slot);
      const file = document.getElementById('aiRef' + refSuffix(slot.key)).files[0];
      const tex = await loadImageEl(await fileToDataUrl(file));

      const layer = document.createElement('canvas');
      layer.width = w; layer.height = h;
      const lc = layer.getContext('2d');

      if (kind === 'tile') {
        // 실측(2026-08-26): 0.45(영역 너비의 45%가 타일 한 장)로는 벽돌 한 장이 손바닥보다
        // 훨씬 크게 나왔다 — 참조 재질 사진 안에 이미 여러 장이 찍혀 있으므로 그 반복을
        // 더 촘촘히 깔아야 실제 벽돌 크기에 가까워진다. 0.15로 낮춰 재검증.
        const walls = MC.state.massWalls;
        // 원본 위에 벽돌을 70%만 얹는다 — 100%로 덮으면 창문·층 선이 다 사라져서 AI가 벽지처럼
        // 평평한 벽만 내놓는다(실측). 원본이 비쳐야 그 위에 창문과 입체감을 다시 그린다.
        // 2026-08-28 실측: 건물을 화면 가득 채워 픽셀을 4배로 줬더니 줄눈은 보이게 됐지만 창문이
        // 하나도 안 생기고 타일 반복 자국이 그대로 남았다 = AI가 밑그림을 거의 안 고치고 통과시켰다.
        // 50%로 낮춰봤으나(2026-08-28) 창문은 여전히 안 생기고 타일 반복도 그대로인 채 색만
        // 회색으로 빠졌다 = 이 손잡이는 효과 없음. 0.7로 되돌림. 이 모델은 밑그림을 거의 그대로
        // 재현하므로, 원하는 그림(벽 방향을 따르는 벽돌)은 밑그림 쪽에서 만들어야 한다.
        lc.drawImage(base, 0, 0, w, h);
        lc.globalAlpha = 0.7;
        if (walls && walls.length) {
          paintWallBricks(lc, tex, walls, w, h);
        } else {
          // 벽면 정보가 없을 때(박스·GLB 매스, 외부 사진 밑그림)만 예전처럼 화면 수평으로 도배한다.
          const tileW = Math.max(32, Math.round(slot.bbox.w * w * 0.15));
          const tile = document.createElement('canvas');
          tile.width = tileW; tile.height = Math.round(tileW * tex.naturalHeight / tex.naturalWidth);
          tile.getContext('2d').drawImage(tex, 0, 0, tile.width, tile.height);
          lc.fillStyle = lc.createPattern(tile, 'repeat');
          lc.fillRect(0, 0, w, h);
        }
        lc.globalAlpha = 1;
      } else {
        // 'fit' — 영역의 가로세로 비율에 맞춰 참조 사진 한 장을 꽉 채운다(object-fit: cover와 같은
        // 방식 — 비율이 안 맞는 쪽을 잘라내서, 사진이 눌리거나 여백이 남지 않게 한다).
        const bx = slot.bbox.x * w, by = slot.bbox.y * h, bw = slot.bbox.w * w, bh = slot.bbox.h * h;
        const boxRatio = bw / bh, texRatio = tex.naturalWidth / tex.naturalHeight;
        let sx, sy, sw, sh;
        if (texRatio > boxRatio) { sh = tex.naturalHeight; sw = sh * boxRatio; sx = (tex.naturalWidth - sw) / 2; sy = 0; }
        else { sw = tex.naturalWidth; sh = sw / boxRatio; sx = 0; sy = (tex.naturalHeight - sh) / 2; }
        lc.drawImage(tex, sx, sy, sw, sh, bx, by, bw, bh);
      }
      lc.globalCompositeOperation = 'destination-in';
      lc.drawImage(slot.mask, 0, 0, w, h);
      ctx.drawImage(layer, 0, 0);
    }
    return out.toDataURL('image/jpeg', 0.92);
  }

  // 생성 직전에 "서버로 실제 보내는 밑그림"을 한 번 보여준다. 채색과 마스크는 같은 slot.mask로
  // 오려내므로(위 destination-in), 여기 칠해진 범위가 곧 다시 그릴 영역이다 — 칠해져 보이지 않는
  // 곳은 결과에도 원본 그대로 남는다. 5분짜리 생성을 누르기 전에 이 한 장만 보면 캡·기단부가
  // 마스크에서 빠졌는지 바로 안다.
  // 레이어가 실제로 밑그림에 반영됐는지 한 줄로 — syncSlotMasks가 쓰는 조건(카드 연결 + 그 카드에
  // 사진 있음 + 안 숨김)과 똑같이 판정한다. "영역은 그렸는데 안 먹었다"의 원인이 여기서 보인다.
  function seedLayerNote() {
    const live = aiLayers.filter(l => !layerHidden(l) && l.bbox);
    if (!live.length) return '지정된 영역이 없습니다.';
    return live.map(l => {
      const used = l.refs.map(k => aiSlotOf(k)).filter(sl => sl && aiRefHasFile(sl));
      const b = l.bbox, f = v => v.toFixed(3);
      return l.name + (used.length
        ? ' → ' + used.map(sl => sl.label).join('+')
        : (l.refs.length ? ' → 안 먹음(카드에 사진 없음)' : ' → 안 먹음(카드 미연결)'))
        + ` [x${f(b.x)} y${f(b.y)} w${f(b.w)} h${f(b.h)}]`;
    }).join('   ·   ');
  }

  // 미리보기에 각 레이어의 진짜 외곽선을 빨간 선으로 얹는다. 선 안쪽인데 재질이 안 칠해져 있으면
  // 좌표 문제(마스크와 밑그림이 어긋남), 선 자체가 생각보다 작으면 영역을 덜 그린 것 —
  // 둘 중 어느 쪽인지 이 한 장으로 갈린다.
  async function seedPreviewImage(dataUrl) {
    const base = await loadImageEl(dataUrl);
    const c = document.createElement('canvas');
    c.width = base.naturalWidth; c.height = base.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(base, 0, 0);
    ctx.lineWidth = Math.max(2, Math.round(c.width / 400));
    ctx.strokeStyle = '#ff2d55';
    aiLayers.filter(l => !layerHidden(l) && l.bbox).forEach(l => {
      if (l.pts) { tracePts(ctx, l.pts, c.width, c.height); ctx.stroke(); }
      else { const b = l.bbox; ctx.strokeRect(b.x * c.width, b.y * c.height, b.w * c.width, b.h * c.height); }
    });
    return c.toDataURL('image/jpeg', 0.92);
  }

  async function confirmSeededBase(dataUrl) {
    const dlg = document.getElementById('seedPreview');
    const size = aiMaskSize();
    document.getElementById('seedPreviewImg').src = await seedPreviewImage(dataUrl);
    document.getElementById('seedPreviewNote').textContent =
      seedLayerNote() + `   ·   마스크 ${size ? size.w + '×' + size.h : '없음'}`;
    return new Promise(resolve => {
      // <form method="dialog">의 버튼 value가 returnValue로 들어온다. Esc·배경클릭은 ''이라 취소.
      dlg.addEventListener('close', () => resolve(dlg.returnValue === 'go'), { once: true });
      dlg.showModal();
    });
  }

  // "영역 그리기"를 누르면 그 참조가 대기 상태가 되고, 이미지 위에서 도구를 쓸 수 있다.
  function armAiRegion(key) {
    aiArmedRegionKey = (aiArmedRegionKey === key) ? null : key;
    // 카드를 바꾸면 하던 것(찍다 만 다각형, 점편집, 합치기 대기, 매직완드 이어칠하기)은 접는다.
    aiRegionDraw = null;
    aiWandLayer = null;
    aiPickOp = null;
    setEditLayer(null);
    syncArmUi();
    paintAiRegions();
  }

  // 무장 상태(어느 카드가 대기 중인지)를 화면에 반영한다. 상태를 바꾸지 않고 표시만 맞추는
  // 용도로도 쓴다 — 영역을 다 그린 뒤 무장을 유지한 채 버튼 문구만 갱신할 때.
  function syncArmUi() {
    aiRefSlots.forEach(slot => {
      const btn = document.getElementById('aiRefDraw' + refSuffix(slot.key));
      if (!btn) return;
      const on = aiArmedRegionKey === slot.key;
      // 아이콘이라 글자로는 상태를 못 알려준다 — 켜짐(arming)과 "영역 있음"(set)을 모양으로 보여주고,
      // 자세한 건 툴팁에 적는다.
      btn.classList.toggle('arming', on);
      btn.title = on ? aiToolHint()
        : (slot.mask ? '영역 다시 그리기 (지금 지정됨)' : '영역 그리기');
    });
    const frame = document.getElementById('aiCanvasFrame');
    if (frame) frame.classList.toggle('armed', !!aiArmedRegionKey);
    const hint = document.getElementById('aiRegionHint');
    if (hint && !aiEditLayer) hint.textContent = aiToolHint();
    syncAiToolBar();
  }

  function setAiRegionTool(tool) {
    aiRegionTool = tool;
    if (tool !== 'lasso') {
      const menu = document.getElementById('aiLassoMenu');
      if (menu) menu.style.display = 'none';
    }
    cancelPolyDraw(); // 도구를 바꾸면 찍다 만 다각형은 버린다
    const hint = document.getElementById('aiRegionHint');
    if (hint) hint.textContent = aiToolHint();
    syncAiToolBar();
  }

  // 올가미 버튼 — 이미 올가미가 선택돼 있으면 종류 메뉴(자유/다각형/자석)를 토글하고,
  // 아니면 올가미로 바꾸면서 메뉴를 연다(포토샵의 도구 길게 누르기 대응).
  function pickLassoTool() {
    const menu = document.getElementById('aiLassoMenu');
    if (aiRegionTool === 'lasso' && menu) {
      menu.style.display = menu.style.display === 'none' ? 'flex' : 'none';
      return;
    }
    setAiRegionTool('lasso');
    if (menu) menu.style.display = 'flex';
  }

  const AI_LASSO_LABELS = { free: '올가미', poly: '다각형', magnet: '자석' };

  function setAiLassoMode(mode) {
    aiLassoMode = mode;
    const label = document.getElementById('aiLassoLabel');
    if (label) label.textContent = AI_LASSO_LABELS[mode] || '올가미';
    const menu = document.getElementById('aiLassoMenu');
    if (menu) menu.style.display = 'none';
    setAiRegionTool('lasso');
  }

  function applyAiZoom() {
    const frame = document.getElementById('aiCanvasFrame');
    if (!frame) return;
    frame.style.transform = `translate(${aiPanX}px, ${aiPanY}px) scale(${aiZoom})`;
    // 점은 틀과 같이 확대되면 금방 너무 커져서 밑그림을 가린다. 화면에 보이는 크기가 1.5배까지만
    // 커지고 그 뒤로는 그대로이도록 CSS 쪽 크기를 배율로 나눠준다(--ptk).
    frame.style.setProperty('--ptk', String(Math.min(aiZoom, 1.5) / aiZoom));
    redrawAiConnectors(); // 확대·이동하면 영역 태그 자리가 바뀌니 선도 따라가야 한다
    const label = document.getElementById('aiZoomLabel');
    if (label) label.textContent = Math.round(aiZoom * 100) + '%';
    const hint = document.getElementById('aiRegionHint');
    if (hint && !aiEditLayer) hint.textContent = aiToolHint();
    syncSpaceCursor();
    paintAiRegions(); // 배율에 따라 테두리 두께·점 크기가 달라지므로 다시 그린다
  }

  function syncSpaceCursor() {
    const frame = document.getElementById('aiCanvasFrame');
    if (frame) frame.classList.toggle('spacepan', aiSpace && aiZoom > 1);
  }

  function aiZoomBy(f) {
    aiZoom = Math.min(8, Math.max(1, aiZoom * f));
    if (aiZoom === 1) { aiPanX = 0; aiPanY = 0; }
    applyAiZoom();
  }

  function aiZoomReset() {
    aiZoom = 1; aiPanX = 0; aiPanY = 0;
    applyAiZoom();
  }

  function setAiWandTolerance(v) {
    aiWandTolerance = Number(v) || 0;
    const out = document.getElementById('aiWandTolValue');
    if (out) out.textContent = aiWandTolerance;
  }

  function syncAiToolBar() {
    document.querySelectorAll('.ai-tool-btn[data-tool]').forEach(btn => {
      btn.classList.toggle('selected', btn.dataset.tool === aiRegionTool);
    });
    // 민감도 슬라이더는 항상 보인다 — 도구를 바꿀 때마다 사라지면 "어디 갔지"가 되는 실측 피드백.
  }

  let aiRegionDraw = null;

  // 다각형 올가미를 닫는다 — 찍어둔 꼭짓점으로 점편집 가능한 레이어를 만들고 대기 중인 카드에 연결한다.
  function commitPolyDraw() {
    const draw = aiRegionDraw;
    aiRegionDraw = null;
    if (draw && draw.points.length >= 3 && aiArmedRegionKey) {
      const layer = addLayer({ pts: draw.points.map(p => ({ x: p.x, y: p.y, h1: null, h2: null })), refs: [aiArmedRegionKey] });
      if (!layer) setStatus('영역이 너무 작습니다 — 조금 더 크게 그려주세요.');
      aiWandLayer = null;
    }
    commitLayers();
  }

  function cancelPolyDraw() {
    if (aiRegionDraw && aiRegionDraw.tool === 'poly') {
      aiRegionDraw = null;
      paintAiRegions();
    }
  }

  // 매직완드용 원본 픽셀. 이미지가 바뀌면 다시 읽는다.
  function aiBaseImageData(size) {
    const img = document.getElementById('aiCanvasImg');
    if (!img || !img.src) return null;
    if (aiBasePixels && aiBasePixels.src === img.src && aiBasePixels.w === size.w) return aiBasePixels;
    const c = document.createElement('canvas');
    c.width = size.w;
    c.height = size.h;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, size.w, size.h);
    try {
      aiBasePixels = { data: ctx.getImageData(0, 0, size.w, size.h).data, w: size.w, h: size.h, src: img.src };
    } catch (err) {
      aiBasePixels = null; // 다른 출처 이미지면 픽셀을 못 읽는다(지금은 전부 data URL이라 안 걸린다)
    }
    return aiBasePixels;
  }

  // 픽셀 밝기 지도 — 매직완드의 경계 감지와 자석 올가미가 같이 쓴다. px 객체에 캐시해 두므로
  // 같은 이미지에서 여러 번 클릭해도 한 번만 계산한다.
  function grayMapOf(px) {
    if (px.gray) return px.gray;
    const data = px.data, n = px.w * px.h;
    const g = new Float32Array(n);
    for (let p = 0; p < n; p++) {
      const o = p * 4;
      g[p] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
    }
    px.gray = g;
    return g;
  }

  // 클릭한 곳과 비슷한 색을 사방으로 번져가며 잡는다(포토샵 매직완드와 같은 방식).
  // 여기에 더해 "또렷한 경계(밝기 급변)는 넘어가지 않는다" — 실사 렌더에서는 흰 건물↔흰 하늘처럼
  // 색만 보면 이어진 덩어리가 많아서, 색 유사만 보면 화면 전체가 잡히는 실측 문제가 있었다.
  // 경계 차단을 넣으면 건물이면 건물, 나무면 나무 덩어리 안에서 멈춘다.
  function magicWandFill(px, sx, sy, tolerance) {
    const data = px.data, w = px.w, h = px.h;
    const gray = grayMapOf(px);
    // 이웃 픽셀과 밝기가 이보다 크게 차이나면 경계로 보고 멈춘다. 민감도 슬라이더 하나로
    // 같이 조절된다(낮추면 색도 경계도 더 엄격) — 실측에서 26 고정은 맞닿은 옆 흰 건물의
    // 옅은 그림자 선을 못 넘기게 하기엔 느슨했다(기본 28 → 경계 16).
    const EDGE = Math.max(8, Math.round(tolerance * 0.58));
    const start = sy * w + sx;
    const o0 = start * 4;
    const tr = data[o0], tg = data[o0 + 1], tb = data[o0 + 2];
    const limit = tolerance * tolerance * 3;
    const hit = new Uint8Array(w * h);
    const seen = new Uint8Array(w * h);
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const p = stack.pop();
      const o = p * 4;
      const dr = data[o] - tr, dg = data[o + 1] - tg, db = data[o + 2] - tb;
      if (dr * dr + dg * dg + db * db > limit) continue;
      hit[p] = 1;
      const x = p % w, y = (p - x) / w;
      const grow = q => {
        if (!seen[q] && Math.abs(gray[q] - gray[p]) < EDGE) { seen[q] = 1; stack.push(q); }
      };
      if (x > 0) grow(p - 1);
      if (x < w - 1) grow(p + 1);
      if (y > 0) grow(p - w);
      if (y < h - 1) grow(p + w);
    }
    return hit;
  }

  // 자석 올가미 — 지나가는 점을 근처(반경 6px)에서 밝기 변화가 가장 큰 픽셀(=또렷한 경계)로
  // 끌어당긴다. 눈에 띄는 경계가 없으면 원래 점을 그대로 쓴다.
  function snapToEdge(p, size) {
    const px = aiBaseImageData(size);
    if (!px) return p;
    const w = px.w, h = px.h;
    const gray = grayMapOf(px);
    const cx = Math.min(w - 2, Math.max(1, Math.round(p.x * w)));
    const cy = Math.min(h - 2, Math.max(1, Math.round(p.y * h)));
    const R = 6;
    let best = null, bestMag = 22; // 이보다 약한 경계엔 안 붙는다
    for (let dy = -R; dy <= R; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
        const q = y * w + x;
        const mag = Math.abs(gray[q + 1] - gray[q - 1]) + Math.abs(gray[q + w] - gray[q - w]);
        if (mag > bestMag) { bestMag = mag; best = { x: x / w, y: y / h }; }
      }
    }
    return best || p;
  }

  function paintHitsOnto(canvas, hit) {
    const w = canvas.width, h = canvas.height;
    const ctx = canvas.getContext('2d');
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    for (let p = 0; p < hit.length; p++) {
      if (!hit[p]) continue;
      const o = p * 4;
      d[o] = 255; d[o + 1] = 255; d[o + 2] = 255; d[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  function wireAiRegionDrawing() {
    const frame = document.getElementById('aiCanvasFrame');
    if (!frame) return;
    const clamp01 = v => Math.max(0, Math.min(1, v));
    const at = e => {
      const fr = frame.getBoundingClientRect();
      return { x: clamp01((e.clientX - fr.left) / fr.width), y: clamp01((e.clientY - fr.top) / fr.height) };
    };
    const toScreen = p => {
      const fr = frame.getBoundingClientRect();
      return { x: fr.left + p.x * fr.width, y: fr.top + p.y * fr.height };
    };
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const screenPt = e => ({ x: e.clientX, y: e.clientY });
    // Shift — 직전 점 기준으로 수평/수직 중 가까운 쪽에 맞춘다(직교).
    const ortho = (prev, p) => {
      if (!aiShift || !prev) return p;
      return Math.abs(p.x - prev.x) > Math.abs(p.y - prev.y) ? { x: p.x, y: prev.y } : { x: prev.x, y: p.y };
    };
    const nearFirst = (draw, p) => draw.points.length >= 3 && dist(toScreen(p), toScreen(draw.points[0])) < 12;

    // 점편집 — 마우스(화면 px) 근처의 점/손잡이, 또는 변
    function hitEditPoint(sp) {
      if (!aiEditLayer) return null;
      for (const q of aiEditLayer.pts) {
        if (q.h1 && dist(sp, toScreen(q.h1)) < 9) return { pt: q, part: 'h1' };
        if (q.h2 && dist(sp, toScreen(q.h2)) < 9) return { pt: q, part: 'h2' };
      }
      for (const q of aiEditLayer.pts) if (dist(sp, toScreen(q)) < 9) return { pt: q, part: 'pt' };
      return null;
    }
    function hitEditSeg(sp) {
      if (!aiEditLayer) return -1;
      const pts = aiEditLayer.pts;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        for (let t = 0; t <= 1; t += 0.02) if (dist(sp, toScreen(bezierAt(a, b, t))) < 7) return i;
      }
      return -1;
    }
    let editDrag = null;

    function finishLayer(layer) {
      if (!layer) setStatus('영역이 너무 작습니다 — 조금 더 크게 그려주세요.');
      aiWandLayer = null;
      commitLayers();
    }

    frame.addEventListener('pointerdown', e => {
      if (e.button === 2) return; // 우클릭은 contextmenu에서 처리한다
      // 영역 이름표 클릭 — 카드가 대기 중이면 그 영역에 카드를 연결, 아니면 선택만
      const tag = e.target.closest('.ai-region-tag');
      if (tag) {
        e.preventDefault();
        const layer = layerById(Number(tag.dataset.layer));
        if (!layer) return;
        if (aiArmedRegionKey && !aiRegionDraw && !layerLocked(layer)) {
          linkLayer(layer, aiArmedRegionKey);
          const slot = aiSlotOf(aiArmedRegionKey);
          setStatus(`${layer.name}에 "${slot ? slot.label : ''}" 카드를 연결했습니다.`);
        }
        selectLayer(layer, e.shiftKey);
        commitLayers();
        return;
      }
      if (aiEditLayer) {
        const h = hitEditPoint(screenPt(e));
        if (h) {
          e.preventDefault();
          editDrag = h;
          try { frame.setPointerCapture(e.pointerId); } catch (err) {}
        }
        return;
      }
      if (aiPickOp) {
        const l = hitLayer(at(e));
        if (l && l !== aiPickOp.layer) {
          if (aiPickOp.op === 'subtract') subtractLayers(aiPickOp.layer, [l]);
          else mergeLayers([aiPickOp.layer, l]);
        }
        aiPickOp = null;
        commitLayers();
        return;
      }
      // 확대해 놓은 상태에서 스페이스를 누르고 있거나, 그리기 대기가 아니거나, 휠버튼이면 → 화면 이동(팬).
      // 스페이스가 필요한 이유: 재질 영역을 그리는 중에는 좌클릭이 그리기라 이동할 방법이 없었다.
      if (aiZoom > 1 && (aiSpace || !aiArmedRegionKey || e.button === 1)) {
        e.preventDefault();
        try { frame.setPointerCapture(e.pointerId); } catch (err) {}
        aiPanDrag = { x: e.clientX - aiPanX, y: e.clientY - aiPanY };
        return;
      }
      if (!aiArmedRegionKey) {
        // 카드 대기가 아니면 클릭은 영역 선택만 한다
        selectLayer(hitLayer(at(e)), e.shiftKey);
        paintAiRegions();
        redrawAiConnectors();
        return;
      }
      e.preventDefault();
      const size = aiMaskSize();
      if (!size) return;
      const p = at(e);

      if (aiRegionTool === 'wand') {
        // 클릭 한 번으로 끝난다 — 같은 카드로 이어서 클릭하면 같은 레이어에 계속 합쳐진다.
        const px = aiBaseImageData(size);
        if (!px) return;
        const sx = Math.min(size.w - 1, Math.round(p.x * size.w));
        const sy = Math.min(size.h - 1, Math.round(p.y * size.h));
        let layer = (aiWandLayer && aiLayers.includes(aiWandLayer) && aiWandLayer.refs.includes(aiArmedRegionKey)) ? aiWandLayer : null;
        const canvas = layer ? layer.mask : newMaskCanvas(size);
        paintHitsOnto(canvas, magicWandFill(px, sx, sy, aiWandTolerance));
        if (layer) refreshLayerMask(layer);
        else layer = addLayer({ mask: canvas, refs: [aiArmedRegionKey] });
        aiWandLayer = layer;
        commitLayers();
        return;
      }

      if (aiRegionTool === 'lasso' && aiLassoMode === 'poly') {
        // 다각형 올가미 — 드래그가 아니라 클릭의 연속. 처음 점 근처를 다시 클릭하면 닫힌다
        // (더블클릭도 아래 dblclick에서 닫는다). Shift를 누르고 찍으면 직교.
        if (!aiRegionDraw || aiRegionDraw.tool !== 'poly') {
          aiRegionDraw = { tool: 'poly', size, points: [p] };
        } else {
          const q = ortho(aiRegionDraw.points[aiRegionDraw.points.length - 1], p);
          if (nearFirst(aiRegionDraw, q)) { commitPolyDraw(); return; }
          aiRegionDraw.points.push(q);
        }
        paintAiRegions();
        return;
      }

      frame.setPointerCapture(e.pointerId);
      const start = (aiRegionTool === 'lasso' && aiLassoMode === 'magnet') ? snapToEdge(p, size) : p;
      aiRegionDraw = { tool: aiRegionTool, size, points: [start] };
    });

    frame.addEventListener('pointermove', e => {
      aiShift = e.shiftKey;
      if (editDrag) {
        const q = editDrag.pt, n = at(e);
        if (editDrag.part === 'pt') {
          const dx = n.x - q.x, dy = n.y - q.y;
          q.x = n.x; q.y = n.y;
          if (q.h1) { q.h1 = { x: q.h1.x + dx, y: q.h1.y + dy }; q.h2 = { x: q.h2.x + dx, y: q.h2.y + dy }; }
        } else {
          // 손잡이는 항상 대칭 — 한쪽을 끌면 반대쪽이 반대 방향으로 똑같이 따라간다(곡선이 매끈하게 이어진다).
          q[editDrag.part] = n;
          q[editDrag.part === 'h1' ? 'h2' : 'h1'] = { x: 2 * q.x - n.x, y: 2 * q.y - n.y };
        }
        paintAiRegions();
        return;
      }
      if (aiPanDrag) {
        aiPanX = e.clientX - aiPanDrag.x;
        aiPanY = e.clientY - aiPanDrag.y;
        applyAiZoom();
        return;
      }
      if (!aiRegionDraw) return;
      const p = at(e);
      if (aiRegionDraw.tool === 'poly') {
        aiRegionDraw.preview = ortho(aiRegionDraw.points[aiRegionDraw.points.length - 1], p);
      } else if (aiRegionDraw.tool === 'lasso') {
        aiRegionDraw.points.push(aiLassoMode === 'magnet' ? snapToEdge(p, aiRegionDraw.size) : p);
      } else aiRegionDraw.points[1] = p;
      paintAiRegions();
    });

    // 다각형 올가미는 더블클릭으로도 닫는다(포토샵과 동일).
    frame.addEventListener('dblclick', () => {
      if (aiRegionDraw && aiRegionDraw.tool === 'poly' && aiRegionDraw.points.length >= 3) commitPolyDraw();
    });

    // 휠로 확대/축소 — 좌표 계산이 rect 기반이라 확대해도 그리기는 그대로 맞는다.
    frame.addEventListener('wheel', e => {
      e.preventDefault();
      aiZoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    }, { passive: false });

    frame.addEventListener('pointerup', e => {
      if (editDrag) {
        editDrag = null;
        try { frame.releasePointerCapture(e.pointerId); } catch (err) {}
        if (aiEditLayer) refreshLayerMask(aiEditLayer);
        commitLayers();
        return;
      }
      if (aiPanDrag) {
        aiPanDrag = null;
        try { frame.releasePointerCapture(e.pointerId); } catch (err) {}
        return;
      }
      if (!aiRegionDraw) return;
      if (aiRegionDraw.tool === 'poly') return; // 다각형은 클릭 누적 중 — 닫기 전까지 살려둔다
      try { frame.releasePointerCapture(e.pointerId); } catch (err) {}
      const draw = aiRegionDraw;
      aiRegionDraw = null;
      if (draw.tool === 'lasso') {
        // 손이 떨려 점 몇 개만 찍힌 건 영역으로 안 친다. 자유/자석 올가미는 점이 수백 개라
        // 점편집 대상이 아니므로 래스터 레이어로 굳힌다.
        if (draw.points.length >= 6) finishLayer(addLayer({ mask: rasterizePts(draw.points, draw.size), refs: [aiArmedRegionKey] }));
        else paintAiRegions();
      } else {
        const a = draw.points[0], b = draw.points[1] || draw.points[0];
        const rw = Math.abs(b.x - a.x), rh = Math.abs(b.y - a.y);
        // 살짝 떨린 클릭은 영역으로 치지 않는다 — 실수로 점 하나 찍고 끝나는 걸 막는다.
        if (rw > 0.03 && rh > 0.03) {
          const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y), x1 = x0 + rw, y1 = y0 + rh;
          // 사각형도 점 4개짜리 도형으로 만든다 — 점편집이 된다(편집 때만 점이 보인다).
          const pts = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }].map(q => ({ ...q, h1: null, h2: null }));
          finishLayer(addLayer({ pts, refs: [aiArmedRegionKey] }));
        } else paintAiRegions();
      }
      // 무장은 유지한다 — 같은 카드로 영역을 여러 개 이어 그리는 게 기본 흐름이다(레이어 구조).
      // 끄고 싶으면 카드의 연필 아이콘을 다시 누르거나 ESC.
      syncArmUi();
    });

    frame.addEventListener('contextmenu', e => {
      e.preventDefault();
      const p = at(e), sp = screenPt(e);
      if (aiEditLayer) {
        const l = aiEditLayer, h = hitEditPoint(sp);
        if (h && h.part === 'pt') {
          const q = h.pt;
          showAiMenu(e.clientX, e.clientY, [
            [q.h1 ? '직선으로' : '곡선으로', () => {
              if (q.h1) { q.h1 = null; q.h2 = null; }
              else { q.h1 = { x: q.x - 0.06, y: q.y }; q.h2 = { x: q.x + 0.06, y: q.y }; }
              refreshLayerMask(l);
              commitLayers();
            }],
            ['점삭제' + (l.pts.length > 3 ? '' : ' (점 3개는 남겨야 함)'), l.pts.length > 3 ? () => {
              l.pts.splice(l.pts.indexOf(q), 1);
              refreshLayerMask(l);
              commitLayers();
            } : null]
          ]);
          return;
        }
        const i = hitEditSeg(sp);
        if (i >= 0) {
          const add = curve => () => {
            const np = { x: p.x, y: p.y, h1: null, h2: null };
            if (curve) {
              const a = l.pts[i], b = l.pts[(i + 1) % l.pts.length];
              const dx = (b.x - a.x) / 4, dy = (b.y - a.y) / 4;
              np.h1 = { x: p.x - dx, y: p.y - dy };
              np.h2 = { x: p.x + dx, y: p.y + dy };
            }
            l.pts.splice(i + 1, 0, np);
            refreshLayerMask(l);
            commitLayers();
          };
          showAiMenu(e.clientX, e.clientY, [['점추가(직선)', add(false)], ['점추가(곡선)', add(true)]]);
          return;
        }
        showAiMenu(e.clientX, e.clientY, [['편집 끝내기', () => { setEditLayer(null); paintAiRegions(); }]]);
        return;
      }
      const layer = hitLayer(p);
      if (!layer) return;
      if (!aiSelectedLayers.has(layer.id)) selectLayer(layer, false);
      paintAiRegions();
      const items = [];
      if (layer.pts && !layerLocked(layer)) items.push(['점편집', () => { setEditLayer(layer); paintAiRegions(); }]);
      items.push(
        ['다른 영역과 합치기…', () => { aiPickOp = { op: 'merge', layer }; setStatus(`합칠 다른 영역을 클릭하세요 — ${layer.name}에 더해집니다 (ESC로 취소)`); }],
        [`${layer.name}에서 다른 영역 빼기…`, () => { aiPickOp = { op: 'subtract', layer }; setStatus(`빼낼 영역을 클릭하세요 — ${layer.name}에서 겹친 부분이 도려내집니다 (ESC로 취소)`); }],
        ['겹치는 부분만 남기기 (나중에)', null],
        '-');
      layer.refs.forEach(k => {
        const s = aiSlotOf(k);
        if (s) items.push([`참조삭제: ${s.label}`, () => { unlinkLayer(layer, k); commitLayers(); }]);
      });
      if (!layer.refs.length) items.push(['레이어 삭제', () => { removeLayers([layer]); commitLayers(); }]);
      showAiMenu(e.clientX, e.clientY, items);
    });

    // 키보드 — AI 렌더 오버레이가 열려 있을 때만. ESC는 "지금 하던 것 하나"만 취소한다
    // (메뉴 → 점편집 → 합치기 대기 → 그리던 다각형 → 카드 대기 순).
    document.addEventListener('keydown', e => {
      const overlay = document.getElementById('aiRenderOverlay');
      if (!overlay || getComputedStyle(overlay).display === 'none') return;
      aiShift = e.shiftKey;
      const active = document.activeElement;
      const typing = !!(active && /^(INPUT|TEXTAREA)$/.test(active.tagName));
      if (e.code === 'Space' && !typing) {
        e.preventDefault(); // 스페이스로 페이지가 스크롤되지 않게
        if (!aiSpace) { aiSpace = true; syncSpaceCursor(); }
        return;
      }
      if (e.key === 'Escape') {
        if (aiMenuEl) closeAiMenu();
        else if (aiEditLayer) setEditLayer(null);
        else if (aiPickOp) { const was = aiPickOp.op === 'subtract' ? '빼기' : '합치기'; aiPickOp = null; setStatus(was + '를 취소했습니다.'); }
        else if (aiRegionDraw) { aiRegionDraw = null; setStatus('그리기를 취소했습니다.'); }
        else if (aiArmedRegionKey && !typing) armAiRegion(null);
        else return;
        paintAiRegions();
        return;
      }
      if (e.key === 'Backspace' && !typing && aiRegionDraw && aiRegionDraw.tool === 'poly') {
        e.preventDefault();
        aiRegionDraw.points.pop();
        if (!aiRegionDraw.points.length) aiRegionDraw = null;
        paintAiRegions();
      }
    });
    document.addEventListener('keyup', e => {
      aiShift = e.shiftKey;
      if (e.code === 'Space' && aiSpace) { aiSpace = false; syncSpaceCursor(); }
    });
    // 스페이스를 누른 채 창을 벗어나면 눌린 상태로 남아 그리기가 안 되므로 풀어준다.
    window.addEventListener('blur', () => { if (aiSpace) { aiSpace = false; syncSpaceCursor(); } });
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs).forEach(k => el.setAttribute(k, attrs[k]));
    return el;
  }

  // 이미지 위의 영역(레이어)과, 카드의 "어디에 적용되는지" 표시를 실제 상태에 맞춘다.
  function paintAiRegions() {
    const holder = document.getElementById('aiRegionLayer');
    if (!holder) return;
    holder.innerHTML = '';
    const svg = svgEl('svg', { class: 'ai-region-svg', viewBox: '0 0 100 100', preserveAspectRatio: 'none' });
    aiLayers.forEach(l => {
      if (layerHidden(l)) return;
      const tone = layerTone(l), sel = aiSelectedLayers.has(l.id), ready = layerReady(l);
      const stroke = (sel ? 2.2 : 1.4) / Math.min(aiZoom, 2);
      if (l.pts) {
        // 카드를 안 붙였거나 카드에 이미지가 없는 영역은 생성에 안 쓰이므로 흐리게 — "그렸는데 왜 안 바뀌지?" 방지.
        svg.appendChild(svgEl('path', {
          d: ptsToSvgPath(l.pts, true), fill: tone, 'fill-opacity': ready ? (sel ? 0.5 : 0.36) : 0.14,
          stroke: tone, 'stroke-width': stroke, 'vector-effect': 'non-scaling-stroke'
        }));
        if (!l.color && l.refs.length > 1) {
          // 카드가 둘 이상 붙은 영역 — 테두리가 각 카드 색으로 번갈아 점선
          l.refs.forEach((k, i) => {
            const s = aiSlotOf(k);
            if (!s) return;
            svg.appendChild(svgEl('path', {
              d: ptsToSvgPath(l.pts, true), fill: 'none', stroke: s.tone, 'stroke-width': stroke,
              'stroke-dasharray': '7 7', 'stroke-dashoffset': i * 7, 'vector-effect': 'non-scaling-stroke'
            }));
          });
        }
      } else if (l.mask) {
        const c = tintedRegionCanvas(l.mask, tone);
        if (!ready) c.classList.add('pending');
        if (sel) c.classList.add('selected');
        holder.appendChild(c);
      }
    });
    holder.appendChild(svg);

    // 편집 중인 레이어의 점·손잡이 — 편집이 끝나면 안 보인다.
    if (aiEditLayer && !aiEditLayer.hidden) {
      const hs = svgEl('svg', { class: 'ai-region-svg', viewBox: '0 0 100 100', preserveAspectRatio: 'none' });
      aiEditLayer.pts.forEach(q => {
        if (!q.h1) return;
        hs.appendChild(svgEl('line', {
          x1: q.h1.x * 100, y1: q.h1.y * 100, x2: q.h2.x * 100, y2: q.h2.y * 100,
          stroke: '#5ab0ff', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke'
        }));
      });
      holder.appendChild(hs);
      aiEditLayer.pts.forEach(q => {
        [q.h1, q.h2].forEach(h => { if (h) holder.appendChild(editDot(h, 'handle')); });
        holder.appendChild(editDot(q, q.h1 ? 'curve' : ''));
      });
    }

    // 이름표 — 클릭하면 선택, 카드 대기 중에 클릭하면 그 영역에 카드가 붙는다.
    aiLayers.forEach(l => {
      if (layerHidden(l) || !l.bbox) return;
      const note = !l.refs.length ? ' · 카드 없음' : (layerReady(l) ? '' : ' · 이미지 없음');
      const tag = regionTag(l.bbox, layerTone(l), l.name + (layerLocked(l) ? ' 🔒' : '') + (l.group ? ' ⛓' : '') + note);
      tag.dataset.layer = l.id;
      if (aiSelectedLayers.has(l.id)) tag.classList.add('sel');
      holder.appendChild(tag);
    });

    // 그리는 중인 미리보기
    const armed = aiSlotOf(aiArmedRegionKey);
    if (aiRegionDraw && armed && aiRegionDraw.points.length) appendPreview(holder, aiRegionDraw, armed.tone);

    aiRefSlots.forEach(slot => {
      const card = document.getElementById('aiRefRow' + refSuffix(slot.key));
      const btn = document.getElementById('aiRefDraw' + refSuffix(slot.key));
      if (card) card.classList.toggle('has-region', !!slot.mask);
      // 영역이 지정된 칸은 아이콘이 점선 → 꽉 찬 네모로 바뀌어 한눈에 구분된다.
      if (btn) {
        btn.classList.toggle('set', !!slot.mask);
        if (aiArmedRegionKey !== slot.key) {
          btn.title = slot.mask ? '영역 더 그리기 (지금 지정됨)' : '영역 그리기';
        }
      }
    });
    renderAiLayerPanel();
  }

  function editDot(p, kind) {
    const el = document.createElement('span');
    el.className = 'ai-edit-pt' + (kind ? ' ' + kind : '');
    el.style.left = (p.x * 100) + '%';
    el.style.top = (p.y * 100) + '%';
    return el;
  }

  // 흑백 마스크를 참조 색으로 물들여 이미지 위에 겹쳐 보여준다.
  function tintedRegionCanvas(mask, tone) {
    const c = document.createElement('canvas');
    c.width = mask.width;
    c.height = mask.height;
    c.className = 'ai-region-mask';
    const ctx = c.getContext('2d');
    ctx.drawImage(mask, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = tone;
    ctx.fillRect(0, 0, c.width, c.height);
    return c;
  }

  function regionTag(bbox, tone, label) {
    const el = document.createElement('span');
    el.className = 'ai-region-tag';
    el.style.setProperty('--tone', tone);
    el.style.left = (bbox.x * 100) + '%';
    el.style.top = (bbox.y * 100) + '%';
    el.textContent = label;
    return el;
  }

  // 그리는 중 미리보기 — 사각형은 점선 상자, 올가미는 지나온 자취. 다각형은 마우스가 가 있는
  // 곳까지 이어 보여주고, 첫 점 위에 올리면 "여기서 닫힌다"는 뜻으로 면을 미리 채운다.
  function appendPreview(holder, draw, tone) {
    const svg = svgEl('svg', { class: 'ai-region-preview', viewBox: '0 0 100 100', preserveAspectRatio: 'none' });
    let shape, closing = false;
    if (draw.tool === 'poly') {
      const fr = document.getElementById('aiCanvasFrame').getBoundingClientRect();
      const pv = draw.preview, first = draw.points[0];
      closing = !!(pv && draw.points.length >= 3 && Math.hypot((pv.x - first.x) * fr.width, (pv.y - first.y) * fr.height) < 12);
      const pts = pv && !closing ? [...draw.points, pv] : draw.points;
      shape = svgEl('path', { d: ptsToSvgPath(pts, closing), fill: closing ? tone : 'none', 'fill-opacity': 0.35 });
    } else if (draw.tool === 'lasso') {
      shape = svgEl('path', { d: ptsToSvgPath(draw.points, false), fill: 'none' });
    } else {
      const a = draw.points[0], b = draw.points[1] || draw.points[0];
      shape = svgEl('rect', {
        x: Math.min(a.x, b.x) * 100, y: Math.min(a.y, b.y) * 100,
        width: Math.abs(b.x - a.x) * 100, height: Math.abs(b.y - a.y) * 100, fill: 'none'
      });
    }
    shape.setAttribute('stroke', tone);
    shape.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.appendChild(shape);
    holder.appendChild(svg);
    if (draw.tool === 'poly') {
      draw.points.forEach((p, i) => holder.appendChild(editDot(p, i === 0 && closing ? 'first' : 'draw')));
    }
  }

  // 참조 슬롯이 채워질 때마다 연결선(SVG)과 "참조 N장 연결됨" 배지를 실제 상태에 맞춰 갱신한다.
  function refreshAiConnectors() {
    let filled = 1; // 가운데 기본 이미지는 항상 연결된 것으로 센다
    aiRefSlots.forEach(slot => {
      const has = aiRefHasFile(slot);
      if (has) filled++;
      const suffix = refSuffix(slot.key);
      const card = document.getElementById('aiRefRow' + suffix);
      if (card) card.classList.toggle('empty', !has);
      // 서버가 이 사진을 부르는 번호(image N) — generateAiRender가 references[]를 만드는 순서와 같은 루프라
      // 여기서 센 값이 곧 그 번호다. 매번 처음부터 다시 세니 중간 카드를 비워도 번호가 저절로 맞는다.
      const num = document.getElementById('aiRefNum' + suffix);
      if (num) num.textContent = has ? String(filled) : '';
    });
    const statusEl = document.getElementById('aiCanvasStatus');
    if (statusEl) statusEl.lastChild.textContent = `참조 ${filled}장 연결됨`;
    paintAiRegions();
    redrawAiConnectors();
  }

  // 상자(bx,by,bw,bh)의 변 위에서 점(px,py)을 향한 지점을 찾는다 — 연결선이 카드 쪽을
  // 마주보는 변에 붙게 해서, 카드를 어디로 옮겨도 선이 자연스럽게 따라온다.
  function edgePointToward(px, py, bx, by, bw, bh, inset) {
    inset = inset || 0;
    const cx = bx + bw / 2, cy = by + bh / 2;
    const dx = px - cx, dy = py - cy;
    if (!dx && !dy) return { x: cx, y: cy };
    const hw = Math.max(1, bw / 2 - inset), hh = Math.max(1, bh / 2 - inset);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
    // 가로/세로 중 상자 밖으로 먼저 나가는 축이 곧 선이 붙을 변이다.
    if (Math.abs(dx) / hw >= Math.abs(dy) / hh) {
      const x = dx > 0 ? bx + bw - inset : bx + inset;
      return { x, y: clamp(cy + dy * (hw / Math.abs(dx)), by + inset, by + bh - inset) };
    }
    const y = dy > 0 ? by + bh - inset : by + inset;
    return { x: clamp(cx + dx * (hh / Math.abs(dy)), bx + inset, bx + bw - inset), y };
  }

  // 카드와 영역의 실제 화면 위치를 매번 재서 연결선을 통째로 다시 그린다. 카드를 옮기거나
  // 영역을 새로 그려도 좌표가 자동으로 따라오도록 하드코딩된 좌표를 두지 않는다.
  // 카드 하나에 영역이 여럿이면 선도 여럿 — 각 선은 그 영역의 테두리 중 카드에 가장 가까운
  // 자리에 "핀"(연한 고리 + 진한 점 + 안쪽 꼬리)으로 붙는다. 영역이 없으면 이미지 가장자리까지만.
  function redrawAiConnectors() {
    const svg = document.getElementById('aiConnectorSvg');
    const frame = document.getElementById('aiCanvasFrame');
    if (!svg || !frame) return;
    const svgRect = svg.getBoundingClientRect();
    if (!svgRect.width) return; // 오버레이가 아직 안 보이면 좌표가 전부 0이라 그릴 게 없다
    const fr = frame.getBoundingClientRect();
    const vp = (document.getElementById('aiCanvasViewport') || frame).getBoundingClientRect();
    const clampVp = p => ({ x: Math.max(vp.left, Math.min(vp.right, p.x)), y: Math.max(vp.top, Math.min(vp.bottom, p.y)) });
    const toScreen = p => clampVp({ x: fr.left + p.x * fr.width, y: fr.top + p.y * fr.height });
    const curve = (x, y, tx, ty) => Math.abs(tx - x) >= Math.abs(ty - y)
      ? `M ${x} ${y} C ${(x + tx) / 2} ${y}, ${(x + tx) / 2} ${ty}, ${tx} ${ty}`
      : `M ${x} ${y} C ${x} ${(y + ty) / 2}, ${tx} ${(y + ty) / 2}, ${tx} ${ty}`;

    let parts = '';
    aiRefSlots.forEach(slot => {
      const card = document.getElementById('aiRefRow' + refSuffix(slot.key));
      if (!card) return;
      const cr = card.getBoundingClientRect();
      const active = aiRefHasFile(slot);
      const cardCx = cr.left + cr.width / 2, cardCy = cr.top + cr.height / 2;
      const tone = active ? ` stroke="${slot.tone}"` : '';
      const linked = aiLayers.filter(l => l.refs.includes(slot.key) && !layerHidden(l) && l.bbox);

      if (!linked.length) {
        // 영역을 안 그린 카드 — 보이는 프레임 가장자리까지 가늘고 흐린 선.
        // 확대된 이미지(fr)가 아니라 뷰포트(vp) 기준이어야 한다 — fr은 확대하면 화면 밖까지
        // 커져서 끝점이 이미지에서 뚝 떨어진 빈 공간에 떠 버린다.
        const target = edgePointToward(cardCx, cardCy, vp.left, vp.top, vp.width, vp.height, 6);
        const origin = edgePointToward(target.x, target.y, cr.left, cr.top, cr.width, cr.height, 0);
        const x = origin.x - svgRect.left, y = origin.y - svgRect.top;
        const tx = target.x - svgRect.left, ty = target.y - svgRect.top;
        parts += `<path class="flow${active ? ' active' : ''}"${tone} d="${curve(x, y, tx, ty)}"/>`;
        parts += `<circle class="ai-conn-origin${active ? ' active' : ''}"${active ? ` fill="${slot.tone}" stroke="${slot.tone}"` : ''} cx="${x}" cy="${y}" r="4.5"/>`;
        parts += `<circle class="ai-conn-merge"${active ? ` fill="${slot.tone}"` : ''} cx="${tx}" cy="${ty}" r="4"/>`;
        return;
      }

      linked.forEach(layer => {
        // 테두리 표본 중 카드에 제일 가까운 점 = 선이 붙는 자리
        let best = null, bd = Infinity;
        layerBoundary(layer).forEach(p => {
          const s = toScreen(p);
          const d = Math.hypot(s.x - cardCx, s.y - cardCy);
          if (d < bd) { bd = d; best = s; }
        });
        if (!best) return;
        const origin = edgePointToward(best.x, best.y, cr.left, cr.top, cr.width, cr.height, 0);
        const x = origin.x - svgRect.left, y = origin.y - svgRect.top;
        const tx = best.x - svgRect.left, ty = best.y - svgRect.top;
        // 꼬리는 영역 안쪽(가운데)을 향한다 — 어느 면에 붙었는지 방향으로도 보인다
        const c = toScreen(layerCenter(layer));
        const ang = Math.atan2(c.y - best.y, c.x - best.x);
        const qx = tx + Math.cos(ang) * 14, qy = ty + Math.sin(ang) * 14;
        const pinTone = active ? slot.tone : 'var(--line, #3a4258)';
        parts += `<path class="flow${active ? ' active' : ''} to-region"${tone} d="${curve(x, y, tx, ty)}"/>`;
        parts += `<circle class="ai-conn-origin${active ? ' active' : ''}"${active ? ` fill="${slot.tone}" stroke="${slot.tone}"` : ''} cx="${x}" cy="${y}" r="4.5"/>`;
        parts += `<g class="ai-conn-pin"><line x1="${tx}" y1="${ty}" x2="${qx}" y2="${qy}" stroke="${pinTone}" stroke-width="2.5"/>`
          + `<circle cx="${tx}" cy="${ty}" r="9" fill="${pinTone}" fill-opacity="0.25"/>`
          + `<circle cx="${tx}" cy="${ty}" r="5.5" fill="${pinTone}" stroke="#0c0e14" stroke-width="2"/>`
          + `<circle cx="${tx}" cy="${ty}" r="1.8" fill="#0c0e14"/></g>`;
      });
    });
    svg.innerHTML = parts;
  }

  // 이미지 칸 오른쪽 아래 모서리를 끌어 크기를 바꾼다(기본 662px). 가운데 정렬이라 한쪽을 끌면
  // 양쪽으로 늘어난다. 크기는 localStorage에 남겨 다음에도 그대로.
  // 그리기 좌표(at/toScreen), 영역 이름표, 연결선이 전부 aiCanvasFrame을 0~1 기준으로 쓴다.
  // 그런데 상자는 항상 4:3 고정인데 사진은 제 비율대로(object-fit: contain) 들어가므로, 4:3이
  // 아닌 사진이면 위아래(또는 좌우)에 검은 여백이 생긴다. 그 여백까지 "그릴 수 있는 면"으로
  // 세면 그린 영역이 여백 폭만큼 안쪽으로 찌그러진 채 마스크가 된다 — 화면엔 건물을 다 감쌌는데
  // 실제 마스크는 가운데만 잡히는 증상(2026-08-28). 틀을 사진이 실제로 보이는 크기에 맞춰두면
  // 여백이 없어져서 좌표 계산은 한 줄도 안 고쳐도 맞는다.
  function fitCanvasFrame() {
    const vp = document.getElementById('aiCanvasViewport');
    const img = document.getElementById('aiCanvasImg');
    const frame = document.getElementById('aiCanvasFrame');
    if (!vp || !img || !frame || !img.naturalWidth || !img.naturalHeight) return;
    const r = vp.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const scale = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
    frame.style.width = (img.naturalWidth * scale) + 'px';
    frame.style.height = (img.naturalHeight * scale) + 'px';
    redrawAiConnectors();
  }

  function wireAiCanvasResize() {
    const vp = document.getElementById('aiCanvasViewport');
    const grip = document.getElementById('aiCanvasResize');
    if (!vp || !grip) return;
    const img = document.getElementById('aiCanvasImg');
    if (img) img.addEventListener('load', fitCanvasFrame);
    window.addEventListener('resize', fitCanvasFrame);
    fitCanvasFrame();
    const saved = Number(localStorage.getItem('mc.aiCanvasWidth'));
    if (saved >= 400) vp.style.maxWidth = saved + 'px';
    grip.addEventListener('pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX, startW = vp.getBoundingClientRect().width;
      const zone = document.getElementById('aiLinkZone');
      const move = ev => {
        const limit = zone ? zone.clientWidth - 40 : 1600;
        const w = Math.max(400, Math.min(limit, startW + (ev.clientX - startX) * 2));
        vp.style.maxWidth = w + 'px';
        fitCanvasFrame();
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        try { localStorage.setItem('mc.aiCanvasWidth', String(Math.round(vp.getBoundingClientRect().width))); } catch (err) {}
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  function wireAiRefDrag() {
    wireAiRegionDrawing();
    const baseFile = document.getElementById('aiBaseFile');
    if (baseFile) baseFile.addEventListener('change', e => { loadAiBaseFile(e.target.files[0]); e.target.value = ''; });
    wireAiLayerPanel();
    wireAiCanvasResize();
    // 창 크기가 바뀌면 카드가 연결 영역 밖으로 밀려날 수 있어 다시 안으로 넣고 선을 고쳐 그린다.
    window.addEventListener('resize', () => {
      const zone = document.getElementById('aiLinkZone');
      if (zone && zone.clientWidth) {
        aiRefSlots.forEach(slot => {
          const card = document.getElementById('aiRefRow' + refSuffix(slot.key));
          if (!card || slot.x == null) return;
          slot.x = Math.max(0, Math.min(slot.x, zone.clientWidth - card.offsetWidth));
          card.style.left = slot.x + 'px';
        });
      }
      redrawAiConnectors();
    });
    redrawAiConnectors();
  }


  function wireAiRefInputs() {
    aiRefSlots = defaultAiRefSlots();
    renderAiRefSlots();
    markLockedProviders();
  }

  // 유료 생성이 잠겨 있으면 고르기 전에 화면에서 먼저 알려준다 — 눌러보고 나서
  // 거절당하는 것보다 낫다. 실제 차단은 서버가 한다.
  // 상단 🔒 버튼으로 켜고 끌 수 있어서(2026-09-11) 양쪽 다 맞춘다 — 원래 설명은 처음 볼 때 저장해 둔다.
  function markLockedProviders() {
    const locked = !(MC.auth && MC.auth.paidAiEnabled);
    document.querySelectorAll('.ai-select-opt[data-provider]').forEach(btn => {
      if (btn.dataset.provider === 'local') return;
      btn.classList.toggle('locked', locked);
      const name = btn.querySelector('.opt-name');
      if (name) name.textContent = name.textContent.replace(' · 잠김', '') + (locked ? ' · 잠김' : '');
      const desc = btn.querySelector('.opt-desc');
      if (!desc) return;
      if (desc.dataset.orig === undefined) desc.dataset.orig = desc.textContent;
      desc.textContent = locked ? '지금은 잠겨 있습니다. 실수로 요금이 나가는 걸 막으려고 꺼둔 상태예요.' : desc.dataset.orig;
    });
  }

  async function openAiRenderOverlay() {
    const s = MC.state;
    if (!s.screenshotDataUrl) { setStatus('먼저 화면을 캡처하세요.'); return; }
    // 갤러리의 "AI로 재수정"과 동일하게 5번 탭으로 전환 — 3단계 버튼으로 바로 열면 상단 탭이
    // "3 검토·내보내기"에 머물러 있어 지금 보는 화면이 뭔지 헷갈리던 문제.
    MC.app.goToStep(5);
    // 3단계에서 이미 렌더된 이미지가 있으면 그걸 기본으로 삼는다 — 그 렌더 위에서 건물만
    // 고쳐 나가는 게 자연스럽고, 없을 때만 지도 캡처 원본으로 돌아간다.
    const base = s.renderDataUrl || s.screenshotDataUrl;
    aiBaseKind = s.renderDataUrl ? 'render' : 'mass';
    await setAiBaseImage(base, s.renderDataUrl ? '3단계에서 렌더된 이미지를 기본으로 씁니다.' : '지도에서 캡처한 화면을 기본으로 씁니다.');
    aiInheritedPrompt = document.getElementById('promptText').value;
    document.getElementById('aiOverlayPrompt').value = aiInheritedPrompt;
    // 카드 자리잡기와 연결선은 둘 다 실제 크기를 재야 한다(getBoundingClientRect) — 그래서
    // 오버레이를 먼저 보이게 한다. display:none 상태에서 재면 좌표가 전부 0으로 잡힌다.
    document.getElementById('aiRenderOverlay').style.display = 'flex';
    aiZoomReset(); // 지난 세션의 확대/이동 상태가 남아 있으면 새 이미지가 잘려 보인다
    renderAiRefSlots();
  }

  // "파일에서 불러오기" — 라이노·스케치업 등에서 뽑은 모델 화면을 가운데 이미지로 갈아 끼운다.
  // 지도 캡처는 주변 건물이 빽빽해서, 바꾸려는 영역이 화면의 "주인공"이 아니면 모델이 손을 안 대는
  // 실측 문제가 있었다(2026-08-26). 주변 없는 모델 화면으로 연습하면 재질이 훨씬 확실히 먹는다.
  async function loadAiBaseFile(file) {
    if (!file) return;
    if (!AI_REF_ALLOWED_TYPES.includes(file.type)) {
      setStatus(`지원하지 않는 이미지 형식입니다(PNG/JPEG/WEBP만 가능): ${file.name}`);
      return;
    }
    // 이미 그린 영역은 지금 이미지 기준이라, 비율이 다른 그림으로 갈면 엉뚱한 데 붙는다.
    if (aiLayers.length && !window.confirm('이미 그린 영역이 모두 지워집니다. 계속할까요?')) return;
    // 벽면 좌표는 3D 캡처의 카메라 기준이다 — 밖에서 가져온 사진에는 안 맞으므로 버린다.
    // (버리면 벽돌은 예전처럼 화면 수평으로 깔린다 — 틀리게 깔리는 것보다 낫다.)
    MC.state.massWalls = null;
    // 참조 이미지(재질·형태 카드)와 달리 이 이미지는 곧 생성 해상도 자체가 된다 — 참조용 1280px
    // 캡을 그대로 쓰면 라이노에서 2048px로 뽑아 온 의미가 사라진다. 8GB VRAM에서 안전한 상한
    // 2048px까지는 원본 그대로 쓴다.
    const dataUrl = await fileToDataUrl(file, AI_BASE_FILE_MAX_DIMENSION);
    aiLayers = [];
    aiFolders = [];
    aiSelectedLayers.clear();
    setEditLayer(null);
    aiPickOp = null;
    aiWandLayer = null;
    armAiRegion(null);
    aiBasePixels = null; // 매직완드가 새 그림을 다시 읽게 한다
    aiBaseKind = 'model';
    // 생성 버튼이 MC.state.screenshotDataUrl을 보고 막으므로 같이 갈아 끼운다. 갤러리 재수정
    // 세션은 끊어야 남의 캡처에 결과가 붙지 않는다.
    MC.state.screenshotDataUrl = dataUrl;
    MC.state.renderDataUrl = null;
    MC.state.editingCaptureId = null;
    aiZoomReset();
    await setAiBaseImage(dataUrl, `내 파일: ${file.name} — 모델링 화면으로 씁니다.`);
    commitLayers();
    // 원근 기준선(edit-page.js)도 앞 사진 기준이라 같이 지우게 알린다.
    document.dispatchEvent(new Event('mc-base-file-loaded'));
    setStatus(`${file.name}을 기본 이미지로 불러왔습니다. 영역을 다시 그려주세요.`);
  }

  // 영역을 지정한 생성은 마스크가 base 이미지의 실제 픽셀 크기를 그대로 물려받아 그 크기로
  // 돌아간다(server/lib/comfyui.js). 캡처를 화질 위해 resolutionScale 1.6배로 키운 게(2026-08-27)
  // 그대로 생성 해상도가 되면서, Klein 4B가 감당하는 범위를 넘어 가로줄 밴딩이 생겼다(2026-08-28
  // 실측 — 캡처 원본엔 줄무늬가 없는데 생성 결과에만 나타남, 소스가 아니라 생성 단계 문제로 확인).
  // 선명한 캡처를 그대로 쓰되, 실제로 보내기 직전에만 안전한 크기로 줄인다 — 슈퍼샘플 후 축소라
  // 화질은 유지되면서 생성 해상도만 낮아진다.
  const AI_BASE_IMAGE_MAX_LONG_EDGE = 1920;
  function capImageDataUrl(dataUrl, maxLongEdge) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxLongEdge / Math.max(img.width, img.height));
        if (scale === 1) { resolve(dataUrl); return; }
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = reject;
      img.src = dataUrl;
    });
  }

  // 기본 이미지는 가운데에 고정된 그 이미지 하나뿐이다 — 별도 참조 카드를 두지 않는다.
  async function setAiBaseImage(dataUrl, note) {
    aiBaseImage = await capImageDataUrl(dataUrl, AI_BASE_IMAGE_MAX_LONG_EDGE);
    document.getElementById('aiCanvasImg').src = aiBaseImage;
    const noteEl = document.getElementById('aiCanvasSource');
    if (noteEl) noteEl.textContent = note || '';
  }

  // 갤러리 카드의 "AI로 재수정"에서 호출 — 그 캡처의 저장된 이미지를 Structure 자리에 채우고
  // 기존 오버레이를 그대로 연다. 3단계에서 직접 캡처해서 여는 openAiRenderOverlay()와 달리,
  // 여기서 세팅한 screenshotDataUrl은 라이브 3D 캡처가 아니라 서버에 저장된 사진이다.
  async function openAiRenderOverlayForCapture(captureId) {
    try {
      const { capture } = await MC.api.get(`/api/captures/${captureId}`);
      const imageUrl = capture.render_image_path || capture.screenshot_path;
      const resp = await fetch(imageUrl, { credentials: 'same-origin' });
      if (!resp.ok) throw new Error(`이미지를 불러오지 못했습니다 (${resp.status})`);
      const blob = await resp.blob();
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });

      // 앞선 재수정 세션이 아직 안 끝났으면 여기서 먼저 끝낸다. 안 그러면 아래에서 부르는
      // openAiRenderOverlay()→goToStep(5)→closeAiRenderOverlay()가 "이전 세션 정리"로 알고
      // 방금 넣은 screenshotDataUrl을 그 자리에서 null로 지운다 — 갤러리에서 재수정을 두 번째로
      // 열면 가운데가 깨진 채(src=/null) 뜨던 실측 버그(2026-08-26). 첫 번째만 멀쩡했던 이유다.
      MC.state.editingCaptureId = null;

      MC.state.screenshotDataUrl = dataUrl;
      // 방금 불러온 이 캡처 이미지가 기본이 돼야 한다 — 이전 3단계 세션의 렌더가 남아 있으면
      // openAiRenderOverlay()가 renderDataUrl을 우선해서 엉뚱한 그림을 가운데에 올린다.
      MC.state.renderDataUrl = null;
      document.getElementById('promptText').value = capture.prompt_text;
      document.getElementById('aiForkSaveStatus').textContent = '';
      // editingCaptureId는 openAiRenderOverlay() 호출 뒤에 세팅한다 — 그 함수가 내부에서 부르는
      // goToStep(5)는 항상 closeAiRenderOverlay()를 먼저 실행하는데, 그 함수는 editingCaptureId가
      // 이미 켜져 있으면 "이전 재수정 세션 정리"로 알고 screenshotDataUrl/renderDataUrl을 그
      // 자리에서 null로 지워버린다. 미리 켜두면 방금 세팅한 이미지가 열리자마자 지워져
      // 가운데 화면이 깨진 채로 뜬다(실측 버그) — 순서를 바꿔서 그 청소 로직을 피한다.
      openAiRenderOverlay();
      MC.state.editingCaptureId = captureId;
      // 갤러리에 렌더 결과가 저장돼 있었으면 지금 가운데 있는 건 초록 매스가 아니라 사진 렌더다.
      // openAiRenderOverlay()는 renderDataUrl(=null)만 보고 판단하므로 여기서 바로잡는다.
      aiBaseKind = capture.render_image_path ? 'render' : 'mass';
      document.getElementById('aiForkSaveBtn').style.display = 'block';
    } catch (err) {
      setStatus('재수정 화면을 여는 데 실패했습니다: ' + err.message);
    }
  }

  function closeAiRenderOverlay() {
    document.getElementById('aiRenderOverlay').style.display = 'none';
    if (MC.state.editingCaptureId) {
      // 갤러리 재수정 세션 종료 — 재수정용으로 채워둔 상태가 이후 3단계 직접 캡처 흐름
      // (saveCapture 등)으로 새어 들어가지 않도록 재캡처를 강제한다.
      MC.state.screenshotDataUrl = null;
      MC.state.renderDataUrl = null;
      document.getElementById('promptText').value = '';
    }
    MC.state.editingCaptureId = null;
    document.getElementById('aiForkSaveBtn').style.display = 'none';
  }

  // 참조 카드에 이미지를 넣기만 하면 프롬프트를 안 써도 "이 재질을 이 영역에 적용해줘" 같은
  // 문장이 자동으로 만들어진다. 직접 쓴 프롬프트가 있으면 그 뒤에 덧붙는다.
  //
  // ComfyUI로 넘어가는 참조 이미지들은 LoadImage→ReferenceLatent 체인일 뿐이라 "재질"/"환경" 같은
  // 역할 구분이 이미지 자체엔 안 실린다 — 모델이 역할을 구분할 유일한 단서는 이 프롬프트 문장이다.
  // 참조가 2장 이상이면 "첨부한 재질 이미지"라는 말만으로는 여러 장 중 어느 것인지 모델이 못
  // 짚는다. 그래서 실제 제출 순서(이미지 1번=매스 원본, 2번부터 참조 순서대로, comfyui.js의
  // referenceFilenames 순서와 동일)를 문장에 그대로 박아넣는다.
  // 두 참조가 같은 영역에 물려 있는지 — 카드마다 마스크를 따로 합쳐 만들지만, 같은 레이어를
  // 공유하면 bbox 숫자가 같게 나온다. 그래서 값으로 비교한다.
  // 프롬프트 조립은 v2 모델 어댑터(ai/providers/*.js)가 소유한다. 여기서는 지금 고른 모델의
  // 어댑터에 넘기기만 한다 — 로컬이면 한국어 자동문장을 붙이고, 클라우드면 쓴 문장만 그대로
  // 간다는 규칙도 어댑터 안에 있다. 골든 요청 테스트(tests/e2e/golden-requests.spec.js)가
  // v1과 바이트 단위로 같은 문장이 나오는지 지킨다.
  function composeAiPrompt(userPrompt, references) {
    const provider = MC.aiProviders[aiProvider] || MC.aiProviders.local;
    return provider.buildPrompt({ userPrompt, refs: references, baseKind: aiBaseKind });
  }

  async function generateAiRender() {
    const s = MC.state;
    if (!s.screenshotDataUrl) { setStatus('먼저 화면을 캡처하세요.'); return; }

    // 유료 방식은 누르는 순간 돈이 나간다 — 실수로 한 번 누르는 걸 여기서 한 번 잡아준다.
    // (진짜 차단은 서버가 한다. 이건 "실수 방지"용 확인일 뿐이다.)
    if (aiProvider !== 'local') {
      const label = AI_PROVIDER_LABELS[aiProvider] || aiProvider;
      const ok = window.confirm(
        `${label}로 ${aiCount}장을 생성합니다.\n\n` +
        '이 방식은 생성할 때마다 돈이 나갑니다.\n' +
        '무료로 하려면 취소하고 모델을 "로컬(무료)"로 바꾸세요.\n\n계속할까요?'
      );
      if (!ok) { setStatus('생성을 취소했습니다.'); return; }
    }

    const btn = document.getElementById('aiRenderBtn');
    const btnHtml = btn.innerHTML; // 새 페이지 버튼은 아이콘·무료 배지가 들어 있어 글자만 덮으면 모양이 깨진다
    btn.disabled = true;
    btn.textContent = '생성 중...';

    try {
      const references = [];
      for (const slot of aiRefSlots) {
        const fileInput = document.getElementById('aiRef' + refSuffix(slot.key));
        const file = fileInput && fileInput.files[0];
        if (!file) continue;
        if (!AI_REF_ALLOWED_TYPES.includes(file.type)) {
          throw new Error(`지원하지 않는 이미지 형식입니다(PNG/JPEG/WEBP만 가능): ${file.name}`);
        }
        references.push({
          role: slot.key,
          label: slot.label,
          target: slot.target || '',         // 직접 쓴 부위 이름("외벽"), 없으면 빈 문자열
          rect: slot.bbox || null,           // 그린 영역을 감싸는 사각형(0~1 비율), 없으면 전체
          regionPhrase: refRegionPhrase(slot),
          base64: await fileToDataUrl(file),
          // 이 참조만의 영역 마스크 — 로컬(ComfyUI)에서 "이 참조는 이 영역에만"을 실제로
          // 워크플로우 조건으로 건다(프롬프트 문장 유도가 아니라). 영역 없으면 null=전체 적용.
          mask_base64: aiProvider === 'local' ? slotMaskDataUrl(slot) : null,
          // 재질+영역이면 밑그림에 재질을 미리 발라 보낸다 — 서버는 이 참조의 패스를 절반만 다시 그린다.
          seed_step: (aiProvider === 'local' && slot.mask && seedKindFor(slot)) ? seedStepFor(seedKindFor(slot)) : null
        });
      }
      // "주변도 다듬기"를 켰으면, 재질/형태 패스를 돌리기 전에 마스크 없이 전체 화면을 한 번
      // 사실적으로 다듬는 패스를 먼저 돌린다. 마스크가 있는 패스는 영역 밖 픽셀을 원본 그대로
      // 남기므로, 원본 자체가 삭막한 위성캡처면 아무리 건물만 잘 바꿔도 도로·나무·옆 건물은
      // 계속 삭막하게 남는다(실측 피드백 2026-08-26 — "사람이 안 사는 것 같이 삭막하다").
      let workingBase = aiBaseImage || s.screenshotDataUrl;
      if (aiProvider === 'local' && aiEnhanceSurroundings) {
        setStatus('주변 배경을 먼저 다듬는 중입니다...');
        const enhancePrompt = ''; // 공개판: 주변 다듬기 프롬프트 문장은 빼 두었다 — 직접 채울 것
        const enhanceResult = await MC.api.post('/api/ai-render', {
          provider: 'local', mode: aiMode,
          screenshot_base64: workingBase,
          references: [],
          prompt_text: enhancePrompt,
          count: 1, quality: aiQuality, aspect_ratio: aiAspectRatio, resolution: aiResolution,
          mask_base64: null
        });
        if (enhanceResult.images && enhanceResult.images[0]) workingBase = enhanceResult.images[0];
      }
      const seededBase = aiProvider === 'local'
        ? await paintReferenceSeed(workingBase, aiRefSlots)
        : null;
      if (seededBase && !(await confirmSeededBase(seededBase))) {
        setStatus('생성을 취소했습니다 — 영역을 다시 지정하고 눌러주세요.');
        return;
      }
      if (aiProvider === 'local' && references.length > AI_RENDER_MAX_REFERENCES_LOCAL) {
        throw new Error(`로컬 방식은 참조 이미지를 최대 ${AI_RENDER_MAX_REFERENCES_LOCAL}장까지만 지원합니다 — 참조를 줄이거나 클라우드 방식을 선택하세요.`);
      }

      // 3단계에서 물려받은 문장은 참조 적용과 충돌할 수 있다 — 참조가 붙었고 손대지 않았으면 이번 생성에서는 뺀다.
      // AI수정 페이지: 카탈로그 문장(대괄호 칸 채운 것) + 추가 요청을 합친 문장 — edit-page.js가 만든다.
      const typedPrompt = MC.export.composeUserPrompt ? MC.export.composeUserPrompt() : document.getElementById('aiOverlayPrompt').value;
      const inheritedUntouched = aiInheritedPrompt && typedPrompt === aiInheritedPrompt;
      const basePrompt = (references.length && inheritedUntouched) ? '' : typedPrompt;
      if (references.length && inheritedUntouched) {
        setStatus('3단계 렌더 프롬프트("건물을 바꾸지 마라")는 참조 적용과 충돌해서 이번 생성에서는 뺐습니다.');
      }
      let promptText = composeAiPrompt(basePrompt, references);
      if (promptText && seededBase) {
        promptText += ''; // 공개판: 미리 칠한 영역을 다듬으라는 문장은 빼 두었다 — 직접 채울 것
      }
      if (!promptText) {
        // 클라우드는 자동문장이 없어 3단계 잠금 문장이 빠지면 빈 프롬프트가 된다 — 직접 쓰라고 정확히 안내.
        throw new Error(aiProvider === 'local'
          ? '프롬프트를 쓰거나 참조 이미지를 하나 이상 연결하세요.'
          : '프롬프트를 직접 써야 합니다.');
      }

      // 영역을 그렸으면 흑백 마스크를 같이 보낸다 — 로컬(ComfyUI)은 이걸로 그 영역만 다시
      // 그리고 나머지는 원본 픽셀을 그대로 둔다. 클라우드는 아직 마스크를 안 받아서 무시된다.
      const maskDataUrl = buildAiMaskDataUrl(aiProvider);
      setStatus(maskDataUrl
        ? 'AI 렌더 생성 중입니다(지정한 영역만 바꿉니다). 잠시 기다려주세요.'
        : 'AI 렌더 생성 중입니다. 잠시 기다려주세요.');

      // 저장할 때 쓸 "실제로 생성에 쓴 문장". 참조만으로 생성하면 프롬프트 칸이 비어 있는데,
      // 그 빈 칸을 그대로 저장에 보내면 서버가 필수값 누락으로 거부한다(실측 2026-08-30).
      MC.state.lastAiPrompt = promptText;
      const result = await MC.api.post('/api/ai-render', {
        provider: aiProvider,
        mode: aiMode,
        screenshot_base64: seededBase || workingBase,
        references,
        prompt_text: promptText,
        count: aiCount,
        quality: aiQuality,
        aspect_ratio: aiAspectRatio,
        resolution: aiResolution,
        mask_base64: maskDataUrl
      });
      renderAiResultGrid(result.images);
      setStatus(`AI 렌더 ${result.images.length}장이 생성되었습니다. 클릭하면 비교에 반영되고, 더블클릭하면 크게 볼 수 있습니다.`);
    } catch (err) {
      setStatus('AI 렌더 생성 실패: ' + err.message + ' — 기존 방법(복사 후 ChatGPT)을 이용해보세요.');
    } finally {
      btn.disabled = false;
      btn.innerHTML = btnHtml;
    }
  }

  function renderAiResultGrid(images) {
    const grid = document.getElementById('aiRenderGrid');
    const empty = document.getElementById('aiEmptyOutput');
    const count = document.getElementById('aiOutputCount');
    grid.innerHTML = '';
    grid.style.display = 'grid';
    grid.classList.toggle('single', images.length === 1);
    empty.style.display = 'none';
    count.textContent = images.length + '장';
    images.forEach(dataUrl => {
      const img = document.createElement('img');
      img.src = dataUrl;
      img.title = '클릭: 비교에 반영 · 더블클릭: 크게 보기';
      img.addEventListener('click', () => {
        grid.querySelectorAll('img').forEach(el => el.classList.remove('selected'));
        img.classList.add('selected');
        showCompare(dataUrl);
        setStatus('선택한 이미지가 Before/After 비교에 반영되었습니다. 저장하려면 아래 "갤러리에 저장"을 누르세요.');
      });
      img.addEventListener('dblclick', () => {
        document.getElementById('imgLightboxImg').src = dataUrl;
        document.getElementById('imgLightbox').showModal();
      });
      grid.appendChild(img);
    });
  }

  // AI수정 페이지 오른쪽 "선택한 레이어 정보" 칸용 — 읽기만 한다(레이어 데이터는 이 클로저가 주인).
  function getSelectedLayerInfo() {
    const l = selectedLayers()[0];
    if (!l) return null;
    const pc = v => Math.round(v * 100);
    const b = l.bbox;
    return {
      name: l.name,
      shape: l.pts ? (l.pts.length === 4 ? '사각형' : `다각형(점 ${l.pts.length}개)`) : '자유 모양',
      range: b ? `가로 ${pc(b.x)}~${pc(b.x + b.w)}% · 세로 ${pc(b.y)}~${pc(b.y + b.h)}%` : '—',
      refs: l.refs.map(k => (aiSlotOf(k) || {}).label || k),
      hidden: layerHidden(l), locked: layerLocked(l)
    };
  }

  // Codex·Gemini 생성(edit-page.js)이 쓰는 재료 — 보이는 레이어(마스크·범위·연결 카드)와 카드(이름·파일).
  // 숨김(폴더 숨김 포함)·영역 없는 레이어는 뺀다(최종계획 1장 "숨김/잠금/폴더").
  function getComposeInput() {
    return {
      base: aiBaseImage || MC.state.screenshotDataUrl,
      layers: aiLayers.filter(l => !layerHidden(l) && l.bbox && l.mask)
        .map(l => ({ id: l.id, name: l.name, mask: l.mask, bbox: l.bbox, refs: l.refs.slice() })),
      slots: aiRefSlots.map(s => {
        const input = document.getElementById('aiRef' + refSuffix(s.key));
        return { key: s.key, label: s.label, target: s.target || '', file: input && input.files[0] || null };
      })
    };
  }

  Object.assign(MC.export, {
    getSelectedLayerInfo, getComposeInput, renderAiResultGrid,
    wireAiRefInputs, wireAiRefDrag, generateAiRender, openAiRenderOverlay, openAiRenderOverlayForCapture, closeAiRenderOverlay,
    setAiProvider, setAiQuality, setAiMode, setAiCount, toggleAiAdvanced, setAiResolution,
    setAiAspectRatio, toggleAiModelPanel, toggleAiRatioPanel, addAiRefSlot, addAiMaterialSlot, removeAiRefSlot,
    setAiRegionTool, setAiWandTolerance, pickLassoTool, setAiLassoMode, aiZoomBy, aiZoomReset,
    setAiEnhanceSurroundings, setAiTileMeters, addAiLayer, loadAiBaseFile, refreshProviderLocks: markLockedProviders,
  });
})();
