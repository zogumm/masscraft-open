// 앱 진입점: 인증 게이트 처리, 단계 탭 전환, 각 모듈 초기화
window.MC = window.MC || {};

(function () {
  let engineInitialized = false;

  function showGate(which) {
    document.getElementById('authGate').style.display = which === 'auth' ? 'flex' : 'none';
    document.getElementById('pendingGate').style.display = which === 'pending' ? 'flex' : 'none';
    document.getElementById('appShell').style.display = which === 'app' ? 'block' : 'none';
  }

  function goToStep(step) {
    // 지도 위 전체화면 오버레이(Before/After 크게보기, AI 렌더 워크벤치)는 탭 패널과 별개로 떠있는
    // 요소라 탭을 눌러도 저절로 안 닫혔다 — 갤러리·AI수정 탭으로 넘어가도 이전 오버레이가 그대로
    // 남아있던 문제. 탭 전환은 항상 오버레이를 접고 탭 자체의 화면으로 돌아가는 것으로 취급한다.
    MC.export?.closeMainCompare?.();
    MC.export?.closeAiRenderOverlay?.();

    document.querySelectorAll('.step-tab').forEach(t => t.classList.toggle('active', t.dataset.step === String(step)));
    document.querySelectorAll('.step-panel').forEach(p => p.style.display = 'none');
    document.getElementById(`panelStep${step}`).style.display = 'block';

    document.getElementById('sidePanel').classList.toggle('wide-mode', Number(step) >= 4);
    document.getElementById('layerButtons').style.display = (step == 1) ? 'flex' : 'none';
    document.getElementById('appShell').classList.toggle('map-hidden', Number(step) >= 4);

    // 2026-11-26 그멩님 "바꿔": 3단계에 들어오면 캡처 전이라도 프롬프트를 먼저 채운다.
    // 비어 있거나 지난번 자동값 그대로일 때만 — 직접 고친 문장·캡처가 만든 문장은 안 덮는다.
    if (step == 3) {
      const box = document.getElementById('promptText');
      if (!box.value.trim() || box.value === box.dataset.auto) {
        try { box.value = box.dataset.auto = MC.export.buildPrompt(); } catch (e) { console.warn('프롬프트 미리 채우기 실패', e); }
      }
    }
    if (step == 4) MC.gallery.refreshMine();
    if (step == 5) MC.gallery.refreshAiEditPicker();
  }

  function wireStepTabs() {
    document.querySelectorAll('.step-tab').forEach(tab => {
      tab.addEventListener('click', () => goToStep(tab.dataset.step));
    });
  }

  function wireCaptureMode() {
    document.querySelectorAll('#captureModePicker .chip-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#captureModePicker .chip-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        MC.engine.setCaptureMode(btn.dataset.captureMode);
      });
    });
  }

  function wireSiteMode() {
    document.querySelectorAll('#siteModePicker .chip-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#siteModePicker .chip-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        MC.engine.setSiteMode(btn.dataset.siteMode);
      });
    });
  }

  async function enterApp(user) {
    document.getElementById('userNickname').textContent = user.nickname;
    document.getElementById('adminLink').style.display = user.role === 'admin' ? 'inline-flex' : 'none';
    showGate('app');

    if (!engineInitialized) {
      MC.engine.init();
      MC.view2.wireUI();
      MC.campath.wireUI();
      MC.export.wireCompareDrag();
      MC.export.wireRenderUpload();
      MC.export.wireAiRefInputs();
      MC.export.wireAiRefDrag();
      MC.gallery.wireUI();
      wireStepTabs();
      wireCaptureMode();
      wireSiteMode();
      MC.engine.setCaptureMode('현재뷰');
      MC.engine.setSiteMode('select');
      engineInitialized = true;
    }
  }

  async function refreshAuthState() {
    const user = await MC.auth.fetchMe();
    if (!user) { showGate('auth'); return; }
    if (user.role === 'pending') { showGate('pending'); return; }
    await enterApp(user);
  }

  document.getElementById('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const email = document.getElementById('loginEmail').value.trim();
    const nickname = document.getElementById('loginNickname').value.trim();
    const purpose = document.getElementById('loginPurpose').value.trim();
    const password = document.getElementById('loginPassword').value;
    try {
      await MC.auth.login(email, nickname, purpose, password);
      await refreshAuthState();
    } catch (err) {
      alert('로그인 실패: ' + err.message);
    }
  });

  document.getElementById('pendingLogoutBtn').addEventListener('click', async () => {
    await MC.auth.logout();
    showGate('auth');
  });

  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await MC.auth.logout();
    location.reload();
  });

  MC.app = { goToStep, showGate };

  refreshAuthState();
})();
