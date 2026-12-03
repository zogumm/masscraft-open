// 여러 파일에 따로 있던 작은 공용 함수 모음(설계문서 2단계 — B1). 프레임워크 없음, 순서만
// 다른 스크립트보다 앞서 로드되면 된다(index.html/admin.html에서 가장 먼저).
// 주의: public/js/cesium-engine.js의 setStatus($('statusBar').textContent = msg)는 이것과
// 다르다(null 가드 없음) — v2 범위 밖 파일이라 의도적으로 그대로 두고 합치지 않았다.
window.MC = window.MC || {};

(function () {
  function setStatus(msg) {
    const el = document.getElementById('statusBar');
    if (el) el.textContent = msg;
  }

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // 참조를 많이 붙여도 느려지지 않게, 원본 사진이 이보다 크면 캔버스로 줄여서 보낸다 —
  // 참조 하나하나가 로컬 ComfyUI에서 VAE 인코딩되는 비용이 원본 해상도에 비례해서 붙기 때문.
  const REF_MAX_DIMENSION = 1280;
  // "파일에서 불러오기"(모델링 화면)는 이 크기가 그대로 생성 해상도가 되므로 참조 카드보다 크게 둔다.
  const BASE_FILE_MAX_DIMENSION = 2048;

  // 고른 파일을 data URL로 바꾼다. 긴 변이 maxDim보다 크면 캔버스로 줄인다(줄일 때만 JPEG로
  // 다시 인코딩되고, 줄일 필요가 없으면 원본 바이트가 그대로 나간다).
  // v1 워크벤치와 v2가 같은 함수를 써야 서버로 가는 바이트가 같다 — 골든 요청 비교의 전제다.
  function fileToDataUrl(file, maxDim) {
    maxDim = maxDim || REF_MAX_DIMENSION;
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          if (scale === 1) { resolve(reader.result); return; }
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          // 점검 22번: JPEG엔 투명이 없어 투명 PNG를 줄이면 투명한 곳이 검게 됐다 — 흰 바탕을 먼저 깐다
          // (불투명한 사진은 그림이 바탕을 다 덮으므로 결과 바이트가 그대로다).
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.88));
        };
        // 점검 22번: 깨진 이미지는 빈 이벤트로 거부돼 "업로드 실패: undefined"로만 보였다.
        img.onerror = () => reject(new Error(`이미지를 열 수 없습니다(깨진 파일일 수 있음): ${(file && file.name) || ''}`));
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  MC.util = { setStatus, escapeHtml, fileToDataUrl, REF_MAX_DIMENSION, BASE_FILE_MAX_DIMENSION };
})();
