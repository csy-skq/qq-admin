/* QQ 陪聊 · 配置控制台 · 前端逻辑
 * 双模式：
 *   live   —— 宿主任意 Node 服务提供 /api/*，读写实时
 *   static —— GitHub Pages 纯静态，读 data/state.json 快照，
 *              修改时生成 operit2 命令供复制到设备执行
 */
'use strict';

let STATE = { cards: [], qqbot: {}, bridge: {}, pending: [] };
let currentCard = null;
let MODE = 'static';          // 'live' | 'static'
let API_BASE = '';            // live 模式下的 API 前缀

// ---------- 工具 ----------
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
  const res = await fetch(API_BASE + path, opts);
  const data = await res.json().catch(() => ({ ok: false, err: '响应解析失败' }));
  if (!res.ok || data.ok === false) throw new Error(data.err || ('HTTP ' + res.status));
  return data;
}

// ---------- 模式探测 ----------
async function detectMode() {
  // 1) 先试同源 /api/state（live 服务）
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3000);
    const res = await fetch('/api/state', { signal: ctrl.signal });
    clearTimeout(t);
    if (res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        MODE = 'live';
        return;
      }
    }
  } catch (e) { /* 静态站点无 API，走快照 */ }

  // 2) 退回静态快照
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

// ---------- 加载 ----------
async function reload() {
  try {
    await loadState();
    $('identPath').textContent = MODE === 'live'
      ? (STATE.identityRoot || '')
      : ('静态快照 · ' + (STATE.exportedAt || STATE.time || '').slice(0, 19).replace('T', ' '));
    $('modeTag').textContent = MODE === 'live' ? '实时模式' : '静态模式';
    $('modeTag').className = 'tag ' + (MODE === 'live' ? 'ok' : 'warn');
    $('statCards').textContent = `角色卡 ${(STATE.cards || []).length}`;
    const pend = (STATE.pending || []).length;
    $('statPending').textContent = `待应用 ${pend}`;
    $('pendingBadge').textContent = pend;
    renderCardList();
    renderQqbot();
    renderBridge();
    renderPending();
    fillCardOptions();
  } catch (e) {
    toast('加载失败: ' + e.message, true);
  }
}

// ---------- 角色卡 ----------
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
  const ts = c.updatedAt ? new Date(c.updatedAt).toLocaleString('zh-CN') : '—';
  $('cardEditor').innerHTML = `
    <div class="kv">
      <div class="k">卡片 ID</div><div class="v">${esc(c.id)}</div>
      <div class="k">名称</div><div class="v">${esc(c.name)}</div>
      <div class="k">模型</div><div class="v">${esc(c.chatModelId || '(跟随全局)')} <span class="tag">${esc(c.chatModelBindingMode)}</span></div>
      <div class="k">记忆绑定</div><div class="v">${esc(c.memoryBindingMode)}</div>
      <div class="k">最后更新</div><div class="v">${esc(ts)}</div>
    </div>

    <label class="field"><span>名称</span>
      <input id="c_name" type="text" value="${esc(c.name)}"></label>

    <label class="field"><span>描述 (列表里显示)</span>
      <input id="c_description" type="text" value="${esc(c.description)}"></label>

    <label class="field"><span>开场白</span>
      <input id="c_openingStatement" type="text" value="${esc(c.openingStatement)}"></label>

    <label class="field"><span>人设 / characterSetting —— 角色的核心</span>
      <textarea id="c_characterSetting" rows="20">${esc(c.characterSetting)}</textarea></label>

    <label class="field"><span>高级自定义提示 (advancedCustomPrompt)</span>
      <textarea id="c_advancedCustomPrompt" rows="4">${esc(c.advancedCustomPrompt)}</textarea></label>

    <label class="field"><span>备注 / 标记 (marks)</span>
      <input id="c_marks" type="text" value="${esc(c.marks)}"></label>

    <div class="actions">
      <button class="btn primary" onclick="applyCard()">${MODE === 'live' ? '提交到待应用队列' : '生成落盘命令'}</button>
      <button class="btn ghost" onclick="reload()">放弃修改</button>
      <span class="hint">${MODE === 'live'
        ? '保存后由宿主命令落盘即刻生效'
        : '静态模式：生成 operit2 命令，复制到设备终端执行即可生效'}</span>
    </div>`;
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
  if (MODE === 'static') {
    const cmd = buildCardCommand(payload);
    showCommandBox(cmd);
    return;
  }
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

// ---------- QQ Bot ----------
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
    const ar = payload.autoReply;
    const cmd = Object.entries(ar)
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

// ---------- bridge ----------
function renderBridge() {
  const b = STATE.bridge || {};
  if (!b.available) {
    $('bridgeInfo').innerHTML = `
      <div class="kv">
        <div class="k">状态</div><div class="v"><span class="tag danger">未找到文件</span></div>
        <div class="k">路径</div><div class="v">${esc(b.path || '')}</div>
      </div>
      <p class="hint">qq_bridge.js 在 Redmi 上（proot 内 /opt/lagrange/）。可通过 ADB 读取，或把本面板放到同机运行。</p>`;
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
    <div class="actions">
      <button class="btn" onclick="applyBridge()">${MODE === 'live' ? '提交白名单修改' : '生成修改命令'}</button>
      <span class="hint">白名单改动需推送文件到 Redmi 并重启 bridge</span>
    </div>
    <label class="field" style="margin-top:12px"><span>白名单 (逗号分隔)</span>
      <input id="b_allow" type="text" value="${esc((b.ALLOW_UIDS || []).join(','))}"></label>`;
}

async function applyBridge() {
  const allow = $('b_allow').value.split(',').map(s => s.trim()).filter(Boolean);
  if (MODE === 'static') {
    showCommandBox([
      `# 1) 本机改白名单`,
      `sed -i "s/const ALLOW_UIDS = new Set(\\[[^\\]]*\\])/const ALLOW_UIDS = new Set([${allow.map(a => `'${a}'`).join(',')}])/" qq_bridge.js`,
      `# 2) 推送到 Redmi 并重启`,
      `adb push qq_bridge.js /data/local/tmp/qq_bridge.js`,
      `adb shell "cd /opt/lagrange && node --check qq_bridge.js && kill \$(pidof node)"`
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

// ---------- 待应用 ----------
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
  const text = '# 复制后执行：\n' + buildPendCommand(p);
  try {
    await navigator.clipboard.writeText(text);
    toast('命令已复制到剪贴板');
  } catch (e) {
    showCommandBox(text);
  }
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

async function doBackup() {
  if (MODE !== 'live') { toast('静态模式无法备份', true); return; }
  try {
    const r = await api('/api/backup', { method: 'POST' });
    toast('已备份：' + (r.cards || r.qqbot || 'ok').split('/').pop());
  } catch (e) { toast('备份失败: ' + e.message, true); }
}

// ---------- 命令展示框（静态模式核心交互） ----------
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
  try {
    await navigator.clipboard.writeText(t.textContent);
    toast('已复制到剪贴板');
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = t.textContent;
    document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
    toast('已复制到剪贴板');
  }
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

(async function init() {
  await detectMode();
  await reload();
  if (MODE === 'static') {
    setInterval(() => { if (!document.hidden) reload(); }, 60000);
  } else {
    setInterval(() => { if (!document.hidden) reload(); }, 15000);
  }
})();