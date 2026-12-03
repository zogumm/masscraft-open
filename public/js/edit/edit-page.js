// AI수정 전용 페이지(edit.html)의 겉 패널 — 시안 A 왼쪽 설정·오른쪽 탭·카탈로그·레이어 정보 칸을
// 레거시 사본(edit-workbench.js)의 함수에 잇는다. 레거시가 찾는 원래 설정 칸은 화면에 숨겨 두고
// 같은 함수(MC.export.setAiProvider 등)를 부르므로 레거시 쪽 상태와 어긋나지 않는다.
(function () {
  const $ = id => document.getElementById(id);
  const X = MC.export;

  // 버튼 묶음에서 하나만 켠다 — 시안 버튼은 레거시 함수가 모르므로 여기서 표시를 맞춘다.
  function single(groupId, onPick) {
    $(groupId).addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      [...$(groupId).querySelectorAll('button')].forEach(x => x.classList.toggle('on', x === b));
      onPick(b);
    });
  }

  // 시안 버튼에서 고른 값 — Codex 생성(아래 genCloud)은 레거시를 거치지 않으므로 여기서 들고 있는다
  const pick = { provider: 'codex', mode: 'preserve-shape', resolution: '1k', count: 1 };

  function pickProvider(p) {
    pick.provider = p;
    X.setAiProvider(p);
    [...$('eModels').children].forEach(b => b.classList.toggle('on', b.dataset.p === p));
    $('eCost').textContent = '무료';
  }
  single('eModels', b => pickProvider(b.dataset.p));
  single('eMode', b => { pick.mode = b.dataset.v; X.setAiMode(b.dataset.v); });
  single('eRes', b => { pick.resolution = b.dataset.v; X.setAiResolution(b.dataset.v); });
  single('eCount', b => { pick.count = Number(b.dataset.v); X.setAiCount(Number(b.dataset.v)); });

  // 오른쪽 탭
  document.querySelectorAll('.e-tabs [role=tab]').forEach(t => t.addEventListener('click', () => {
    document.querySelectorAll('.e-tabs [role=tab]').forEach(x => x.setAttribute('aria-selected', x === t));
    const pane = { layer: 'ePaneLayer', result: 'ePaneResult', video: 'ePaneVideo' }[t.dataset.t];
    document.querySelectorAll('.e-pane').forEach(p => p.classList.toggle('on', p.id === pane));
  }));

  // ── 카탈로그 — 공개판: 프롬프트 카탈로그는 빠져 있다(목록이 비어 있음) ──
  let catalog = [], cat = null;
  $('eCat').addEventListener('change', () => {
    cat = catalog.find(p => p.id === $('eCat').value) || null;
    document.body.classList.toggle('cat-on', !!cat);
    $('eCatBox').hidden = !cat;
    $('ePromptLabel').textContent = cat ? '추가 요청 (선택)' : '요청 문장';
    $('eCatText').innerHTML = '';
    if (!cat) return;
    $('eCatWhen').textContent = cat.when || cat.short || '';
    cat.prompt.split(/(\[[^\]]+\])/).forEach(part => {
      if (/^\[[^\]]+\]$/.test(part)) {
        const inp = document.createElement('input');
        inp.type = 'text'; inp.value = part.slice(1, -1); inp.size = Math.max(6, inp.value.length);
        $('eCatText').appendChild(inp);
      } else $('eCatText').appendChild(document.createTextNode(part));
    });
  });
  // 생성 버튼이 부른다(edit-workbench.js generateAiRender) — 카탈로그 문장 + 추가 요청
  X.composeUserPrompt = () => {
    const typed = $('aiOverlayPrompt').value.trim();
    if (!cat) return typed;
    const catText = [...$('eCatText').childNodes].map(n => n.nodeType === 3 ? n.textContent : n.value).join('');
    return typed ? `${catText}\n\n추가 요청: ${typed}` : catText;
  };

  // ── 선택한 레이어 정보 칸(시안 C) — 레이어 목록이 다시 그려질 때마다 갱신 ──
  function renderLayerInfo() {
    const info = X.getSelectedLayerInfo();
    const el = $('eLayerInfo');
    if (!info) { el.innerHTML = '<dd class="empty">레이어를 고르면 모양·범위·연결이 여기 보입니다.</dd>'; return; }
    const rows = [['선택', info.name], ['모양', info.shape], ['범위', info.range],
      ['연결', info.refs.length ? info.refs.join(', ') : '없음'],
      ['상태', [info.hidden ? '숨김' : '보임', info.locked ? '잠금' : ''].filter(Boolean).join(' · ')]];
    el.innerHTML = '';
    rows.forEach(([k, v]) => { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; el.append(dt, dd); });
  }
  new MutationObserver(renderLayerInfo).observe($('aiLayerList'), { childList: true, subtree: true, attributes: true });

  // ── "새 카드로 저장" — 원래는 갤러리 재수정 때만 동작(원본 캡처를 갈라 저장). 여기선 직접 올린
  // 사진에서 시작하므로 원본·고른 결과·쓴 문장으로 새 캡처를 만든다(서버 필수값: prompt_text, screenshot_base64).
  const forkSave = X.saveForkCapture;
  X.saveForkCapture = async () => {
    const s = MC.state, st = $('aiForkSaveStatus');
    if (s.editingCaptureId && forkSave) return forkSave();
    if (!s.screenshotDataUrl) { st.textContent = '먼저 원본 사진을 불러오세요.'; return; }
    if (!s.renderDataUrl) { st.textContent = '먼저 결과 이미지를 하나 클릭해서 고르세요.'; return; }
    try {
      await MC.api.post('/api/captures', {
        prompt_text: s.lastAiPrompt || X.composeUserPrompt() || 'AI수정 페이지에서 생성',
        screenshot_base64: s.screenshotDataUrl,
        render_image_base64: s.renderDataUrl
      });
      st.textContent = '갤러리에 새 카드로 저장했습니다.';
    } catch (err) { st.textContent = '저장 실패: ' + err.message; }
  };

  // ── 참조 카드 사용 선택칸 [안 씀 / 사진 전체에 / 박스에 연결] ──
  // 그멩님 결정(최종계획 3장): 박스가 하나도 없으면 기본 "사진 전체에", 있으면 연결된 카드는 "박스에 연결", 아니면 "안 씀".
  const useOverride = {};   // key → 'off' | 'whole' | 'link' (사람이 고른 것만)
  const keyOfCard = card => { const s = card.id.replace('aiRefRow', ''); return s.charAt(0).toLowerCase() + s.slice(1); };
  function effectiveUse(key, inp) {
    if (useOverride[key]) return useOverride[key];
    if (!inp.layers.length) return 'whole';
    return inp.layers.some(l => l.refs.includes(key)) ? 'link' : 'off';
  }
  function refreshUseChips() {
    const inp = X.getComposeInput();
    document.querySelectorAll('#aiRefFree .ai-ref-card').forEach(card => {
      const key = keyOfCard(card);
      let box = card.querySelector('.e-use');
      if (!box) {
        box = document.createElement('div'); box.className = 'e-use';
        box.innerHTML = '<button type="button" data-u="off">안 씀</button><button type="button" data-u="whole">사진 전체에</button><button type="button" data-u="link">박스에 연결</button>';
        box.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; useOverride[key] = b.dataset.u; refreshUseChips(); });
        box.addEventListener('pointerdown', e => e.stopPropagation()); // 카드 끌기와 겹치지 않게
        (card.querySelector('.ai-ref-meta') || card).appendChild(box);
      }
      const u = effectiveUse(key, inp);
      box.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.u === u));
    });
  }
  new MutationObserver(() => requestAnimationFrame(refreshUseChips)).observe($('aiRefFree'), { childList: true });
  new MutationObserver(() => requestAnimationFrame(refreshUseChips)).observe($('aiLayerList'), { childList: true, subtree: true });

  // ── 원근 기준선 — 옆 건물 정면 위에 처마·바닥(필수)·층·옆면(선택) 선을 긋는다. 좌표는 사진 비율(0~1) ──
  const C = MC.editCompose;
  const datum = {};
  const PERS_COL = { eave: '#ffd400', base: '#ff8c00', floor: '#00e5ff', side: '#ff6bd6' };
  const PERS_NAME = { eave: '처마선', base: '바닥선', floor: '층선', side: '옆면선' };
  let persKind = null;
  const persLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  persLayer.id = 'ePersLayer'; persLayer.setAttribute('viewBox', '0 0 1 1'); persLayer.setAttribute('preserveAspectRatio', 'none');
  // 레거시 영역 층(.ai-region-layer)처럼 캔버스 틀 안에 inset:0으로 둔다 — 확대·이동은 틀 transform이 같이 처리한다
  $('aiCanvasFrame').appendChild(persLayer);

  function drawPersLayer() {
    const lines = Object.entries(datum).filter(([k, v]) => Array.isArray(v));
    persLayer.innerHTML = lines.map(([k, [a, b]]) =>
      `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${PERS_COL[k]}" stroke-width="3" vector-effect="non-scaling-stroke"/>` +
      `<circle cx="${a.x}" cy="${a.y}" r=".004" fill="${PERS_COL[k]}"/><circle cx="${b.x}" cy="${b.y}" r=".004" fill="${PERS_COL[k]}"/>`).join('');
    document.querySelectorAll('#ePersTools [data-k]').forEach(b => b.classList.toggle('done', !!datum[b.dataset.k]));
    updatePersInfo();
  }
  function updatePersInfo() {
    const inp = X.getComposeInput();
    const t = buildTarget(inp);
    const img = $('aiCanvasImg');
    if (!datum.eave || !datum.base) { $('ePersInfo').textContent = '처마선·바닥선을 그으면 눈높이·소실점을 계산합니다.'; return; }
    if (!t) { $('ePersInfo').textContent = '새 건물 자리(레이어 박스)를 먼저 그리세요 — 목표선은 그 박스 안에 그려집니다.'; return; }
    const p = C.perspective(readDatum(), t, img.naturalWidth || 1, img.naturalHeight || 1);
    const side = { front: '정면만 보임(소실점이 박스 앞)', left: '왼쪽 옆벽이 조금 보임', right: '오른쪽 옆벽이 조금 보임' }[p.sideView] || '옆면선을 그으면 판단';
    $('ePersInfo').textContent = `눈높이 ${p.horizon != null ? Math.round(p.horizon * 100) + '%' : '계산 불가(두 선이 평행)'} · 높이 비율 ×${p.k.toFixed(2)} · ${side}`;
  }
  const readDatum = () => ({ ...datum, neighborM: Number($('eNeighborM').value) || 0, newM: Number($('eNewM').value) || 0 });
  ['eNeighborM', 'eNewM'].forEach(id => $(id).addEventListener('input', updatePersInfo));

  $('ePersTools').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.k === 'clear') { Object.keys(datum).forEach(k => delete datum[k]); persKind = null; }
    else persKind = persKind === b.dataset.k ? null : b.dataset.k;
    document.querySelectorAll('#ePersTools [data-k]').forEach(x => x.classList.toggle('on', x.dataset.k === persKind));
    persLayer.classList.toggle('drawing', !!persKind);
    drawPersLayer();
  });
  let persStart = null;
  const persPt = e => { const r = persLayer.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  persLayer.addEventListener('pointerdown', e => { if (!persKind) return; e.stopPropagation(); e.preventDefault(); persStart = persPt(e); persLayer.setPointerCapture(e.pointerId); });
  persLayer.addEventListener('pointermove', e => { if (!persStart) return; datum[persKind] = [persStart, persPt(e)]; drawPersLayer(); });
  persLayer.addEventListener('pointerup', () => {
    if (!persStart) return; persStart = null;
    const l = datum[persKind];
    if (l && Math.hypot(l[1].x - l[0].x, l[1].y - l[0].y) < 0.02) delete datum[persKind]; // 클릭만 한 것은 버린다
    persKind = null; persLayer.classList.remove('drawing');
    document.querySelectorAll('#ePersTools [data-k]').forEach(x => x.classList.remove('on'));
    drawPersLayer();
  });

  // 새 사진을 불러오면 앞 사진에 그은 기준선은 버린다 — 남으면 다른 사진 기준으로 원근 문장이 만들어진다.
  document.addEventListener('mc-base-file-loaded', () => {
    Object.keys(datum).forEach(k => delete datum[k]);
    persKind = null; persStart = null;
    drawPersLayer();
  });

  // 새 건물 자리 = "박스에 연결"된 카드가 붙은 첫 레이어, 없으면 첫 레이어
  function buildTarget(inp) {
    const l = inp.layers.find(l => l.refs.some(k => effectiveUse(k, inp) === 'link')) || inp.layers[0];
    return l ? { x: l.bbox.x, w: l.bbox.w } : null;
  }

  // ── Codex 보낼 꾸러미(미리보기와 생성이 같은 계산을 쓴다 — "되는 척 없음") ──
  const loadImg = src => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = src; });
  async function buildPack() {
    const inp = X.getComposeInput();
    if (!inp.base) throw new Error('먼저 원본 사진을 불러오세요(가운데 "파일에서 불러오기").');
    const baseImg = await loadImg(inp.base);
    const W = baseImg.naturalWidth, H = baseImg.naturalHeight;
    const sent = [], skipped = [];
    for (const s of inp.slots) {
      if (!s.file) continue;
      let use = effectiveUse(s.key, inp);
      if (use === 'link' && !inp.layers.some(l => l.refs.includes(s.key))) { skipped.push(`${s.label}(연결된 박스 없음)`); continue; }
      if (use === 'off') { skipped.push(s.label); continue; }
      sent.push({ ...s, use, dataUrl: await MC.util.fileToDataUrl(s.file) });
    }
    const target = buildTarget(inp);
    const d = readDatum();
    const persp = (target && d.eave && d.base) ? C.perspective(d, target, W, H) : null;
    const hasMarker = inp.layers.length > 0 || !!persp;
    let marker = null;
    if (hasMarker) {
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const ctx = cv.getContext('2d'); ctx.drawImage(baseImg, 0, 0);
      C.drawMarker(ctx, W, H, { layers: inp.layers, persp, datum: d, target });
      marker = cv.toDataURL('image/jpeg', 0.9);
    }
    const prompt = C.buildPrompt({ layers: inp.layers, sent, persp, datum: d, userText: X.composeUserPrompt(), hasMarker, wholeRealism: $('eWholeReal').checked });
    return { base: inp.base, marker, sent, skipped, prompt };
  }

  $('ePreviewBtn').addEventListener('click', async () => {
    try {
      if (pick.provider === 'local') { $('statusBar').textContent = '로컬은 영역을 진짜 마스크로 보냅니다 — 미리보기는 Codex용입니다.'; return; }
      const pk = await buildPack();
      $('ePreviewMarker').src = pk.marker || pk.base;
      $('ePreviewThumbs').innerHTML = '';
      [['1 원본', pk.base], ...(pk.marker ? [['2 위치 표시', pk.marker]] : []), ...pk.sent.map((s, i) => [`${(pk.marker ? 3 : 2) + i} ${s.label}`, s.dataUrl])]
        .forEach(([cap, src]) => { const f = document.createElement('figure'); f.innerHTML = '<img><figcaption></figcaption>'; f.querySelector('img').src = src; f.querySelector('figcaption').textContent = cap; $('ePreviewThumbs').appendChild(f); });
      $('ePreviewText').textContent = pk.prompt + (pk.skipped.length ? `\n\n(보내지 않는 카드: ${pk.skipped.join(', ')})` : '');
      $('ePreview').showModal();
    } catch (err) { $('statusBar').textContent = err.message; }
  });

  // ── 생성: 로컬은 레거시 그대로(진짜 마스크), Codex는 위치 표시 사진 + 문장 ──
  const legacyGenerate = X.generateAiRender;
  let busy = false;
  window.addEventListener('beforeunload', e => { if (busy) { e.preventDefault(); e.returnValue = ''; } }); // 1~2분 기다리는 중 새로고침 방지
  X.generateAiRender = async () => {
    if (pick.provider === 'local') return legacyGenerate();
    if (busy) return;
    const btn = $('aiRenderBtn'), html = btn.innerHTML, t0 = Date.now();
    const secs = () => Math.round((Date.now() - t0) / 1000);
    busy = true; btn.disabled = true; btn.textContent = '생성 중…';
    const tick = setInterval(() => { $('statusBar').textContent = `생성 중 ${secs()}초 — Codex는 보통 1~2분`; }, 1000);
    try {
      const pk = await buildPack();
      if (!X.composeUserPrompt() && !pk.sent.length && !pk.marker) throw new Error('요청 문장을 쓰거나, 박스·참조 사진을 넣으세요.');
      const imgs = [...(pk.marker ? [pk.marker] : []), ...pk.sent.map(s => s.dataUrl)];
      const r = await MC.api.post('/api/ai-render', {
        provider: pick.provider, mode: pick.mode, count: pick.count, resolution: pick.resolution, aspect_ratio: 'auto',
        screenshot_base64: pk.base, prompt_text: pk.prompt,
        references: imgs.map((b64, i) => ({ role: 'extra' + (i + 1), base64: b64 })),
        codex_use_refs: imgs.length > 0
      });
      MC.state.lastAiPrompt = pk.prompt;
      X.renderAiResultGrid(r.images || []);
      document.querySelector('.e-tabs [data-t=result]').click();
      $('statusBar').textContent = `완료 ${secs()}초 · ${(r.images || []).length}장` + (pk.skipped.length ? ` · 안 보낸 카드: ${pk.skipped.join(', ')}` : '');
    } catch (err) {
      $('statusBar').textContent = '생성 실패: ' + err.message;
    } finally { clearInterval(tick); busy = false; btn.disabled = false; btn.innerHTML = html; }
  };

  // ── 시작 ──
  X.wireAiRefInputs();
  X.wireAiRefDrag();
  pickProvider('codex');
  MC.auth.load().then(user => {
    $('eUser').textContent = user ? user.nickname : '로그인 필요 — "전체 앱"에서 먼저 로그인하세요';
    X.refreshProviderLocks();
  });
})();
