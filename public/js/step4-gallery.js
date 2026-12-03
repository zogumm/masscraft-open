// 4단계: 내 갤러리 · 커뮤니티 쇼케이스 · 설문
window.MC = window.MC || {};

(function () {
  let selectedRating = 0;

  function imgSrc(capture) { return capture.render_image_path || capture.screenshot_path; }

  function cardHtml(capture, opts) {
    const meta = [capture.zone_name, capture.floors ? `${capture.floors}층` : null, capture.style]
      .filter(Boolean).join(' · ');
    const author = opts.showAuthor ? `<div class="card-meta">by ${escapeHtml(capture.author_nickname || '')}</div>` : '';
    return `
      <div class="gallery-card" data-id="${capture.id}">
        <img src="${imgSrc(capture)}" alt="캡처 이미지" loading="lazy">
        <div class="card-body">
          <div class="card-title">${escapeHtml(capture.title || capture.address || '제목 없음')}</div>
          <div class="card-meta">${escapeHtml(meta)}</div>
          ${author}
        </div>
        ${opts.mineActions ? `
          <div class="card-actions">
            <button class="pub-toggle ${capture.is_public ? 'pub-on' : ''}" data-id="${capture.id}" data-public="${capture.is_public}">${capture.is_public ? '공개중' : '비공개'}</button>
            <button class="trash-btn" data-id="${capture.id}">휴지통</button>
            <button class="reedit-btn" data-id="${capture.id}">AI로 재수정</button>
          </div>` : ''}
      </div>`;
  }

  const escapeHtml = MC.util.escapeHtml;

  async function refreshMine() {
    const el = document.getElementById('galleryMine');
    try {
      const { captures } = await MC.api.get('/api/captures/mine');
      if (!captures.length) {
        el.innerHTML = '<div class="gallery-empty">아직 저장한 캡처가 없습니다.<br>3단계에서 화면을 캡처하고 저장해보세요.</div>';
        return;
      }
      el.innerHTML = `<div class="gallery-grid">${captures.map(c => cardHtml(c, { mineActions: true })).join('')}</div>`;
      wireMineActions(el);
    } catch (err) {
      el.innerHTML = `<div class="gallery-empty">불러오기 실패: ${escapeHtml(err.message)}</div>`;
    }
  }

  function wireMineActions(container) {
    container.querySelectorAll('.pub-toggle').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const nextPublic = btn.dataset.public !== 'true';
        try {
          await MC.api.patch(`/api/captures/${id}`, { is_public: nextPublic });
          refreshMine();
        } catch (err) {
          alert('변경 실패: ' + err.message);
        }
      });
    });
    container.querySelectorAll('.trash-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('휴지통으로 이동할까요? 목록에서 사라집니다.')) return;
        try {
          await MC.api.del(`/api/captures/${btn.dataset.id}`);
          refreshMine();
        } catch (err) {
          alert('삭제 실패: ' + err.message);
        }
      });
    });
    container.querySelectorAll('.reedit-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        MC.app.goToStep(5);
        MC.export.openAiRenderOverlayForCapture(btn.dataset.id);
      });
    });
  }

  async function refreshPublic() {
    const el = document.getElementById('galleryPublic');
    try {
      const { captures } = await MC.api.get('/api/gallery');
      if (!captures.length) {
        el.innerHTML = '<div class="gallery-empty">아직 공개된 쇼케이스가 없습니다.</div>';
        return;
      }
      el.innerHTML = `<div class="gallery-grid">${captures.map(c => cardHtml(c, { showAuthor: true })).join('')}</div>`;
    } catch (err) {
      el.innerHTML = `<div class="gallery-empty">불러오기 실패: ${escapeHtml(err.message)}</div>`;
    }
  }

  // 5단계(AI 수정): 내 캡처를 고르면 바로 재수정 오버레이를 연다 — 공개/휴지통 버튼 없이 카드 전체가 클릭 대상.
  async function refreshAiEditPicker() {
    const el = document.getElementById('aiEditPicker');
    try {
      const { captures } = await MC.api.get('/api/captures/mine');
      if (!captures.length) {
        el.innerHTML = '<div class="gallery-empty">아직 저장한 캡처가 없습니다.<br>3단계에서 화면을 캡처하고 저장해보세요.</div>';
        return;
      }
      el.innerHTML = `<div class="gallery-grid">${captures.map(c => `
        <div class="gallery-card ai-edit-card" data-id="${c.id}">
          <img src="${imgSrc(c)}" alt="캡처 이미지" loading="lazy">
          <div class="card-body">
            <div class="card-title">${escapeHtml(c.title || c.address || '제목 없음')}</div>
            <div class="card-meta">${escapeHtml([c.zone_name, c.floors ? `${c.floors}층` : null, c.style].filter(Boolean).join(' · '))}</div>
          </div>
        </div>`).join('')}</div>`;
      el.querySelectorAll('.ai-edit-card').forEach(card => {
        card.addEventListener('click', () => MC.export.openAiRenderOverlayForCapture(card.dataset.id));
      });
    } catch (err) {
      el.innerHTML = `<div class="gallery-empty">불러오기 실패: ${escapeHtml(err.message)}</div>`;
    }
  }

  // 5단계(AI 수정) "내 이미지 올리기" — 지도·매스 단계를 건너뛰고 파일을 바로 캡처로 저장한 뒤
  // 그 캡처의 AI 재수정 오버레이를 연다. prompt_text는 서버가 필수로 요구해서 공백 한 칸을
  // 보낸다(실제 프롬프트는 오버레이 안에서 사용자가 쓴다).
  const AI_UPLOAD_ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

  function webpToJpeg(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; // 투명한 곳이 JPEG에서 검게 되지 않게
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.onerror = reject;
      img.src = dataUrl;
    });
  }

  async function uploadImage(file) {
    if (!file) return;
    if (!AI_UPLOAD_ALLOWED_TYPES.includes(file.type)) {
      alert('지원하지 않는 이미지 형식입니다(PNG/JPEG/WEBP만 가능): ' + file.name);
      return;
    }
    try {
      let dataUrl = await MC.util.fileToDataUrl(file, MC.util.BASE_FILE_MAX_DIMENSION);
      // Veo(영상)는 PNG/JPEG만 받는다. 작은 WEBP는 fileToDataUrl이 원본 그대로 돌려주므로 여기서 바꾼다.
      if (dataUrl.startsWith('data:image/webp')) dataUrl = await webpToJpeg(dataUrl);
      const { capture } = await MC.api.post('/api/captures', {
        title: file.name.replace(/\.[^.]+$/, ''),
        prompt_text: ' ',
        screenshot_base64: dataUrl
      });
      await refreshAiEditPicker();
      MC.export.openAiRenderOverlayForCapture(capture.id);
    } catch (err) {
      alert('업로드 실패: ' + err.message);
    }
  }

  async function submitSurvey() {
    if (!selectedRating) { alert('별점을 선택해주세요.'); return; }
    const comment = document.getElementById('surveyComment').value.trim();
    try {
      await MC.api.post('/api/survey', { rating: selectedRating, comment });
      alert('소중한 의견 감사합니다!');
      document.getElementById('surveyComment').value = '';
      selectedRating = 0;
      updateStars();
    } catch (err) {
      alert('제출 실패: ' + err.message);
    }
  }

  function updateStars() {
    document.querySelectorAll('#ratingRow .star').forEach(s => {
      s.classList.toggle('on', parseInt(s.dataset.rating, 10) <= selectedRating);
    });
  }

  // 갤러리 카드 이미지를 더블클릭하면 라이트박스로 원본 크기로 본다. 카드는 refreshMine/
  // refreshPublic/refreshAiEditPicker가 매번 innerHTML을 새로 그리므로, 카드마다 리스너를
  // 다는 대신 galleryView 컨테이너 3개에 한 번씩만 위임 리스너를 단다.
  function wireLightbox() {
    document.querySelectorAll('.gallery-view').forEach(view => {
      view.addEventListener('dblclick', e => {
        if (e.target.tagName !== 'IMG' || !e.target.closest('.gallery-card')) return;
        document.getElementById('imgLightboxImg').src = e.target.src;
        document.getElementById('imgLightbox').showModal();
      });
    });
  }

  function wireUI() {
    wireLightbox();
    document.querySelectorAll('.gallery-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.gallery-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        document.querySelectorAll('.gallery-view').forEach(v => v.style.display = 'none');
        const key = tab.dataset.gtab;
        document.getElementById(key === 'mine' ? 'galleryMine' : key === 'public' ? 'galleryPublic' : 'gallerySurvey').style.display = 'block';
        if (key === 'mine') refreshMine();
        if (key === 'public') refreshPublic();
      });
    });

    document.querySelectorAll('#ratingRow .star').forEach(star => {
      star.addEventListener('click', () => {
        selectedRating = parseInt(star.dataset.rating, 10);
        updateStars();
      });
    });
  }

  MC.gallery = { refreshMine, refreshPublic, refreshAiEditPicker, uploadImage, submitSurvey, wireUI };
})();
