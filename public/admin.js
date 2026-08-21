/**
 * 智能客服 - 管理后台
 * 双模式：优先 API，自动降级到 localStorage
 */
(function () {
  const statTotal = document.getElementById('statTotal');
  const statActive = document.getElementById('statActive');
  const statTransferred = document.getElementById('statTransferred');
  const statClosed = document.getElementById('statClosed');
  const statAvgScore = document.getElementById('statAvgScore');
  const statRatedCount = document.getElementById('statRatedCount');
  const scoreDistChart = document.getElementById('scoreDistChart');
  const intentChart = document.getElementById('intentChart');
  const sessionListEl = document.getElementById('sessionList');
  const filterStatus = document.getElementById('filterStatus');
  const sessionDetail = document.getElementById('sessionDetail');
  const refreshBtn = document.getElementById('refreshBtn');

  let allSessions = [];
  let currentSession = null;
  let currentFilter = 'all';
  let apiAvailable = true;

  function statusBadge(status) {
    const map = {
      bot: { cls: 'bot', label: '机器人' },
      transferred: { cls: 'transferred', label: '已转人工' },
      human: { cls: 'human', label: '人工服务中' },
      closed: { cls: 'closed', label: '已结束' },
    };
    return map[status] || map.closed;
  }
  function formatTime(ts) {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }
  function intentLabel(intent) {
    const map = {
      refund: '退款', order: '订单查询', tech: '技术支持',
      transfer: '转人工', 'transfer-wait': '人工接入中',
      bye: '结束', greeting: '欢迎', unknown: '未理解', rating: '评价',
    };
    return map[intent] || intent || '';
  }

  // 从 localStorage 收集所有 session
  function collectLocalSessions() {
    const list = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('cs_session_')) {
        try {
          const s = JSON.parse(localStorage.getItem(key));
          if (s) list.push(s);
        } catch (_) {}
      }
    }
    return list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  async function loadStats() {
    let stats;
    try {
      if (apiAvailable) {
        const res = await fetch('/api/admin/stats');
        if (!res.ok) throw new Error('api fail');
        const data = await res.json();
        if (!data.ok) throw new Error('not ok');
        stats = data.stats;
      } else { throw new Error('local mode'); }
    } catch (e) {
      apiAvailable = false;
      const all = collectLocalSessions();
      const total = all.length;
      const transferred = all.filter((s) => s.status === 'transferred').length;
      const closed = all.filter((s) => s.status === 'closed').length;
      const active = all.filter((s) => s.status === 'bot' || s.status === 'human').length;
      const rated = all.filter((s) => s.rating);
      const avgScore = rated.length ? +(rated.reduce((a, b) => a + b.rating.score, 0) / rated.length).toFixed(2) : 0;
      const scoreDist = [1, 2, 3, 4, 5].map((sc) => rated.filter((r) => r.rating.score === sc).length);
      const intentMap = {};
      for (const s of all) {
        for (const m of (s.messages || [])) {
          if (m.role === 'agent' && m.intent) intentMap[m.intent] = (intentMap[m.intent] || 0) + 1;
        }
      }
      stats = { total, active, transferred, closed, avgScore, ratedCount: rated.length, scoreDist, intentMap };
    }
    renderStats(stats);
  }

  function renderStats(s) {
    statTotal.textContent = s.total;
    statActive.textContent = s.active;
    statTransferred.textContent = s.transferred;
    statClosed.textContent = s.closed;
    statAvgScore.textContent = s.avgScore || '—';
    statRatedCount.textContent = `${s.ratedCount} 次评价`;

    const maxScore = Math.max(1, ...s.scoreDist);
    const scoreLabels = ['⭐ 1星', '⭐⭐ 2星', '⭐⭐⭐ 3星', '⭐⭐⭐⭐ 4星', '⭐⭐⭐⭐⭐ 5星'];
    scoreDistChart.innerHTML = [5, 4, 3, 2, 1].map((star) => {
      const count = s.scoreDist[star - 1];
      const pct = (count / maxScore) * 100;
      return `
        <div class="bar-row score-${star}">
          <div class="bar-label">${scoreLabels[star - 1]}</div>
          <div class="bar-track">
            <div class="bar-fill" style="width: ${Math.max(pct, count > 0 ? 8 : 0)}%">${count}</div>
          </div>
        </div>
      `;
    }).join('');

    const intents = Object.entries(s.intentMap || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const maxIntent = Math.max(1, ...intents.map((x) => x[1]));
    if (intents.length === 0) {
      intentChart.innerHTML = '<div style="color:#9ca3af;font-size:12px;">暂无数据</div>';
    } else {
      intentChart.innerHTML = intents.map(([k, v]) => {
        const pct = (v / maxIntent) * 100;
        return `
          <div class="bar-row">
            <div class="bar-label">${escapeHtml(intentLabel(k))}</div>
            <div class="bar-track"><div class="bar-fill" style="width: ${pct}%">${v}</div></div>
          </div>
        `;
      }).join('');
    }
  }

  async function loadSessions() {
    try {
      if (apiAvailable) {
        const res = await fetch('/api/admin/sessions');
        if (!res.ok) throw new Error('api fail');
        const data = await res.json();
        if (!data.ok) throw new Error('not ok');
        allSessions = data.sessions;
      } else { throw new Error('local mode'); }
    } catch (e) {
      apiAvailable = false;
      allSessions = collectLocalSessions();
    }
    renderSessionList();
  }

  function renderSessionList() {
    const list = allSessions.filter((s) => currentFilter === 'all' || s.status === currentFilter);
    if (list.length === 0) {
      sessionListEl.innerHTML = '<li style="padding:24px;text-align:center;color:#9ca3af;font-size:13px;">暂无会话</li>';
      return;
    }
    sessionListEl.innerHTML = list.map((s) => {
      const lastUserMsg = [...(s.messages || [])].reverse().find((m) => m.role === 'user');
      const preview = lastUserMsg ? lastUserMsg.content : (s.messages?.[0]?.content || '');
      const badge = statusBadge(s.status);
      return `
        <li data-id="${s.id}" class="${currentSession && currentSession.id === s.id ? 'active' : ''}">
          <div class="user-id">${escapeHtml(s.userId)} <span class="badge ${badge.cls}">${badge.label}</span></div>
          <div class="preview">${escapeHtml(preview)}</div>
          <div class="meta">
            <span>${formatTime(s.updatedAt)}</span>
            <span>·</span>
            <span>${(s.messages || []).length} 条消息</span>
            ${s.rating ? `<span>·</span><span>${'⭐'.repeat(s.rating.score)}</span>` : ''}
          </div>
        </li>
      `;
    }).join('');

    sessionListEl.querySelectorAll('li').forEach((li) => {
      li.addEventListener('click', () => loadSessionDetail(li.getAttribute('data-id')));
    });
  }

  async function loadSessionDetail(id) {
    try {
      if (apiAvailable) {
        const res = await fetch('/api/admin/session/' + id);
        if (!res.ok) throw new Error('api fail');
        const data = await res.json();
        if (!data.ok) throw new Error('not ok');
        currentSession = data.session;
      } else { throw new Error('local mode'); }
    } catch (e) {
      apiAvailable = false;
      currentSession = allSessions.find((s) => s.id === id) || null;
    }
    renderSessionDetail();
    renderSessionList();
  }

  function renderSessionDetail() {
    if (!currentSession) {
      sessionDetail.innerHTML = '<div class="empty"><p>👈 请选择一个会话查看详情</p></div>';
      return;
    }
    const s = currentSession;
    const badge = statusBadge(s.status);
    const ratingHtml = s.rating ? `
      <div class="rating-info">
        ⭐ 用户评价：${'★'.repeat(s.rating.score)}${'☆'.repeat(5 - s.rating.score)} ${s.rating.score}/5
        ${s.rating.comment ? ` · 留言：${escapeHtml(s.rating.comment)}` : ''}
      </div>
    ` : '';
    const replyDisabled = s.status === 'closed' ? 'disabled' : '';

    sessionDetail.innerHTML = `
      <div class="detail-header">
        <div>
          <h3>${escapeHtml(s.userId)} <span class="badge ${badge.cls}">${badge.label}</span></h3>
          <div class="info">会话ID: ${s.id} · 创建于 ${formatTime(s.createdAt)} · 更新于 ${formatTime(s.updatedAt)}</div>
        </div>
        <div class="info">${s.assignedAgent ? '当前客服: ' + escapeHtml(s.assignedAgent) : ''}</div>
      </div>
      ${ratingHtml}
      <div class="detail-messages" id="detailMessages">
        ${(s.messages || []).map((m) => {
          const isUser = m.role === 'user';
          const isHuman = m.from === 'human';
          return `
            <div class="msg ${isUser ? 'user' : 'agent'}">
              <div class="msg-avatar">${isUser ? '🙂' : (isHuman ? '👤' : '🤖')}</div>
              <div class="bubble">
                ${escapeHtml(m.content)}
                <span class="meta">${formatTime(m.ts)} ${m.intent ? '· ' + escapeHtml(intentLabel(m.intent)) : ''} ${isHuman ? '· ' + escapeHtml(m.agentName || '人工') : ''}</span>
              </div>
            </div>
          `;
        }).join('')}
      </div>
      <form class="detail-actions" id="replyForm">
        <input type="text" id="replyInput" placeholder="${s.status === 'closed' ? '会话已结束' : (apiAvailable ? '以人工客服身份回复...' : '本地模式：仅查看')}" ${replyDisabled} />
        <button type="submit" ${replyDisabled || !apiAvailable ? 'disabled' : ''}>发送</button>
      </form>
    `;
    const dm = document.getElementById('detailMessages');
    dm.scrollTop = dm.scrollHeight;
    const form = document.getElementById('replyForm');
    if (form && !replyDisabled && apiAvailable) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = document.getElementById('replyInput');
        const text = input.value.trim();
        if (!text) return;
        try {
          const res = await fetch(`/api/admin/session/${s.id}/reply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text, agent: '客服小张' }),
          });
          const data = await res.json();
          if (data.ok) { currentSession = data.session; renderSessionDetail(); loadSessions(); }
        } catch (err) { console.error(err); }
      });
    }
  }

  filterStatus.addEventListener('change', (e) => { currentFilter = e.target.value; renderSessionList(); });
  refreshBtn.addEventListener('click', () => { loadStats(); loadSessions(); if (currentSession) loadSessionDetail(currentSession.id); });
  setInterval(() => { loadStats(); loadSessions(); if (currentSession) loadSessionDetail(currentSession.id); }, 5000);

  loadStats();
  loadSessions();
})();
