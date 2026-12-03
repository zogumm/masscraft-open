// 검토·내보내기용 프롬프트 조립기.
// 공개판: 실제 AI 렌더 프롬프트 문장은 빼 두었다. 아래 빈칸에 자기 문장을 채워 쓰면 된다.
window.MC = window.MC || {};

(function () {
  // 계절별 문장 — 직접 채울 것
  const SEASON_LOCK = { '봄': '', '여름': '', '가을': '', '겨울': '' };

  // 스타일별 문장 — finalStyle을 직접 채울 것. seasonLocked는 시간·계절 문장을 붙일지 여부.
  const STYLE_META = {
    '포토리얼리스틱': { seasonLocked: true, finalStyle: '' },
    '건축 스케치': { seasonLocked: true, finalStyle: '' },
    '건축 모형': { seasonLocked: false, finalStyle: '' },
    '라인 드로잉': { seasonLocked: false, finalStyle: '' }
  };

  // state: { style, season, hour, address } — 화면에서 고른 값
  function buildLockPrompt(state) {
    const meta = STYLE_META[state.style] || STYLE_META['포토리얼리스틱'];
    const parts = [meta.finalStyle];
    if (meta.seasonLocked) parts.push(SEASON_LOCK[state.season] || '');
    return parts.filter(Boolean).join('\n\n');
  }

  MC.promptTemplates = { buildLockPrompt, SEASON_LOCK, STYLE_META };
})();
