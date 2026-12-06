/* ============================================================
   QQ 陪聊 · 配置控制台 · 前端逻辑
   双模式：
     live   —— 宿主 Node 服务提供 /api/*，读写实时
     static —— GitHub Pages 纯静态，读 data/state.json 快照，
               修改时生成 operit2 命令供复制到设备执行
   ============================================================ */
'use strict';

let STATE = { cards: [], qqbot: {}, bridge: {}, pending: [] };
let currentCard = null;
let MODE = 'static';
let CHAT = { msgs: [], busy: false };

// ---------- 基础工具 ----------
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '"').replace(/'/g, '&#39;');

function toast(msg, isErr) {
  const t = $('toast');
  if (!t) return;
  t.textContent = msg;
  t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(t._t);
  t._t = setTimeout(() => { t.className = 'toast'; }, 3200);
}

async function api(path, opts) {
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({ ok: false, err: '响应解析失败' }));
  if (!res.ok || data.ok === false) throw new Error(data.err || ('HTTP ' + res.status));
  return data;
}

function fmtTime(v) {
  if (!v) return '—';
  const d = new Date(v);
  if (isNaN(d.getTime())) return String(v).slice(0, 19);
  return d.toLocaleString('zh-CN', { hour12: false });
}

function relTime(v) {
  const d = new Date(v);
  if (isNaN(d.getTime())) return '—';
  const s = (Date.now() - d.getTime()) / 1000;
  if (s < 60) return '刚刚';
  if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
  if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
  return Math.floor(s / 86400) + ' 天前';
}

async function copy(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg || '已复制');
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(okMsg || '已复制'); }
    catch (e2) { showCommandBox(text); }
    ta.remove();
  }
}

function downloadText(filename, content) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 100);
}

// ---------- 模式探测 ----------
async function detectMode() {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3000);
    const res = await fetch('/api/state', { signal: ctrl.signal });
    clearTimeout(t);
    if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
      MODE = 'live';
      return;
    }
  } catch (e) { /* 静态站点无 API */ }
  MODE = 'static';
}

async function loadState() {
  if (MODE === 'live') {
    STATE = await api('/api/state');
  } else {
    const res = await fetch('data/state.json?t=' + Date.now());
    if (!res.ok) throw new Error('找不到 data/state.json 快照');
    STATE = await res.json();
    STATE.mode = 'static';
  }
  return STATE;
}

// ---------- 主加载 ----------
async function reload() {
  try {
    await loadState();
    $('identPath').textContent = MODE === 'live'
      ? String(STATE.identityRoot || '').split('/').pop()
      : '快照 · ' + String(STATE.exportedAt || STATE.time || '').slice(0, 16).replace('T', ' ');
    const mt = $('modeTag');
    mt.textContent = MODE === 'live' ? '实时' : '静态';
    mt.className = 'tag ' + (MODE === 'live' ? '' : 'warn');
    $('pendingBadge').textContent = (STATE.pending || []).length;
    renderOverview();
    renderTools();
    renderDiag();
    renderCardList();
    renderQqbot();
    renderBridge();
    renderPending();
    fillCardOptions();
    updateChatHint();
  } catch (e) {
    toast('加载失败: ' + e.message, true);
  }
}

