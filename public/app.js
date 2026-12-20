const $ = s => document.querySelector(s);
if (/Electron/.test(navigator.userAgent) && /Mac/.test(navigator.platform)) document.body.classList.add('electron-mac');
const log = $('#log');
const state = { agents: [], messages: [], busy: false, configFile: '', shownSetup: false };

const post = (url, body = {}) => fetch(url, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}).then(async r => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText); });

function agentById(id) { return state.agents.find(a => a.id === id); }

function renderAgents() {
  const box = $('#agents');
  box.innerHTML = '';
  for (const a of state.agents) {
    const needsLogin = a.available && a.auth === 'needs-login';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (!a.available ? ' missing' : needsLogin ? ' login' : a.active ? '' : ' off');
    b.innerHTML = '<span class="dot"></span><span></span>';
    b.querySelector('.dot').style.background = a.color;
    b.lastChild.textContent = a.name + (needsLogin ? ' · 로그인 필요' : a.model ? ` · ${a.model}` : '');
    b.title = !a.available ? (a.disabled ? '꺼 둔 AI예요' : '설치가 필요해요. 눌러서 AI 연결 열기')
      : needsLogin ? '눌러서 로그인하기'
      : a.active ? '눌러서 토론에서 빼기' : '눌러서 토론에 넣기';
    b.onclick = () => {
      if (!a.available || needsLogin) return $('#setup').showModal();
      post('/api/agent', { id: a.id, active: !a.active });
    };
    box.appendChild(b);
  }
  renderSetup();
}

function codeEl(cmd) {
  const c = document.createElement('code');
  c.textContent = cmd;
  c.title = '눌러서 복사';
  c.onclick = () => navigator.clipboard?.writeText(cmd).then(() => { c.textContent = '복사됨'; setTimeout(() => { c.textContent = cmd; }, 900); });
  return c;
}

function stateText(a) {
  if (a.disabled) return ['꺼 둠', ''];
  if (!a.available) return ['설치 필요', 'warn'];
  if (state.checking && a.auth === 'unknown') return ['확인 중', ''];
  if (a.auth === 'needs-login') return ['로그인 필요', 'warn'];
  if (a.auth === 'ok') return ['연결됨', 'ok'];
  return ['설치됨', 'ok'];
}

