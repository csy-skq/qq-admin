#!/usr/bin/env node
/* =====================================================================
 *  QQ 陪聊管理后台 · 配置控制台 —— 服务端
 *  ---------------------------------------------------------------------
 *  作用：可视化查看 / 编辑 Operit 宿主里的
 *        ① 角色卡（com.operit.character_cards）
 *        ② QQ Bot 配置（com.operit.qqbot_bundle）
 *        ③ Redmi 上的 qq_bridge.js 白名单与关键常量
 *
 *  设计约束（重要）：
 *    宿主 preferences 层有内存快照，直接改 JSON 文件不会立即生效，
 *    甚至会被宿主回写覆盖。因此：
 *      · 读取  → 直接读文件（文件即持久化真值，显示准确）
 *      · 写入  → 写入"待应用"队列 pending/*.json
 *                 再由宿主侧执行 operit2 命令真正落盘
 *    后台会明确标注每个字段的状态：已生效 / 待应用 / 有冲突
 *
 *  同一套前端 (index.html / panel.css / panel.js) 有两种运行模式：
 *    · live   —— 本文件提供 API，前端实时读写
 *    · static —— GitHub Pages 纯静态，读取 data/state.json 快照，
 *                修改生成 operit2 命令供复制到设备执行
 * ===================================================================== */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const PORT = parseInt(process.env.PANEL_PORT || '8788', 10);
const ROOT = process.env.OPERIT_ROOT || '/data/user/0/app.operit/files/runtime/identities';

// ---- 路径定位（自动兼容 identity 目录名变化） ----
function maskDigits(s) {
  return String(s).replace(/\b\d{6,}\b/g, d => {
    if (d.length <= 4) return d;
    return d.slice(0, 2) + '*'.repeat(d.length - 4) + d.slice(-2);
  });
}

function findIdentity() {
  const base = ROOT;
  if (!fs.existsSync(base)) return null;
  const dirs = fs.readdirSync(base).filter(d =>
    fs.existsSync(path.join(base, d, 'plugin_data', 'space'))
  );
  if (!dirs.length) return null;
  // 取最新修改的 identity
  dirs.sort((a, b) => {
    const ta = fs.statSync(path.join(base, a)).mtimeMs;
    const tb = fs.statSync(path.join(base, b)).mtimeMs;
    return tb - ta;
  });
  return path.join(base, dirs[0]);
}

const ID_ROOT = findIdentity();

function pathsFor(idRoot) {
  return {
    cards: path.join(idRoot, 'plugin_data/space/com.operit.character_cards/cards.preferences.json'),
    qqbot: path.join(idRoot, 'extensions/device/plugins/configs/com.operit.qqbot_bundle/qqbot.json'),
    meta: path.join(idRoot, 'plugin_data/space/com.operit.character_cards/meta.preferences.json'),
  };
}

const P = ID_ROOT ? pathsFor(ID_ROOT) : null;
const PENDING_DIR = path.join(__dirname, 'pending');
const BACKUP_DIR = path.join(__dirname, 'backups');

if (ID_ROOT) {
  for (const d of [PENDING_DIR, BACKUP_DIR]) {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  }
}

const REDMI_BRIDGE = process.env.REDMI_BRIDGE || '/opt/lagrange/qq_bridge.js';

// ---- bridge 候选路径（静态快照场景下从工作区找） ----
const BRIDGE_CANDIDATES = [
  REDMI_BRIDGE,
  path.join(__dirname, '..', 'qq_bridge.js'),
  path.join(__dirname, '..', 'qq_bridge_redmi.js'),
  path.join(__dirname, 'qq_bridge.js'),
];

// ---- DeepSeek 配置 ----
const DEEPSEEK_API = process.env.DEEPSEEK_API || 'https://api.deepseek.com/v1/chat/completions';
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash';