// ============ 概览 ============
function renderOverview() {
  const cards = STATE.cards || [];
  const q = STATE.qqbot || {};
  const a = q.autoReply || {};
  const b = STATE.bridge || {};
  const pend = (STATE.pending || []).length;
  const badge = (on, onTxt, offTxt) =>
    `<span class="tag ${on ? '' : 'danger'}">${on ? onTxt : offTxt}</span>`;

  $('overviewBox').innerHTML = `
    <div class="kv">
      <div class="k">运行模式</div>
      <div class="v">${MODE === 'live'
        ? '<span class="tag">实时（可写入）</span>'
        : '<span class="tag warn">静态快照（只读 + 生成命令）</span>'}</div>
      <div class="k">角色卡</div>
      <div class="v">${cards.length} 张 ${cards.map(c => `<span class="tag blue">${esc(c.name)}</span>`).join(' ')}</div>
      <div class="k">QQ Bot</div>
      <div class="v">AppID ${esc(q.appId || '—')} · Secret ${q.appSecretSet ? '<span class="tag">已配置</span>' : '<span class="tag danger">未配置</span>'}</div>
      <div class="k">自动回复</div>
      <div class="v">${badge(a.enabled, '已启用', '已关闭')} ${badge(a.c2cEnabled, 'C2C', '无 C2C')} ${badge(a.groupEnabled, '群消息', '无群消息')} · 模式 ${esc(a.groupReplyMode || '-')}</div>
      <div class="k">超时 / 角色卡</div>
      <div class="v">${esc(a.aiTimeoutMs || '-')} ms · ${esc(a.characterSelection || '未绑定角色卡')}</div>
      <div class="k">桥接服务</div>
      <div class="v">${b.available
        ? `${badge(true, '已就位', '')} SELF_ID ${esc(b.SELF_ID || '-')} · 白名单 ${(b.ALLOW_UIDS || []).map(u => `<span class="tag">${esc(u)}</span>`).join(' ') || '<span class="tag danger">空</span>'}`
        : '<span class="tag danger">未找到 qq_bridge.js</span>'}</div>
      <div class="k">待应用</div>
      <div class="v">${pend ? `<span class="tag warn">${pend} 项待落盘</span>` : '<span class="tag">队列为空</span>'}</div>
      <div class="k">最后更新</div>
      <div class="v">${fmtTime(STATE.time || STATE.exportedAt)} · ${relTime(STATE.time || STATE.exportedAt)}</div>
    </div>`;
}

// ============ 工具 ============
const TOOLS = [
  { id: 'backup', ic: '💾', name: '备份配置', desc: '把角色卡与 QQ Bot 配置复制到 backups/ 留档', run: doBackup },
  { id: 'persona', ic: '🎭', name: '导出人设', desc: '把选中角色卡的人设导出为 Markdown', run: exportPersona },
  { id: 'copyid', ic: '🆔', name: '复制卡片 ID', desc: '复制选中角色卡的 ID（写 operit2 命令要用）', run: copyCardId },
  { id: 'cmd', ic: '📋', name: '生成全部命令', desc: '把当前配置一次性导出为可执行 operit2 命令', run: genAllCommands },
  { id: 'raw', ic: '📄', name: '查看原始 JSON', desc: '查看角色卡 / QQ Bot 的原始 JSON 结构', run: showRaw },
  { id: 'check', ic: '🩺', name: '连通性自检', desc: '检查 API 服务、DeepSeek 接口与密钥状态', run: selfTest },
  { id: 'refresh', ic: '🔄', name: '重新载入', desc: '放弃本页改动，重新载入最新数据', run: () => { reload(); toast('已重新载入'); } },
  { id: 'wipe', ic: '🗑️', name: '清空待应用队列', desc: '丢弃排队中的修改（不会改动宿主配置）', run: wipePending },
];

function renderTools() {
  $('toolsBox').innerHTML = TOOLS.map(t => `
    <div class="tool">
      <h4><span class="ic">${t.ic}</span>${esc(t.name)}</h4>
      <p>${esc(t.desc)}</p>
      <button class="btn sm" onclick="runTool('${t.id}')">执行</button>
    </div>`).join('');
}

function runTool(id) {
  const t = TOOLS.find(x => x.id === id);
  if (t) t.run();
}

// ============ 诊断 ============
function renderDiag() {
  const b = STATE.bridge || {};
  const q = STATE.qqbot || {};
  const keys = b.keys || {};
  const rows = [
    ['宿主 identity', MODE === 'live' ? '已连接' : '（静态模式）', MODE === 'live'],
    ['角色卡数据', MODE === 'live' ? '可读' : '（快照）', true],
    ['QQ Bot Secret', q.appSecretSet ? '已配置' : '未配置', !!q.appSecretSet],
    ['bridge 文件', b.available ? b.path : '未找到', !!b.available],
    ...Object.keys(keys).map(k => ['Key · ' + k, keys[k], !/未配置/.test(String(keys[k]))]),
  ];
  $('diagBox').innerHTML = `
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>检查项</th><th>结果</th><th>状态</th></tr></thead>
      <tbody>${rows.map(r => `
        <tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td>
        <td>${r[2] ? '<span class="tag">OK</span>' : '<span class="tag danger">异常</span>'}</td></tr>`).join('')}
      </tbody></table></div>`;
}

