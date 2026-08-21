/**
 * 智能客服 Agent - 后端服务
 * CodeBuddy SDK 设计风格：单文件、轻量、易部署
 *
 * 功能：
 *  - 意图识别（关键词匹配 + 评分）
 *  - FAQ 知识库检索（关键词 + 相似度）
 *  - 多轮对话（session 上下文）
 *  - 自动转人工（连续未命中 / 显式触发）
 *  - 对话历史持久化（JSON 文件）
 *  - 满意度评价
 *  - 管理后台 API（会话列表 / 详情 / 统计）
 */

const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const FAQ_FILE = path.join(DATA_DIR, 'faq.json');

// 内存中的 session 缓存（同时落盘）
const sessions = new Map();
let faqData = null;

// ---------- 工具函数 ----------
function ensureDataFiles() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(SESSIONS_FILE)) {
    fs.writeFileSync(SESSIONS_FILE, JSON.stringify({}, null, 2), 'utf-8');
  }
  if (!fs.existsSync(FAQ_FILE)) {
    fs.writeFileSync(FAQ_FILE, JSON.stringify({}, null, 2), 'utf-8');
  }
}

function loadFAQ() {
  const raw = fs.readFileSync(FAQ_FILE, 'utf-8');
  faqData = JSON.parse(raw);
}

function loadSessions() {
  if (!fs.existsSync(SESSIONS_FILE)) return;
  const raw = fs.readFileSync(SESSIONS_FILE, 'utf-8');
  try {
    const obj = JSON.parse(raw || '{}');
    Object.values(obj).forEach((s) => sessions.set(s.id, s));
  } catch (e) {
    console.error('读取会话失败:', e);
  }
}

function persistSessions() {
  const obj = {};
  sessions.forEach((s) => (obj[s.id] = s));
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(obj, null, 2), 'utf-8');
}

function getSession(id) {
  return sessions.get(id);
}

function createSession(userId) {
  const id = uuidv4();
  const session = {
    id,
    userId: userId || 'guest-' + Math.random().toString(36).slice(2, 8),
    status: 'bot', // bot | transferred | closed
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: [
      {
        role: 'agent',
        content: '您好，我是智能客服小助手 🤖。可以为您处理「退款」「订单查询」「技术支持」等问题，请直接描述您的问题，或点击下方快捷按钮。',
        intent: 'greeting',
        ts: Date.now(),
      },
    ],
    rating: null, // { score, comment, ts }
    transferredAt: null,
    assignedAgent: null,
    noMatchCount: 0,
  };
  sessions.set(id, session);
  persistSessions();
  return session;
}

function appendMessage(session, role, content, extra = {}) {
  session.messages.push({ role, content, ts: Date.now(), ...extra });
  session.updatedAt = Date.now();
  sessions.set(session.id, session);
  persistSessions();
}

// ---------- 意图识别 ----------
function detectIntent(text) {
  if (!text) return { name: 'default', score: 0, label: '其他' };
  const t = text.toLowerCase();
  const scores = { refund: 0, order: 0, tech: 0, transfer: 0 };

  // 显式转人工
  if (/(转人工|人工客服|真人|找人工|转接|人工服务|人工)/.test(text)) {
    return { name: 'transfer', score: 10, label: '转人工' };
  }
  // 结束对话
  if (/(再见|拜拜|bye|结束|退出)/.test(text)) {
    return { name: 'bye', score: 10, label: '结束' };
  }
  // 满意度
  if (/(满意|不满意|评分|评价|打分)/.test(text) && sessionHasRatingIntent(text)) {
    return { name: 'rating', score: 8, label: '满意度' };
  }

  for (const [intent, payload] of Object.entries(faqData)) {
    if (!payload.intents) continue;
    for (const kw of payload.intents) {
      if (text.includes(kw) || t.includes(kw.toLowerCase())) {
        scores[intent] += 3;
      }
    }
  }

  let best = 'default';
  let max = 0;
  for (const [k, v] of Object.entries(scores)) {
    if (v > max) {
      max = v;
      best = k;
    }
  }
  return {
    name: best,
    score: max,
    label: (faqData[best] && faqData[best].label) || '其他',
  };
}

