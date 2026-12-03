// v2 AI 워크벤치 뼈대. 아직 기본값이 아니다 — 주소 뒤에 ?wb=v2를 붙였을 때만 뜬다.
// 레거시(ai/workbench-legacy.js)는 그대로 돌아가므로, 이 파일이 깨져도 평소 사용에는 영향이 없다.
//
// 지금 단계(설계문서 4단계)에서 증명하려는 것 두 가지:
//   1. 화면이 모델의 capabilities만 보고 도구를 만든다 — Gemini에서는 영역 도구가 "숨는" 게
//      아니라 아예 만들어지지 않는다.
//   2. 서버로 가는 문장을 화면에서 그대로 볼 수 있다(v1의 최대 문제였던 "숨은 문장" 제거).
// 참조 카드·영역 그리기·연결선 이식은 5단계에서 한다.
(function () {
  const params = new URLSearchParams(location.search);
  const enabled = params.get('wb') === 'v2';

  // 처음 카드 3장(재질·주변환경·형태)은 refs 모듈이 정의한다 — 상태 모듈이 카드를 알 필요는 없다.
  const store = MC.aiStateModule.createStore(
    Object.assign(MC.aiStateModule.initialState(), { refs: MC.aiRefs.defaultRefs() })
  );
  MC.aiState = store;   // 테스트와 디버깅에서 상태를 그대로 들여다볼 수 있게 열어둔다

  const providerOf = state => MC.aiProviders[state.provider] || MC.aiProviders.local;

  // 미리보기와 실제 전송이 반드시 같은 함수를 쓴다 — 다르면 "보여준 것과 보낸 것"이 갈라져서
  // v1이 겪은 문제("화면에 없는 문장이 서버로 감")가 그대로 재현된다.
  function buildRequest(state) {
    const p = providerOf(state);
    // 화면의 카드 목록 -> 서버가 받는 references[]. 마스크·시드는 영역 기능이 붙는 5b에서 채워진다.
    const refs = MC.aiRefs.toRequestRefs(state.refs);
    const promptText = p.buildPrompt({ userPrompt: state.prompt, refs, baseKind: state.base.kind });
    return p.buildRequest({ base: state.base.dataUrl, refs, promptText, options: state.options });
  }

  let root = null;

  function mountStyles() {
    if (document.getElementById('wb2Styles')) return;
    const style = document.createElement('style');
    style.id = 'wb2Styles';
    // 레거시 .ai-* 클래스를 쓰지 않는다 — 레거시를 지울 때 같이 사라지면 안 되기 때문.
    style.textContent = `
      /* z-index 500 = 앱 헤더·떠 있는 패널(200)보다 위, 오류 배너(9999)보다 아래.
         60으로 뒀다가 화면엔 보이는데 클릭이 안 먹는 걸 e2e에서 잡았다(2026-09-10). */
      #wb2 { position: fixed; inset: 0; z-index: 500; background: rgba(8,10,16,.94); color: #e8ecf4;
             display: flex; flex-direction: column; padding: 18px; gap: 12px; overflow: auto; font-size: 13px; }
      #wb2 h2 { margin: 0; font-size: 15px; font-weight: 600; }
      #wb2 .wb2-head { display: flex; align-items: center; gap: 10px; }
      #wb2 .wb2-badge { font-size: 11px; padding: 2px 7px; border-radius: 999px; background: #2b3550; color: #9fb3d9; }
      #wb2 .wb2-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
      #wb2 .wb2-box { border: 1px solid #2a3244; border-radius: 8px; padding: 10px; background: #121724; }
      #wb2 button { background: #222a3c; color: #e8ecf4; border: 1px solid #38445e; border-radius: 6px;
                    padding: 6px 11px; cursor: pointer; font-size: 12px; }
      #wb2 button[aria-pressed="true"] { background: #3f4d70; border-color: #5a6b95; }
      #wb2 textarea { width: 100%; min-height: 72px; background: #0d1119; color: #e8ecf4;
                      border: 1px solid #2a3244; border-radius: 6px; padding: 8px; font: inherit; resize: vertical; }
      #wb2 pre { white-space: pre-wrap; word-break: break-word; margin: 0; max-height: 260px; overflow: auto;
                 background: #0d1119; border: 1px solid #2a3244; border-radius: 6px; padding: 10px; color: #cfe0ff; }
      #wb2 .wb2-muted { color: #8d9ab4; }
      #wb2 .wb2-refs { display: flex; gap: 10px; flex-wrap: wrap; align-items: flex-start; margin-top: 8px; }
      #wb2 .wb2-ref { width: 132px; border: 1px solid var(--tone, #38445e); border-radius: 8px; padding: 8px;
                      display: flex; flex-direction: column; gap: 6px; background: #0d1119; }
      #wb2 .wb2-ref.empty { border-style: dashed; opacity: .75; }
      #wb2 .wb2-ref-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      #wb2 .wb2-ref-label { color: var(--tone, #e8ecf4); font-weight: 600; font-size: 12px; }
      #wb2 .wb2-ref-num { min-width: 18px; height: 18px; border-radius: 999px; background: #2b3550; color: #cfe0ff;
                          font-size: 11px; display: inline-flex; align-items: center; justify-content: center; }
      #wb2 .wb2-ref-thumb { height: 74px; padding: 0; background-size: cover; background-position: center;
                            font-size: 11px; color: #8d9ab4; }
      #wb2 .wb2-ref-target { background: #0d1119; color: #e8ecf4; border: 1px solid #2a3244; border-radius: 5px;
                             padding: 4px 6px; font-size: 11px; width: 100%; box-sizing: border-box; }
      #wb2 .wb2-ref-note { width: 100%; }
      #wb2 #wb2Results { display: flex; gap: 10px; flex-wrap: wrap; }
      #wb2 .wb2-result-img { max-width: 220px; max-height: 220px; border-radius: 6px; border: 1px solid #2a3244; }
    `;
    document.head.appendChild(style);
  }

  function build() {
    mountStyles();
    root = document.createElement('div');
    root.id = 'wb2';
    root.innerHTML = `
      <div class="wb2-head">
        <h2>AI 수정 작업대</h2>
        <span class="wb2-badge">v2 미리보기</span>
        <span class="wb2-muted" id="wb2Note"></span>
        <span style="flex:1"></span>
        <button type="button" id="wb2Close">닫기</button>
      </div>
      <div class="wb2-box">
        <div class="wb2-row" id="wb2Providers"></div>
        <div class="wb2-muted" id="wb2Caps" style="margin-top:8px"></div>
      </div>
      <div class="wb2-box">
        <strong>참조 사진</strong>
        <div class="wb2-refs" id="wb2Refs"></div>
      </div>
      <div class="wb2-box" id="wb2RegionBox">
        <strong>영역</strong>
        <div class="wb2-muted" id="wb2RegionBody"></div>
      </div>
      <div class="wb2-box">
        <strong>무엇을 바꿀지</strong>
        <textarea id="wb2Prompt" placeholder="예) 외벽을 벽돌로 바꿔줘"></textarea>
      </div>
      <div class="wb2-box">
        <div class="wb2-row">
          <button type="button" id="wb2PreviewBtn" aria-pressed="false">서버로 가는 문장 보기</button>
          <button type="button" id="wb2Generate">생성</button>
          <span class="wb2-muted" id="wb2Status"></span>
        </div>
        <pre id="wb2Preview" hidden></pre>
      </div>
      <div class="wb2-box" id="wb2Results"></div>
    `;
    document.body.appendChild(root);

    root.querySelector('#wb2Close').addEventListener('click', close);
    root.querySelector('#wb2Prompt').addEventListener('input', e => store.set({ prompt: e.target.value }));
    root.querySelector('#wb2PreviewBtn').addEventListener('click', () => {
      const pre = root.querySelector('#wb2Preview');
      const btn = root.querySelector('#wb2PreviewBtn');
      const show = pre.hidden;
      pre.hidden = !show;
      btn.setAttribute('aria-pressed', String(show));
      if (show) renderPreview();
    });
    root.querySelector('#wb2Generate').addEventListener('click', generate);

    // 참조 카드는 refs 모듈이 직접 그리고 상태 변화도 스스로 구독한다.
    MC.aiRefs.mount(root.querySelector('#wb2Refs'), store, msg => {
      root.querySelector('#wb2Status').textContent = msg;
    });

    store.on(render);
  }

  function renderProviders(state) {
    const box = root.querySelector('#wb2Providers');
    box.innerHTML = '';
    Object.values(MC.aiProviders).forEach(p => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = p.label;
      btn.dataset.provider = p.id;
      btn.setAttribute('aria-pressed', String(state.provider === p.id));
      btn.addEventListener('click', () => store.set({ provider: p.id }));
      box.appendChild(btn);
    });
  }

  function renderPreview() {
    const pre = root.querySelector('#wb2Preview');
    if (pre.hidden) return;
    const body = buildRequest(store.get());
    // 이미지는 통째로 보여줘봐야 읽을 수 없으니 길이만 알려준다. 문장은 있는 그대로.
    const shown = Object.assign({}, body, {
      screenshot_base64: body.screenshot_base64 ? `(이미지 ${body.screenshot_base64.length}바이트)` : null,
      mask_base64: body.mask_base64 ? `(마스크 ${body.mask_base64.length}바이트)` : null
    });
    pre.textContent = JSON.stringify(shown, null, 2);
  }

  function render() {
    const state = store.get();
    const p = providerOf(state);
    const caps = p.capabilities;

    renderProviders(state);
    root.querySelector('#wb2Caps').textContent =
      `이 모델이 할 수 있는 것 — 영역 지정 ${caps.masks ? '가능' : '불가'}, 참조 최대 ${caps.maxRefs}장, ` +
      `프롬프트 ${caps.promptMode === 'auto' ? '자동 조립(안 써도 됨)' : '직접 작성'}`;

    // 여기가 핵심 — 못 하는 모델에서는 영역 칸이 "숨는" 게 아니라 DOM에서 사라진다.
    const regionBox = root.querySelector('#wb2RegionBox');
    regionBox.hidden = !caps.masks;
    if (caps.masks) {
      root.querySelector('#wb2RegionBody').textContent =
        '영역 그리기 도구는 5단계에서 v1에서 옮겨온다(사각형·올가미·매직완드·점편집).';
    }

    const prompt = root.querySelector('#wb2Prompt');
    if (prompt.value !== state.prompt) prompt.value = state.prompt;
    prompt.placeholder = caps.promptMode === 'auto'
      ? '비워두면 붙인 참조를 보고 문장이 자동으로 만들어집니다.'
      : '이 모델은 자동문장이 없습니다 — 무엇을 바꿀지 직접 써주세요.';

    renderResults(state);
    renderPreview();
  }

  // 서버가 돌려준 값을 문자열로 이어붙여 innerHTML에 넣지 않는다 — 응답을 신뢰하지 않고
  // DOM API로만 img 태그를 만든다.
  function renderResults(state) {
    const box = root.querySelector('#wb2Results');
    box.innerHTML = '';
    (state.result || []).forEach(url => {
      const img = document.createElement('img');
      img.className = 'wb2-result-img';
      img.src = url;
      box.appendChild(img);
    });
  }

  async function generate() {
    const state = store.get();
    const btn = root.querySelector('#wb2Generate');
    const status = root.querySelector('#wb2Status');
    if (!state.base.dataUrl) { status.textContent = '먼저 화면을 캡처하세요.'; return; }
    const body = buildRequest(state);
    if (!body.prompt_text) { status.textContent = '무엇을 바꿀지 한 줄이라도 써주세요.'; return; }
    btn.disabled = true;
    status.textContent = '생성 중...';
    try {
      const result = await MC.api.post('/api/ai-render', body);
      store.set({ result: result.images || [] });
      status.textContent = `${(result.images || []).length}장 생성됨`;
    } catch (err) {
      status.textContent = '생성 실패: ' + err.message;
    } finally {
      btn.disabled = false;
    }
  }

  function open() {
    if (!root) build();
    root.hidden = false;
    // 3단계에서 캡처해둔 그림을 그대로 밑그림으로 쓴다(레거시와 같은 출처).
    store.set({ base: { dataUrl: MC.state.screenshotDataUrl || null, kind: 'mass' } });
    root.querySelector('#wb2Note').textContent = MC.state.screenshotDataUrl ? '' : '(캡처된 그림이 없습니다)';
    render();
  }

  function close() {
    if (root) root.hidden = true;
  }

  MC.aiWorkbench = { enabled, open, close, buildRequest };

  // ?wb=v2로 들어왔을 때만 5단계 자리에 v2를 띄운다. 그 외에는 아무 일도 하지 않는다.
  if (enabled) {
    const legacyOpen = MC.export.openAiRenderOverlay;
    MC.export.openAiRenderOverlay = function () { open(); };
    MC.aiWorkbench.legacyOpen = legacyOpen;   // 비교해보고 싶을 때 콘솔에서 부를 수 있게
  }
})();