// ============ 工具实现 ============
async function doBackup() {
  if (MODE !== 'live') { toast('静态模式无法备份', true); return; }
  try {
    const r = await api('/api/backup', { method: 'POST' });
    toast('已备份：' + String(r.cards || r.qqbot || 'ok').split('/').pop());
  } catch (e) { toast('备份失败: ' + e.message, true); }
}

function exportPersona() {
  const c = (STATE.cards || []).find(x => x.id === currentCard) || (STATE.cards || [])[0];
  if (!c) { toast('没有角色卡', true); return; }
  const md = `# ${c.name}\n\n> 角色卡 ID: \`${c.id}\`\n> 导出时间: ${new Date().toLocaleString('zh-CN')}\n\n`
    + `## 描述\n\n${c.description || '(无)'}\n\n`
    + `## 开场白\n\n${c.openingStatement || '(无)'}\n\n`
    + `## 人设 (characterSetting)\n\n\`\`\`\n${c.characterSetting || '(空)'}\n\`\`\`\n`;
  downloadText(`${c.name || 'persona'}.md`, md);
  toast('已导出 Markdown');
}

function copyCardId() {
  const c = (STATE.cards || []).find(x => x.id === currentCard);
  if (!c) { toast('请先在角色卡页选中一张卡', true); return; }
  copy(c.id, '卡片 ID 已复制');
}

function genAllCommands() {
  const a = (STATE.qqbot && STATE.qqbot.autoReply) || {};
  const cmds = [];
  if (a.characterSelection) cmds.push(`operit2 prefs set qqbot.autoReply.characterSelection ${JSON.stringify(a.characterSelection)}`);
  if (a.aiTimeoutMs) cmds.push(`operit2 prefs set qqbot.autoReply.aiTimeoutMs ${JSON.stringify(a.aiTimeoutMs)}`);
  if (a.groupReplyMode) cmds.push(`operit2 prefs set qqbot.autoReply.groupReplyMode ${JSON.stringify(a.groupReplyMode)}`);
  if (!cmds.length) { toast('没有可生成的命令', true); return; }
  showCommandBox('# 复制后执行：\n' + cmds.join('\n'));
}

function showRaw() {
  const c = (STATE.cards || []).find(x => x.id === currentCard) || (STATE.cards || [])[0];
  showCommandBox(JSON.stringify({ card: c || null, qqbot: STATE.qqbot }, null, 2).slice(0, 12000));
}

async function selfTest() {
  const lines = [];
  if (MODE === 'live') {
    try { await api('/api/state'); lines.push('✅ API 服务正常'); }
    catch (e) { lines.push('❌ API 服务: ' + e.message); }
  } else {
    lines.push('ℹ️ 静态模式，无后端 API（改动将生成命令）');
  }
  try {
    const r = await fetch('https://api.deepseek.com/v1/chat/completions', { method: 'OPTIONS' });
    lines.push(`ℹ️ DeepSeek 端点可达 (HTTP ${r.status})`);
  } catch (e) { lines.push('❌ DeepSeek: ' + e.message); }
  const keys = (STATE.bridge && STATE.bridge.keys) || {};
  const anyKey = Object.keys(keys).some(k => !/未配置/.test(String(keys[k])));
  lines.push(anyKey ? '✅ 至少一个 API Key 已配置' : '⚠️ 未检测到已配置的 API Key');
  showCommandBox(lines.join('\n'));
}

async function wipePending() {
  const list = STATE.pending || [];
  if (!list.length) { toast('队列本来就是空的'); return; }
  if (MODE !== 'live') { toast('静态模式无法清空队列', true); return; }
  if (!confirm(`确定要丢弃 ${list.length} 项待应用的修改吗？\n（只清队列，不会改动宿主配置）`)) return;
  try {
    for (const p of list) {
      await api('/api/pending/' + encodeURIComponent(p.file) + '/done', { method: 'POST' });
    }
    toast('队列已清空');
    reload();
  } catch (e) { toast('操作失败: ' + e.message, true); }
}

