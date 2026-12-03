// 공용 fetch 래퍼 — 세션 쿠키를 항상 포함하고 JSON을 다룬다.
window.MC = window.MC || {};

MC.api = {
  async _req(method, url, body) {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(url, opts);
    let data = null;
    try { data = await res.json(); } catch { /* 본문 없음 */ }
    if (!res.ok) {
      const err = new Error((data && data.error) || `요청 실패 (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  },
  get(url) { return this._req('GET', url); },
  post(url, body) { return this._req('POST', url, body ?? {}); },
  patch(url, body) { return this._req('PATCH', url, body ?? {}); },
  del(url) { return this._req('DELETE', url); }
};
