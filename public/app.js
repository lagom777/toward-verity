import { STRINGS, LANGS, t } from './i18n.js';

const $ = s => document.querySelector(s);
if (/Electron/.test(navigator.userAgent) && /Mac/.test(navigator.platform)) document.body.classList.add('electron-mac');
const log = $('#log');
const state = { sessions: [], currentId: '', programs: [], participants: [], messages: [], busy: false, configFile: '', shownSetup: false, lang: 'ko', whichCmd: 'which' };
const L = (key, vars) => t(state.lang, key, vars);

// 화면 고정 문구를 고른 언어로 바꾼다.
function applyStatic() {
  document.documentElement.lang = state.lang;
  document.title = L('title');
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = L(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-html]').forEach(el => { el.innerHTML = L(el.dataset.i18nHtml); });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = L(el.dataset.i18nPlaceholder); });
  document.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = L(el.dataset.i18nTitle); });
  document.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', L(el.dataset.i18nAria)); });
  const sel = $('#langSel');
  if (!sel.options.length) {
    for (const l of LANGS) {
      const o = document.createElement('option');
      o.value = l; o.textContent = STRINGS[l].langName;
      sel.appendChild(o);
    }
  }
  sel.value = state.lang;
}

const post = (url, body = {}) => fetch(url, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}).then(async r => {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || r.statusText);
  return body;
});

function agentById(id) { return state.participants.find(a => a.id === id); }
function programById(id) { return state.programs.find(p => p.id === id); }