// ============ 角色卡 ============
function renderCardList() {
  const box = $('cardList');
  const cards = STATE.cards || [];
  if (!cards.length) { box.innerHTML = '<div class="muted">没有角色卡</div>'; return; }
  box.innerHTML = cards.map(c => `
    <div class="card-item ${currentCard === c.id ? 'active' : ''}" onclick="selectCard('${c.id}')">
      <div class="nm">${esc(c.name)}</div>
      <div class="ds">${esc(c.description || '(无描述)')}</div>
      <div class="id">${esc(c.id)}</div>
    </div>`).join('');
}

function selectCard(id) {
  currentCard = id;
  renderCardList();
  renderCardEditor();
}

function renderCardEditor() {
  const c = (STATE.cards || []).find(x => x.id === currentCard);
  if (!c) { $('cardEditor').innerHTML = '<div class="muted">← 从左侧选择一个角色卡</div>'; return; }
  $('cardEditor').innerHTML = `
    <div class="card-head">
      <h2>${esc(c.name)}</h2>
      <button class="btn ghost sm" onclick="exportPersona()">导出人设</button>
    </div>
    <div class="kv">
      <div class="k">卡片 ID</div><div class="v">${esc(c.id)}</div>
      <div class="k">模型</div><div class="v">${esc(c.chatModelId || '(跟随全局)')} <span class="tag">${esc(c.chatModelBindingMode)}</span></div>
      <div class="k">记忆绑定</div><div class="v">${esc(c.memoryBindingMode)}</div>
      <div class="k">最后更新</div><div class="v">${fmtTime(c.updatedAt)} · ${relTime(c.updatedAt)}</div>
    </div>

    <label class="field"><span>名称</span>
      <input id="c_name" type="text" value="${esc(c.name)}"></label>

    <label class="field"><span>描述 (列表里显示)</span>
      <input id="c_description" type="text" value="${esc(c.description)}"></label>

    <label class="field"><span>开场白</span>
      <input id="c_openingStatement" type="text" value="${esc(c.openingStatement)}"></label>

    <label class="field"><span>人设 / characterSetting —— 角色的核心</span>
      <textarea id="c_characterSetting" rows="18">${esc(c.characterSetting)}</textarea>
      <span class="hint" id="c_len"></span></label>

    <label class="field"><span>高级自定义提示 (advancedCustomPrompt)</span>
      <textarea id="c_advancedCustomPrompt" rows="3">${esc(c.advancedCustomPrompt)}</textarea></label>

    <label class="field"><span>备注 / 标记 (marks)</span>
      <input id="c_marks" type="text" value="${esc(c.marks)}"></label>

    <div class="actions">
      <button class="btn primary" onclick="applyCard()">${MODE === 'live' ? '提交到待应用队列' : '生成落盘命令'}</button>
      <button class="btn ghost" onclick="reload()">放弃修改</button>
    </div>
    <p class="hint" style="margin-top:9px">${MODE === 'live'
      ? '保存后由宿主命令落盘即刻生效'
      : '静态模式：生成 operit2 命令，复制到设备终端执行即可生效'}</p>`;

  const ta = $('c_characterSetting');
  if (ta) {
    const upd = () => { $('c_len').textContent = `${ta.value.length} 字`; };
    ta.addEventListener('input', upd); upd();
  }
}

function collectCardPayload() {
  return {
    id: currentCard,
    name: $('c_name').value,
    description: $('c_description').value,
    openingStatement: $('c_openingStatement').value,
    characterSetting: $('c_characterSetting').value,
    advancedCustomPrompt: $('c_advancedCustomPrompt').value,
    marks: $('c_marks').value,
  };
}

async function applyCard() {
  const payload = collectCardPayload();
  if (MODE === 'static') { showCommandBox(buildCardCommand(payload)); return; }
  try {
    const r = await api('/api/apply', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'card', payload })
    });
    toast(r.msg + '：' + r.summary);
    reload();
  } catch (e) { toast('提交失败: ' + e.message, true); }
}

