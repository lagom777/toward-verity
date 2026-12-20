// 진리가 뭘까 — 로컬 서버. 터미널(npm start)과 맥 앱(Electron)이 같이 쓴다.
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { which, MOCK_AGENTS, checkAuth, listModels, MODEL_RE } from './agents.js';
import { runInTerminal } from './terminal.js';
import { Roundtable } from './roundtable.js';
import { loadConfig, ensureUserConfig, updateUserAgent } from './config.js';
import { fixPath, shellWhich } from './env.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

function detectAgents(config, mock) {
  // 터미널에서 찾히는 위치를 한 번에 물어본다 (nvm 등 앱에서 안 보이는 곳 포함).
  const shellFound = mock ? {} : shellWhich(config.agents.filter(a => a.cmd && !a.cmd.includes('/')).map(a => a.cmd));
  return (mock ? MOCK_AGENTS : config.agents).map(a => {
    const resolved = a.mock ? 'mock' : (a.enabled === false ? null : which(a.cmd, { paths: a.paths || [], shellFound }));
    return { ...a, resolved, available: Boolean(resolved) };
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch (e) { reject(e); } });
  });
}

/**
 * 서버를 띄운다. port 0이면 빈 포트를 고른다. 반환: { port, url, close }
 */
export async function startServer({ port, mock = false, log = console.log } = {}) {
  fixPath();
  let config = loadConfig();
  const agents = detectAgents(config, mock);
  const table = new Roundtable({
    agents,
    followUps: config.followUps ?? 2,
    timeoutSec: config.timeoutSec ?? 150,
    historyLimit: config.historyLimit ?? 24,
    idleQuestionSec: config.idleQuestionSec ?? 0,
  });

  const clients = new Set();
  const broadcast = (event, data) => {
    const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(line);
  };
  const publicAgents = () => table.agents.map(a => ({
    id: a.id, name: a.name, color: a.color, cmd: a.cmd || 'mock',
    available: a.available, active: table.active.has(a.id), disabled: a.enabled === false,
    install: a.install || '', login: a.login || '',
    auth: a.auth || 'unknown',
    path: a.available && !a.mock ? a.resolved : '',
    model: a.model || '',
    canPickModel: Boolean(a.modelArgs?.length),
    canRunInstall: /^(curl|npm|brew|pnpm) /.test(a.install || ''),
  }));
  const hello = () => ({ agents: publicAgents(), messages: table.messages, busy: table.running, mock, idleQuestionSec: table.idleQuestionSec, configFile: config.file });

  table.on('message', m => broadcast('message', m));
  table.on('typing', id => broadcast('typing', { agentId: id }));
  table.on('busy', b => broadcast('busy', { busy: b }));
  table.on('pass', id => broadcast('pass', { agentId: id }));
  table.on('error', e => broadcast('agent-error', e));
  table.on('agents', () => broadcast('agents', publicAgents()));
  table.on('reset', () => broadcast('reset', {}));

  /** 설치된 AI마다 로그인 상태를 확인한다 (명령을 아는 AI만). */
  let checking = null;
  function refreshAuth() {
    if (checking) return checking;
    broadcast('checking', { on: true });
    checking = Promise.all(table.agents.filter(a => a.available).map(async a => {
      const state = await checkAuth(a);
      // 확인 명령이 없는 AI는, 실제 호출에서 로그인 오류가 났던 표시를 유지한다.
      if (state !== 'unknown' || a.auth !== 'needs-login') a.auth = state;
    })).finally(() => { checking = null; broadcast('agents', publicAgents()); broadcast('checking', { on: false }); });
    return checking;
  }

  /** 설정을 다시 읽고 AI를 다시 찾는다 (설치·로그인 뒤 "다시 찾기"). */
  function rescan() {
    fixPath();
    config = loadConfig();
    const fresh = detectAgents(config, mock);
    const wasActive = new Set(table.active);
    const prevAvail = new Set(table.agents.filter(a => a.available).map(a => a.id));
    table.agents = fresh;
    // 사용자가 끈 AI는 그대로 두고, 새로 찾은 AI는 켠다.
    table.active = new Set(fresh.filter(a => a.available && (wasActive.has(a.id) || !prevAvail.has(a.id))).map(a => a.id));
    broadcast('agents', publicAgents());
    return refreshAuth();
  }
  refreshAuth();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    // 다른 사이트가 이 서버에 요청을 보내지 못하게 막는다.
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return send(403, { error: 'forbidden' });
    }
    try {
      if (req.method === 'GET' && url.pathname === '/api/stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        res.write(`event: hello\ndata: ${JSON.stringify(hello())}\n\n`);
        clients.add(res);
        const ping = setInterval(() => res.write(': ping\n\n'), 25000);
        req.on('close', () => { clearInterval(ping); clients.delete(res); });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/say') {
        const { text } = await readBody(req);
        if (!text || !String(text).trim()) return send(400, { error: '빈 메시지' });
        if (!table.activeAgents().length) return send(409, { error: '대화할 AI가 없어요. 위쪽 "AI 연결"에서 설치·로그인을 확인해 주세요.' });
        table.userSays(String(text).trim().slice(0, 4000));
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/ask') { table.aiAsks(); return send(200, { ok: true }); }
      if (req.method === 'POST' && url.pathname === '/api/stop') { table.stop(); return send(200, { ok: true }); }
      if (req.method === 'POST' && url.pathname === '/api/reset') { table.reset(); return send(200, { ok: true }); }
      if (req.method === 'POST' && url.pathname === '/api/rescan') { await rescan(); return send(200, { ok: true }); }
      if (req.method === 'POST' && (url.pathname === '/api/login' || url.pathname === '/api/install')) {
        // 설정 파일에 적힌 이 AI의 명령만 실행한다 (화면에서 보낸 글자는 실행하지 않음).
        const { id } = await readBody(req);
        const agent = table.agents.find(a => a.id === id);
        const command = url.pathname === '/api/login' ? agent?.login : agent?.install;
        if (!agent || !command) return send(404, { error: '실행할 명령이 없어요' });
        if (url.pathname === '/api/install' && !/^(curl|npm|brew|pnpm) /.test(command)) return send(400, { error: '이 AI는 안내를 따라 직접 설치해 주세요' });
        const r = await runInTerminal(command);
        return send(200, r);
      }
      if (req.method === 'POST' && url.pathname === '/api/models') {
        const { id } = await readBody(req);
        const agent = table.agents.find(a => a.id === id);
        if (!agent) return send(404, { error: '없는 AI예요' });
        return send(200, { models: await listModels(agent) });
      }
      if (req.method === 'POST' && url.pathname === '/api/model') {
        const { id, model } = await readBody(req);
        const agent = table.agents.find(a => a.id === id);
        if (!agent || !agent.modelArgs?.length) return send(404, { error: '이 AI는 모델을 고를 수 없어요' });
        const m = String(model || '').trim();
        if (m && !MODEL_RE.test(m)) return send(400, { error: '모델 이름에 쓸 수 없는 글자가 있어요' });
        updateUserAgent(id, { model: m || undefined });
        // 다시 찾기 없이 바로 반영 (로그인 상태는 그대로)
        agent.model = m || undefined;
        broadcast('agents', publicAgents());
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/enable') {
        const { id, enabled } = await readBody(req);
        if (!table.agents.some(a => a.id === id)) return send(404, { error: '없는 AI예요' });
        updateUserAgent(id, { enabled: enabled ? undefined : false });
        await rescan();
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/set-path') {
        // 터미널에서 `which muse`로 나온 경로를 붙여 넣으면 그 위치를 쓴다.
        const { id, path: p } = await readBody(req);
        const agent = table.agents.find(a => a.id === id);
        if (!agent) return send(404, { error: '없는 AI예요' });
        const clean = String(p || '').trim();
        if (!clean.startsWith('/') && !clean.startsWith('~/')) return send(400, { error: '/로 시작하는 전체 경로를 넣어 주세요' });
        if (!which(clean)) return send(400, { error: '그 위치에서 실행할 수 있는 파일을 못 찾았어요' });
        updateUserAgent(id, { cmd: clean, enabled: undefined });
        await rescan();
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/agent') {
        const { id, active } = await readBody(req);
        table.setActive(id, Boolean(active));
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/idle') {
        const { sec } = await readBody(req);
        table.setIdle(sec);
        broadcast('idle', { idleQuestionSec: table.idleQuestionSec });
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/open-config') {
        const file = ensureUserConfig();
        if (process.platform === 'darwin') execFile('open', ['-t', file]);
        else if (process.platform === 'win32') execFile('notepad', [file]);
        else execFile('xdg-open', [file]);
        config = loadConfig();
        broadcast('config', { configFile: config.file });
        return send(200, { ok: true, file });
      }
      if (req.method === 'GET') {
        const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        const file = path.join(PUBLIC, path.normalize(rel));
        if (!file.startsWith(PUBLIC) || !existsSync(file)) { res.writeHead(404); return res.end('not found'); }
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
        return res.end(readFileSync(file));
      }
      res.writeHead(404); res.end();
    } catch (e) {
      send(500, { error: e.message });
    }
  });

  const wanted = port ?? Number(process.env.PORT || config.port || 4747);
  // 내 컴퓨터에서만 열리게 127.0.0.1에만 붙는다.
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(wanted, '127.0.0.1', resolve);
  });
  const actual = server.address().port;
  const url = `http://localhost:${actual}`;
  log(`\n  진리가 뭘까 — ${url}${mock ? '  (가짜 AI 모드)' : ''}\n`);
  for (const a of agents) log(`  ${a.available ? '●' : '○'} ${a.name.padEnd(8)} ${a.available ? a.resolved : (a.enabled === false ? '꺼 둠' : `${a.cmd} 없음`)}`);
  log('');
  return {
    port: actual,
    url,
    close() { table.stop({ silent: true }); for (const c of clients) c.end(); server.close(); },
  };
}
