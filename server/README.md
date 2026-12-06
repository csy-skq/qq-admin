# 配置控制台 · 服务端

实时模式后端。静态模式（GitHub Pages）不需要这个目录。

## 启动

```bash
cd server
node server.js
bash panelctl.sh start        # 后台启动（setsid 脱离会话）
bash panelctl.sh status|stop|restart
```

默认监听 `8788`。

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PANEL_PORT` | `8788` | 监听端口 |
| `OPERIT_ROOT` | `/data/user/0/app.operit/files/runtime/identities` | 宿主 identity 根目录（自动挑选最新的 identity） |
| `REDMI_BRIDGE` | `/opt/lagrange/qq_bridge.js` | Redmi 上 `qq_bridge.js` 的路径 |
| `DEEPSEEK_KEY` | 从 `qq_bridge.js` 里读 | DeepSeek 密钥（对话板块用） |
| `DEEPSEEK_API` | `https://api.deepseek.com/v1/chat/completions` | DeepSeek 接口地址 |
| `DEEPSEEK_MODEL` | `deepseek-v4-flash` | 模型名 |

## DeepSeek 对话

`POST /api/chat` 是**服务端代理**，密钥不会进入浏览器：

```bash
curl -X POST http://127.0.0.1:8788/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"你好"}],"temperature":0.7,"max_tokens":2048}'
```

密钥查找顺序：`process.env.DEEPSEEK_KEY` → `qq_bridge.js` 里的 `const DEEPSEEK_KEY = ...`（跳过 `REPLACE_ME` 占位符）。

> 注意：DeepSeek 的 `deepseek-v4-flash` 是推理模型，`max_tokens` 会被 `reasoning_tokens` 占用一部分。**不要设得太小**（低于 512 可能出现回复为空），默认 2048。

未找到 `REDMI_BRIDGE` 时会自动回退到仓库内的 `qq_bridge.js` / `qq_bridge_redmi.js`
（优先选含 `ALLOW_UIDS` 白名单的那份）。

## 功能

| 标签页 | 能改什么 |
|---|---|
| **角色卡** | 名称、描述、开场白、**人设（characterSetting）**、高级提示、备注。左侧列表切换卡片 |
| **QQ Bot** | AppID/Secret（只读脱敏）、沙箱、监听、自动回复开关、C2C/群开关、群回复模式、群上下文、AI 超时、会话分组、**角色卡绑定**、附加指令 |
| **qq_bridge** | 白名单 `ALLOW_UIDS`、SELF_ID、API Key 状态、TEXT_PROVIDER |
| **待应用** | 排队中的修改，一键复制落盘命令 / 标记完成 |

## ⚠️ 重要：为什么是「待应用队列」

Operit 宿主的 preferences 层**持有内存快照**。直接改 JSON 文件：

- ❌ 不会立即生效
- ❌ 会被宿主回写覆盖（实测：改完 `marks` 后插件仍读旧值）

所以写入必须走宿主命令：

```
operit2 character update <id> <字段> <值>
```

面板的做法是：**网页只负责编辑 + 排队**，点「复制命令」拿到可执行的 `operit2` 命令，执行后立刻生效。

> 网页显示的数据是直接读持久化文件来的，所以**显示永远准确**——不会出现「以为改了其实没改」。

## 目录

```
server/
├── server.js      后端 API（读配置 / 排队 / 备份 / 导出快照）
├── panelctl.sh    启停脚本
├── pending/       待应用队列（JSON）
└── backups/       自动备份
```

## API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/state` | 全部状态（角色卡 / QQ Bot / bridge / 待应用） |
| GET | `/api/card/:id` | 单个角色卡 |
| POST | `/api/apply` | 提交修改到待应用队列 |
| GET | `/api/pending` | 队列列表 |
| POST | `/api/pending/:file/done` | 标记完成 |
| POST | `/api/backup` | 备份当前配置 |
| POST | `/api/write-direct` | 直写（仅 qqbot.json，有风险） |
| GET | `/api/export-snapshot` | 导出**脱敏**后的静态快照 |
| POST | `/api/chat` | **DeepSeek 代理**（密钥留在服务端，不进浏览器） |

## 安全

- 服务监听 `0.0.0.0` 且**没有鉴权**，仅限内网使用
- 快照导出接口已做脱敏：AppSecret、API Key、内部路径、identity ID 全部去除或遮蔽
- 建议加反代（nginx + HTTPS + 强密码）或加 token 校验