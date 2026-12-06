# QQ 陪聊 · 配置控制台

Operit 宿主里「沈不渝」QQ 陪聊机器人的可视化配置后台。

- **线上（GitHub Pages）**：<https://csy-skq.github.io/qq-admin/>
- **本机实时版**：`node server/server.js` → `http://<host>:8788/`

---

## 两种运行模式

同一套前端（`index.html` / `panel.css` / `panel.js`）会自动探测模式：

| 模式 | 触发条件 | 数据来源 | 写操作 |
|---|---|---|---|
| **实时** | 同源存在 `/api/state`（Node 服务） | 直接读宿主 preferences 文件 | 写入 `server/pending/` 队列，由 `operit2` 命令落盘 |
| **静态** | GitHub Pages（无后端） | 读取 `data/state.json` 脱敏快照 | 生成可执行的 `operit2` 命令，复制到设备终端执行 |

右上角的「实时模式 / 静态模式」标签会显示当前状态。

---

## 功能

### 💬 DeepSeek 对话（新增）
用**你自己的 DeepSeek 账号**直接对话，调试角色效果：

- **实时模式**：密钥由服务端持有，浏览器完全不接触密钥 —— 直接可用
- **静态模式**：需在页面上填入 API Key（会留在浏览器里，仅建议自己用）
- 可选人格：**沈不渝（角色卡）** / 自定义 system 提示 / 无
- 温度可调（0.3 严谨 ~ 1.2 创意）、可显示模型思考过程
- 支持导出对话记录为 Markdown

实测加载沈不渝人设后，模型回复「（抬眼皮）在，干嘛」——完全符合人设里的「4 字内括号旁白 + 8-12 字」铁律。

### 📋 概览
运行模式、角色卡数量、QQ Bot 开关状态、bridge 白名单、待应用队列、最后更新时间，一屏看完。

### 🛠 快捷工具
备份配置、导出人设、复制卡片 ID、生成全部 operit2 命令、查看原始 JSON、连通性自检、重新载入、清空待应用队列。

### 🩺 诊断
逐项检查：宿主 identity 可达性、QQ Bot Secret、bridge 文件、各 API Key 配置状态。

### 角色卡
- 左侧列出全部角色卡（`com.operit.character_cards`），点击切换
- 可编辑：名称、描述、开场白、**人设 `characterSetting`**、高级自定义提示、标记
- 实时模式下提交进入待应用队列；静态模式下生成 `operit2 character update ...` 命令

### QQ Bot
- AppID / AppSecret（始终脱敏）、沙箱开关、监听常驻
- 自动回复：启用、私聊 C2C、群消息、记录群消息、回复模式、群上下文、AI 超时、会话分组
- 绑定的角色卡 `characterSelection`、附加指令 `assistantInstruction`

### qq_bridge
- 读取 `qq_bridge.js` 关键常量：机器人 QQ 号、白名单 `ALLOW_UIDS`、`TEXT_PROVIDER`
- API Key 只显示「已配置 / 未配置」状态，**不显示任何密钥片段**

### 待应用队列
- 实时模式：查看排队中的修改、复制命令、标记完成
- 静态模式：查看快照中的历史记录、复制命令

---

## 界面

- **亮色主题**，深色文字，对比度符合 WCAG AA
- **移动端优先**：单列布局、44px 最小点击区域、15px 输入字号、标签栏横向滚动、底部安全区适配（刘海屏 / 全面屏手势条）
- `viewport-fit=cover` + `env(safe-area-inset-*)`
- 支持 `prefers-reduced-motion`（关闭动画）

---

## ⚠️ 关键设计约束（务必理解）

Operit 宿主对 preferences 文件持有**内存快照**。直接改 JSON 文件：

1. **不会立即生效** —— 插件读的是内存快照
2. **会被宿主回写覆盖** —— 你的修改直接丢失

所以配置写入**必须**走 `operit2` 命令通道：

```bash
operit2 character update <cardId> characterSetting '<人设正文>'
operit2 prefs set qqbot.autoReply.aiTimeoutMs 60000
```

面板的设计正是围绕这一点：**读直接读文件（真值准确），写一律排队成命令**。

---

## 部署

### GitHub Pages（静态）

```bash
node export_snapshot.js .      # 重新生成 data/state.json（自动脱敏 + 安全自检）
node deploy_github.mjs          # 逐文件推到 GitHub
```

`export_snapshot.js` 会在写盘前扫描快照，出现真实 API Key / Token 会直接报错退出。

### 本机实时版

```bash
cd server
node server.js                  # 默认 8788 端口
bash panelctl.sh start          # 后台启动（setsid 脱离会话）
bash panelctl.sh status|stop|restart
```

环境变量：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PANEL_PORT` | `8788` | 监听端口 |
| `OPERIT_ROOT` | `/data/user/0/app.operit/files/runtime/identities` | 宿主 identity 根目录 |
| `REDMI_BRIDGE` | `/opt/lagrange/qq_bridge.js` | Redmi 上 bridge 文件路径 |

> 本机版监听 `0.0.0.0` 且**没有鉴权**，仅限内网使用。
> 建议加反代（nginx + HTTPS + 强密码）或加 token 校验。

---

## 仓库结构

```
index.html            配置控制台（Pages 首页）
panel.css             样式
panel.js              前端逻辑（双模式自适应）
data/state.json       脱敏状态快照（静态模式数据源）
server/server.js      实时模式 Node 后端
server/panelctl.sh    启停脚本
legacy-admin.html     旧版后台页（存档）
```

---

## 部署到别的设备

```bash
git clone https://github.com/csy-skq/qq-admin.git
cd qq-admin
node server/server.js        # 需要能读到 Operit identity 目录
```

若宿主机上装了 Operit，直接跑即可；若没有，把 `OPERIT_ROOT` 指向正确的 identity 根目录。