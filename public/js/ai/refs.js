// 참조 카드 — 사진을 붙이고, 이름을 달고, 서버가 부를 번호를 매긴다.
//
// 번호가 이 파일의 핵심이다. 서버는 첨부 이미지를 "image 1, 2, 3…"으로 부르는데(1번은 항상
// 가운데 밑그림), 프롬프트 문장도 같은 번호를 가리켜야 한다. v1은 이 번호를 화면 배지와
// 요청 조립에서 각각 따로 셌고, 다행히 같은 순서라 맞았다 — v2는 numbered() 하나로 센다.
//
// DOM을 건드리는 건 mount()뿐이라 나머지 함수는 Node에서 그대로 검사할 수 있다(ai/refs.check.js).
(function (root) {
  const TONES = ['#e0a458', '#8fd694', '#6ec5d9', '#d98fb0', '#c9a9e0', '#e0d47a'];

  // 처음 뜨는 카드 3장. v1과 같은 key·이름이어야 서버 역할 지도와 맞는다(조명·가구는 뺐다).
  function defaultRefs() {
    return [
      { key: 'material', role: 'material', label: '재질', tone: TONES[0], target: '', dataUrl: null, bbox: null },
      { key: 'environment', role: 'environment', label: '주변환경', tone: TONES[1], target: '', dataUrl: null, bbox: null },
      { key: 'shape', role: 'shape', label: '형태', tone: TONES[2], target: '', dataUrl: null, bbox: null }
    ];
  }

  function suffixOf(key) {
    return key.charAt(0).toUpperCase() + key.slice(1);
  }

  // 어디에 적용할지를 프롬프트 문구로 만든다. 직접 쓴 부위 이름("외벽")과 그린 영역(좌표)은
  // 역할이 다르다 — 이름은 AI가 알아듣는 말이고, 영역은 어디인지를 정확히 짚어준다. 둘 다
  // 있으면 같이 넣는 게 제일 잘 먹는다. (v1 refRegionPhrase와 같은 규칙)
  function regionPhrase(ref) {
    const target = (ref.target || '').trim();
    const r = ref.bbox;
    if (!r) return target || '이미지 전체';
    const pct = v => Math.round(v * 100);
    const coords = `이미지의 가로 ${pct(r.x)}~${pct(r.x + r.w)}%, 세로 ${pct(r.y)}~${pct(r.y + r.h)}% 영역`;
    return target ? `${target}(${coords})` : coords;
  }

  // 사진이 붙은 카드에만 번호를 준다. 1번은 가운데 밑그림이라 2번부터 시작하고, 중간 카드를
  // 비워도 앞에서부터 다시 세므로 번호가 저절로 메워진다.
  function numbered(refs) {
    let n = 1;
    return refs.map(ref => {
      if (!ref.dataUrl) return { ref, imageNum: null };
      n++;
      return { ref, imageNum: n };
    });
  }

  // 서버 /api/ai-render의 references[]를 만든다. v1 generateAiRender의 루프와 같은 모양이어야
  // 한다(골든 요청 비교의 대상). 마스크·시드는 영역 기능이 붙는 5b단계에서 채워진다.
  function toRequestRefs(refs, opts) {
    const o = opts || {};
    const maskFor = o.maskFor || (() => null);
    const seedFor = o.seedFor || (() => null);
    return refs.filter(ref => ref.dataUrl).map(ref => ({
      role: ref.role,
      label: ref.label,
      target: ref.target || '',
      rect: ref.bbox || null,
      regionPhrase: regionPhrase(ref),
      base64: ref.dataUrl,
      mask_base64: maskFor(ref),
      seed_step: seedFor(ref)
    }));
  }

  // ── 여기부터 화면 ──────────────────────────────────────────────────────
  const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

  // container 안에 카드들을 그리고, 상태가 바뀌면 다시 그린다. 카드 자체는 상태를 갖지 않는다 —
  // 무엇이 붙어 있는지는 전부 store 안에만 있다(v1은 DOM의 file input이 진짜 상태였다).
  function mount(container, store, onStatus) {
    const setStatus = onStatus || (() => {});

    function pickFile(ref) {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = ALLOWED_TYPES.join(',');
      input.addEventListener('change', async () => {
        const file = input.files[0];
        if (!file) return;
        if (!ALLOWED_TYPES.includes(file.type)) {
          setStatus(`지원하지 않는 이미지 형식입니다(PNG/JPEG/WEBP만 가능): ${file.name}`);
          return;
        }
        const dataUrl = await MC.util.fileToDataUrl(file);
        store.set(s => ({ refs: s.refs.map(r => (r.key === ref.key ? Object.assign({}, r, { dataUrl }) : r)) }));
      });
      input.click();
    }

    function clearFile(ref) {
      store.set(s => ({ refs: s.refs.map(r => (r.key === ref.key ? Object.assign({}, r, { dataUrl: null }) : r)) }));
    }

    function render() {
      const state = store.get();
      const maxRefs = (MC.aiProviders[state.provider] || MC.aiProviders.local).capabilities.maxRefs;
      const filled = state.refs.filter(r => r.dataUrl).length;
      container.innerHTML = '';

      numbered(state.refs).forEach(({ ref, imageNum }) => {
        const card = document.createElement('div');
        card.className = 'wb2-ref' + (ref.dataUrl ? '' : ' empty');
        card.dataset.refKey = ref.key;
        card.style.setProperty('--tone', ref.tone);
        card.innerHTML = `
          <div class="wb2-ref-head">
            <span class="wb2-ref-label">${MC.util.escapeHtml(ref.label)}</span>
            <span class="wb2-ref-num" title="프롬프트에서 이 사진을 가리키는 번호">${imageNum || ''}</span>
          </div>
          <button type="button" class="wb2-ref-thumb" data-act="pick">${ref.dataUrl ? '' : '사진 붙이기'}</button>
          <input class="wb2-ref-target" placeholder="어디에? (예: 외벽)" value="${MC.util.escapeHtml(ref.target || '')}">
        `;
        if (ref.dataUrl) {
          card.querySelector('.wb2-ref-thumb').style.backgroundImage = `url(${ref.dataUrl})`;
        }
        card.querySelector('[data-act="pick"]').addEventListener('click', () => {
          if (ref.dataUrl) clearFile(ref); else pickFile(ref);
        });
        card.querySelector('.wb2-ref-target').addEventListener('input', e => {
          const target = e.target.value;
          store.set(s => ({ refs: s.refs.map(r => (r.key === ref.key ? Object.assign({}, r, { target }) : r)) }));
        });
        container.appendChild(card);
      });

      const note = document.createElement('div');
      note.className = 'wb2-muted wb2-ref-note';
      note.textContent = `참조 ${filled}장 연결됨 (이 모델은 최대 ${maxRefs}장)`;
      container.appendChild(note);
    }

    render();
    return store.on(render);
  }

  const api = { TONES, defaultRefs, suffixOf, regionPhrase, numbered, toRequestRefs, ALLOWED_TYPES, mount };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;   // Node 검사용
  else { root.MC = root.MC || {}; root.MC.aiRefs = api; }
})(typeof window !== 'undefined' ? window : globalThis);
