// Before/After 비교 슬라이더 — step3-export.js에서 그대로 떼어냈다(설계문서 B5: "양쪽에서
// 쓰이므로 공용으로 승격"). AI 워크벤치도 결과 이미지를 여기로 띄우기 때문에, 파일이
// 쪼개진 뒤에도 두 파일이 같은 함수를 봐야 한다. 내용은 옮기기 전과 한 글자도 다르지 않다.
window.MC = window.MC || {};

(function () {
  // wrap/handle의 id와, 그 안에서 드래그 기준이 되는 .compare-inner 요소를 받아 하나의 비교
  // 위젯을 드래그 가능하게 만든다. 사이드바의 작은 위젯과 지도 위 큰 오버레이가 이 함수를 공유한다
  // (querySelector('.compare-inner')를 그냥 쓰면 두 위젯 모두 같은 클래스라 항상 첫 번째만 잡힌다).
  function wireOneCompareDrag(wrapId, handleId, innerEl) {
    const wrap = document.getElementById(wrapId);
    const handle = document.getElementById(handleId);
    if (!wrap || !handle || !innerEl) return;
    let dragging = false;

    function setSplit(pct) {
      pct = Math.min(96, Math.max(4, pct));
      wrap.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
      handle.style.left = pct + '%';
    }

    function onMove(clientX) {
      const rect = innerEl.getBoundingClientRect();
      setSplit(((clientX - rect.left) / rect.width) * 100);
    }

    // preventDefault 없이 드래그하면 브라우저의 텍스트 드래그-선택이 같이 발동해서
    // 파란 선택 하이라이트가 화면 전체를 뒤덮는다.
    handle.addEventListener('mousedown', e => { dragging = true; e.preventDefault(); });
    window.addEventListener('mousemove', e => { if (dragging) onMove(e.clientX); });
    window.addEventListener('mouseup', () => { dragging = false; });
    handle.addEventListener('touchstart', () => { dragging = true; }, { passive: true });
    window.addEventListener('touchmove', e => { if (dragging) onMove(e.touches[0].clientX); }, { passive: true });
    window.addEventListener('touchend', () => { dragging = false; });
  }

  function wireCompareDrag() {
    wireOneCompareDrag('compareBeforeWrap', 'compareHandle', document.getElementById('compareWrap')?.querySelector('.compare-inner'));
    wireOneCompareDrag('mainCompareBeforeWrap', 'mainCompareHandle', document.getElementById('mainCompareOverlay')?.querySelector('.compare-inner'));
  }

  // Before/After 이미지를 사이드바 작은 위젯 + 지도 위 큰 오버레이 양쪽에 동시에 반영하고,
  // 큰 오버레이를 자동으로 띄운다. wireRenderUpload/renderAiResultGrid가 공통으로 쓴다.
  function showCompare(afterDataUrl) {
    MC.state.renderDataUrl = afterDataUrl;
    const beforeUrl = MC.state.screenshotDataUrl;
    document.getElementById('compareAfter').src = afterDataUrl;
    document.getElementById('mainCompareAfter').src = afterDataUrl;
    if (beforeUrl) {
      document.getElementById('compareBefore').src = beforeUrl;
      document.getElementById('mainCompareBefore').src = beforeUrl;
    }
    // 이전 비교에서 드래그해둔 슬라이더 위치가 새 비교에도 그대로 남아있던 문제 — 새 비교를 띄울 때마다
    // 항상 50%(반반)로 되돌린다.
    ['compareBeforeWrap', 'mainCompareBeforeWrap'].forEach(id => { const el = document.getElementById(id); if (el) el.style.clipPath = 'inset(0 50% 0 0)'; });
    ['compareHandle', 'mainCompareHandle'].forEach(id => { const el = document.getElementById(id); if (el) el.style.left = '50%'; });
    document.getElementById('compareWrap').style.display = 'block';
    openMainCompare();
  }

  function openMainCompare() {
    if (!MC.state.renderDataUrl) return;
    document.getElementById('mainCompareOverlay').style.display = 'block';
  }

  function closeMainCompare() {
    document.getElementById('mainCompareOverlay').style.display = 'none';
  }

  MC.compare = { wireCompareDrag, showCompare, openMainCompare, closeMainCompare };
})();
