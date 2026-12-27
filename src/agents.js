// 각 AI를 "로그인된 CLI"로 부르는 어댑터. API 키를 쓰지 않는다.
// 새 AI는 agents.config.json에 cmd/args만 추가하면 붙는다.
import { spawn } from 'node:child_process';
import { mkdtempSync, accessSync, constants, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import path from 'node:path';
import { t, STRINGS, normLang } from '../public/i18n.js';

// AI가 파일을 건드리지 못하게 빈 임시 폴더에서 실행한다.
const SANDBOX_DIR = mkdtempSync(path.join(tmpdir(), 'toward-verity-'));

const WIN = process.platform === 'win32';
const HOME = process.env.HOME || homedir();
const expand = p => (p.startsWith('~/') ? path.join(HOME, p.slice(2)) : p);
// 윈도우는 claude.exe·gemini.cmd처럼 확장자가 붙는다. 확장자 없는 이름이면 이 순서로 찾는다.
const WIN_EXTS = ['.com', '.exe', '.bat', '.cmd'];
const candidates = p => (WIN && !WIN_EXTS.includes(path.extname(p).toLowerCase()) ? WIN_EXTS.map(e => p + e) : [p]);
const firstCli = p => candidates(p).find(isCliFile) || null;
const isPath = cmd => cmd.includes('/') || (WIN && (cmd.includes('\\') || /^[a-z]:/i.test(cmd)));

function isExec(p) {
  try { accessSync(p, constants.X_OK); return statSync(p).isFile(); } catch { return false; }
}

/**
 * 맥 디스크는 대소문자를 구분하지 않아서 Muse.app/…/MacOS/muse 가 앱 본체(Muse)를 가리킬 수 있다.
 * 이름이 글자 그대로 같은 파일만, 그리고 .app 안의 앱 본체(Contents/MacOS)는 CLI로 치지 않는다.
 */
export function isCliFile(p) {
  if (/\.app\/Contents\/MacOS\//.test(p)) return false;
  if (!isExec(p)) return false;
  if (WIN) return true;
  try { return readdirSync(path.dirname(p)).includes(path.basename(p)); } catch { return false; }
}

// GUI로 연 앱에서도 찾을 수 있게, CLI가 흔히 깔리는 폴더를 더한다.
function commonDirs() {
  if (WIN) {
    const { APPDATA, LOCALAPPDATA, ProgramFiles, NVM_SYMLINK } = process.env;
    return [
      APPDATA && path.join(APPDATA, 'npm'),
      LOCALAPPDATA && path.join(LOCALAPPDATA, 'pnpm'),
      LOCALAPPDATA && path.join(LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links'),
      LOCALAPPDATA && path.join(LOCALAPPDATA, 'Volta', 'bin'),
      LOCALAPPDATA && path.join(LOCALAPPDATA, 'agy', 'bin'), // 안티그래비티 공식 설치 스크립트가 agy.exe를 두는 곳
      ProgramFiles && path.join(ProgramFiles, 'nodejs'),
      NVM_SYMLINK,
      ...['.local/bin', '.bun/bin', 'scoop/shims', '.antigravity/bin', '.muse/bin', '.meta/bin', '.claude/local'].map(d => path.join(HOME, d)),
    ].filter(Boolean);
  }
  const dirs = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];
  for (const d of ['.local/bin', '.npm-global/bin', '.volta/bin', '.bun/bin', '.yarn/bin', '.deno/bin',
    '.cargo/bin', 'Library/pnpm', '.antigravity/bin', '.muse/bin', '.meta/bin', '.claude/local', 'bin']) {
    dirs.push(path.join(HOME, d));
  }
  // nvm·fnm으로 깐 node의 전역 명령 (gemini·codex 같은 npm 설치가 여기에 들어간다)
  for (const base of ['.nvm/versions/node', 'Library/Application Support/fnm/node-versions', '.fnm/node-versions']) {
    try {
      for (const v of readdirSync(path.join(HOME, base)).sort().reverse()) {
        dirs.push(path.join(HOME, base, v, 'bin'), path.join(HOME, base, v, 'installation', 'bin'));
      }
    } catch { /* 없음 */ }
  }
  return dirs;
}

/**
 * 명령의 실제 위치를 찾는다.
 * 순서: 전체 경로 → 설정의 paths 후보 → 터미널이 찾은 위치(shellFound) → PATH → 흔한 폴더
 */
export function which(cmd, { paths = [], shellFound = {} } = {}) {
  if (!cmd) return null;
  if (isPath(cmd) || cmd.startsWith('~/')) return firstCli(expand(cmd));
  for (const p of paths.map(expand)) { const f = firstCli(p); if (f) return f; }
  if (shellFound[cmd] && isCliFile(shellFound[cmd])) return shellFound[cmd];
  const dirs = [...(process.env.PATH || '').split(path.delimiter), ...commonDirs()];
  for (const d of dirs) {
    if (!d) continue;
    const f = firstCli(path.join(d, cmd));
    if (f) return f;
  }
  return null;
}

// ---- 윈도우에서 실행하기 ----
/** npm·pnpm이 만든 .cmd 파일에서 실제로 실행하는 대상(스크립트나 exe)의 경로를 읽는다. 못 읽으면 null. */
export function shimTarget(text) {
  const m = /"%~?dp0%?\\?([^"]+)"\s*%\*/i.exec(text) || /"([a-z]:\\[^"]+)"\s*%\*/i.exec(text);
  return m ? m[1] : null;
}

/**
 * 실제로 띄울 파일과 인자를 정한다. 반환: { file, args } 또는 null(띄울 수 없음).
 * 윈도우의 .cmd는 Node가 셸 없이 못 띄우고, 셸을 거치면 프롬프트의 따옴표·줄바꿈이 깨지거나 명령으로 실행될 수 있다.
 * 그래서 .cmd가 가리키는 스크립트를 node로 직접 띄운다.
 */
export function launchSpec(bin, args) {
  if (!WIN || !/\.(cmd|bat)$/i.test(bin)) return { file: bin, args };
  let rel;
  try { rel = shimTarget(readFileSync(bin, 'utf8')); } catch { return null; }
  if (!rel) return null;
  const target = path.resolve(path.dirname(bin), rel);
  if (!isExec(target)) return null;
  if (!/\.[cm]?js$/i.test(target)) return { file: target, args };
  const local = path.join(path.dirname(bin), 'node.exe');
  const node = isExec(local) ? local : which('node');
  return node ? { file: node, args: [target, ...args] } : null;
}

/** 윈도우는 kill이 자식의 자식을 남기므로 프로세스 트리째로 끝낸다. */
function killTree(child) {
  if (WIN && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {});
  else child.kill('SIGTERM');
}

export const MODEL_RE = /^[A-Za-z0-9._:\/@-]{1,80}$/;

/** 실행 인자: {prompt} 자리에 프롬프트, 모델을 골랐으면 modelArgs를 프롬프트 앞에 넣는다. */
export function buildArgs(agent, prompt) {
  const base = [...(agent.args || [])];
  if (agent.model && MODEL_RE.test(agent.model) && agent.modelArgs?.length) {
    const extra = agent.modelArgs.map(a => (a === '{model}' ? agent.model : a));
    let at = base.indexOf('{prompt}');
    if (at > 0 && base[at - 1].startsWith('-')) at--; // `-p {prompt}` 사이에 끼면 -p가 모델 인자를 질문으로 읽는다
    base.splice(at >= 0 ? at : base.length, 0, ...extra);
  }
  return base.map(a => (a === '{prompt}' ? prompt : a));
}

/** 오류 출력에서 사람이 읽을 한 줄을 뽑는다 (JSON 오류면 message, 아니면 괄호 찌꺼기 뺀 마지막 줄들). */
export function errorText(err, out = '') {
  for (const raw of [err, out]) {
    const i = (raw || '').indexOf('{');
    if (i < 0) continue;
    try {
      const obj = JSON.parse(raw.slice(i));
      const m = obj?.error?.message || (typeof obj?.error === 'string' && obj.error) || obj?.message;
      if (m) return String(m).trim();
    } catch { /* 다음 */ }
  }
  const lines = String(err || '').split('\n')
    .map(l => l.replace(/^[\s\]\[{}(),"']+/, '').trim())
    .filter(l => l && !/^[\]\[{}(),"':\s]*$/.test(l));
  // 코덱스는 받은 질문과 상관없는 경고(다른 서버의 로그인 안내 등)까지 찍고 오류를 두 번 쓴다 → 오류라고 적힌 줄이 있으면 그것만 한 번씩
  const errors = lines.filter(l => /^error\b/i.test(l));
  return (errors.length ? [...new Set(errors)] : lines).slice(-3).join(' ');
}

/** JSON 출력에서 답 텍스트를 꺼낸다. "a.b" 같은 경로도 허용. */
export function extractText(raw, agent) {
  if (agent.output !== 'json') return raw.trim();
  // 일부 CLI는 JSON 앞뒤로 로그를 섞으므로 마지막 JSON 객체를 찾는다.
  const candidates = [raw.trim()];
  const lastBrace = raw.lastIndexOf('\n{');
  if (lastBrace >= 0) candidates.push(raw.slice(lastBrace + 1).trim());
  for (const c of candidates) {
    let obj;
    try { obj = JSON.parse(c); } catch { continue; }
    // 로그인 안 됨·한도 초과 같은 오류는 답이 아니라 오류로 보여 준다.
    if (obj.is_error === true || obj.status === 'ERROR' || obj.error) {
      const msg = obj.result || obj.error?.message || (typeof obj.error === 'string' ? obj.error : '') || obj.response || 'CLI error';
      throw new Error(String(msg));
    }
    const v = (agent.jsonField || 'response').split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
    if (typeof v === 'string') return v.trim();
  }
  return raw.trim();
}

/**
 * 로그인이 풀린 CLI는 답 대신 "브라우저에서 인증 페이지를 열까요? [Y/n]" 같은 물음을 찍고 입력을 기다린다 (제미나이).
 * 그런 물음으로 끝난 출력이면 그 줄을 돌려준다. 아니면 null.
 */
const ASKING = /\[y\/n\]:?\s*$|opening authentication page/i;
export function waitingPrompt(text) {
  const s = String(text || '');
  if (s.length > 2000 || !ASKING.test(s)) return null;
  return s.trim().split('\n').pop().trim();
}

/**
 * CLI 하나를 실행해 답을 받는다. 반환: { promise, cancel }
 */
export function runAgent(agent, prompt, { timeoutSec = 150, lang = 'ko' } = {}) {
  if (agent.mock) return runMock(agent, prompt, lang);

  const bin = agent.resolved || which(agent.cmd);
  if (!bin) {
    return { promise: Promise.reject(new Error(t(lang, 'notFound', { cmd: agent.cmd }))), cancel() {} };
  }
  const run = launchSpec(bin, buildArgs(agent, prompt));
  if (!run) {
    return { promise: Promise.reject(new Error(t(lang, 'cantRun', { name: agent.name, file: bin }))), cancel() {} };
  }
  let child;
  try {
    child = spawn(run.file, run.args, {
      cwd: SANDBOX_DIR,
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', ...(agent.env || {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (e) { // 명령이 너무 길면(윈도우 32,767자) 실행하자마자 오류를 던진다
    return { promise: Promise.reject(new Error(`${agent.name}: ${e.message}`)), cancel() {} };
  }
  let out = '';
  let err = '';
  let killed = false;
  let giveUpIfAsking = () => {};
  child.stdout.on('data', d => { out += d; giveUpIfAsking(out); });
  child.stderr.on('data', d => { err += d; giveUpIfAsking(err); });
  child.stdin.on('error', () => {}); // CLI가 질문을 다 읽지 않고 끝나도 앱은 죽지 않게 (이유는 아래 close에서 알린다)
  if (agent.promptVia === 'stdin') child.stdin.write(prompt);
  child.stdin.end();

  const promise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      killed = true;
      killTree(child);
      reject(new Error(t(lang, 'timeout', { name: agent.name, sec: timeoutSec })));
    }, timeoutSec * 1000);
    // 입력을 기다리는 CLI는 답할 수 없으니, 제한 시간까지 멈춰 있지 않고 바로 끝낸다.
    giveUpIfAsking = text => {
      const line = killed ? null : waitingPrompt(text);
      if (!line) return;
      killed = true;
      clearTimeout(timer);
      killTree(child);
      reject(new Error(`${agent.name}: ${line}`));
    };
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => {
      clearTimeout(timer);
      if (killed) return reject(new Error(t(lang, 'stopped')));
      if (code !== 0 && !out.trim()) {
        const msg = errorText(err, out) || t(lang, 'exitCode', { code });
        return reject(new Error(`${agent.name}: ${msg}`));
      }
      try { resolve(extractText(out, agent)); } catch (e) { reject(new Error(`${agent.name}: ${e.message}`)); }
    });
  });
  return { promise, cancel() { killed = true; killTree(child); } };
}

// ---- 테스트·데모용 가짜 AI (CLI 없이 화면과 흐름을 확인) ----
const MOCK_LINES = {
  ko: {
    answer: ['진리는 확인할수록 단단해지는 믿음이라고 봐요. 검증을 버티는 게 진리죠.',
      '저는 좀 달라요. 진리는 관점에 따라 갈리는 합의에 가깝다고 생각해요.',
      '둘 다 반쯤 맞아요. 수학적 진리와 삶의 진리는 종류가 다르니까요.'],
    react: ['합의가 진리라면, 다수가 틀렸던 역사는 어떻게 설명하죠?',
      '검증도 결국 사람이 정한 기준이에요. 기준 밖의 진리는 없는 걸까요?', '[PASS]',
      '좋은 지적이에요. 그래도 중력은 아무도 동의 안 해도 작동해요.', '[AGREE] 그렇네요, 결국 검증할 수 있느냐가 핵심이에요.'],
    open: ['근데 질문 하나요. 아무도 모르는 진리도 진리라고 할 수 있을까요?',
      '사용자님한테 묻고 싶어요. 지금까지 "이건 진리다" 싶었던 경험이 있어요?'],
  },
  en: {
    answer: ['I think truth is a belief that gets sturdier the more we test it.',
      "I see it differently. Truth looks more like an agreement that shifts with perspective.",
      "You're both half right. Mathematical truth and the truth of a life are different kinds."],
    react: ['If truth is agreement, how do you explain the times the majority was wrong?',
      'Testing still uses standards people chose. Is there no truth outside them?', '[PASS]',
      'Fair point, but gravity works even if nobody agrees with it.', '[AGREE] Fair enough, it comes down to whether we can test it.'],
    open: ['One question: can a truth nobody knows still count as truth?',
      'I want to ask you: have you ever felt "this is simply true"?'],
  },
  ja: {
    answer: ['真理は、確かめるほど固くなる信念だと思います。',
      '私は少し違います。真理は視点によって変わる合意に近いと思います。',
      'どちらも半分正しいです。数学の真理と人生の真理は種類が違いますから。'],
    react: ['合意が真理なら、多数派が間違っていた歴史はどう説明しますか？',
      '検証も結局は人が決めた基準です。基準の外に真理はないのでしょうか？', '[PASS]',
      'いい指摘です。でも重力は誰も同意しなくても働きます。', '[AGREE] そうですね、結局は検証できるかどうかが鍵です。'],
    open: ['一つ質問です。誰も知らない真理も真理と言えるでしょうか？',
      'あなたに聞きたいです。「これは真理だ」と感じたことはありますか？'],
  },
  zh: {
    answer: ['我觉得真理是越检验越牢固的信念。',
      '我有点不同看法。真理更像是随视角变化的共识。',
      '你们都只对了一半。数学的真理和人生的真理不是一类。'],
    react: ['如果真理就是共识，那多数人犯错的历史怎么解释？',
      '检验用的也是人定的标准。标准之外就没有真理了吗？', '[PASS]',
      '说得好，但就算没人同意，重力照样起作用。', '[AGREE] 好吧，关键还是能不能检验。'],
    open: ['问一个问题：没人知道的真理还算真理吗？',
      '想问问你：你有没有过“这就是真理”的感觉？'],
  },
};
let mockCounter = 0;
function runMock(agent, prompt, lang = 'ko') {
  if (agent.mockFail) {
    agent.calls = (agent.calls || 0) + 1;
    const msg = agent.mockFail === 'auth' ? `${agent.name}: Authentication error · not signed in` : `${agent.name}: rate limited`;
    return { promise: Promise.reject(new Error(msg)), cancel() {} };
  }
  if (agent.mockReply !== undefined) {
    // 테스트용: 정해 둔 답을 바로 돌려준다 (함수면 프롬프트를 보고 정한다).
    const text = typeof agent.mockReply === 'function' ? agent.mockReply(prompt) : agent.mockReply;
    let timer;
    const promise = new Promise(resolve => { timer = setTimeout(() => resolve(text), 5); });
    return { promise, cancel() { clearTimeout(timer); } };
  }
  if (/\[TASK:summary\]/.test(prompt)) {
    // 가짜 AI 요약: 정한 제목 그대로, 내용은 고정 문구
    const L = STRINGS[normLang(lang)];
    const text = [`## ${L.sumTopic}`, L.mockSumTopic, '', `## ${L.sumClaims}`, `- **${agent.name}**: ${L.mockSumClaim}`, '',
      `## ${L.sumAgreed}`, `- ${L.mockSumAgreed}`, '', `## ${L.sumOpen}`, `- ${L.mockSumOpen}`, '', `## ${L.sumConclusion}`, L.mockSumConclusion].join('\n');
    let timer;
    const promise = new Promise(resolve => { timer = setTimeout(() => resolve(text), 300); });
    return { promise, cancel() { clearTimeout(timer); } };
  }
  const kind = /\[TASK:(open|start)\]/.test(prompt) ? 'open' : /\[TASK:(react|oppose)\]/.test(prompt) ? 'react' : 'answer';
  const lines = (MOCK_LINES[lang] || MOCK_LINES.ko)[kind];
  const text = lines[(mockCounter++ + agent.id.length) % lines.length];
  let timer;
  const promise = new Promise(resolve => { timer = setTimeout(() => resolve(text), 400 + Math.random() * 600); });
  return { promise, cancel() { clearTimeout(timer); } };
}

export const MOCK_AGENTS = [
  { id: 'mock-a', name: '클로드', names: { ko: '클로드', en: 'Claude', ja: 'クロード', zh: 'Claude' }, color: '#d97757', mock: true },
  { id: 'mock-b', name: '안티그래비티', names: { ko: '안티그래비티', en: 'Antigravity', ja: 'アンチグラビティ', zh: 'Antigravity' }, color: '#4285f4', mock: true },
  { id: 'mock-c', name: '코덱스', names: { ko: '코덱스', en: 'Codex', ja: 'コーデックス', zh: 'Codex' }, color: '#10a37f', mock: true },
];

// ---- 로그인 상태 ----
const AUTH_ERROR = /auth|log ?in|sign(ed)? ?in|unauthori[sz]ed|\b401\b|credential|token.*(expired|invalid)|expired|로그인|인증/i;

/** CLI 오류 메시지가 로그인 문제처럼 보이면 true */
export function isAuthError(message) {
  return AUTH_ERROR.test(String(message || ''));
}

const PAY_ERROR = /\b402\b|billing[_ ](error|issue|verification)|payment required/i;
const MODEL_ERROR = /issue with the selected model|model is not supported|model_not_found|not recognized as a known model/i;

/** CLI 오류를 사용자 말로 바꾼다: 로그인·결제·이 계정에 없는 모델이면 그렇게, 아니면 CLI가 낸 글 그대로. */
export function explainError(message, name, lang) {
  const key = isAuthError(message) ? 'needLogin' : PAY_ERROR.test(message) ? 'needPay' : MODEL_ERROR.test(message) ? 'noModelAccess' : '';
  return key ? t(lang, key, { name }) : message;
}

/**
 * 로그인 상태 확인. 반환: 'ok' | 'needs-login' | 'unknown'
 * config의 status: { args, jsonField?, expiresField? }
 *  - jsonField가 있으면 JSON 출력의 그 값이 true여야 로그인
 *  - 없으면 종료 코드 0 = 로그인
 */
export function checkAuth(agent, { timeoutSec = 10 } = {}) {
  if (agent.mock) return Promise.resolve('ok');
  if (!agent.resolved || !agent.status?.args) return Promise.resolve('unknown');
  return new Promise(resolve => {
    let out = '';
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    const run = launchSpec(agent.resolved, agent.status.args);
    if (!run) return finish('unknown');
    let child;
    try {
      child = spawn(run.file, run.args, { cwd: SANDBOX_DIR, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1' }, windowsHide: true });
    } catch { return finish('unknown'); }
    const timer = setTimeout(() => { killTree(child); finish('unknown'); }, timeoutSec * 1000);
    child.stdout.on('data', d => { out += d; });
    child.on('error', () => { clearTimeout(timer); finish('unknown'); });
    child.on('close', code => {
      clearTimeout(timer);
      const { jsonField, expiresField } = agent.status;
      if (!jsonField) return finish(code === 0 ? 'ok' : 'needs-login');
      try {
        const obj = JSON.parse(out.slice(out.indexOf('{')));
        if (obj[jsonField] !== true) return finish('needs-login');
        const exp = expiresField && obj[expiresField];
        if (exp && Date.parse(exp) < Date.now()) return finish('needs-login');
        finish('ok');
      } catch { finish(code === 0 ? 'unknown' : 'needs-login'); }
    });
  });
}

// ---- 모델 목록 ----
/** CLI가 출력한 모델 목록을 이름 배열로 바꾼다 (JSON이든 줄 단위든). */
export function parseModelList(text) {
  const names = [];
  const add = n => { if (typeof n === 'string' && MODEL_RE.test(n) && /[a-z]/i.test(n) && !names.includes(n)) names.push(n); };
  let t = String(text || '').trim();
  t = t.split('\n').find(l => l.includes('"control_response"')) || t; // 클로드: 줄마다 JSON인 출력에서 초기화 응답만 본다
  try {
    const j = JSON.parse(t.slice(Math.max(0, Math.min(...['[', '{'].map(c => t.indexOf(c)).filter(i => i >= 0)))));
    const arr = Array.isArray(j) ? j : (j.models || j.data || j.response?.response?.models || []);
    // 코덱스는 고르라고 내놓지 않는 모델도 visibility: 'hide'로 같이 준다.
    // 클로드의 value는 opus 같은 별칭이라, 정확한 이름인 resolvedModel을 쓴다.
    for (const m of arr) if (m.visibility !== 'hide') add(typeof m === 'string' ? m : (m.resolvedModel || m.id || m.slug || m.name));
    if (names.length) return names;
  } catch { /* 줄 단위로 */ }
  for (const line of t.split('\n')) {
    const tok = line.trim().replace(/^[-*•]\s*/, '').split(/\s+/)[0];
    if (!tok || /^(model|models|name|id|available)s?:?$/i.test(tok)) continue;
    if (/[0-9-]/.test(tok)) add(tok);
  }
  return names;
}

/** modelsCmd가 있는 AI는 CLI에 모델 목록을 물어본다 (modelsInput은 표준 입력으로 보낼 글). config의 models에 적은 이름은 그 앞에 붙인다. */
export function listModels(agent, { timeoutSec = 20 } = {}) {
  if (!agent.resolved || !agent.modelsCmd) return Promise.resolve(agent.models || []);
  return new Promise(resolve => {
    let out = '';
    const run = launchSpec(agent.resolved, agent.modelsCmd);
    if (!run) return resolve(agent.models || []);
    let child;
    try {
      child = spawn(run.file, run.args, { cwd: SANDBOX_DIR, stdio: [agent.modelsInput ? 'pipe' : 'ignore', 'pipe', 'ignore'], env: { ...process.env, NO_COLOR: '1', ...(agent.env || {}) }, windowsHide: true });
    } catch { return resolve(agent.models || []); }
    child.stdin?.on('error', () => {}); // CLI가 읽지 않고 끝나도 앱은 멈추지 않게
    child.stdin?.end(`${agent.modelsInput}\n`);
    const timer = setTimeout(() => killTree(child), timeoutSec * 1000);
    child.stdout.on('data', d => { out += d; });
    child.on('error', () => { clearTimeout(timer); resolve(agent.models || []); });
    child.on('close', () => { clearTimeout(timer); resolve([...new Set([...(agent.models || []), ...parseModelList(out)])]); });
  });
}

/** 고른 언어로 AI 이름을 바꾼다 (names가 없으면 그대로). */
export function applyLang(agents, lang) {
  for (const a of agents) {
    if (!a.names) continue;
    a.name = a.names[lang] || a.names.ko || a.name;
  }
  return agents;
}
