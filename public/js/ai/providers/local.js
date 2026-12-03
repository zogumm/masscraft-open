// 로컬(ComfyUI/FLUX) 어댑터 — 이 모델에 붙이는 자동 문장을 여기가 소유한다.
// 공개판: 실제 문장은 빼 두었다. 아래 빈칸에 자기 문장을 채워 쓰면 된다.
// 레거시 워크벤치(ai/workbench-legacy.js)도 이 파일의 문장을 가져다 쓴다.
//
// DOM을 안 건드리는 순수 모듈이라 Node에서도 그대로 불러올 수 있다.
(function (root) {
  // 참조 카드 역할별 문장. '{region}' 자리에 "어디에 적용할지"가 들어간다.
  const ROLE_PHRASES = { material: '', environment: '', shape: '', shapeOnly: '' };
  // "+참조 추가"로 만든 카드가 쓰는 기본 문장
  const ROLE_PHRASE_DEFAULT = '';
  // 밑그림 종류별 머리말 — model: 3D 모델링 화면, render: 이미 사진처럼 렌더된 그림
  const INTROS = { model: '', render: '' };
  // 그 밖(흰 매스 캡처)의 머리말
  const INTRO_DEFAULT = '';

  function sameRect(a, b) {
    if (!a || !b) return false;
    const eps = 0.005;
    return Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps &&
           Math.abs(a.w - b.w) < eps && Math.abs(a.h - b.h) < eps;
  }

  // 이 모델이 실제로 할 수 있는 것 — 화면은 이 값만 보고 도구를 띄울지 말지 정한다.
  // promptMode:'auto' = 사용자가 프롬프트를 안 써도 위 문장들로 자동 조립한다.
  const capabilities = { masks: true, roles: true, maxRefs: 6, promptMode: 'auto' };

  // refs = 서버로 보낼 참조 배열 그대로 [{ role, label, rect, regionPhrase }, ...]
  function buildPrompt({ userPrompt = '', refs = [], baseKind = 'mass' }) {
    const lines = refs.map((ref, i) => {
      const imageNum = i + 2; // 이미지 1번은 항상 매스 원본 스크린샷
      // 형태 카드와 재질 카드를 같은 영역에 같이 물렸으면, 형태는 "모양만" 가져오는 문장을 쓴다.
      const roleKey = (ref.role === 'shape' && ref.rect &&
          refs.some(o => o !== ref && o.role.indexOf('material') === 0 && sameRect(o.rect, ref.rect)))
        ? 'shapeOnly' : ref.role;
      // 'material2'처럼 뒤에 숫자만 붙은 role은 끝자리를 떼고 같은 문구를 쓴다(재질 카드 여러 장 지원).
      const template = ROLE_PHRASES[roleKey] || ROLE_PHRASES[roleKey.replace(/\d+$/, '')] || ROLE_PHRASE_DEFAULT;
      return `이미지 ${imageNum}번(${ref.label}): ` + template.replace('{region}', ref.regionPhrase);
    });
    if (!lines.length) return userPrompt.trim();
    const head = userPrompt.trim();
    const intro = INTROS[baseKind] || INTRO_DEFAULT;
    return [head, intro, ...lines].filter(Boolean).join('\n\n');
  }

  // 서버 /api/ai-render가 받는 바디. 로컬만 마스크·시드를 실제로 쓴다.
  function buildRequest({ base, refs = [], promptText, options = {} }) {
    return {
      provider: 'local',
      mode: options.mode,
      screenshot_base64: base,
      references: refs,
      prompt_text: promptText,
      count: options.count,
      quality: options.quality,
      aspect_ratio: options.aspectRatio,
      resolution: options.resolution,
      mask_base64: options.maskDataUrl || null
    };
  }

  const api = {
    id: 'local', label: '로컬(무료)', capabilities, buildPrompt, buildRequest,
    // 레거시 워크벤치가 같은 문장을 쓰도록 내보낸다.
    phrases: { roles: ROLE_PHRASES, roleDefault: ROLE_PHRASE_DEFAULT, intros: INTROS, introDefault: INTRO_DEFAULT }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;   // Node 검사용
  else { root.MC = root.MC || {}; root.MC.aiProviders = root.MC.aiProviders || {}; root.MC.aiProviders.local = api; }
})(typeof window !== 'undefined' ? window : globalThis);
