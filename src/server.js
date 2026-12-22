// 진리가 뭘까 — 로컬 서버. 터미널(npm start)과 맥 앱(Electron)이 같이 쓴다.
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { which, MOCK_AGENTS, checkAuth, listModels, MODEL_RE, applyLang, runAgent, explainError } from './agents.js';
import { t, normLang, detectLang, LANGS } from '../public/i18n.js';
import { runInTerminal, isPowerShell } from './terminal.js';

// 설치 버튼으로 바로 돌려도 되는 명령 (설정 파일에 적힌 공식 설치 명령만)
const INSTALL_RE = /^(curl|npm|brew|pnpm|irm) /;
// 창으로 돌아올 때 자동 확인은 이 간격보다 자주 하지 않는다.
const RESCAN_GAP_MS = Number(process.env.VERITY_RESCAN_GAP_MS || 8000);
// 설치·로그인 창을 연 뒤 살펴보는 간격과 최대 시간
const WATCH_EVERY_MS = Number(process.env.VERITY_WATCH_EVERY_MS || 4000);
const WATCH_MS = 5 * 60 * 1000;
import { Roundtable } from './roundtable.js';
import { loadConfig, ensureUserConfig, updateUserAgent, updateUserSetting, USER_DIR } from './config.js';
import { SessionStore, newSessionId } from './sessions.js';
import { defaultParticipants, buildParticipants, findDuplicate, newParticipantId } from './participants.js';
import { fixPath, shellWhich } from './env.js';

