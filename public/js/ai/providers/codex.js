// Codex(이 컴퓨터의 Codex CLI, ChatGPT 구독) 어댑터 — AI수정 전용 페이지(edit.html)용. 마스크는 못 받는다.
// 영역은 마스크 대신 "색·번호를 칠한 위치 표시 사진"으로 보낸다(docs/v2/2026-10-26_AI수정페이지/최종계획.md).
// 참조사진은 서버가 codex_use_refs:true일 때만 쓴다(server/routes/ai-render.js). gemini.js를 본떠 만들었다.
//
// DOM을 안 건드리는 순수 모듈이라 Node에서 그대로 검사할 수 있다(ai/providers.check.js).
(function (root) {
  // maxRefs 8 = server/routes/ai-render.js의 MAX_CLOUD_REFERENCES와 같은 값이어야 한다.
  const capabilities = { masks: false, roles: true, maxRefs: 8, promptMode: 'user' };

  // promptMode:'user' — 쓴 문장만 그대로. 서버가 영문 역할 지도로 번호를 매긴다.
  function buildPrompt({ userPrompt = '' }) {
    return userPrompt.trim();
  }

  function buildRequest({ base, refs = [], promptText, options = {} }) {
    return {
      provider: 'codex',
      mode: options.mode,
      screenshot_base64: base,
      // 마스크·시드를 못 쓰는 모델이므로 보내지 않는다. 보내봐야 무시되는데 남겨두면
      // "보냈으니 됐겠지"라는 착각을 만든다(v1이 그래서 하루를 잃었다).
      references: refs.map(({ mask_base64, seed_step, ...rest }) => rest),
      prompt_text: promptText,
      count: options.count,
      quality: options.quality,
      aspect_ratio: options.aspectRatio,
      resolution: options.resolution,
      mask_base64: null
    };
  }

  const api = { id: 'codex', label: 'Codex(무료)', capabilities, buildPrompt, buildRequest };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;   // Node 검사용
  else { root.MC = root.MC || {}; root.MC.aiProviders = root.MC.aiProviders || {}; root.MC.aiProviders.codex = api; }
})(typeof window !== 'undefined' ? window : globalThis);