function sessionHasRatingIntent() {
  return true;
}

// ---------- FAQ 检索 ----------
function searchFAQ(intentName, text) {
  const group = faqData[intentName];
  if (!group || !group.faqs) return null;

  let best = null;
  let bestScore = 0;
  for (const item of group.faqs) {
    let s = 0;
    for (const kw of item.keywords || []) {
      if (text.includes(kw)) s += 2;
    }
    // 命中问题字符
    if (text && item.q) {
      const common = countCommonChars(text, item.q);
      s += common / Math.max(text.length, 1);
    }
    if (s > bestScore) {
      bestScore = s;
      best = item;
    }
  }
  return bestScore > 0 ? best : group.faqs[0]; // 没匹配关键词就返回该意图的第一条
}

function countCommonChars(a, b) {
  const setA = new Set(a.split(''));
  let n = 0;
  for (const ch of b) if (setA.has(ch)) n++;
  return n;
}

// ---------- 主回复生成 ----------
function generateReply(session, userText) {
  const intent = detectIntent(userText);

  // 显式转人工
  if (intent.name === 'transfer') {
    session.status = 'transferred';
    session.transferredAt = Date.now();
    session.assignedAgent = '人工客服-' + Math.floor(Math.random() * 100);
    appendMessage(session, 'agent',
      `好的，已为您转接人工客服（${session.assignedAgent}）。请稍候，人工客服将在 30 秒内接入；接入前您可以继续补充问题详情。`,
      { intent: 'transfer' });
    return { intent, reply: '正在为您转接人工客服，请稍候…' };
  }

  // 结束
  if (intent.name === 'bye') {
    appendMessage(session, 'agent', '感谢您的咨询，再见！👋 期待下次为您服务。', { intent: 'bye' });
    return { intent, reply: '感谢您的咨询，再见！👋' };
  }

  // 匹配 FAQ
  const faq = searchFAQ(intent.name, userText);
  if (intent.score >= 1 && faq) {
    const reply = `【${intent.label}】${faq.a}\n\n如需进一步帮助请直接回复，或回复「转人工」由人工客服为您处理。`;
    session.noMatchCount = 0;
    appendMessage(session, 'agent', reply, { intent: intent.name, faqId: faq.q });
    return { intent, reply, faq };
  }

  // 未命中
  session.noMatchCount = (session.noMatchCount || 0) + 1;
  let reply = '';
  if (session.noMatchCount >= 2) {
    session.status = 'transferred';
    session.transferredAt = Date.now();
    session.assignedAgent = '人工客服-' + Math.floor(Math.random() * 100);
    reply = `抱歉，我暂时没能理解您的问题 😔，已为您转接人工客服（${session.assignedAgent}），请稍候。`;
    appendMessage(session, 'agent', reply, { intent: 'transfer', reason: 'no-match' });
    return { intent, reply };
  }
  reply = `抱歉，我还没理解您的问题。您可以尝试：\n• 描述得更具体一点，例如「我想退款」\n• 直接点击下方的快捷问题\n• 回复「转人工」由人工客服为您服务`;
  appendMessage(session, 'agent', reply, { intent: 'unknown' });
  return { intent, reply };
}

// ---------- API ----------
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 创建/获取会话
app.post('/api/session', (req, res) => {
  const { userId } = req.body || {};
  const session = createSession(userId);
  res.json({ ok: true, session });
});

