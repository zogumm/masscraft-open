const express = require('express');
const requireAuth = require('../middleware/requireAuth');
const requireApproved = require('../middleware/requireApproved');

const router = express.Router();
router.use(requireAuth, requireApproved);

// V-World의 search/wfs/wms 엔드포인트는 CORS 헤더를 내려주지 않아 브라우저에서 직접 호출하면
// 차단된다 (WMTS 타일만 예외적으로 CORS 허용됨). 서버가 대신 호출해 그대로 전달한다.
//
// WFS는 Referer 헤더가 없으면 (값과 무관하게) INCORRECT_KEY로 거부한다 — 실측 확인, GetCapabilities처럼
// 데이터 조회가 아닌 요청도 동일하게 막힘. Node의 fetch()는 브라우저와 달리 Referer를 자동으로 안 보내므로
// 명시적으로 채워준다. search/wms는 없어도 되지만 굳이 나눌 이유가 없어 전체에 적용한다.
async function proxy(targetPath, req, res) {
  const params = new URLSearchParams(req.query);
  const url = `https://api.vworld.kr/req/${targetPath}?${params}`;
  try {
    // 점검 23번: V-World가 응답을 안 주면 요청이 끝없이 매달려 화면이 "검색 중"에서 멈췄다 — 20초에 끊는다.
    const upstream = await fetch(url, { headers: { Referer: 'http://localhost:4000/' }, signal: AbortSignal.timeout(20000) });
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.status(upstream.status);
    const contentType = upstream.headers.get('content-type');
    if (contentType) res.setHeader('Content-Type', contentType);
    res.send(buf);
  } catch (err) {
    res.status(502).json({ error: 'V-World 요청 실패: ' + err.message });
  }
}

router.get('/search', (req, res) => proxy('search', req, res));
router.get('/wfs', (req, res) => proxy('wfs', req, res));
router.get('/wms', (req, res) => proxy('wms', req, res));

module.exports = router;
