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
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (!a.available ? ' missing' : a.active ? '' : ' off');
    b.innerHTML = `<span class="dot"></span><span></span>`;
    b.querySelector('.dot').style.background = a.color;
    b.lastChild.textContent = a.name;
    b.title = !a.available
      ? (a.disabled ? '설정에서 꺼 둔 AI예요 (agents.local.json의 enabled)' : `${a.cmd} 명령이 없어요. 설치·로그인 후 다시 실행하세요.`)
      : a.active ? '눌러서 토론에서 빼기' : '눌러서 토론에 넣기';
    b.disabled = !a.available;
    b.onclick = () => post('/api/agent', { id: a.id, active: !a.active });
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
    const st = row.querySelector('.state');
    st.textContent = a.available ? '연결됨' : a.disabled ? '꺼 둠' : `${a.cmd} 없음`;
    if (a.available) st.classList.add('ok');
    li.appendChild(row);
    if (a.disabled) {
      const s = document.createElement('div');
      s.className = 'step';
      s.textContent = '설정 파일에서 이 AI의 "enabled": false를 지우면 켜져요.';
      li.appendChild(s);
    } else if (!a.available) {
      if (a.install) {
        const s = document.createElement('div');
        s.className = 'step';
        s.append('1) 설치: ');
        s.append(/^[a-z]/i.test(a.install) && !/[가-힣]/.test(a.install) ? codeEl(a.install) : a.install);
        li.appendChild(s);
      }
      if (a.login) {
        const s = document.createElement('div');
        s.className = 'step';
        s.append('2) 터미널에서 ', codeEl(a.login), ' 실행해 로그인');
        li.appendChild(s);
      }
    }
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
  if (!d.agents.some(a => a.available) && !state.shownSetup) { state.shownSetup = true; $('#setup').showModal(); }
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
$('#openConfigBtn').onclick = () => post('/api/open-config').catch(err => notice(err.message, true));
