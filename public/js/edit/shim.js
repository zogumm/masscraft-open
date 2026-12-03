// AI수정 전용 페이지에서 레거시 워크벤치(edit-workbench.js)가 찾는 바깥 값들을 흉내 낸다.
// 원래 주인은 3단계(지도 캡처)·main.js·auth.js인데, 이 페이지엔 그 화면들이 없다(0단계_이식범위표.md 3장).
window.MC = window.MC || {};
MC.state = { screenshotDataUrl: null, renderDataUrl: null, editingCaptureId: null, massWalls: null, lastAiPrompt: '' };
MC.app = { goToStep() {} };
// ui/compare.js의 showCompare는 3단계 비교창 요소(compareAfter 등)를 찾아서 이 페이지에선 오류가 난다.
// 여기선 "고른 결과"만 기억한다 — 갤러리 저장·영상 만들기가 MC.state.renderDataUrl을 쓴다.
MC.compare = { showCompare(dataUrl) { MC.state.renderDataUrl = dataUrl; } };
MC.export = MC.export || {};   // 화면 버튼의 onclick="MC.export.xxx()"가 여길 본다 — 워크벤치가 채운다
MC.auth = {
  paidAiEnabled: false,
  async load() {
    try {
      const { user, paidAiEnabled } = await MC.api.get('/api/auth/me');
      this.paidAiEnabled = !!paidAiEnabled;
      return user;
    } catch { return null; }
  }
};