// 터미널 창에서 이 AI의 로그인·설치 명령을 연다. 끝나고 앱으로 돌아오면 자동으로 다시 확인.
async function runCommand(kind, a, note) {
  try {
    const r = await fetch(`/api/${kind}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: a.id }) }).then(r => r.json());
    if (r.error) throw new Error(r.error);
    state.waitingFor = a.id;
    note.textContent = r.ok
      ? (kind === 'login' ? '터미널 창이 열렸어요. 브라우저에서 로그인을 마치고 이 창으로 돌아오면 자동으로 다시 확인해요.'
                          : '터미널 창에서 설치가 끝나면 이 창으로 돌아오세요. 자동으로 다시 찾아요.')
      : '터미널을 열 수 없었어요. 이 명령을 복사해 터미널에 붙여 넣어 주세요: ';
    if (!r.ok) note.append(codeEl(r.command));
  } catch (err) { note.textContent = err.message; }
}

// AI별 모델 고르기: 기본(CLI 설정 그대로) · 목록 · 직접 입력
const modelCache = {};
function modelPicker(a, note) {
  const wrap = document.createElement('div');
  wrap.className = 'step model';
  wrap.append('모델 ');
  const sel = document.createElement('select');
  const fill = list => {
    sel.innerHTML = '';
    const opts = [['', '기본 (CLI 설정 그대로)'], ...list.map(m => [m, m])];
    if (a.model && !list.includes(a.model)) opts.push([a.model, a.model]);
    opts.push(['__custom__', '직접 입력…']);
    for (const [v, t] of opts) {
      const o = document.createElement('option');
      o.value = v; o.textContent = t;
      sel.appendChild(o);
    }
    sel.value = a.model || '';
  };
  fill(modelCache[a.id] || []);
  // 목록은 처음 열 때 CLI에 물어본다.
  sel.addEventListener('focus', async () => {
    if (modelCache[a.id]) return;
    modelCache[a.id] = [];
    note.textContent = '모델 목록을 불러오는 중…';
    try {
      const r = await fetch('/api/models', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: a.id }) }).then(r => r.json());
      modelCache[a.id] = r.models || [];
      fill(modelCache[a.id]);
      note.textContent = modelCache[a.id].length ? '' : '목록을 못 받았어요. 직접 입력으로 모델 이름을 넣을 수 있어요.';
    } catch { note.textContent = ''; }
  }, { once: true });
  sel.onchange = () => {
    if (sel.value === '__custom__') {
      // Electron에는 prompt()가 없어서 입력칸을 바로 보여 준다.
      const input = document.createElement('input');
      input.placeholder = '모델 이름';
      input.value = a.model || '';
      const save = document.createElement('button');
      save.className = 'small'; save.textContent = '저장';
      save.onclick = () => post('/api/model', { id: a.id, model: input.value.trim() }).catch(err => { note.textContent = err.message; });
      sel.replaceWith(input, save);
      input.focus();
      return;
    }
    post('/api/model', { id: a.id, model: sel.value }).catch(err => { note.textContent = err.message; });
  };
  wrap.append(sel);
  return wrap;
}

function renderSetup() {
  const list = $('#setupList');
  list.innerHTML = '';
  for (const a of state.agents) {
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
        btn.className = 'small'; btn.textContent = '설치';
        btn.onclick = () => runCommand('install', a, note);
        row.appendChild(btn);
      }
      const s = document.createElement('div');
      s.className = 'step';
      s.append('설치: ');
      s.append(a.canRunInstall ? codeEl(a.install) : a.install);
      li.append(row, s);
    } else {
      li.append(row);
    }
    if (a.available && a.login && a.auth !== 'ok') {
      const btn = document.createElement('button');
      btn.className = a.auth === 'needs-login' ? 'small' : 'small ghost';
      btn.textContent = '로그인';
      btn.onclick = () => runCommand('login', a, note);
      row.appendChild(btn);
    }
    if (!a.available && a.login && !a.disabled) {
      const s = document.createElement('div');
      s.className = 'step';
      s.append('설치 후 로그인: ', codeEl(a.login));
      li.append(s);
    }
    if (a.disabled) {
      const btn = document.createElement('button');
      btn.className = 'small'; btn.textContent = '켜기';
      btn.onclick = () => post('/api/enable', { id: a.id, enabled: true }).catch(err => { note.textContent = err.message; });
      row.appendChild(btn);
    }
    if (a.available && a.canPickModel) li.append(modelPicker(a, note));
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
      link.href = '#'; link.textContent = '이미 깔려 있나요? 위치 직접 지정';
      link.onclick = e => {
        e.preventDefault();
        s.innerHTML = '';
        s.append('터미널에서 ', codeEl(`which ${a.cmd}`), ' 결과를 붙여 넣으세요 ');
        const input = document.createElement('input');
        input.placeholder = `/Users/…/${a.cmd}`;
        const save = document.createElement('button');
        save.className = 'small'; save.textContent = '저장';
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
  $('#configFile').textContent = state.configFile ? `설정: ${state.configFile}` : '';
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
    name.textContent = m.name + (m.kind === 'open' || m.kind === 'start' ? ' · 먼저 질문' : '');
    body.appendChild(name);
  }
  const text = document.createElement('div');
  text.className = 'text';
  text.textContent = m.text;
  body.appendChild(text);
  el.appendChild(body);
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
}

function notice(text, isError) {
  const el = document.createElement('div');
  el.className = 'notice' + (isError ? ' error' : '');
  el.textContent = text;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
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
  state.agents = d.agents;
  log.querySelectorAll('.msg, .notice').forEach(n => n.remove());
  $('#empty').hidden = d.messages.length > 0;
  d.messages.forEach(addMessage);
  state.messages = d.messages;
  $('#mode').hidden = !d.mock;
  $('#idleSel').value = String(d.idleQuestionSec || 0);
  setBusy(d.busy);
  state.configFile = d.configFile || '';
  renderAgents();
  if (!d.agents.some(a => a.available && a.auth !== 'needs-login') && !state.shownSetup) { state.shownSetup = true; $('#setup').showModal(); }
});
es.addEventListener('message', e => { const m = JSON.parse(e.data); state.messages.push(m); addMessage(m); });
es.addEventListener('typing', e => {
  const { agentId } = JSON.parse(e.data);
  const a = agentId && agentById(agentId);
  $('#typing').hidden = !a;
  if (a) $('#typing').textContent = `${a.name} 생각 중`;
});
es.addEventListener('busy', e => setBusy(JSON.parse(e.data).busy));
es.addEventListener('pass', e => { const a = agentById(JSON.parse(e.data).agentId); if (a) notice(`${a.name}: 더할 말 없음`); });
es.addEventListener('agent-error', e => { const d = JSON.parse(e.data); notice(d.message, true); });
es.addEventListener('agents', e => { state.agents = JSON.parse(e.data); renderAgents(); });
es.addEventListener('checking', e => { state.checking = JSON.parse(e.data).on; renderSetup(); });
es.addEventListener('config', e => { state.configFile = JSON.parse(e.data).configFile; renderSetup(); });
es.addEventListener('idle', e => { $('#idleSel').value = String(JSON.parse(e.data).idleQuestionSec); });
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
  try { await post('/api/say', { text }); } catch (err) { notice(err.message, true); input.value = text; }
});
$('#askBtn').onclick = () => post('/api/ask').catch(err => notice(err.message, true));
$('#startBtn').onclick = () => post('/api/ask').catch(err => notice(err.message, true));
$('#stopBtn').onclick = () => post('/api/stop');
$('#resetBtn').onclick = () => { if (confirm('지금 토론을 지우고 새로 시작할까요?')) post('/api/reset'); };
$('#idleSel').onchange = e => post('/api/idle', { sec: Number(e.target.value) });
$('#exportBtn').onclick = () => {
  const md = ['# 진리가 뭘까', '', ...state.messages.map(m => `**${m.role === 'user' ? '나' : m.name}**: ${m.text}\n`)].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
  a.download = `toward-verity-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.md`;
  a.click();
};

$('#setupBtn').onclick = () => $('#setup').showModal();
$('#closeSetupBtn').onclick = () => $('#setup').close();
$('#rescanBtn').onclick = () => post('/api/rescan').catch(err => notice(err.message, true));
// 터미널에서 로그인·설치를 마치고 앱으로 돌아오면 다시 확인한다.
window.addEventListener('focus', () => {
  if (!state.waitingFor) return;
  state.waitingFor = null;
  post('/api/rescan').catch(() => {});
});
$('#openConfigBtn').onclick = () => post('/api/open-config').catch(err => notice(err.message, true));