function buildCardCommand(payload) {
  const fields = Object.keys(payload).filter(k => k !== 'id');
  return fields.map(f =>
    `operit2 character update ${payload.id} ${f} ${JSON.stringify(payload[f])}`
  ).join('\n');
}

// ============ QQ Bot ============
function renderQqbot() {
  const q = STATE.qqbot || {};
  const a = q.autoReply || {};
  $('q_appId').value = q.appId || '';
  $('q_appSecret').value = q.appSecretMasked || '';
  $('q_useSandbox').value = q.useSandbox ? '1' : '0';
  $('q_listenerEnabled').value = q.listenerEnabled ? '1' : '0';
  $('q_enabled').checked = !!a.enabled;
  $('q_c2cEnabled').checked = !!a.c2cEnabled;
  $('q_groupEnabled').checked = !!a.groupEnabled;
  $('q_listenGroupMessages').checked = !!a.listenGroupMessages;
  $('q_groupReplyMode').value = a.groupReplyMode || 'mentioned';
  $('q_groupContext').value = a.groupContext || 'shared';
  $('q_aiTimeoutMs').value = a.aiTimeoutMs || 5000;
  $('q_chatGroup').value = a.chatGroup || '';
  $('q_characterSelection').value = a.characterSelection || '';
  $('q_assistantInstruction').value = a.assistantInstruction || '';
}

function fillCardOptions() {
  $('cardOptions').innerHTML = (STATE.cards || [])
    .map(c => `<option value="card:${esc(c.id)}">${esc(c.name)}</option>`).join('');
}

function collectQqbotPayload() {
  return {
    autoReply: {
      enabled: $('q_enabled').checked,
      c2cEnabled: $('q_c2cEnabled').checked,
      groupEnabled: $('q_groupEnabled').checked,
      listenGroupMessages: $('q_listenGroupMessages').checked,
      groupReplyMode: $('q_groupReplyMode').value,
      groupContext: $('q_groupContext').value,
      aiTimeoutMs: parseInt($('q_aiTimeoutMs').value, 10) || 60000,
      chatGroup: $('q_chatGroup').value,
      characterSelection: $('q_characterSelection').value,
      assistantInstruction: $('q_assistantInstruction').value,
    }
  };
}

async function applyQqbot() {
  const payload = collectQqbotPayload();
  if (MODE === 'static') {
    const cmd = Object.entries(payload.autoReply)
      .map(([k, v]) => `operit2 prefs set qqbot.autoReply.${k} ${JSON.stringify(v)}`)
      .join('\n');
    showCommandBox(cmd);
    return;
  }
  try {
    const r = await api('/api/apply', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'qqbot', payload })
    });
    toast(r.msg + '：' + r.summary);
    reload();
  } catch (e) { toast('提交失败: ' + e.message, true); }
}

// ============ bridge ============
function renderBridge() {
  const b = STATE.bridge || {};
  if (!b.available) {
    $('bridgeInfo').innerHTML = `
      <div class="notice warn">未找到 <code>qq_bridge.js</code>。它在 Redmi 上（proot 内 <code>/opt/lagrange/</code>），需要通过 ADB 读取，或把本面板放到同机运行。</div>
      <div class="kv"><div class="k">期望路径</div><div class="v">${esc(b.path || '')}</div></div>`;
    return;
  }
  $('bridgeInfo').innerHTML = `
    <div class="kv">
      <div class="k">文件</div><div class="v">${esc(b.path)}</div>
      <div class="k">机器人 QQ (SELF_ID)</div><div class="v">${esc(b.SELF_ID)}</div>
      <div class="k">白名单 ALLOW_UIDS</div><div class="v">${(b.ALLOW_UIDS || []).map(u => `<span class="tag">${esc(u)}</span>`).join(' ') || '<span class="tag danger">空</span>'}</div>
      <div class="k">TEXT_PROVIDER</div><div class="v">${esc(b.TEXT_PROVIDER || '(默认 deepseek)')}</div>
    </div>
    <h3>API Key 状态</h3>
    <div class="kv">${Object.keys(b.keys || {}).map(k =>
      `<div class="k">${esc(k)}</div><div class="v">${esc(b.keys[k])}</div>`).join('') || '<div class="k">-</div><div class="v">未读取到</div>'}</div>
    <label class="field" style="margin-top:14px"><span>白名单 (逗号分隔)</span>
      <input id="b_allow" type="text" value="${esc((b.ALLOW_UIDS || []).join(','))}"></label>
    <div class="actions">
      <button class="btn primary" onclick="applyBridge()">${MODE === 'live' ? '提交白名单修改' : '生成修改命令'}</button>
      <span class="hint">白名单改动需推送文件到 Redmi 并重启 bridge</span>
    </div>`;
}

