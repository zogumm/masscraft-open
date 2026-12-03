// AI수정 페이지 — Codex·Gemini로 보낼 "위치 표시 사진 + 문장"을 만든다(마스크를 못 받는 모델용).
// 순수 계산(원근·문장)은 DOM 없이 Node에서 검사한다(compose.check.js). 그리기(drawMarker)만 캔버스를 쓴다.
// 근거: docs/v2/2026-10-26_AI수정페이지/최종계획.md, 2026-10-26 원근 시험(prompt/적용/AI수정_시험_1026/합성문장_시험).
(function (root) {
  // AI용 고정 원색 — 화면용 레이어 색과 별개. 색만으로 구분하지 않게 번호(L1…)를 같이 쓴다.
  const PALETTE = [
    { name: '빨강', hex: '#ff1a1a' }, { name: '파랑', hex: '#1a6dff' }, { name: '노랑', hex: '#ffd400' },
    { name: '초록', hex: '#00c853' }, { name: '보라', hex: '#a020f0' }, { name: '주황', hex: '#ff7a00' }
  ];
  const pc = v => Math.round(v * 100);

  // ── 원근 ── 좌표는 사진 비율(0~1). 선 = [{x,y},{x,y}]. 가로·세로 비율이 다른 사진이라 픽셀(W,H)로 바꿔 계산한다.
  function yAt(line, x, W, H) {        // 선을 연장했을 때 x(비율)에서의 y(비율)
    const [p, q] = line, dx = (q.x - p.x) * W;
    if (Math.abs(dx) < 1e-9) return null;
    const s = ((q.y - p.y) * H) / dx;
    return (p.y * H + s * (x - p.x) * W) / H;
  }
  function intersect(l1, l2, W, H) {   // 두 선(연장)의 교점, 평행하면 null
    const [a, b] = l1.map(p => ({ x: p.x * W, y: p.y * H })), [c, d] = l2.map(p => ({ x: p.x * W, y: p.y * H }));
    const den = (a.x - b.x) * (c.y - d.y) - (a.y - b.y) * (c.x - d.x);
    if (Math.abs(den) < 1e-6) return null;
    const t = ((a.x - c.x) * (c.y - d.y) - (a.y - c.y) * (c.x - d.x)) / den;
    return { x: (a.x + t * (b.x - a.x)) / W, y: (a.y + t * (b.y - a.y)) / H };
  }

  // datum = { eave, base, floor?, side?, neighborM?, newM? } (선들은 옆 건물 정면에 그은 것)
  // target = 새 건물이 들어갈 범위 {x, w} (비율)
  // 반환: 목표선(새 건물 자리에서의 처마·층·바닥 y 함수), 눈높이, 오른쪽 소실점, 옆면 판단
  function perspective(datum, target, W, H) {
    if (!datum || !datum.eave || !datum.base) return null;
    const vpL = intersect(datum.eave, datum.base, W, H);   // 정면 수평선들이 모이는 점
    const horizon = vpL ? vpL.y : null;                      // 수평 카메라 가정: 소실점 높이 = 눈높이
    const k = (datum.neighborM > 0 && datum.newM > 0) ? datum.newM / datum.neighborM : 1;
    const base = x => yAt(datum.base, x, W, H);
    const eaveN = x => yAt(datum.eave, x, W, H);
    // 높이 옮기기: 같은 정면 평면이면 바닥선에서 처마선까지의 높이를 k배 — 원근은 두 선이 이미 품고 있다
    const lines = {
      eave: x => base(x) + k * (eaveN(x) - base(x)),
      base,
      floor: datum.floor ? (x => yAt(datum.floor, x, W, H)) : null
    };
    let vpR = null, sideView = null;
    if (datum.side && horizon != null) {
      vpR = intersect(datum.side, [{ x: 0, y: horizon }, { x: 1, y: horizon }], W, H);
      if (vpR) {
        const cx = target.x + target.w / 2;
        if (Math.abs(vpR.x - cx) < target.w * 0.3) sideView = 'front';
        else sideView = vpR.x < cx ? 'left' : 'right';   // 소실점 오른쪽에 있는 건물은 왼쪽 옆벽이 보인다
      }
    }
    return { vpL, horizon, k, lines, vpR, sideView };
  }

  // ── 문장 ── 첨부 순서: 1 원본 → 2 위치 표시(레이어·기준선 있을 때) → 3.. 보내는 참조 카드
  // 공개판: 영역·참조·원근 정보를 문장으로 풀어 쓰는 실제 프롬프트 조립은 빼 두었다.
  // 지금은 사용자가 쓴 문장만 그대로 돌려준다. 받는 값은 그대로이니 여기에 자기 문장 조립을 채워 쓰면 된다.
  // layers: [{name,bbox,refs}] (보이는 것만, 화면 순서) / sent: 보내는 카드 [{key,label,target,use}] / persp: perspective() 결과
  function buildPrompt({ userText }) {
    return userText || '';
  }

  // ── 그리기(브라우저) ── 원본 크기 캔버스에 레이어 칠·외곽·번호표 + 원근 기준선
  function drawMarker(ctx, W, H, { layers, persp, datum, target }) {
    const fs = Math.max(22, Math.round(W / 60));
    ctx.font = `bold ${fs}px "Malgun Gothic", sans-serif`;
    layers.forEach((l, i) => {
      const c = PALETTE[i % PALETTE.length];
      const t = document.createElement('canvas'); t.width = W; t.height = H;
      const tc = t.getContext('2d');
      tc.drawImage(l.mask, 0, 0, W, H);
      tc.globalCompositeOperation = 'source-in'; tc.fillStyle = c.hex; tc.fillRect(0, 0, W, H);
      ctx.globalAlpha = 0.35; ctx.drawImage(t, 0, 0); ctx.globalAlpha = 1;
      const b = l.bbox;
      ctx.strokeStyle = c.hex; ctx.lineWidth = Math.max(6, W / 220);
      ctx.strokeRect(b.x * W, b.y * H, b.w * W, b.h * H);
      const label = `L${i + 1}`, tx = Math.min(b.x * W + 6, W - fs * 3), ty = Math.max(b.y * H + 6, 6);
      ctx.fillStyle = '#000'; ctx.fillRect(tx, ty, fs * 1.9, fs * 1.3);
      ctx.fillStyle = c.hex; ctx.fillText(label, tx + 6, ty + fs);
    });
    if (!persp) return;
    const seg = (fn, xa, xb, col, dash, width) => {
      ctx.strokeStyle = col; ctx.lineWidth = width; ctx.setLineDash(dash);
      ctx.beginPath(); ctx.moveTo(xa * W, fn(xa) * H); ctx.lineTo(xb * W, fn(xb) * H); ctx.stroke(); ctx.setLineDash([]);
    };
    const tag = (txt, x, y, col) => { ctx.fillStyle = '#000'; ctx.fillRect(x * W + 8, y * H - fs, fs * txt.length * 0.95, fs * 1.25); ctx.fillStyle = col; ctx.fillText(txt, x * W + 12, y * H + 2); };
    const x0 = target.x, x1 = target.x + target.w;
    const sets = [['eave', '#ffd400', '처마선'], ['floor', '#00e5ff', '층선'], ['base', '#ff8c00', '바닥선']];
    sets.forEach(([k, col, name]) => {
      const fn = persp.lines[k]; if (!fn) return;
      const src = datum[k];                                // 옆 건물 위에 그은 실제선(얇게)
      if (src) seg(x => yAt(src, x, W, H), Math.min(src[0].x, src[1].x), Math.max(src[0].x, src[1].x), col, [], Math.max(3, W / 600));
      seg(fn, x0, x1, col, [W / 80, W / 110], Math.max(6, W / 280));   // 새 건물 목표선(점선)
      tag(name, x1, fn(x1), col);
    });
    if (persp.horizon != null && persp.horizon > 0 && persp.horizon < 1) {
      seg(() => persp.horizon, 0.02, Math.max(0.05, x0 - 0.02), '#ffffff', [W / 100, W / 120], Math.max(3, W / 500));
    }
  }

  const api = { PALETTE, yAt, intersect, perspective, buildPrompt, drawMarker };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.MC = root.MC || {}; root.MC.editCompose = api; }
})(typeof window !== 'undefined' ? window : globalThis);
