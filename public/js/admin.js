// 관리자 대시보드: 승인 대기 목록, 전체 사용자, 설문 결과, 통계 초기화
(function () {
  const escapeHtml = MC.util.escapeHtml;
  function fmtDate(s) { return s ? s.replace('T', ' ').slice(0, 16) : '-'; }

  async function guardAdmin() {
    try {
      const { user } = await MC.api.get('/api/auth/me');
      if (user.role !== 'admin') { location.href = 'index.html'; return null; }
      return user;
    } catch {
      location.href = 'index.html';
      return null;
    }
  }

  async function loadPending() {
    const tbody = document.querySelector('#pendingTable tbody');
    const { users } = await MC.api.get('/api/admin/users?status=pending');
    if (!users.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-row">승인 대기 중인 사용자가 없습니다.</td></tr>';
      return;
    }
    tbody.innerHTML = users.map(u => `
      <tr>
        <td>${escapeHtml(u.email)}</td>
        <td>${escapeHtml(u.nickname)}</td>
        <td>${escapeHtml(u.purpose || '-')}</td>
        <td>${fmtDate(u.created_at)}</td>
        <td><button class="approve-btn" data-id="${u.id}">승인</button></td>
      </tr>`).join('');

    tbody.querySelectorAll('.approve-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = '처리 중...';
        try {
          await MC.api.post(`/api/admin/users/${btn.dataset.id}/approve`);
          await loadPending();
          await loadAllUsers();
        } catch (err) {
          alert('승인 실패: ' + err.message);
          btn.disabled = false;
          btn.textContent = '승인';
        }
      });
    });
  }

  async function loadAllUsers() {
    const tbody = document.querySelector('#allUsersTable tbody');
    const { users } = await MC.api.get('/api/admin/users');
    if (!users.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-row">사용자가 없습니다.</td></tr>';
      return;
    }
    tbody.innerHTML = users.map(u => `
      <tr>
        <td>${escapeHtml(u.email)}</td>
        <td>${escapeHtml(u.nickname)}</td>
        <td><span class="role-badge ${u.role}">${u.role}</span></td>
        <td>${fmtDate(u.created_at)}</td>
        <td>${u.has_password ? `있음 <button class="reset-pw-btn" data-id="${u.id}" data-email="${escapeHtml(u.email)}">초기화</button>` : '아직 없음(다음 로그인 때 정함)'}</td>
      </tr>`).join('');

    // 점검 24번: 비밀번호를 잊은 직원 — 지우면 다음 로그인 때 그 사람이 새로 정한다.
    tbody.querySelectorAll('.reset-pw-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm(`${btn.dataset.email}의 비밀번호를 지울까요?\n그 사람이 다음에 로그인할 때 새 비밀번호를 정합니다.`)) return;
        try {
          await MC.api.post(`/api/admin/users/${btn.dataset.id}/reset-password`);
          await loadAllUsers();
        } catch (err) {
          alert('초기화 실패: ' + err.message);
        }
      });
    });
  }

  async function loadSurveys() {
    const tbody = document.querySelector('#surveyTable tbody');
    const { surveys, avgRating, total } = await MC.api.get('/api/admin/surveys');
    document.getElementById('statAvg').textContent = avgRating ? Number(avgRating).toFixed(1) : '-';
    document.getElementById('statTotal').textContent = total || 0;

    if (!surveys.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-row">아직 설문 응답이 없습니다.</td></tr>';
      return;
    }
    tbody.innerHTML = surveys.map(s => `
      <tr>
        <td>${escapeHtml(s.nickname)}</td>
        <td>${'★'.repeat(s.rating)}${'☆'.repeat(5 - s.rating)}</td>
        <td>${escapeHtml(s.comment || '-')}</td>
        <td>${fmtDate(s.created_at)}</td>
      </tr>`).join('');
  }

  document.getElementById('resetStatsBtn').addEventListener('click', async () => {
    try {
      const result = await MC.api.post('/api/admin/stats/reset');
      alert(result.note || '초기화했습니다.');
    } catch (err) {
      alert('실패: ' + err.message);
    }
  });

  (async function start() {
    const user = await guardAdmin();
    if (!user) return;
    await Promise.all([loadPending(), loadAllUsers(), loadSurveys()]);
  })();
})();