async function applyBridge() {
  const allow = $('b_allow').value.split(',').map(s => s.trim()).filter(Boolean);
  if (MODE === 'static') {
    showCommandBox([
      '# 1) 本机改白名单',
      `sed -i "s/const ALLOW_UIDS = new Set(\\[[^\\]]*\\])/const ALLOW_UIDS = new Set([${allow.map(a => `'${a}'`).join(',')}])/" qq_bridge.js`,
      '',
      '# 2) 推送到 Redmi 并重启',
      'adb push qq_bridge.js /data/local/tmp/qq_bridge.js',
      'adb shell "cd /opt/lagrange && node --check qq_bridge.js"'
    ].join('\n'));
    return;
  }
  try {
    const r = await api('/api/apply', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'bridge', payload: { ALLOW_UIDS: allow } })
    });
    toast(r.msg);
    reload();
  } catch (e) { toast('提交失败: ' + e.message, true); }
}

// ============ 待应用 ============
function renderPending() {
  const box = $('pendingList');
  const list = STATE.pending || [];
  if (!list.length) { box.innerHTML = '<div class="muted">队列为空——没有待应用的修改</div>'; return; }
  box.innerHTML = list.map(p => `
    <div class="pend">
      <div class="top">
        <div>
          <div class="sum">${esc(p.summary)}</div>
          <div class="meta">${esc(p.target)} · ${esc(p.createdAt)} · ${esc(p.file)}</div>
        </div>
        <div class="btns">
          <button class="btn sm" onclick="copyPend('${esc(p.file)}')">复制命令</button>
          ${MODE === 'live' ? `<button class="btn sm" onclick="markDone('${esc(p.file)}')">标记完成</button>` : ''}
        </div>
      </div>
      <pre>${esc(JSON.stringify(p.payload, null, 2).slice(0, 3000))}</pre>
    </div>`).join('');
}

async function copyPend(file) {
  const p = (STATE.pending || []).find(x => x.file === file);
  if (!p) return;
  copy('# 复制后执行：\n' + buildPendCommand(p), '命令已复制');
}

function buildPendCommand(p) {
  if (p.target === 'card') {
    const fields = Object.keys(p.payload).filter(k => k !== 'id');
    return fields.map(f => `operit2 character update ${p.payload.id} ${f} ${JSON.stringify(p.payload[f])}`).join('\n');
  }
  if (p.target === 'qqbot') {
    const ar = p.payload.autoReply || {};
    return Object.entries(ar)
      .map(([k, v]) => `operit2 prefs set qqbot.autoReply.${k} ${JSON.stringify(v)}`)
      .join('\n');
  }
  return '# ' + p.summary;
}

async function markDone(file) {
  try {
    await api('/api/pending/' + encodeURIComponent(file) + '/done', { method: 'POST' });
    toast('已标记完成');
    reload();
  } catch (e) { toast('操作失败: ' + e.message, true); }
}

// ============ DeepSeek 对话 ============
const DS_API = 'https://api.deepseek.com/v1/chat/completions';
const DS_MODEL = 'deepseek-v4-flash';

function chatPersona() {
  const p = $('chatPersona').value;
  if (p === 'card') {
    const sel = ((STATE.qqbot && STATE.qqbot.autoReply && STATE.qqbot.autoReply.characterSelection) || '');
    const id = sel.replace(/^card:/, '');
    const c = (STATE.cards || []).find(x => x.id === id) || (STATE.cards || [])[0];
    if (c && c.characterSetting) {
      return `你现在扮演「${c.name}」。以下是角色设定，请严格遵守：\n\n${c.characterSetting}`;
    }
    return '你现在扮演「沈不渝」。性格：外冷内热、害羞嘴硬、暗恋对方多年。回复简短自然，8-12 字。';
  }
  if (p === 'system') {
    return window.prompt('输入自定义 system 提示词：') || '';
  }
  return '';
}

