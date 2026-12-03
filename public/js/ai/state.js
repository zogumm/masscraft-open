// AI 워크벤치의 상태를 담는 그릇 하나. v1은 모듈 전역 let이 40개쯤 흩어져 있어서, 무엇이
// 언제 바뀌는지 추적이 안 되고 한 곳을 고치면 다른 곳이 깨졌다(설계문서 B2).
//
// 프레임워크는 안 쓴다. 필요한 건 세 가지뿐이다: 지금 값 읽기(get), 일부만 바꾸기(set),
// 바뀌면 알림 받기(on). 새 객체로 갈아끼우므로 이전 값과 참조 비교만으로 변화 감지가 된다.
//
// 저장하지 않는다 — localStorage에 넣으면 어제 붙여둔 참조가 오늘 되살아나 "왜 이게 껴 있지"가
// 된다(설계문서 4절). 카메라 경로처럼 정말 필요한 것만 각자 저장한다.
//
// DOM을 안 건드리는 순수 모듈이라 Node에서 그대로 검사할 수 있다(ai/state.check.js).
(function (root) {
  function createStore(initial) {
    let state = Object.assign({}, initial);
    const subscribers = new Set();

    function get() {
      return state;
    }

    // patch는 바꿀 칸만 담은 객체이거나, 지금 상태를 받아 그런 객체를 돌려주는 함수다.
    function set(patch) {
      const next = typeof patch === 'function' ? patch(state) : patch;
      if (!next) return state;
      const prev = state;
      // 실제로 값이 달라진 칸이 하나도 없으면 알리지 않는다 — 안 그러면 구독자가 다시 set을
      // 부르는 흔한 패턴에서 무한히 돈다.
      const changed = Object.keys(next).some(k => prev[k] !== next[k]);
      if (!changed) return state;
      state = Object.assign({}, prev, next);
      subscribers.forEach(fn => fn(state, prev));
      return state;
    }

    // 돌려받은 함수를 부르면 구독이 끊긴다.
    function on(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    }

    return { get, set, on };
  }

  // 설계문서 4절의 상태 모양. 화면을 처음 열 때와 "처음부터 다시" 할 때 같은 값에서 시작한다.
  function initialState() {
    return {
      base: { dataUrl: null, kind: 'mass' },   // kind: mass(지도 캡처) | model(불러온 3D) | render(이미 렌더된 것)
      provider: 'local',
      prompt: '',      // 사용자가 직접 쓴 문장. 로컬은 여기에 자동문장이 더 붙고, 클라우드는 이것만 간다.
      refs: [],        // 참조 카드 [{ key, role, label, target, dataUrl, rect, regionPhrase }]
      regions: [],     // 영역 레이어 [{ id, keys:[카드 key], bbox, pts|raster, name, tone, locked, hidden }]
      options: {
        mode: 'preserve-shape',
        quality: 'medium',
        count: 1,
        aspectRatio: 'auto',
        resolution: '1k',
        enhanceSurroundings: false
      },
      result: []       // 생성된 이미지 dataUrl 목록. 하나를 고르면 그게 다음 base가 된다(체이닝).
    };
  }

  const api = { createStore, initialState };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;   // Node 검사용
  else { root.MC = root.MC || {}; root.MC.aiStateModule = api; }
})(typeof window !== 'undefined' ? window : globalThis);