const MAX_SAY = 10000; // 한 번에 보낼 수 있는 글자 수 (처음 질문과 마지막 말이 함께 지시문에 들어가도 넘치지 않게)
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
export async function startServer({ port, mock = false, log = console.log, sessionsDir } = {}) {
  fixPath();
  let config = loadConfig();
  // 언어: 저장한 값 → 시스템 언어 (모르는 언어면 영어)
  let lang = config.lang ? normLang(config.lang) : detectLang(process.env.VERITY_LANG || Intl.DateTimeFormat().resolvedOptions().locale);
  // 프로그램 = 설치된 AI CLI. 참가자 = 프로그램 + 모델 (토론에 실제로 앉는 자리).
  let programs = applyLang(detectAgents(config, mock), lang);
  // 저장한 참가자 목록이 없으면 쓸 수 있는 프로그램마다 한 명 (rescan 때 다시 계산)
  let specs = config.participants || defaultParticipants(programs);
  const table = new Roundtable({
    agents: buildParticipants(programs, specs),
    followUps: config.followUps ?? 2,
    autoEnd: config.autoEnd !== false,
    maxTurns: config.maxTurns ?? 100,
    timeoutSec: config.timeoutSec ?? 150,
    historyLimit: config.historyLimit ?? 24,
    idleQuestionSec: config.idleQuestionSec ?? 0,
    oppose: config.oppose === true,
    lang,
  });

  // 토론 세션: 주제별로 나눠 저장한다. 가짜 AI 모드는 저장하지 않는다 (sessionsDir를 주면 거기에).
  const store = new SessionStore({ dir: sessionsDir ?? (mock ? null : path.join(USER_DIR, 'sessions')) });
  let current = { id: newSessionId(), createdAt: Date.now() };

  const clients = new Set();
  const broadcast = (event, data) => {
    const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(line);
  };
  const publicPrograms = () => programs.map(a => ({
    id: a.id, name: a.name, color: a.color, cmd: a.cmd || 'mock',
    available: a.available, disabled: a.enabled === false,
    install: a.installText?.[lang] || a.install || '', login: a.login || '',
    auth: a.auth || 'unknown',
    path: a.available && !a.mock ? a.resolved : '',
    canPickModel: Boolean(a.modelArgs?.length),
    canRunInstall: INSTALL_RE.test(a.install || ''),
    installShell: isPowerShell(a.install) ? 'PowerShell' : '',
  }));
  const publicParticipants = () => table.agents.map(a => ({
    id: a.id, program: a.programId, name: a.name, color: a.color, model: a.model || '',
    active: table.active.has(a.id), available: a.available, auth: a.auth || 'unknown',
  }));
  const state = () => ({ programs: publicPrograms(), participants: publicParticipants() });
  const sessionState = () => ({ sessions: store.list(), currentId: current.id });
  const hello = () => ({ lang, langs: LANGS, ...state(), ...sessionState(), messages: table.messages, busy: table.running, mock, idleQuestionSec: table.idleQuestionSec, oppose: table.oppose, followUps: table.followUpsValue, autoEnd: table.autoEnd, maxTurns: table.maxTurns, configFile: config.file, whichCmd: process.platform === 'win32' ? 'where' : 'which' });

  table.on('message', m => {
    broadcast('message', m);
    store.save({ ...current, messages: table.messages });
    broadcast('sessions', sessionState());
  });

  /** 다른 토론으로 바꾼다. id가 없으면 빈 새 토론. 진행 중이던 차례는 멈춘다. */
  function switchSession(id) {
    const s = id ? store.get(id) : null;
    table.stop();
    current = s ? { id: s.id, createdAt: s.createdAt } : { id: newSessionId(), createdAt: Date.now() };
    table.messages = s ? [...s.messages] : [];
    broadcast('session', { ...sessionState(), messages: table.messages });
  }
  table.on('typing', ids => broadcast('typing', { agentIds: ids }));
  table.on('busy', b => broadcast('busy', { busy: b }));
  table.on('pass', id => broadcast('pass', { agentId: id }));
  table.on('agree', id => broadcast('agree', { agentId: id }));
  table.on('ended', e => broadcast('ended', e));
  table.on('agentError', e => broadcast('agent-error', e));
  table.on('agents', () => broadcast('agents', state()));
  table.on('reset', () => broadcast('reset', {}));

  /** 참가자를 다시 만든다 (켜고 끈 상태는 유지, 새로 생긴 참가자는 켬). */
  function rebuildParticipants() {
    const wasActive = new Set(table.active);
    const known = new Set(table.agents.map(a => a.id));
    table.agents = buildParticipants(programs, specs);
    table.active = new Set(table.agents.filter(a => a.available && (wasActive.has(a.id) || !known.has(a.id))).map(a => a.id));
    broadcast('agents', state());
  }

  /** 참가자 목록을 저장한다 (한 번 바꾸면 그 뒤로는 이 목록을 씀). */
  function saveSpecs(next) {
    specs = next;
    updateUserSetting('participants', specs);
    config.participants = specs;
    rebuildParticipants();
  }

  /**
   * 설치된 AI마다 로그인 상태를 확인한다 (확인 명령이 있는 AI만).
   * 확인 중에 또 불리면, 끝난 뒤 한 번 더 돈다 (그 사이 다시 찾기로 프로그램 목록이 바뀌었을 수 있어서).
   */
  let checking = null;
  let checkAgain = false;
  function refreshAuth() {
    if (checking) { checkAgain = true; return checking; }
    broadcast('checking', { on: true });
    const list = programs.filter(a => a.available);
    checking = Promise.all(list.map(async a => {
      const st = await checkAuth(a);
      // 확인 명령이 없는 AI는, 실제 호출에서 로그인 오류가 났던 표시를 유지한다.
      if (st !== 'unknown' || a.auth !== 'needs-login') a.auth = st;
    })).finally(() => {
      checking = null;
      broadcast('agents', state());
      broadcast('checking', { on: false });
      if (checkAgain) { checkAgain = false; refreshAuth(); }
    });
    return checking;
  }

  /** 설정을 다시 읽고 AI를 다시 찾는다. 새로 만든 프로그램 목록이라, 확인 명령이 없는 AI의 '로그인 필요' 표시도 풀린다. */
  let lastScan = 0;
  let scanning = null;
  function rescan({ auto = false } = {}) {
    // 창으로 돌아올 때마다 부르는 자동 확인은 너무 자주 돌지 않게 한다.
    if (auto && (scanning || Date.now() - lastScan < RESCAN_GAP_MS)) return scanning || Promise.resolve();
    if (scanning) return scanning;
    scanning = (async () => {
      fixPath();
      config = loadConfig();
      const prevAvail = new Set(programs.filter(a => a.available).map(a => a.id));
      programs = applyLang(detectAgents(config, mock), lang);
      // 저장한 목록이 없으면 기본 참가자를 다시 계산 (새로 깐 프로그램이 들어오게)
      if (!config.participants) specs = defaultParticipants(programs);
      else specs = config.participants;
      const wasActive = new Set(table.active);
      const known = new Set(table.agents.map(a => a.id));
      table.agents = buildParticipants(programs, specs);
      // 사용자가 끈 참가자는 그대로 두고, 새로 생기거나 새로 쓸 수 있게 된 참가자는 켠다.
      table.active = new Set(table.agents.filter(a => a.available
        && (wasActive.has(a.id) || !known.has(a.id) || !prevAvail.has(a.programId))).map(a => a.id));
      broadcast('agents', state());
      await refreshAuth();
    })().finally(() => { lastScan = Date.now(); scanning = null; });
    return scanning;
  }

  /**
   * 앱에서 설치·로그인 터미널을 연 뒤에는, 끝날 때까지 몇 초마다 그 AI만 살펴본다.
   * 설치: 명령이 생기면 다시 찾기. 로그인: 확인 명령이 있으면 로그인되는 순간 반영.
   */
  const watchers = new Map();
  function watchProgram(id, kind) {
    clearInterval(watchers.get(id));
    const started = Date.now();
    const timer = setInterval(async () => {
      const program = programs.find(a => a.id === id);
      if (!program || Date.now() - started > WATCH_MS) { clearInterval(timer); watchers.delete(id); return; }
      if (kind === 'install') {
        if (program.available || !which(program.cmd, { paths: program.paths || [] })) return;
      } else {
        if (!program.available || !program.status?.args) { clearInterval(timer); watchers.delete(id); return; }
        if (await checkAuth(program) !== 'ok') return;
      }
      clearInterval(timer);
      watchers.delete(id);
      await rescan();
    }, WATCH_EVERY_MS);
    watchers.set(id, timer);
  }

  refreshAuth();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    // 이 컴퓨터 주소로 온 요청에만 답한다. 다른 사이트가 자기 주소를 이 컴퓨터로 돌려 대화를 읽어 가지 못하게.
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return send(403, { error: 'forbidden' });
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
        const said = String(text ?? '').trim();
        if (!said) return send(400, { error: t(lang, 'errEmpty') });
        if (said.length > MAX_SAY) return send(400, { error: t(lang, 'errTooLong', { n: said.length.toLocaleString('en-US'), max: MAX_SAY.toLocaleString('en-US') }) });
        if (!table.activeAgents().length) return send(409, { error: t(lang, 'errNoAgents') });
        table.userSays(said);
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/summary') {
        // 요약 저장: 켜 둔 AI 하나에게 중요한 것만 요약하게 한다 (토론과 따로 돈다).
        try {
          const { markdown, by } = await table.summarize();
          return send(200, { ok: true, markdown, by });
        } catch (e) { return send(502, { error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/ask') { table.aiAsks(); return send(200, { ok: true }); }
      if (req.method === 'POST' && url.pathname === '/api/stop') { table.stop(); return send(200, { ok: true }); }
      // 새 토론: 지금 토론은 목록에 남기고 빈 토론을 연다.
      if (req.method === 'POST' && url.pathname === '/api/reset') { switchSession(null); return send(200, { ok: true }); }
      if (req.method === 'POST' && url.pathname === '/api/sessions/open') {
        const { id } = await readBody(req);
        if (!store.get(id)) return send(404, { error: t(lang, 'errNoSession') });
        if (id !== current.id) switchSession(id);
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/sessions/delete') {
        const { id } = await readBody(req);
        if (!store.remove(id)) return send(404, { error: t(lang, 'errNoSession') });
        if (id === current.id) switchSession(null); else broadcast('sessions', sessionState());
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/rescan') {
        const { auto } = await readBody(req);
        await rescan({ auto: Boolean(auto) });
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && (url.pathname === '/api/login' || url.pathname === '/api/install')) {
        // 설정 파일에 적힌 이 AI의 명령만 실행한다 (화면에서 보낸 글자는 실행하지 않음).
        const { id } = await readBody(req);
        const agent = programs.find(a => a.id === id);
        const command = url.pathname === '/api/login' ? agent?.login : agent?.install;
        if (!agent || !command) return send(404, { error: t(lang, 'errNoCommand') });
        if (url.pathname === '/api/install' && !INSTALL_RE.test(command)) return send(400, { error: t(lang, 'errInstallManual') });
        const r = await runInTerminal(command);
        if (r.ok) watchProgram(agent.id, url.pathname === '/api/login' ? 'login' : 'install');
        return send(200, r);
      }
      if (req.method === 'POST' && url.pathname === '/api/lang') {
        const { lang: next } = await readBody(req);
        if (!LANGS.includes(next)) return send(400, { error: 'unknown language' });
        lang = next;
        table.lang = lang;
        applyLang(programs, lang);
        updateUserSetting('lang', lang);
        broadcast('lang', { lang });
        rebuildParticipants();
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/models') {
        // 프로그램이 쓸 수 있는 모델 목록 (id = 프로그램)
        const { id } = await readBody(req);
        const program = programs.find(a => a.id === id);
        if (!program) return send(404, { error: t(lang, 'errNoAgent') });
        return send(200, { models: await listModels(program) });
      }
      if (req.method === 'POST' && url.pathname === '/api/participants/add') {
        const { program: pid, model } = await readBody(req);
        const program = programs.find(a => a.id === pid);
        if (!program || !program.available) return send(404, { error: t(lang, 'errNoAgent') });
        const m = String(model || '').trim();
        if (m && (!program.modelArgs?.length || !MODEL_RE.test(m))) return send(400, { error: t(lang, 'errBadModel') });
        const spec = { id: newParticipantId(pid, specs), program: pid, ...(m ? { model: m } : {}) };
        const dup = findDuplicate(programs, specs, spec);
        saveSpecs([...specs, spec]);
        // 겹쳐도 막지는 않고 알려만 준다.
        return send(200, { ok: true, id: spec.id, warning: dup ? t(lang, 'dupWarn', { name: dup }) : '' });
      }
      if (req.method === 'POST' && url.pathname === '/api/participants/remove') {
        const { id } = await readBody(req);
        if (!specs.some(s => s.id === id)) return send(404, { error: t(lang, 'errNoAgent') });
        saveSpecs(specs.filter(s => s.id !== id));
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/participants/model') {
        const { id, model } = await readBody(req);
        const spec = specs.find(s => s.id === id);
        const program = spec && programs.find(a => a.id === spec.program);
        if (!spec || !program?.modelArgs?.length) return send(404, { error: t(lang, 'errNoModel') });
        const m = String(model || '').trim();
        if (m && !MODEL_RE.test(m)) return send(400, { error: t(lang, 'errBadModel') });
        const next = specs.map(s => (s.id === id ? { id: s.id, program: s.program, ...(m ? { model: m } : {}) } : s));
        const dup = findDuplicate(programs, next, next.find(s => s.id === id));
        saveSpecs(next);
        return send(200, { ok: true, warning: dup ? t(lang, 'dupWarn', { name: dup }) : '' });
      }
      if (req.method === 'POST' && url.pathname === '/api/participants/check') {
        // 쓸 수 있는 모델은 요금제마다 다르고 CLI마다 알려 주는 방식도 달라서, 한 번 짧게 불러 보고 판단한다.
        const { id } = await readBody(req);
        const agent = table.agents.find(a => a.id === id);
        if (!agent?.available) return send(404, { error: t(lang, 'errNoAgent') });
        try {
          await runAgent(agent, 'Reply with only: ok', { timeoutSec: 60, lang }).promise;
          return send(200, { ok: true, message: t(lang, 'checkOk') });
        } catch (e) {
          return send(200, { ok: false, message: explainError(e.message, agent.name, lang) });
        }
      }
      if (req.method === 'POST' && url.pathname === '/api/enable') {
        const { id, enabled } = await readBody(req);
        if (!programs.some(a => a.id === id)) return send(404, { error: t(lang, 'errNoAgent') });
        // 기본값이 꺼짐인 AI(코덱스)도 켜지도록, 켤 때는 true를 적는다.
        updateUserAgent(id, { enabled: enabled ? true : false });
        await rescan();
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/set-path') {
        // 터미널에서 `which muse`로 나온 경로를 붙여 넣으면 그 위치를 쓴다.
        const { id, path: p } = await readBody(req);
        const agent = programs.find(a => a.id === id);
        if (!agent) return send(404, { error: t(lang, 'errNoAgent') });
        const clean = String(p || '').trim();
        if (!path.isAbsolute(clean) && !clean.startsWith('~/')) return send(400, { error: t(lang, 'errPathAbs') });
        if (!which(clean)) return send(400, { error: t(lang, 'errPathNotFound') });
        updateUserAgent(id, { cmd: clean, enabled: true });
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
      if (req.method === 'POST' && url.pathname === '/api/oppose') {
        // 반대 의견 넣기: 켜면 다음 질문부터 한 명이 일부러 반대편에 선다. 설정에 저장한다.
        const { on } = await readBody(req);
        table.setOppose(on);
        updateUserSetting('oppose', table.oppose ? true : undefined);
        broadcast('oppose', { oppose: table.oppose });
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/rounds') {
        // 첫 답 뒤 주고받는 횟수: 2·5·10, -1은 멈출 때까지. 진행 중인 토론에도 바로 적용하고 설정에 저장한다.
        const { n } = await readBody(req);
        table.setFollowUps(n);
        updateUserSetting('followUps', table.followUpsValue === 2 ? undefined : table.followUpsValue);
        broadcast('rounds', { followUps: table.followUpsValue });
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/autoend') {
        // 알아서 끝내기: 다들 넘기거나 동의하면 멈춘다. 기본은 켬이라 끌 때만 저장한다.
        const { on } = await readBody(req);
        table.setAutoEnd(on);
        updateUserSetting('autoEnd', table.autoEnd ? undefined : false);
        broadcast('autoend', { autoEnd: table.autoEnd });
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
  log(`\n  ${t(lang, 'title')} — ${url}${mock ? `  (${t(lang, 'mockMode')})` : ''}\n`);
  for (const a of programs) log(`  ${a.available ? '●' : '○'} ${a.name.padEnd(8)} ${a.available ? a.resolved : (a.enabled === false ? t(lang, 'stOff') : t(lang, 'stInstall'))}`);
  log('');
  return {
    port: actual,
    url,
    close() { for (const timer of watchers.values()) clearInterval(timer); table.stop({ silent: true }); for (const c of clients) c.end(); server.close(); },
  };
}
