/**
 * 智能客服 - 客户端逻辑
 * 双模式：
 *   1. 优先调用后端 API（多用户、跨设备、会话持久化到服务端）
 *   2. 若 API 不可用（部署在静态环境），自动降级为本地模式（localStorage + 客户端意图识别）
 */
(function () {
  const messagesEl = document.getElementById('messages');
  const composerEl = document.getElementById('composer');
  const inputEl = document.getElementById('input');
  const sendBtn = document.getElementById('sendBtn');
  const quickQuestionsEl = document.getElementById('quickQuestions');
  const ratingPanel = document.getElementById('ratingPanel');
  const starsEl = document.getElementById('stars');
  const ratingCommentEl = document.getElementById('ratingComment');
  const submitRatingBtn = document.getElementById('submitRating');
  const skipRatingBtn = document.getElementById('skipRating');

  let session = null;
  let selectedScore = 0;
  let askingRating = false;
  let apiAvailable = true;
  let localFaq = null;

  // ---------- 工具 ----------
  function formatTime(ts) {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }
  function scrollToBottom() {
    requestAnimationFrame(() => {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    });
  }
  function renderMessage(msg) {
    const isUser = msg.role === 'user';
    const wrap = document.createElement('div');
    wrap.className = `msg ${isUser ? 'user' : 'agent'}`;
    const avatar = isUser ? '🙂' : (msg.from === 'human' ? '👤' : '🤖');
    const intentTag = msg.intent ? `<span class="meta">${escapeHtml(intentLabel(msg.intent))}</span>` : '';
    wrap.innerHTML = `
      <div class="msg-avatar">${avatar}</div>
      <div class="bubble">${escapeHtml(msg.content)}${intentTag}</div>
    `;
    messagesEl.appendChild(wrap);
    scrollToBottom();
  }
  function intentLabel(intent) {
    const map = {
      refund: '退款',
      order: '订单查询',
      tech: '技术支持',
      transfer: '转人工',
      'transfer-wait': '人工接入中',
      bye: '结束',
      greeting: '欢迎',
      unknown: '未理解',
      rating: '评价',
    };
    return map[intent] || intent;
  }
  function renderTyping() {
    const wrap = document.createElement('div');
    wrap.className = 'msg agent typing-msg';
    wrap.innerHTML = `
      <div class="msg-avatar">🤖</div>
      <div class="bubble"><span class="typing"><span></span><span></span><span></span></span></div>
    `;
    messagesEl.appendChild(wrap);
    scrollToBottom();
    return wrap;
  }

  // ---------- 业务 ----------
  async function bootstrap() {
    try {
      const res = await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'web-user-' + Date.now() }),
      });
      if (!res.ok) throw new Error('api not ok');
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '初始化失败');
      apiAvailable = true;
      session = data.session;
      session.messages.forEach(renderMessage);
    } catch (e) {
      console.warn('API 不可用，切换本地模式:', e.message);
      apiAvailable = false;
      localFaq = await loadLocalFaq();
      session = loadLocalSession() || createLocalSession();
      session.messages.forEach(renderMessage);
    }
  }

  async function loadLocalFaq() {
    try {
      const res = await fetch('/data/faq.json');
      if (res.ok) return await res.json();
    } catch (_) {}
    // 内置 fallback FAQ
    return {
      refund: { label: '退款', intents: ['退款','退钱','退货'], faqs: [
        { q: '如何申请退款？', a: '请在「我的订单」页面点击「申请退款」并填写原因，3-5 个工作日原路退回。', keywords: ['如何','怎么','申请'] }
      ]},
      order: { label: '查询订单', intents: ['订单','物流','快递'], faqs: [
        { q: '如何查询订单？', a: '登录后在「我的订单」中查看订单状态与物流。', keywords: ['查询','查','订单'] }
      ]},
      tech: { label: '技术支持', intents: ['登录','崩溃','白屏','卡顿'], faqs: [
        { q: '登录不上？', a: '请检查网络、确认账号密码、清除缓存后重试。', keywords: ['登录','登不上'] }
      ]}
    };
  }

  function localStorageKey() {
    return 'cs_session_' + (localStorage.getItem('cs_userId') || (() => {
      const id = 'guest-' + Math.random().toString(36).slice(2, 8);
      localStorage.setItem('cs_userId', id);
      return id;
    })());
  }
  function createLocalSession() {
    const s = {
      id: 'local-' + Date.now(),
      userId: localStorage.getItem('cs_userId'),
      status: 'bot',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [{
        role: 'agent',
        content: '您好，我是智能客服小助手 🤖。可以为您处理「退款」「订单查询」「技术支持」等问题。\n\n（注：当前为本地模式，会话数据仅保存在本浏览器）',
        intent: 'greeting',
        ts: Date.now(),
      }],
      rating: null,
      noMatchCount: 0,
    };
    saveLocalSession(s);
    return s;
  }
  function loadLocalSession() {
    try {
      const raw = localStorage.getItem(localStorageKey());
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }
  function saveLocalSession(s) {
    localStorage.setItem(localStorageKey(), JSON.stringify(s));
  }

  // 客户端意图识别（与后端策略一致）
  function detectIntentLocal(text) {
    if (!text) return { name: 'default', score: 0 };
    if (/(转人工|人工客服|真人|转接|人工服务|人工)/.test(text)) return { name: 'transfer', score: 10, label: '转人工' };
    if (/(再见|拜拜|bye|结束|退出)/.test(text)) return { name: 'bye', score: 10, label: '结束' };
    const scores = { refund: 0, order: 0, tech: 0 };
    for (const [k, v] of Object.entries(localFaq)) {
      if (!v.intents) continue;
      for (const kw of v.intents) {
        if (text.includes(kw)) scores[k] = (scores[k] || 0) + 3;
      }
    }
    let best = 'default', max = 0;
    for (const [k, v] of Object.entries(scores)) if (v > max) { max = v; best = k; }
    return { name: best, score: max, label: (localFaq[best] && localFaq[best].label) || '其他' };
  }
  function searchFaqLocal(intentName, text) {
    const g = localFaq[intentName];
    if (!g || !g.faqs) return null;
    let best = g.faqs[0], bestScore = 0;
    for (const item of g.faqs) {
      let s = 0;
      for (const kw of item.keywords || []) if (text.includes(kw)) s += 2;
      if (s > bestScore) { bestScore = s; best = item; }
    }
    return best;
  }
  function generateLocalReply(text) {
    const intent = detectIntentLocal(text);
    if (intent.name === 'transfer') {
      session.status = 'transferred';
      session.transferredAt = Date.now();
      session.assignedAgent = '人工客服-' + Math.floor(Math.random() * 100);
      session.messages.push({ role: 'agent', content: `已为您转接人工客服（${session.assignedAgent}），请稍候。`, intent: 'transfer', ts: Date.now() });
      return { intent, reply: '正在为您转接人工客服…' };
    }
    if (intent.name === 'bye') {
      session.messages.push({ role: 'agent', content: '感谢您的咨询，再见！👋', intent: 'bye', ts: Date.now() });
      return { intent, reply: '再见！' };
    }
    const faq = searchFaqLocal(intent.name, text);
    if (intent.score >= 1 && faq) {
      session.noMatchCount = 0;
      const reply = `【${intent.label}】${faq.a}\n\n如需进一步帮助请直接回复，或回复「转人工」。`;
      session.messages.push({ role: 'agent', content: reply, intent: intent.name, ts: Date.now() });
      return { intent, reply };
    }
    session.noMatchCount = (session.noMatchCount || 0) + 1;
    if (session.noMatchCount >= 2) {
      session.status = 'transferred';
      session.assignedAgent = '人工客服-' + Math.floor(Math.random() * 100);
      const reply = '抱歉，我暂时没能理解您的问题 😔，已为您转接人工客服，请稍候。';
      session.messages.push({ role: 'agent', content: reply, intent: 'transfer', ts: Date.now() });
      return { intent, reply };
    }
    const reply = `抱歉，我还没理解您的问题。您可以：\n• 描述得更具体\n• 点击下方快捷问题\n• 回复「转人工」`;
    session.messages.push({ role: 'agent', content: reply, intent: 'unknown', ts: Date.now() });
    return { intent, reply };
  }

  async function sendMessage(text) {
    if (!text || !text.trim() || !session) return;
    const userMsg = { role: 'user', content: text, ts: Date.now() };
    renderMessage(userMsg);
    const typing = renderTyping();
    sendBtn.disabled = true;

    try {
      if (apiAvailable) {
        const res = await fetch(`/api/session/${session.id}/message`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });
        if (!res.ok) throw new Error('api fail');
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || '请求失败');
        typing.remove();
        const lastAgent = data.session.messages.filter((m) => m.role === 'agent').pop();
        if (lastAgent) renderMessage(lastAgent);
        if (data.intent && data.intent.name === 'transfer') {
          setTimeout(() => askForRating(), 1500);
        }
      } else {
        // 本地模式
        await new Promise((r) => setTimeout(r, 400));
        session.messages.push(userMsg);
        const result = generateLocalReply(text);
        session.updatedAt = Date.now();
        saveLocalSession(session);
        typing.remove();
        const lastAgent = session.messages.filter((m) => m.role === 'agent').pop();
        if (lastAgent) renderMessage(lastAgent);
        if (result.intent && result.intent.name === 'transfer') {
          setTimeout(() => askForRating(), 1500);
        }
      }
    } catch (e) {
      // API 模式中途失败 → 切换到本地模式
      typing.remove();
      if (apiAvailable) {
        console.warn('切换到本地模式:', e.message);
        apiAvailable = false;
        localFaq = localFaq || await loadLocalFaq();
        session.messages.push(userMsg);
        const result = generateLocalReply(text);
        session.updatedAt = Date.now();
        saveLocalSession(session);
        const lastAgent = session.messages.filter((m) => m.role === 'agent').pop();
        if (lastAgent) renderMessage(lastAgent);
      } else {
        renderMessage({ role: 'agent', content: '服务异常，请稍后再试。' });
      }
    } finally {
      sendBtn.disabled = false;
      inputEl.focus();
    }
  }

  function askForRating() {
    if (askingRating) return;
    askingRating = true;
    ratingPanel.classList.remove('hidden');
    quickQuestionsEl.classList.add('hidden');
  }
  function hideRating() {
    ratingPanel.classList.add('hidden');
    quickQuestionsEl.classList.remove('hidden');
    askingRating = false;
  }

  async function submitRating() {
    if (!selectedScore) { alert('请先选择评分 ⭐'); return; }
    try {
      if (apiAvailable) {
        const res = await fetch(`/api/session/${session.id}/rating`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ score: selectedScore, comment: ratingCommentEl.value || '' }),
        });
        const data = await res.json();
        if (data.ok) {
          hideRating();
          renderMessage({ role: 'agent', content: `已收到您的 ${selectedScore} 星评价，感谢！` });
        }
      } else {
        session.rating = { score: selectedScore, comment: ratingCommentEl.value || '', ts: Date.now() };
        session.status = 'closed';
        saveLocalSession(session);
        hideRating();
        renderMessage({ role: 'agent', content: `已收到您的 ${selectedScore} 星评价，感谢！` });
      }
    } catch (e) {
      console.error(e);
      alert('提交失败，请重试');
    }
  }

  // ---------- 事件 ----------
  composerEl.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = inputEl.value.trim();
    if (text) { sendMessage(text); inputEl.value = ''; inputEl.style.height = 'auto'; }
  });
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      composerEl.dispatchEvent(new Event('submit'));
    }
  });
  inputEl.addEventListener('input', () => {
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(inputEl.scrollHeight, 100) + 'px';
  });
  quickQuestionsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.quick-btn');
    if (!btn) return;
    const text = btn.getAttribute('data-text');
    if (text) sendMessage(text);
  });
  starsEl.addEventListener('click', (e) => {
    const t = e.target.closest('span');
    if (!t) return;
    selectedScore = +t.dataset.score;
    Array.from(starsEl.children).forEach((s) => {
      s.classList.toggle('active', +s.dataset.score <= selectedScore);
    });
  });
  submitRatingBtn.addEventListener('click', submitRating);
  skipRatingBtn.addEventListener('click', () => {
    renderMessage({ role: 'agent', content: '好的，已跳过评价。如有需要随时再呼叫我 👋' });
    hideRating();
  });

  bootstrap();
})();