function ensureChatKeyField() {
  if ($('chatKey')) return;
  const wrap = document.createElement('div');
  wrap.id = 'chatKeyWrap';
  wrap.className = 'chat-opts';
  wrap.innerHTML = `<label style="flex:1;min-width:220px">API Key
      <input id="chatKey" type="password" placeholder="sk-..." autocomplete="off" style="width:100%;margin-top:5px">
    </label>`;
  const row = document.querySelector('.chat-opts');
  row.parentNode.insertBefore(wrap, row);
  wrap.style.display = MODE === 'live' ? 'none' : 'block';
}

function updateChatHint() {
  ensureChatKeyField();
  const h = $('chatHint');
  if (!h) return;
  if (MODE === 'live') {
    h.innerHTML = '💡 实时模式：密钥由服务端持有，不经过浏览器 —— 直接调用你的 DeepSeek 账号。';
  } else {
    h.innerHTML = '⚠️ 静态模式：需自行填入 API Key，<b>会留在浏览器里</b>，建议只用本机实时版。';
  }
  const w = $('chatKeyWrap');
  if (w) w.style.display = MODE === 'live' ? 'none' : 'block';
}

function chatLogRender() {
  const log = $('chatLog');
  if (!log) return;
  if (!CHAT.msgs.length) {
    log.innerHTML = `
      <div style="margin:auto;text-align:center;color:var(--muted);max-width:420px;padding:20px">
        <div style="font-size:38px;margin-bottom:10px">💬</div>
        <div style="font-size:14.5px;margin-bottom:8px">用你的 DeepSeek 账号直接对话</div>
        <div style="font-size:12.5px;line-height:1.7">
          可选「人格」加载沈不渝的人设，<br>用来调试角色回复效果，<br>不改动线上配置。
        </div>
      </div>`;
    return;
  }
  log.innerHTML = CHAT.msgs.map(m => {
    if (m.role === 'sys') return `<div class="notice">${esc(m.content)}</div>`;
    const who = m.role === 'me' ? '我' : 'DeepSeek';
    const think = (m.think && $('chatShowThink') && $('chatShowThink').checked)
      ? `<div class="think">${esc(m.think)}</div>` : '';
    return `<div class="msg ${m.role === 'me' ? 'me' : 'ai'}">
      <div class="av">${m.role === 'me' ? '我' : 'DS'}</div>
      <div class="bub"><span class="who">${who}</span>${think}${esc(m.content)}</div>
    </div>`;
  }).join('');
  log.scrollTop = log.scrollHeight;
}

async function chatSend() {
  if (CHAT.busy) return;
  const ta = $('chatInput');
  const text = ta.value.trim();
  if (!text) return;

  const key = MODE === 'live' ? '' : (($('chatKey') && $('chatKey').value.trim()) || '');
  if (MODE === 'static' && !key) {
    toast('静态模式需要先填入 API Key', true);
    if ($('chatKey')) $('chatKey').focus();
    return;
  }

  CHAT.msgs.push({ role: 'me', content: text });
  ta.value = ''; ta.style.height = 'auto';
  chatLogRender();

  const sys = chatPersona();
  if (sys) {
    CHAT.msgs.push({ role: 'sys', content: '已加载人格：' + sys.slice(0, 50).replace(/\n/g, ' ') + (sys.length > 50 ? '…' : '') });
    chatLogRender();
  }

  CHAT.busy = true;
  const btn = $('chatSend');
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span>';

  try {
    const r = await callDeepSeek(key);
    CHAT.msgs.push({ role: 'ai', content: r.content, think: r.think });
  } catch (e) {
    CHAT.msgs.push({ role: 'ai', content: '❌ 调用失败：' + e.message });
  } finally {
    CHAT.busy = false;
    btn.disabled = false;
    btn.textContent = '发送';
    chatLogRender();
  }
}