// 从环境变量或 qq_bridge.js 里取 DeepSeek Key（服务端持有，不外泄）
function readDeepSeekKey() {
  if (process.env.DEEPSEEK_KEY) return process.env.DEEPSEEK_KEY;
  for (const c of BRIDGE_CANDIDATES) {
    if (!fs.existsSync(c)) continue;
    try {
      const src = fs.readFileSync(c, 'utf8');
      const m = src.match(/const\s+DEEPSEEK_KEY\s*=\s*process\.env\.DEEPSEEK_KEY\s*\|\|\s*'([^']*)'/);
      if (m && m[1] && !m[1].startsWith('REPLACE_ME')) return m[1];
    } catch (e) { /* 忽略 */ }
  }
  return '';
}

// 静态资源查找目录：本目录 → 上级目录（仓库根）
const STATIC_DIRS = [__dirname, path.join(__dirname, '..')];

function readJSON(f, fallback) {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e) {
    return fallback;
  }
}

function nowStamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// ==================== 数据聚合 ====================

function loadCards() {
  if (!P) return [];
  const raw = readJSON(P.cards, {});
  const out = [];
  for (const [k, v] of Object.entries(raw)) {
    if (!k.startsWith('record_')) continue;
    out.push({
      id: v.id || k.slice(7),
      name: v.name || '(未命名)',
      description: v.description || '',
      characterSetting: v.characterSetting || '',
      openingStatement: v.openingStatement || '',
      advancedCustomPrompt: v.advancedCustomPrompt || '',
      marks: v.marks || '',
      chatModelId: v.chatModelId || '',
      chatModelBindingMode: v.chatModelBindingMode || '',
      memoryBindingMode: v.memoryBindingMode || '',
      ttsConfigId: v.ttsConfigId || '',
      avatarUri: v.avatarUri || '',
      toolAccessConfig: v.toolAccessConfig || {},
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
    });
  }
  return out;
}

function loadQqbot() {
  if (!P) return {};
  const raw = readJSON(P.qqbot, {});
  return {
    appId: raw.appId || '',
    appSecretSet: !!raw.appSecret,
    appSecretMasked: raw.appSecret ? raw.appSecret.slice(0, 4) + '****' + raw.appSecret.slice(-4) : '',
    useSandbox: !!raw.useSandbox,
    listenerEnabled: !!raw.listenerEnabled,
    waifuProfile: raw.waifuProfile || 'default',
    autoReply: {
      enabled: !!(raw.autoReply && raw.autoReply.enabled),
      c2cEnabled: !!(raw.autoReply && raw.autoReply.c2cEnabled),
      groupEnabled: !!(raw.autoReply && raw.autoReply.groupEnabled),
      groupReplyMode: (raw.autoReply && raw.autoReply.groupReplyMode) || 'mentioned',
      groupContext: (raw.autoReply && raw.autoReply.groupContext) || 'shared',
      aiTimeoutMs: (raw.autoReply && raw.autoReply.aiTimeoutMs) || 5000,
      chatGroup: (raw.autoReply && raw.autoReply.chatGroup) || '',
      characterSelection: (raw.autoReply && raw.autoReply.characterSelection) || '',
      assistantInstruction: (raw.autoReply && raw.autoReply.assistantInstruction) || '',
      listenGroupMessages: !!(raw.autoReply && raw.autoReply.listenGroupMessages),
    },
    bindings: raw.bindings || {},
  };
}

