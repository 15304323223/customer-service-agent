# 智能客服 Agent Web 应用

> 基于 Node.js + Express 构建的轻量级智能客服系统，支持多轮对话、FAQ 知识库检索、意图识别、自动转人工、对话持久化和满意度统计。

## ✨ 功能特性

- 🤖 **多轮对话** — 基于 session 的完整上下文管理
- 📚 **FAQ 知识库** — JSON 配置，三大类（退款 / 订单 / 技术支持）共 12 条常见问题
- 🧠 **意图识别** — 关键词权重评分 + 类别匹配
- 👤 **自动转人工** — 用户显式触发 或 连续未命中自动转接
- 💾 **对话持久化** — 全部会话落盘到 `data/sessions.json`
- ⭐ **满意度评价** — 1-5 星 + 留言
- 📊 **管理后台** — 实时统计、评分分布、意图分布、会话详情、人工接管
- 🔄 **自动刷新** — 管理后台每 5 秒拉取最新数据

## 🚀 快速开始

```bash
# 1. 安装依赖
cd customer-service-agent
npm install

# 2. 启动服务
npm start

# 3. 访问
# 客服端:   http://localhost:3000/
# 管理后台: http://localhost:3000/admin.html
```

启动后会看到类似输出：
```
✅ 智能客服 Agent 已启动
   客服端:   http://localhost:3000/
   管理后台: http://localhost:3000/admin.html
   已加载 FAQ 类别: refund, order, tech, default
```

## 🗂 目录结构

```
customer-service-agent/
├── server.js              # Express 后端 + 意图识别 + FAQ 检索
├── package.json
├── data/
│   ├── faq.json           # 知识库（可编辑，新增类别后自动识别）
│   └── sessions.json      # 历史会话（自动生成）
└── public/
    ├── index.html         # 客服聊天页
    ├── admin.html         # 管理后台
    ├── style.css          # 共享样式
    ├── admin.css          # 后台专属样式
    ├── chat.js            # 聊天逻辑
    └── admin.js           # 后台逻辑
```

## 🔌 API 概览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/session` | 创建新会话 |
| POST | `/api/session/:id/message` | 用户发消息，返回 Bot 回复 |
| POST | `/api/session/:id/rating` | 提交满意度评分 |
| GET  | `/api/admin/sessions` | 全部会话列表（管理员） |
| GET  | `/api/admin/session/:id` | 单个会话详情 |
| GET  | `/api/admin/stats` | 统计数据（总数/转人工/平均分/分布） |
| POST | `/api/admin/session/:id/reply` | 人工客服回复 |

## 🧠 意图识别策略

`server.js` 中的 `detectIntent(text)`：

1. **显式意图优先**：`转人工` / `结束` / `评价` 类指令直接命中
2. **类别关键词扫描**：`refund / order / tech` 三组的 `intents` 字段累计权重
3. **FAQ 匹配**：`searchFAQ(intent, text)` 进一步匹配细粒度问题
4. **兜底**：`noMatchCount >= 2` 自动转人工

## 📝 扩展 FAQ

直接编辑 `data/faq.json`，按下面的格式新增：

```json
{
  "新类别": {
    "label": "显示名",
    "intents": ["触发关键词1", "触发关键词2"],
    "faqs": [
      {
        "q": "问题标题",
        "a": "答案内容",
        "keywords": ["命中关键词"]
      }
    ]
  }
}
```

保存后重启服务即可生效。

## 🛠 技术栈

- **运行时**：Node.js >= 18
- **Web 框架**：Express 4
- **前端**：原生 HTML/CSS/JavaScript（零构建）
- **存储**：JSON 文件（轻量、可读、易迁移）
- **依赖**：`express`, `cors`, `uuid`

## 📦 CodeBuddy SDK 风格说明

本项目遵循 CodeBuddy SDK 的"单文件、轻量、易部署"理念：

- 后端逻辑集中在 `server.js` 一个文件，便于阅读和二次开发
- 前端零构建依赖，浏览器直接打开即用
- 数据存储使用 JSON 文件，可直接查看和备份
- 一条命令启动：`npm start`