// 用户发消息
app.post('/api/session/:id/message', (req, res) => {
  const { id } = req.params;
  const { text } = req.body || {};
  if (!text || !text.trim()) return res.json({ ok: false, error: '消息不能为空' });
  const session = getSession(id);
  if (!session) return res.json({ ok: false, error: '会话不存在' });
  if (session.status === 'transferred') {
    // 转人工后仍可继续追加（模拟人工接入前的兜底）
    appendMessage(session, 'user', text);
    appendMessage(session, 'agent', `已记录您的问题，${session.assignedAgent || '人工客服'}正在接入中…`, { intent: 'transfer-wait' });
    return res.json({ ok: true, reply: '已记录，客服接入中…', session });
  }
  appendMessage(session, 'user', text);
  const result = generateReply(session, text);
  res.json({ ok: true, ...result, session });
});

// 满意度评价
app.post('/api/session/:id/rating', (req, res) => {
  const { id } = req.params;
  const { score, comment } = req.body || {};
  const session = getSession(id);
  if (!session) return res.json({ ok: false, error: '会话不存在' });
  if (typeof score !== 'number' || score < 1 || score > 5) {
    return res.json({ ok: false, error: '评分需为 1-5' });
  }
  session.rating = { score, comment: comment || '', ts: Date.now() };
  session.status = 'closed';
  session.updatedAt = Date.now();
  sessions.set(session.id, session);
  persistSessions();
  appendMessage(session, 'agent', `感谢您的${score >= 4 ? '好评' : '反馈'}！${score >= 4 ? '我们会继续努力 💪' : '我们会持续改进 🙏'}`, { intent: 'rating' });
  res.json({ ok: true, session });
});

// 管理员：会话列表
app.get('/api/admin/sessions', (req, res) => {
  const list = Array.from(sessions.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  res.json({ ok: true, total: list.length, sessions: list });
});

// 管理员：单个会话
app.get('/api/admin/session/:id', (req, res) => {
  const s = sessions.get(req.params.id);
  if (!s) return res.json({ ok: false, error: '会话不存在' });
  res.json({ ok: true, session: s });
});

// 管理员：统计
app.get('/api/admin/stats', (req, res) => {
  const all = Array.from(sessions.values());
  const total = all.length;
  const transferred = all.filter((s) => s.status === 'transferred').length;
  const closed = all.filter((s) => s.status === 'closed').length;
  const active = all.filter((s) => s.status === 'bot').length;

  // 满意度
  const rated = all.filter((s) => s.rating);
  const avgScore = rated.length
    ? +(rated.reduce((a, b) => a + b.rating.score, 0) / rated.length).toFixed(2)
    : 0;
  const scoreDist = [1, 2, 3, 4, 5].map((s) => rated.filter((r) => r.rating.score === s).length);

  // 意图分布
  const intentMap = {};
  for (const s of all) {
    for (const m of s.messages) {
      if (m.role === 'agent' && m.intent) {
        intentMap[m.intent] = (intentMap[m.intent] || 0) + 1;
      }
    }
  }

  res.json({
    ok: true,
    stats: {
      total,
      active,
      transferred,
      closed,
      avgScore,
      ratedCount: rated.length,
      scoreDist,
      intentMap,
    },
  });
});

// 管理员：人工回复
app.post('/api/admin/session/:id/reply', (req, res) => {
  const { id } = req.params;
  const { text, agent } = req.body || {};
  if (!text || !text.trim()) return res.json({ ok: false, error: '回复内容不能为空' });
  const session = sessions.get(id);
  if (!session) return res.json({ ok: false, error: '会话不存在' });
  session.assignedAgent = agent || session.assignedAgent || '人工客服';
  session.status = 'human';
  appendMessage(session, 'agent', text, { from: 'human', agentName: session.assignedAgent });
  res.json({ ok: true, session });
});

// 启动
ensureDataFiles();
loadFAQ();
loadSessions();

app.listen(PORT, () => {
  console.log(`✅ 智能客服 Agent 已启动`);
  console.log(`   客服端:   http://localhost:${PORT}/`);
  console.log(`   管理后台: http://localhost:${PORT}/admin.html`);
  console.log(`   已加载 FAQ 类别: ${Object.keys(faqData).join(', ')}`);
  console.log(`   已加载历史会话: ${sessions.size}`);
});