function loadBridgeConsts() {
  const out = { available: false, path: REDMI_BRIDGE, ALLOW_UIDS: [], SELF_ID: '', keys: {} };
  try {
    // 优先选含 ALLOW_UIDS（白名单版）的文件
    let fp = null, best = null;
    for (const c of BRIDGE_CANDIDATES) {
      if (!fs.existsSync(c)) continue;
      if (!fp) { fp = c; best = fs.readFileSync(c, 'utf8'); }
      const src = fs.readFileSync(c, 'utf8');
      if (/const\s+ALLOW_UIDS\s*=\s*new Set\(/.test(src)) { fp = c; best = src; break; }
    }
    if (!fp) return out;
    const src = best;
    out.available = true;
    out.path = fp;
    let m = src.match(/const\s+SELF_ID\s*=\s*(\d+)/);
    if (m) out.SELF_ID = m[1];
    m = src.match(/const\s+ALLOW_UIDS\s*=\s*new Set\(\[([^\]]*)\]/);
    if (m) out.ALLOW_UIDS = m[1].split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
    for (const key of ['DEEPSEEK_KEY', 'MINIMAX_KEY', 'MIMO_KEY']) {
      const km = src.match(new RegExp(`const\\s+${key}\\s*=\\s*process\\.env\\.${key}\\s*\\|\\|\\s*'([^']*)'`));
      if (km) {
        out.keys[key] = km[1].startsWith('REPLACE_ME') ? '(占位符)' : km[1].slice(0, 6) + '****' + km[1].slice(-4);
      }
    }
    const pm = src.match(/const\s+TEXT_PROVIDER\s*=\s*\(process\.env\.TEXT_PROVIDER\s*\|\|\s*'([^']*)'/);
    out.TEXT_PROVIDER = pm ? pm[1] : '';
  } catch (e) {
    out.error = e.message;
  }
  return out;
}

function listPending() {
  if (!fs.existsSync(PENDING_DIR)) return [];
  return fs.readdirSync(PENDING_DIR)
    .filter(f => f.endsWith('.json'))
    .map(f => {
      const item = readJSON(path.join(PENDING_DIR, f), {});
      return {
        file: f,
        createdAt: item.createdAt || '',
        target: item.target || '',
        summary: item.summary || '',
        payload: item.payload || {},
      };
    })
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

// 完整状态快照（live 与 static 共用同一份结构）
// 注意：快照会推到公开仓库 → 必须脱敏，绝不带上真实 Key / Secret
function sanitize(st) {
  const out = JSON.parse(JSON.stringify(st));
  out.mode = 'static';
  if (out.qqbot) {
    out.qqbot.appSecret = undefined;
    delete out.qqbot.appSecret;
    out.qqbot.appSecretSet = !!out.qqbot.appSecretSet;
    // AppSecret 只保留「是否已配置」，不保留任何片段
    if (out.qqbot.appSecretMasked) {
      out.qqbot.appSecretMasked = out.qqbot.appSecretSet ? '已配置 (已脱敏)' : '未配置';
    }
    if (out.qqbot.appId) out.qqbot.appId = maskDigits(out.qqbot.appId);
  }
  if (out.bridge && out.bridge.keys) {
    for (const k of Object.keys(out.bridge.keys)) {
      const v = String(out.bridge.keys[k] || '');
      out.bridge.keys[k] = /(占位符)/.test(v) ? '(占位符)'
        : (v.includes('****') ? '已配置 (已脱敏)' : '未配置');
    }
  }
  if (out.bridge && out.bridge.path) {
    out.bridge.path = String(out.bridge.path).split('/').pop();
  }
  if (out.bridge) {
    if (out.bridge.ALLOW_UIDS) out.bridge.ALLOW_UIDS = out.bridge.ALLOW_UIDS.map(maskDigits);
    if (out.bridge.SELF_ID) out.bridge.SELF_ID = maskDigits(out.bridge.SELF_ID);
  }
  if (out.identityRoot) {
    out.identityRoot = '(已脱敏)';
  }
  if (out.paths) out.paths = {};
  return out;
}

function buildState() {
  return {
    ok: true,
    mode: 'live',
    identityRoot: ID_ROOT || '(未找到 identity 目录)',
    paths: P || {},
    cards: loadCards(),
    qqbot: loadQqbot(),
    bridge: loadBridgeConsts(),
    pending: listPending(),
    time: new Date().toISOString(),
  };
}

// ==================== 待应用队列 ====================

function savePending(target, payload, summary) {
  const file = `${nowStamp()}-${target.replace(/[^\w.-]/g, '_')}.json`;
  const item = { createdAt: new Date().toISOString(), target, summary, payload };
  fs.writeFileSync(path.join(PENDING_DIR, file), JSON.stringify(item, null, 2), 'utf8');
  return file;
}

function resolvePending(file) {
  const fp = path.join(PENDING_DIR, path.basename(file));
  if (!fs.existsSync(fp)) throw new Error('待应用项不存在: ' + file);
  const item = readJSON(fp, null);
  if (!item) throw new Error('待应用项解析失败');
  fs.unlinkSync(fp);
  return item;
}

function backupFile(f) {
  if (!f || !fs.existsSync(f)) return null;
  const bk = path.join(BACKUP_DIR, `${path.basename(f)}.${nowStamp()}.bak`);
  fs.copyFileSync(f, bk);
  return bk;
}

// ==================== HTTP 服务 ====================

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function send(res, code, body, type) {
  res.writeHead(code, {
    'Content-Type': type || 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendJSON(res, code, obj) {
  send(res, 200 === code ? code : code, JSON.stringify(obj, null, 2));
}

// 静态文件查找：优先 index.html，再 panel.html
function findStatic(name) {
  const names = name === 'index.html' ? ['index.html', 'panel.html'] : [name];
  for (const d of STATIC_DIRS) {
    for (const n of names) {
      const p = path.join(d, n);
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', c => {
      b += c;
      if (b.length > 4 * 1024 * 1024) { reject(new Error('请求体过大')); req.destroy(); }
    });
    req.on('end', () => resolve(b));
    req.on('error', reject);
  });
}

async function handle(req, res) {
  const parsed = url.parse(req.url, true);
  const p = parsed.pathname;

  if (req.method === 'OPTIONS') return send(res, 204, '');

  try {
    // ---------- 静态页面 ----------
    if (p === '/' || p === '/index.html' || p === '/panel.html') {
      const f = findStatic('index.html');
      if (!f) return send(res, 404, 'not found');
      return send(res, 200, fs.readFileSync(f, 'utf8'), MIME['.html']);
    }
    if (p === '/panel.js') {
      const f = findStatic('panel.js');
      if (!f) return send(res, 404, 'not found');
      return send(res, 200, fs.readFileSync(f, 'utf8'), MIME['.js']);
    }
    if (p === '/panel.css') {
      const f = findStatic('panel.css');
      if (!f) return send(res, 404, 'not found');
      return send(res, 200, fs.readFileSync(f, 'utf8'), MIME['.css']);
    }

    // ---------- 读取全部状态 ----------
    if (p === '/api/state' && req.method === 'GET') {
      return sendJSON(res, 200, buildState());
    }

    // ---------- 只读某个角色卡 ----------
    if (p.startsWith('/api/card/') && req.method === 'GET') {
      const id = p.slice('/api/card/'.length);
      const card = loadCards().find(c => c.id === id);
      if (!card) return sendJSON(res, 404, { ok: false, err: '卡片不存在' });
      return sendJSON(res, 200, { ok: true, card });
    }

    // ---------- 提交修改 → 进入待应用队列 ----------
    if (p === '/api/apply' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      const target = String(body.target || '');
      const payload = body.payload || {};
      let summary = '';

      if (target === 'card') {
        if (!payload.id) throw new Error('缺少卡片 id');
        const card = loadCards().find(c => c.id === payload.id);
        if (!card) throw new Error('卡片不存在: ' + payload.id);
        const fields = [];
        for (const k of ['name', 'description', 'characterSetting', 'openingStatement', 'advancedCustomPrompt', 'marks']) {
          if (payload[k] !== undefined && payload[k] !== card[k]) fields.push(k);
        }
        if (!fields.length) return sendJSON(res, 200, { ok: true, msg: '没有变化' });
        summary = `角色卡「${card.name}」修改字段: ${fields.join(', ')}`;
      } else if (target === 'qqbot') {
        const ar = payload.autoReply || {};
        const fields = [];
        for (const k of ['enabled', 'c2cEnabled', 'groupEnabled', 'groupReplyMode', 'groupContext', 'aiTimeoutMs', 'chatGroup', 'characterSelection', 'assistantInstruction', 'listenGroupMessages']) {
          if (ar[k] !== undefined) fields.push('autoReply.' + k);
        }
        if (!fields.length) return sendJSON(res, 200, { ok: true, msg: '没有变化' });
        summary = `QQ Bot 配置修改: ${fields.join(', ')}`;
      } else if (target === 'bridge') {
        summary = 'qq_bridge.js 常量修改: ' + Object.keys(payload).join(', ');
      } else {
        throw new Error('未知 target: ' + target);
      }

      const file = savePending(target, payload, summary);
      return sendJSON(res, 200, {
        ok: true,
        msg: '已存入待应用队列',
        file,
        summary,
        hint: '执行 operit2 命令落盘后生效；也可以直接改文件，但宿主持有内存快照，需通过宿主命令写入。',
      });
    }

    // ---------- 待应用项：查看 / 标记已应用 / 删除 ----------
    if (p === '/api/pending' && req.method === 'GET') {
      return sendJSON(res, 200, { ok: true, pending: listPending() });
    }
    if (p.startsWith('/api/pending/') && req.method === 'POST') {
      const rest = p.slice('/api/pending/'.length);
      const [file, action] = rest.split('/');
      const item = resolvePending(file);
      if (action === 'done') {
        return sendJSON(res, 200, { ok: true, msg: '已标记完成', item });
      }
      if (action === 'revert') {
        const bk = path.join(BACKUP_DIR, file.replace(/\.json$/, '') + '.restore.json');
        if (fs.existsSync(bk)) {
          fs.copyFileSync(bk, path.join(PENDING_DIR, file));
          return sendJSON(res, 200, { ok: true, msg: '已恢复为待应用' });
        }
        return sendJSON(res, 200, { ok: false, msg: '没有可回滚的备份' });
      }
      return sendJSON(res, 400, { ok: false, err: '未知操作' });
    }

    // ---------- 直接落盘（谨慎：仅对 qqbot 有效） ----------
    if (p === '/api/write-direct' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      const file = body.file;
      const data = body.data;
      if (!P) throw new Error('未找到 identity 目录，无法写入');
      const allowed = [P.qqbot];
      if (!allowed.includes(file)) throw new Error('该文件不允许直写（会与宿主快照冲突）');
      backupFile(file);
      fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
      return sendJSON(res, 200, { ok: true, msg: '已写入（注意：可能需重启宿主或经命令落盘才生效）' });
    }

    // ---------- 备份当前状态 ----------
    if (p === '/api/backup' && req.method === 'POST') {
      const b1 = backupFile(P && P.cards);
      const b2 = backupFile(P && P.qqbot);
      return sendJSON(res, 200, { ok: true, cards: b1, qqbot: b2 });
    }

    // ---------- DeepSeek 代理（实时模式，密钥不出服务端） ----------
    if (p === '/api/chat' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      const messages = Array.isArray(body.messages) ? body.messages : [];
      if (!messages.length) throw new Error('缺少 messages');
      const key = readDeepSeekKey();
      if (!key) throw new Error('未找到 DeepSeek API Key（检查 qq_bridge.js 或环境变量 DEEPSEEK_KEY）');

      const payload = {
        model: body.model || DEEPSEEK_MODEL,
        messages,
        stream: false,
        max_tokens: Number(body.max_tokens) || 2048,
        temperature: typeof body.temperature === 'number' ? body.temperature : 0.7,
      };

      const upstream = await fetch(DEEPSEEK_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
        body: JSON.stringify(payload),
      });
      const raw = await upstream.text();
      let j;
      try { j = JSON.parse(raw); } catch (e) { throw new Error('DeepSeek 返回非 JSON: ' + raw.slice(0, 200)); }
      if (!upstream.ok) {
        throw new Error('DeepSeek HTTP ' + upstream.status + ': ' + (j.error && j.error.message || raw.slice(0, 200)));
      }
      return sendJSON(res, 200, j);
    }

    // ---------- 导出静态快照（供 GitHub Pages 使用，已脱敏） ----------
    if (p === '/api/export-snapshot' && req.method === 'GET') {
      const st = sanitize(buildState());
      st.exportedAt = st.time;
      return sendJSON(res, 200, st);
    }

    return sendJSON(res, 404, { ok: false, err: '未知接口' });
  } catch (e) {
    return sendJSON(res, 500, { ok: false, err: e.message });
  }
}

function start() {
  if (!ID_ROOT) {
    console.error('[panel] 找不到 Operit identity 目录');
    process.exit(1);
  }
  const server = http.createServer(handle);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[panel] 配置控制台已启动  http://0.0.0.0:${PORT}`);
    console.log(`[panel] identity: ${ID_ROOT}`);
  });
}

module.exports = { buildState, loadCards, loadQqbot, loadBridgeConsts, listPending, findIdentity, pathsFor, handle };

if (require.main === module) start();