// 위쪽 줄: 토론 참가자 칩 + "+ 참가자"
function renderAgents() {
  const box = $('#agents');
  box.innerHTML = '';
  for (const a of state.participants) {
    const needsLogin = a.available && a.auth === 'needs-login';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (!a.available ? ' missing' : needsLogin ? ' login' : a.active ? '' : ' off');
    b.innerHTML = '<span class="dot"></span><span></span>';
    b.querySelector('.dot').style.background = a.color;
    b.lastChild.textContent = a.name + (needsLogin ? ` · ${L('chipNeedsLogin')}` : '');
    b.title = !a.available ? L('chipInstallTitle')
      : needsLogin ? L('chipLoginTitle')
      : a.active ? L('chipRemoveTitle') : L('chipAddTitle');
    b.onclick = () => {
      if (!a.available || needsLogin) return openSetup();
      post('/api/agent', { id: a.id, active: !a.active });
    };
    box.appendChild(b);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'chip add';
  add.textContent = L('addChip');
  add.onclick = () => openSetup('#partSection');
  box.appendChild(add);
  renderSetup();
}

function openSetup(anchor) {
  if (!$('#setup').open) { modelLoads = {}; $('#setup').showModal(); renderSetup(); } // 창을 열 때마다 모델 목록을 새로 묻는다
  if (anchor) $(anchor)?.scrollIntoView({ block: 'start' });
  else $('#setup').scrollTop = 0;
}

function codeEl(cmd) {
  const c = document.createElement('code');
  c.textContent = cmd;
  c.title = L('copyTitle');
  c.onclick = () => navigator.clipboard?.writeText(cmd).then(() => { c.textContent = L('copied'); setTimeout(() => { c.textContent = cmd; }, 900); });
  return c;
}

function stateText(a) {
  if (a.disabled) return [L('stOff'), ''];
  if (!a.available) return [L('stInstall'), 'warn'];
  if (state.checking && a.auth === 'unknown') return [L('stChecking'), ''];
  if (a.auth === 'needs-login') return [L('stLogin'), 'warn'];
  if (a.auth === 'ok') return [L('stOk'), 'ok'];
  return [L('stInstalled'), 'ok'];
}

// 터미널 창에서 이 AI의 로그인·설치 명령을 연다. 끝나고 앱으로 돌아오면 자동으로 다시 확인.
async function runCommand(kind, a, note) {
  try {
    const r = await fetch(`/api/${kind}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: a.id }) }).then(r => r.json());
    if (r.error) throw new Error(r.error);
    state.waitingFor = a.id;
    note.textContent = r.ok
      ? (kind === 'login' ? L('termLogin') : L('termInstall'))
      : L('termFail');
    if (!r.ok) note.append(codeEl(r.command));
  } catch (err) { note.textContent = err.message; }
}

// 모델 고르기: 기본(CLI 설정 그대로) · CLI가 알려 준 목록 · 직접 입력
const modelCache = {};
let modelLoads = {};
// 창을 열 때마다 프로그램별로 한 번씩 CLI에 묻는다. 새 목록이 오기 전에는 지난번 목록을 보여 주고, 못 받으면 다음에 다시 묻는다.
function loadModels(programId) {
  const loads = modelLoads;
  return loads[programId] ||= post('/api/models', { id: programId })
    .then(r => { if (r.models?.length) modelCache[programId] = r.models; })
    .catch(() => {})
    .then(() => { if (modelCache[programId]) loads[programId].done = true; else delete loads[programId]; });
}
function modelSelect(programId, current, note, onPick) {
  const wrap = document.createElement('span');
  const sel = document.createElement('select');
  const fill = (list, value) => {
    sel.innerHTML = '';
    const opts = [['', L('modelDefault')], ...list.map(m => [m, m])];
    if (current && !list.includes(current)) opts.push([current, current]);
    opts.push(['__custom__', L('modelCustom')]);
    for (const [v, tx] of opts) {
      const o = document.createElement('option');
      o.value = v; o.textContent = tx;
      sel.appendChild(o);
    }
    sel.value = value;
  };
  const shown = modelCache[programId];
  fill(shown || [], current || '');
  if (!modelLoads[programId]?.done && $('#setup').open) {
    if (!shown) note.textContent = L('modelLoading');
    loadModels(programId).then(() => {
      if (!sel.isConnected) return;
      const list = modelCache[programId];
      if (list && String(list) !== String(shown)) fill(list, sel.value);
      const allDone = Object.keys(modelLoads).every(id => modelCache[id]);
      if (list && allDone && note.textContent === L('modelLoading')) note.textContent = '';
      if (!list) note.textContent = L('modelNoList');
    });
  }
  sel.onchange = () => {
    if (sel.value !== '__custom__') return onPick(sel.value);
    // Electron에는 prompt()가 없어서 입력칸을 바로 보여 준다.
    const input = document.createElement('input');
    input.placeholder = L('modelName');
    input.value = current || '';
    const save = document.createElement('button');
    save.className = 'small'; save.textContent = L('save');
    save.onclick = () => onPick(input.value.trim());
    input.onkeydown = e => { if (e.key === 'Enter') onPick(input.value.trim()); };
    sel.replaceWith(input, save);
    input.focus();
  };
  wrap.append(sel);
  return wrap;
}

// 쓸 수 있는 모델은 요금제마다 달라서, 고르면 한 번 불러 보고 그 참가자 줄에 되는지 적는다.
const checks = {}; // 참가자 id → { text, cls }
async function checkParticipant(id) {
  const c = checks[id] = { text: L('checkWait'), cls: '' };
  paintCheck(id);
  try {
    const r = await post('/api/participants/check', { id });
    c.text = r.message; c.cls = r.ok ? 'ok' : 'warn';
  } catch (err) { c.text = err.message; c.cls = 'warn'; }
  if (checks[id] === c) paintCheck(id); // 그 사이 다른 모델을 골랐으면 버린다
}
function paintCheck(id) {
  const el = [...document.querySelectorAll('#partList .check')].find(e => e.dataset.id === id);
  if (!el) return;
  el.textContent = checks[id]?.text || '';
  el.className = `check ${checks[id]?.cls || ''}`;
}

function showResult(note, r) { note.textContent = r?.warning || ''; note.classList.toggle('warn', Boolean(r?.warning)); }

// AI 연결 창의 "토론 참가자" 부분
function renderParticipants() {
  const list = $('#partList');
  list.innerHTML = '';
  const note = $('#partNote');
  if (!state.participants.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = L('noParticipants');
    list.appendChild(li);
  }
  for (const a of state.participants) {
    const program = programById(a.program);
    const li = document.createElement('li');
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = '<span class="dot"></span><b></b>';
    row.querySelector('.dot').style.background = a.color;
    row.querySelector('b').textContent = a.name;
    if (program?.canPickModel && program.available) {
      row.querySelector('b').textContent = program.name; // 모델은 옆 칸에 보인다
      const sp = document.createElement('span');
      sp.className = 'model';
      sp.append(modelSelect(a.program, a.model, note, m =>
        post('/api/participants/model', { id: a.id, model: m }).then(r => { showResult(note, r); checkParticipant(a.id); }).catch(err => { note.textContent = err.message; })));
      row.append(sp);
    }
    const st = document.createElement('span');
    st.className = 'state';
    if (program) {
      const [txt, cls] = stateText(program);
      st.textContent = txt;
      if (cls) st.classList.add(cls);
    }
    row.append(st);
    const rm = document.createElement('button');
    rm.className = 'small ghost icon';
    rm.textContent = '×';
    rm.title = L('removeTitle');
    rm.onclick = () => post('/api/participants/remove', { id: a.id }).then(() => { delete checks[a.id]; showResult(note); }).catch(err => { note.textContent = err.message; });
    row.append(rm);
    const check = document.createElement('div');
    check.className = 'check';
    check.dataset.id = a.id;
    li.append(row, check);
    list.appendChild(li);
    paintCheck(a.id);
  }
  // 추가 줄: 프로그램 + 모델 + 추가
  const addRow = $('#addRow');
  addRow.innerHTML = '';
  const usable = state.programs.filter(p => p.available);
  if (!usable.length) return;
  const progSel = document.createElement('select');
  progSel.setAttribute('aria-label', L('pickProgram'));
  for (const p of usable) {
    const o = document.createElement('option');
    o.value = p.id; o.textContent = p.name;
    progSel.appendChild(o);
  }
  if (state.addProgram && usable.some(p => p.id === state.addProgram)) progSel.value = state.addProgram;
  let chosenModel = '';
  const modelHolder = document.createElement('span');
  const mountModel = () => {
    modelHolder.innerHTML = '';
    chosenModel = '';
    const p = programById(progSel.value);
    if (p?.canPickModel) modelHolder.append(modelSelect(p.id, '', note, m => { chosenModel = m; }));
  };
  progSel.onchange = () => { state.addProgram = progSel.value; mountModel(); };
  mountModel();
  const btn = document.createElement('button');
  btn.className = 'small'; btn.textContent = L('addBtn');
  btn.onclick = () => {
    // 직접 입력칸이 떠 있으면 그 값을 쓴다
    const typed = modelHolder.querySelector('input');
    const model = typed ? typed.value.trim() : chosenModel;
    post('/api/participants/add', { program: progSel.value, model }).then(r => { showResult(note, r); checkParticipant(r.id); }).catch(err => { note.textContent = err.message; });
  };
  addRow.append(progSel, modelHolder, btn);
  const both = programById('antigravity')?.available && programById('gemini')?.available;
  $('#partHint').textContent = both ? `${L('addHint')} ${L('familyNote')}` : L('addHint');
}

function renderSetup() {
  renderParticipants();
  const list = $('#setupList');
  list.innerHTML = '';
  for (const a of state.programs) {
    const li = document.createElement('li');
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = '<span class="dot"></span><b></b><span class="state"></span>';
    row.querySelector('.dot').style.background = a.color;
    row.querySelector('b').textContent = a.name;
    const [txt, cls] = stateText(a);
    const st = row.querySelector('.state');
    st.textContent = txt;
    if (cls) st.classList.add(cls);
    const note = document.createElement('div');
    note.className = 'step';
    if (!a.disabled && !a.available && a.install) {
      if (a.canRunInstall) {
        const btn = document.createElement('button');
        btn.className = 'small'; btn.textContent = L('install');
        btn.onclick = () => runCommand('install', a, note);
        row.appendChild(btn);
      }
      const s = document.createElement('div');
      s.className = 'step';
      s.append(L('installColon'));
      s.append(a.canRunInstall ? codeEl(a.install) : a.install);
      // 윈도우의 뮤즈처럼 PowerShell에서만 되는 명령은 그렇다고 적는다.
      if (a.installShell) s.append(` (${a.installShell})`);
      li.append(row, s);
    } else {
      li.append(row);
    }
    if (a.available && a.login && a.auth !== 'ok') {
      const btn = document.createElement('button');
      btn.className = a.auth === 'needs-login' ? 'small' : 'small ghost';
      btn.textContent = L('login');
      btn.onclick = () => runCommand('login', a, note);
      row.appendChild(btn);
    }
    if (!a.available && a.login && !a.disabled) {
      const s = document.createElement('div');
      s.className = 'step';
      s.append(L('afterInstallLogin'), codeEl(a.login));
      li.append(s);
    }
    if (a.disabled) {
      const btn = document.createElement('button');
      btn.className = 'small'; btn.textContent = L('enable');
      btn.onclick = () => post('/api/enable', { id: a.id, enabled: true }).catch(err => { note.textContent = err.message; });
      row.appendChild(btn);
    }
    if (a.available && a.path) {
      const s = document.createElement('div');
      s.className = 'step path';
      s.textContent = a.path;
      li.append(s);
    }
    // 설치했는데도 못 찾으면: 터미널에서 `which 명령`으로 나온 위치를 직접 넣는다.
    if (!a.available && !a.disabled) {
      const s = document.createElement('div');
      s.className = 'step';
      const link = document.createElement('a');
      link.href = '#'; link.textContent = L('pathLink');
      link.onclick = e => {
        e.preventDefault();
        s.innerHTML = '';
        s.append(L('pathHint1'), codeEl(`${state.whichCmd} ${a.cmd}`), L('pathHint2'));
        const input = document.createElement('input');
        input.placeholder = `/Users/…/${a.cmd}`;
        const save = document.createElement('button');
        save.className = 'small'; save.textContent = L('save');
        save.onclick = () => post('/api/set-path', { id: a.id, path: input.value }).catch(err => { note.textContent = err.message; });
        s.append(input, save);
        input.focus();
      };
      s.append(link);
      li.append(s);
    }
    li.append(note);
    list.appendChild(li);
  }
  $('#configFile').textContent = state.configFile ? `${L('configLabel')}: ${state.configFile}` : '';
}

// ---- 토론 목록 (왼쪽) ----
// 아직 아무 말도 안 한 새 토론은 저장 전이라 목록에 없다. 맨 위에 자리만 보여 준다.
const sessionItems = () => (state.sessions.some(s => s.id === state.currentId) ? state.sessions : [{ id: state.currentId, title: '' }, ...state.sessions]);

function renderSessions() {
  const list = $('#sessionList');
  list.innerHTML = '';
  const items = sessionItems();
  for (const s of items) {
    const li = document.createElement('li');
    if (s.id === state.currentId) li.className = 'current';
    const open = document.createElement('button');
    open.className = 'open'; open.type = 'button';
    open.textContent = s.title || L('untitled');
    open.title = [s.title, L('sessionKeys')].filter(Boolean).join('\n');
    open.onclick = () => { if (s.id !== state.currentId) post('/api/sessions/open', { id: s.id }).catch(err => notice(err.message, true)); };
    li.append(open);
    if (s.title) {
      const del = document.createElement('button');
      del.className = 'del'; del.type = 'button'; del.textContent = '×'; del.title = L('deleteSession');
      del.onclick = () => { if (confirm(L('deleteConfirm', { title: s.title }))) post('/api/sessions/delete', { id: s.id }).catch(err => notice(err.message, true)); };
      li.append(del);
    }
    list.append(li);
  }
}

// ---- 맨 아래 따라가기 ----
// 맨 아래를 보고 있으면 새 글·높이 변화(생각 중 줄, 안내 줄, 입력창 크기)에도 맨 아래에 붙어 있는다.
// 위로 올려 읽는 중이면 AI 답이 와도 그대로 두고, 내가 보내면 항상 맨 아래로 간다.
let stick = true;
const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 80;
let scrollFrame = 0;
function toBottom(force = false) {
  if (force) stick = true;
  if (!stick) return;
  log.scrollTop = log.scrollHeight;
  // 글자 그리기·줄바꿈이 끝나 높이가 바뀐 뒤에도 한 번 더
  cancelAnimationFrame(scrollFrame);
  scrollFrame = requestAnimationFrame(() => { if (stick) log.scrollTop = log.scrollHeight; });
}
log.addEventListener('scroll', () => { stick = nearBottom(); }, { passive: true });
// 대화 칸 크기가 바뀌면(아래 줄이 생기거나 창 크기가 바뀌면) 다시 붙인다.
const followResize = new ResizeObserver(() => toBottom());
followResize.observe(log);

function showMessages(messages) {
  log.querySelectorAll('.msg, .notice').forEach(n => { followResize.unobserve(n); n.remove(); });
  $('#empty').hidden = messages.length > 0;
  state.messages = [];
  messages.forEach(m => { state.messages.push(m); addMessage(m); });
  toBottom(true);
}

function addMessage(m) {
  $('#empty').hidden = true;
  const el = document.createElement('div');
  el.className = 'msg ' + (m.role === 'user' ? 'user' : 'agent') + (m.kind === 'open' || m.kind === 'start' ? ' question' : '');
  const body = document.createElement('div');
  body.className = 'body';
  if (m.role !== 'user') {
    const av = document.createElement('div');
    av.className = 'avatar';
    av.style.background = m.color || '#888';
    av.textContent = (m.name || '?').slice(0, 1);
    el.appendChild(av);
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = m.name + (m.kind === 'open' || m.kind === 'start' ? ` · ${L('firstQuestion')}` : m.kind === 'oppose' ? ` · ${L('opposeTag')}` : m.kind === 'agree' ? ` · ${L('agreeTag')}` : '');
    body.appendChild(name);
  }
  const text = document.createElement('div');
  text.className = 'text';
  // AI가 **별표 두 개**로 감싼 핵심 구절만 굵게 그린다 (다른 마크다운은 글자 그대로).
  m.text.split(/\*\*(.+?)\*\*/s).forEach((part, i) => {
    if (!part) return;
    if (i % 2) { const b = document.createElement('strong'); b.textContent = part; text.append(b); } else text.append(part);
  });
  body.appendChild(text);
  el.appendChild(body);
  const copy = document.createElement('button');
  copy.className = 'copy'; copy.type = 'button'; copy.textContent = '⧉'; copy.title = L('copyOne');
  copy.onclick = () => navigator.clipboard?.writeText(plain(m.text)).then(() => flash(copy, '✓'));
  el.appendChild(copy);
  log.appendChild(el);
  followResize.observe(el); // 말 칸 높이가 늦게 바뀌어도 따라간다
  toBottom(m.role === 'user');
}

function notice(text, isError) {
  const el = document.createElement('div');
  el.className = 'notice' + (isError ? ' error' : '');
  el.textContent = text;
  log.appendChild(el);
  toBottom();
}

/** 주고받기 횟수 표시. 목록에 없는 값(설정 파일에 적은 3 같은)은 그대로 하나 더 넣는다. */
function setRounds(n) {
  const sel = $('#roundsSel');
  const v = String(n);
  if (![...sel.options].some(o => o.value === v)) {
    const o = document.createElement('option');
    o.value = v; o.textContent = L('roundsN', { n });
    sel.insertBefore(o, sel.lastElementChild);
  }
  sel.value = v;
  updateUsageWarn();
}

function updateUsageWarn() {
  const until = $('#roundsSel').value === '-1';
  const warn = $('#usageWarn');
  warn.hidden = !until;
  if (until) warn.textContent = L('usageWarn', { n: state.maxTurns || 100 });
}

function setBusy(b) {
  state.busy = b;
  $('#stopBtn').disabled = !b;
  $('#askBtn').disabled = b;
}

// ---- 서버 이벤트 ----
const es = new EventSource('/api/stream');
es.addEventListener('hello', e => {
  const d = JSON.parse(e.data);
  state.lang = d.lang || 'ko';
  applyStatic();
  state.programs = d.programs;
  state.participants = d.participants;
  state.sessions = d.sessions || []; state.currentId = d.currentId || '';
  showMessages(d.messages);
  renderSessions();
  $('#mode').hidden = !d.mock;
  $('#idleSel').value = String(d.idleQuestionSec || 0);
  $('#opposeChk').checked = Boolean(d.oppose);
  state.maxTurns = d.maxTurns || 100;
  setRounds(d.followUps ?? 2);
  $('#autoEndChk').checked = d.autoEnd !== false;
  setBusy(d.busy);
  state.configFile = d.configFile || '';
  state.whichCmd = d.whichCmd || 'which';
  renderAgents();
  if (!d.participants.some(a => a.available && a.auth !== 'needs-login') && !state.shownSetup) { state.shownSetup = true; openSetup(); }
});
es.addEventListener('message', e => { const m = JSON.parse(e.data); state.messages.push(m); addMessage(m); });
es.addEventListener('typing', e => {
  // 첫 답은 여러 명이 동시에 생각한다.
  const names = (JSON.parse(e.data).agentIds || []).map(id => agentById(id)?.name).filter(Boolean);
  $('#typing').hidden = !names.length;
  if (names.length) $('#typing').textContent = L('thinking', { name: names.join(', ') });
});
es.addEventListener('busy', e => setBusy(JSON.parse(e.data).busy));
es.addEventListener('pass', e => { const a = agentById(JSON.parse(e.data).agentId); if (a) notice(L('pass', { name: a.name })); });
es.addEventListener('agent-error', e => { const d = JSON.parse(e.data); notice(d.message, true); });
es.addEventListener('agents', e => { const d = JSON.parse(e.data); state.programs = d.programs; state.participants = d.participants; renderAgents(); });
es.addEventListener('lang', e => { state.lang = JSON.parse(e.data).lang; applyStatic(); updateUsageWarn(); renderAgents(); renderSessions(); });
es.addEventListener('sessions', e => { const d = JSON.parse(e.data); state.sessions = d.sessions; state.currentId = d.currentId; renderSessions(); });
es.addEventListener('session', e => { const d = JSON.parse(e.data); state.sessions = d.sessions; state.currentId = d.currentId; showMessages(d.messages); renderSessions(); input.focus(); });
es.addEventListener('checking', e => { state.checking = JSON.parse(e.data).on; renderSetup(); });
es.addEventListener('config', e => { state.configFile = JSON.parse(e.data).configFile; renderSetup(); });
es.addEventListener('idle', e => { $('#idleSel').value = String(JSON.parse(e.data).idleQuestionSec); });
es.addEventListener('oppose', e => { $('#opposeChk').checked = JSON.parse(e.data).oppose; });
es.addEventListener('rounds', e => setRounds(JSON.parse(e.data).followUps));
es.addEventListener('autoend', e => { $('#autoEndChk').checked = JSON.parse(e.data).autoEnd; });
es.addEventListener('agree', e => { const a = agentById(JSON.parse(e.data).agentId); if (a) notice(L('agree', { name: a.name })); });
es.addEventListener('ended', e => {
  const d = JSON.parse(e.data);
  notice(d.reason === 'limit' ? L('endedLimit', { n: d.turns }) : d.reason === 'pass' ? L('endedPass') : L('endedAgree'));
});
es.addEventListener('reset', () => {
  state.messages = [];
  log.querySelectorAll('.msg, .notice').forEach(n => n.remove());
  $('#empty').hidden = false;
});

// ---- 입력 ----
const input = $('#input');
input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px'; });
input.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#form').requestSubmit(); }
});
$('#form').addEventListener('submit', async e => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = ''; input.style.height = 'auto';
  toBottom(true);
  try { await post('/api/say', { text }); } catch (err) { notice(err.message, true); input.value = text; input.dispatchEvent(new Event('input')); }
});
$('#askBtn').onclick = () => post('/api/ask').catch(err => notice(err.message, true));
$('#startBtn').onclick = () => post('/api/ask').catch(err => notice(err.message, true));
// 멈추기: 남은 차례를 버리고, 바로 끼어들 수 있게 입력창으로 간다. Esc로도 멈춘다.
function stopNow() {
  if (!state.busy) return;
  post('/api/stop').then(() => { notice(L('stoppedNote')); input.focus(); }).catch(err => notice(err.message, true));
}
$('#stopBtn').onclick = stopNow;
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && state.busy && !$('#setup').open) { e.preventDefault(); stopNow(); }
});
$('#newSessionBtn').onclick = () => post('/api/reset').catch(err => notice(err.message, true));
// 단축키: Alt+↑/↓ 위·아래 토론, Alt+1~9 그 번째 토론, Alt+N 새 토론
document.addEventListener('keydown', e => {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || $('#setup').open) return;
  const items = sessionItems();
  const at = items.findIndex(s => s.id === state.currentId);
  let target = null;
  if (e.code === 'ArrowUp') target = items[at - 1];
  else if (e.code === 'ArrowDown') target = items[at + 1];
  else if (/^Digit[1-9]$/.test(e.code)) target = items[Number(e.code.slice(5)) - 1];
  else if (e.code === 'KeyN') { e.preventDefault(); post('/api/reset').catch(() => {}); return; }
  else return;
  e.preventDefault();
  if (target && target.id !== state.currentId && target.title) post('/api/sessions/open', { id: target.id }).catch(err => notice(err.message, true));
});
$('#idleSel').onchange = e => post('/api/idle', { sec: Number(e.target.value) });
$('#opposeChk').onchange = e => post('/api/oppose', { on: e.target.checked });
$('#roundsSel').onchange = e => { updateUsageWarn(); post('/api/rounds', { n: Number(e.target.value) }); };
$('#autoEndChk').onchange = e => post('/api/autoend', { on: e.target.checked });
// ---- 복사·이미지 ----
function flash(btn, text) { const old = btn.textContent; btn.textContent = text; setTimeout(() => { btn.textContent = old; }, 900); }
const plain = s => s.replace(/\*\*(.+?)\*\*/gs, '$1');
const asMarkdown = () => [`# ${L('title')}`, '', ...state.messages.map(m => `**${m.role === 'user' ? L('me') : m.name}**: ${m.text}\n`)].join('\n');
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

$('#copyBtn').onclick = () => {
  if (!state.messages.length) return notice(L('nothingYet'));
  navigator.clipboard?.writeText(state.messages.map(m => `${m.role === 'user' ? L('me') : m.name}: ${plain(m.text)}`).join('\n\n'))
    .then(() => flash($('#copyBtn'), L('copied'))).catch(err => notice(err.message, true));
};

/**
 * 토론 전체를 PNG로 만든다 (화면에 안 보이는 위쪽 대화까지).
 * 말풍선들을 복사해 SVG 안에 넣고 그림으로 그린다. 바깥 파일을 쓰지 않으니 스타일은 글자로 넣는다.
 */
async function discussionPng() {
  const css = await fetch('style.css').then(r => r.text());
  const root = getComputedStyle(document.documentElement);
  const vars = ['--bg', '--panel', '--text', '--muted', '--border', '--user', '--user-text', '--accent'].map(v => `${v}:${root.getPropertyValue(v)}`).join(';');
  const width = 720;
  const box = document.createElement('div');
  box.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  box.style.cssText = `${vars};width:${width}px;padding:20px;display:flex;flex-direction:column;gap:12px;background:var(--bg);color:var(--text);font:${getComputedStyle(document.body).font}`;
  const h = document.createElement('div');
  h.style.cssText = 'font-size:17px;font-weight:700;margin-bottom:4px';
  h.textContent = L('title');
  box.append(h);
  for (const el of log.querySelectorAll('.msg')) { const c = el.cloneNode(true); c.querySelector('.copy')?.remove(); box.append(c); }
  const style = document.createElement('style');
  style.textContent = css;
  box.prepend(style);
  // 높이를 재려고 잠깐 화면 밖에 붙인다.
  box.style.position = 'fixed'; box.style.left = '-10000px'; box.style.top = '0';
  document.body.append(box);
  const height = Math.ceil(box.getBoundingClientRect().height);
  box.remove();
  box.style.position = ''; box.style.left = ''; box.style.top = '';
  const xml = new XMLSerializer().serializeToString(box);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${xml}</foreignObject></svg>`;
  const img = new Image();
  await new Promise((ok, fail) => { img.onload = ok; img.onerror = () => fail(new Error('image')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
  const scale = 2; // 글자가 또렷하게
  const canvas = document.createElement('canvas');
  canvas.width = width * scale; canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0);
  return new Promise((ok, fail) => canvas.toBlob(b => (b ? ok(b) : fail(new Error('image'))), 'image/png'));
}

$('#shotBtn').onclick = async () => {
  if (!state.messages.length) return notice(L('nothingYet'));
  try {
    const png = await discussionPng();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(png);
    a.download = `toward-verity-${stamp()}.png`;
    a.click();
    let copied = false;
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); copied = true; } catch { /* 복사는 안 돼도 저장은 됨 */ }
    notice(L(copied ? 'shotDone' : 'shotSaved'));
  } catch (err) { notice(err.message, true); }
};

function downloadMd(md, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
  a.download = name;
  a.click();
}

$('#exportBtn').onclick = () => {
  if (!state.messages.length) return notice(L('nothingYet'));
  downloadMd(asMarkdown(), `toward-verity-${stamp()}.md`);
};

// 요약 저장: AI가 중요한 것만 추려 쓴 .md (주제·참가자별 주장·합의·남은 쟁점·결론)
$('#summaryBtn').onclick = async () => {
  if (!state.messages.length) return notice(L('nothingYet'));
  const btn = $('#summaryBtn');
  btn.disabled = true; btn.textContent = L('summarizing');
  notice(L('sumNotice'));
  try {
    const res = await fetch('/api/summary', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || res.statusText);
    const first = state.messages.find(m => m.role === 'user')?.text || '';
    const md = [`# ${L('title')} · ${L('sumTitle')}`, '', `_${new Date().toLocaleString(state.lang)} · ${L('sumBy')}: ${d.by}_`, '',
      first ? `> ${plain(first).split('\n').join('\n> ')}\n` : '', d.markdown, ''].join('\n');
    downloadMd(md, `toward-verity-summary-${stamp()}.md`);
    notice(L('sumSaved', { name: d.by }));
  } catch (err) {
    notice(err.message, true);
  } finally {
    btn.disabled = false; btn.textContent = L('summaryBtn');
  }
};

$('#setupBtn').onclick = () => openSetup();
$('#closeSetupBtn').onclick = () => $('#setup').close();
$('#rescanBtn').onclick = () => { modelLoads = {}; post('/api/rescan').catch(err => notice(err.message, true)); };
// 앱 밖(터미널·브라우저)에서 설치·로그인하고 돌아오면 다시 확인한다. 너무 잦은 확인은 서버가 걸러 낸다.
const recheck = () => post('/api/rescan', { auto: true }).catch(() => {});
window.addEventListener('focus', recheck);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') recheck(); });
$('#openConfigBtn').onclick = () => post('/api/open-config').catch(err => notice(err.message, true));

$('#langSel').onchange = e => post('/api/lang', { lang: e.target.value }).catch(err => notice(err.message, true));