async function callDeepSeek(key) {
  const hist = CHAT.msgs
    .filter(m => m.role === 'me' || m.role === 'ai')
    .slice(-20)
    .map(m => ({ role: m.role === 'me' ? 'user' : 'assistant', content: m.content }));

  const sys = chatPersona();
  const messages = [];
  if (sys) messages.push({ role: 'system', content: sys });
  messages.push(...hist);

  const temp = parseFloat($('chatTemp').value) || 0.7;
  const headers = { 'Content-Type': 'application/json' };
  let url = DS_API;

  if (MODE === 'live') {
    // 服务端代理：密钥不进浏览器
    url = '/api/chat';
  } else {
    headers['Authorization'] = 'Bearer ' + key;
  }

  const body = JSON.stringify({
    messages, model: DS_MODEL, temperature: temp,
    max_tokens: 2048, stream: false
  });

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90000);
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers, body, signal: ctrl.signal });
  } catch (e) {
    clearTimeout(timer);
    if (e.name === 'AbortError') throw new Error('请求超时（90s）');
    throw e;
  }
  clearTimeout(timer);

  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${t.slice(0, 200)}`);
  }
  const j = await res.json();
  const msg = (j.choices && j.choices[0] && j.choices[0].message) || {};
  let content = msg.content || '';
  if (Array.isArray(content)) content = content.map(x => (x && x.text) || '').join('');
  if (!content) {
    const rsn = msg.reasoning_content || (j.reasoning_content || '');
    if (rsn) content = '（模型只返回了思考过程）\n' + rsn;
  }
  if (!content) throw new Error('返回内容为空：' + JSON.stringify(j).slice(0, 200));
  return { content, think: msg.reasoning_content || '' };
}

function chatClear() {
  if (CHAT.msgs.length && !confirm('确定清空当前对话记录吗？')) return;
  CHAT.msgs = [];
  chatLogRender();
}

function chatExport() {
  if (!CHAT.msgs.length) { toast('还没有对话内容', true); return; }
  const md = CHAT.msgs.map(m => {
    if (m.role === 'sys') return `> ${m.content}\n`;
    return `**${m.role === 'me' ? '我' : 'DeepSeek'}**: ${m.content}\n`;
  }).join('\n');
  downloadText(`chat-${Date.now()}.md`, '# DeepSeek 对话记录\n\n' + md);
  toast('已导出对话记录');
}

// ---------- 命令展示框 ----------
function showCommandBox(cmd) {
  let box = $('cmdBox');
  if (!box) {
    box = document.createElement('div');
    box.id = 'cmdBox';
    box.className = 'cmdbox';
    document.body.appendChild(box);
  }
  box.innerHTML = `
    <div class="cmd-head">
      <strong>在设备终端执行以下命令即可生效</strong>
      <button class="btn sm" onclick="copyCmdBox()">复制</button>
      <button class="btn sm ghost" onclick="document.getElementById('cmdBox').remove()">关闭</button>
    </div>
    <pre id="cmdText">${esc(cmd)}</pre>`;
  box.style.display = 'block';
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function copyCmdBox() {
  const t = $('cmdText');
  if (!t) return;
  await copy(t.textContent, '已复制到剪贴板');
}

// ---------- 标签页 ----------
document.querySelectorAll('.tab').forEach(t => {
  t.onclick = () => {
    document.querySelectorAll('.tab').forEach(x => x.classList.remove('active'));
    document.querySelectorAll('.page').forEach(x => x.classList.remove('active'));
    t.classList.add('active');
    $('page-' + t.dataset.tab).classList.add('active');
  };
});

// ---------- 输入框自动增高 + 回车发送 ----------
function initChatInput() {
  const ta = $('chatInput');
  if (!ta) return;
  ta.addEventListener('input', () => {
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 130) + 'px';
  });
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      chatSend();
    }
  });
  $('chatShowThink').addEventListener('change', chatLogRender);
  $('chatPersona').addEventListener('change', updateChatHint);
}

// ---------- 启动 ----------
(async function init() {
  initChatInput();
  await detectMode();
  await reload();
  chatLogRender();
  setInterval(() => { if (!document.hidden) reload(); }, MODE === 'live' ? 15000 : 60000);
})();