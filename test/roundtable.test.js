import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPrompt, cleanReply, splitAgree, normFollowUps, buildSummaryPrompt, cleanSummary, Roundtable } from '../src/roundtable.js';
import { STRINGS } from '../public/i18n.js';
import { extractText, runAgent, MOCK_AGENTS, checkAuth, isAuthError } from '../src/agents.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-cli.mjs');
const mocks = () => MOCK_AGENTS.map(a => ({ ...a, available: true }));

test('프롬프트에 규칙·과제·대화와 답할 언어가 들어간다', () => {
  const agents = mocks();
  const p = buildPrompt({ agent: agents[0], agents, task: 'react',
    messages: [{ role: 'user', text: '진리란?' }, { role: 'agent', name: '안티그래비티', text: '합의야' }] });
  assert.match(p, /1-3 sentences/);
  assert.match(p, /\[TASK:react\]/);
  assert.match(p, /\[User\] 진리란\?/);
  assert.match(p, /\[안티그래비티\] 합의야/);
  assert.match(p, /안티그래비티, 코덱스/);
  assert.match(p, /Reply in Korean/);
  assert.match(p, /진리가 뭘까/);
  const en = buildPrompt({ agent: agents[0], agents, task: 'start', messages: [], lang: 'en' });
  assert.match(en, /Reply in English/);
  assert.match(en, /Toward Verity/);
  assert.match(buildPrompt({ agent: agents[0], agents, task: 'answer', messages: [], lang: 'ja' }), /Reply in Japanese/);
});

test('토론이 길어져도 처음 질문과 사용자의 마지막 말은 AI에게 보인다', () => {
  const agents = mocks();
  const said = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ role: 'agent', name: '안티그래비티', text: `의견${from + i}.` }));
  const ask = messages => buildPrompt({ agent: agents[0], agents, task: 'react', messages });
  const long = [{ role: 'user', text: '첫 질문?' }, ...said(40), { role: 'user', text: '조금 더 쉽게요.' }, ...said(40, 40)];
  const p = ask(long);
  const at = ['첫 질문?', '조금 더 쉽게요.', 'earlier part omitted', '의견56.', '의견79.'].map(s => p.indexOf(s));
  assert.ok(at.every((x, i) => x >= 0 && (!i || x > at[i - 1])), String(at));
  assert.ok(!p.includes('의견0.') && !p.includes('의견55.'));
  // 짧은 토론은 빠짐없이 한 번씩만
  const short = ask(long.slice(0, 5));
  assert.equal(short.split('첫 질문?').length, 2);
  assert.ok(!short.includes('earlier part omitted'));
  // 긴 글이 여러 개여도 윈도우의 명령 한 줄(32,767자)에 들어간다
  const huge = ask([{ role: 'user', text: '가'.repeat(10000) + '첫' }, ...said(3), { role: 'user', text: '나'.repeat(10000) + '끝' },
    { role: 'agent', name: '안티그래비티', text: '다'.repeat(20000) }, ...said(3, 3)]);
  assert.ok(huge.length < 31000 && huge.includes('첫') && huge.includes('끝') && huge.includes('의견5.'), String(huge.length));
});

test('이름표를 떼어 낸다', () => {
  assert.equal(cleanReply('클로드: 진리는 없다', { name: '클로드' }), '진리는 없다');
  assert.equal(cleanReply('[클로드] 진리는 없다', { name: '클로드' }), '진리는 없다');
  assert.equal(cleanReply('"따옴표"', { name: 'x' }), '따옴표');
});

test('JSON 출력에서 답을 꺼낸다 (앞에 로그가 섞여도)', () => {
  assert.equal(extractText('{"result":" 안녕 "}', { output: 'json', jsonField: 'result' }), '안녕');
  assert.equal(extractText('warn\n{"response":"hi"}', { output: 'json', jsonField: 'response' }), 'hi');
  assert.equal(extractText(' plain ', { output: 'text' }), 'plain');
  assert.throws(() => extractText('{"is_error":true,"result":null}', { output: 'json', jsonField: 'result' }));
  // 클로드는 로그인 오류도 result에 글로 담아 보낸다 → 답이 아니라 오류여야 한다.
  assert.throws(() => extractText('{"type":"result","is_error":true,"result":"Authentication error"}', { output: 'json', jsonField: 'result' }), /Authentication error/);
  assert.throws(() => extractText('{"status":"ERROR","error":{"message":"authentication required"}}', { output: 'json', jsonField: 'response' }), /authentication required/);
});

test('실제 CLI처럼 실행: stdin·인자·실패', async () => {
  // 공유 폴더에선 실행 권한이 안 남으니 node로 스크립트를 띄운다.
  const base = { name: '클로드', cmd: 'node', resolved: process.execPath, output: 'json', jsonField: 'result' };
  assert.match(await runAgent({ ...base, args: [FAKE, '-p'], promptVia: 'stdin' }, 'x'.repeat(50)).promise, /50자/);
  assert.match(await runAgent({ ...base, args: [FAKE, '-p', '{prompt}'], promptVia: 'arg' }, 'y'.repeat(30)).promise, /30자/);
  process.env.FAKE_MODE = 'fail';
  await assert.rejects(runAgent({ ...base, args: [FAKE] }, 'z'.repeat(30)).promise, /authentication required/);
  delete process.env.FAKE_MODE;
  await assert.rejects(runAgent({ ...base, resolved: null, cmd: 'no-such-cli-xyz' }, 'q').promise, /찾을 수 없어요/);
});

test('질문을 다 읽지 않고 끝나는 CLI가 있어도 앱은 죽지 않고 이유를 알려 준다', async () => {
  const broken = { name: '클로드', cmd: 'node', resolved: process.execPath, output: 'text', promptVia: 'stdin', args: ['-e', 'console.error("broken install"); process.exitCode = 1'] };
  await assert.rejects(runAgent(broken, '가'.repeat(100000)).promise, /broken install/);
});

test('아무 말 없이 실패한 CLI는 고른 언어로 종료 코드를 알려 준다', async () => {
  const silent = { name: 'Claude', cmd: 'node', resolved: process.execPath, output: 'text', promptVia: 'stdin', args: ['-e', 'process.exitCode = 3'] };
  await assert.rejects(runAgent(silent, 'q', { lang: 'en' }).promise, /^Error: Claude: exit code 3$/);
  await assert.rejects(runAgent(silent, 'q', { lang: 'ko' }).promise, /^Error: Claude: 종료 코드 3$/);
});

test('명령이 너무 길어 실행하지 못해도 그 AI의 오류로 알려 준다', async () => {
  const agent = { name: '클로드', cmd: 'node', resolved: process.execPath, output: 'text', promptVia: 'arg', args: ['-e', '0', '{prompt}'] };
  const run = runAgent(agent, '가'.repeat(1000000)); // 여기서 던지면 토론이 멈춘 채로 남는다
  await assert.rejects(run.promise, /^Error: 클로드: spawn/);
});

function waitIdle(t) { return new Promise(r => { const h = b => { if (!b) { t.off('busy', h); r(); } }; t.on('busy', h); }); }

test('질문 하나에 모두 답하고, 이어서 서로 반응한다', async () => {
  const t = new Roundtable({ agents: mocks(), followUps: 2 });
  const typing = [];
  t.on('typing', ids => typing.push(ids.length));
  const done = waitIdle(t);
  t.userSays('진리가 뭘까?');
  await done;
  // 첫 답은 셋이 동시에 생각하고(3→2→1→0), 그 뒤 반응은 한 명씩
  assert.deepEqual(typing.slice(0, 4), [3, 2, 1, 0]);
  assert.ok(typing.slice(4).every(n => n <= 1));
  const answers = t.messages.filter(m => m.kind === 'answer');
  assert.equal(answers.length, 3);
  assert.equal(new Set(answers.map(m => m.agentId)).size, 3);
  const reacts = t.messages.filter(m => m.kind === 'react');
  assert.ok(reacts.length <= 2); // [PASS]는 빠진다
});

test('반대 의견 넣기: 켜면 반응 차례의 첫 번째가 반대 과제가 되고, 끄면 없다', () => {
  const t = new Roundtable({ agents: mocks(), followUps: 2, oppose: true });
  const order = t.activeAgents();
  assert.deepEqual(t.planFollowUps(order).map(q => q.task), ['oppose', 'react']);
  assert.notEqual(t.planFollowUps(order)[0].agentId, order.at(-1).id); // 직전 발언자는 아님
  assert.match(buildPrompt({ agent: order[0], agents: order, messages: [], task: 'oppose' }), /\[TASK:oppose\] Take the opposing side/);
  t.followUps = 0;                                   // 반응이 0번이어도 반대 의견은 한 번 나온다
  assert.deepEqual(t.planFollowUps(order).map(q => q.task), ['oppose']);
  assert.deepEqual(t.planFollowUps(order.slice(0, 1)), []); // 혼자면 반대할 상대가 없다
  t.setOppose(false);
  t.followUps = 2;
  assert.deepEqual(t.planFollowUps(order).map(q => q.task), ['react', 'react']);
});

// 진행은 멈춰 두고, who가 text라고 말한 다음 누구 차례인지만 본다
function nextAfter(agents, who, text) {
  const t = new Roundtable({ agents, followUps: 5 });
  t.pump = () => {};
  t.userSays('질문');
  const a = agents.find(x => x.id === who);
  t.addMessage({ role: 'agent', agentId: a.id, name: a.name, text, kind: 'answer' });
  return t.nextFollowUp().agentId;
}
const times = (n, f) => new Set(Array.from({ length: n }, f));

test('첫 답이 어떤 순서로 끝나도, 방금 말한 AI가 바로 또 말하지 않는다', () => {
  assert.deepEqual([...times(60, () => nextAfter(mocks(), 'mock-a', '제 생각은 이래요.'))].sort(), ['mock-b', 'mock-c']);
});

test('이름을 불러 물으면 그 AI가 다음에 답한다', () => {
  const next = (text, agents = mocks(), who = 'mock-a') => [...times(40, () => nextAfter(agents, who, text))].sort();
  assert.deepEqual(next('저는 달라요. 안티그래비티, 왜 그렇게 봐요?'), ['mock-b']);
  assert.deepEqual(next('그 근거는 어디에 있나요, **코덱스**?'), ['mock-c']);
  assert.deepEqual(next('안티그래비티 말은 맞아요. 그런데 코덱스는 뭘로 검증하나요?'), ['mock-c']); // 묻는 문장에 나온 이름만 본다
  assert.deepEqual(next('근거는 어디에？안티그래비티는 맞아요。'), ['mock-b', 'mock-c']);              // 일본어·중국어 문장 부호로도 나눈다
  assert.deepEqual(next('そうですか。안티그래비티、どう思いますか？'), ['mock-b']);
  assert.deepEqual(next('안티그래비티 말이 맞아요. 사용자님은 어때요?'), ['mock-b', 'mock-c']);
  assert.deepEqual(next('클로드의 생각은 이래요. 클로드답죠?'), ['mock-b', 'mock-c']);        // 자기 이름은 빼고 고른다
  // 모델까지 고른 참가자: 이름이 다 나오면 그 참가자, 프로그램 이름만 나오면 그 프로그램 참가자 중 하나
  const models = ['클로드(claude-opus-5.6)', '클로드(claude-haiku-5.5)', '코덱스', '안티그래비티'].map((name, i) => ({ ...mocks()[0], id: `p${i}`, name, available: true }));
  assert.deepEqual(next('클로드(claude-haiku-5.5), 근거가 있나요?', models, 'p2'), ['p1']);
  assert.deepEqual(next('클로드, 근거가 있나요?', models, 'p2'), ['p0', 'p1']);
});

test('AI가 먼저 질문하고, 멈추기는 남은 순서를 버린다', async () => {
  const t = new Roundtable({ agents: mocks(), followUps: 5 });
  let done = waitIdle(t);
  t.aiAsks();
  await done;
  assert.equal(t.messages.length, 1);
  assert.equal(t.messages[0].kind, 'start');
  t.userSays('그럼?');
  await new Promise(r => setTimeout(r, 50));
  t.stop();
  const n = t.messages.length;
  await new Promise(r => setTimeout(r, 1500));
  assert.equal(t.messages.length, n);
  assert.equal(t.running, false);
});

test('새 질문이 진행 중 토론을 끊고 새로 시작해도 상태가 꼬이지 않는다', async () => {
  const t = new Roundtable({ agents: mocks(), followUps: 1 });
  t.userSays('첫 질문');
  await new Promise(r => setTimeout(r, 100));
  const done = waitIdle(t);
  t.userSays('두번째 질문');
  await done;
  const afterSecond = t.messages.slice(t.messages.findIndex(m => m.text === '두번째 질문'));
  assert.equal(afterSecond.filter(m => m.kind === 'answer').length, 3);
});

test('조용하면 AI가 한 번 먼저 묻는다', async () => {
  const t = new Roundtable({ agents: mocks(), followUps: 0, idleQuestionSec: 0.2 });
  let done = waitIdle(t);
  t.userSays('안녕');
  await done;
  await new Promise(r => setTimeout(r, 2000));
  assert.equal(t.messages.filter(m => m.kind === 'open').length, 1);
});

test('로그인 상태 확인: JSON·만료·종료 코드', async () => {
  const base = { name: 'x', resolved: process.execPath };
  const json = { ...base, status: { args: [FAKE, 'status'], jsonField: 'loggedIn', expiresField: 'loginExpiresAt' } };
  const code = { ...base, status: { args: [FAKE, 'status'] } };
  process.env.FAKE_STATUS = 'in';      assert.equal(await checkAuth(json), 'ok');
  process.env.FAKE_STATUS = 'out';     assert.equal(await checkAuth(json), 'needs-login');
  process.env.FAKE_STATUS = 'expired'; assert.equal(await checkAuth(json), 'needs-login');
  process.env.FAKE_STATUS = 'code-out'; assert.equal(await checkAuth(code), 'needs-login');
  process.env.FAKE_STATUS = 'in';      assert.equal(await checkAuth(code), 'ok');
  delete process.env.FAKE_STATUS;
  assert.equal(await checkAuth({ ...base }), 'unknown'); // 확인 명령 없음
  assert.ok(isAuthError('Authentication error · not signed in'));
  assert.ok(isAuthError('authentication required'));
  assert.ok(!isAuthError('rate limited'));
});

test('실패한 AI는 그 차례 동안 한 번만 부르고, 로그인 오류면 토론에서 뺀다', async () => {
  const agents = mocks();
  agents.push({ id: 'bad', name: '고장', color: '#000', mock: true, mockFail: 'other', available: true });
  agents.push({ id: 'noauth', name: '로그아웃', color: '#000', mock: true, mockFail: 'auth', available: true });
  const t = new Roundtable({ agents, followUps: 6 });
  const errors = [];
  t.on('agentError', e => errors.push(e));
  let done = waitIdle(t);
  t.userSays('질문');
  await done;
  const bad = agents.find(a => a.id === 'bad');
  const noauth = agents.find(a => a.id === 'noauth');
  assert.equal(bad.calls, 1);
  assert.equal(noauth.calls, 1);
  assert.equal(errors.length, 2);
  assert.equal(noauth.auth, 'needs-login');
  assert.ok(!t.activeAgents().includes(noauth));
  // 다음 질문: 고장 난 AI는 다시 한 번 시도, 로그아웃 AI는 안 부름
  done = waitIdle(t);
  t.userSays('다음');
  await done;
  assert.equal(bad.calls, 2);
  assert.equal(noauth.calls, 1);
});

// ---- 주고받기 횟수·알아서 끝내기 ----
// 첫 답은 '답', 반응 차례는 react()가 정한다.
const scripted = (react, n = 3) => MOCK_AGENTS.slice(0, n).map(a => ({ ...a, available: true,
  mockReply: p => /\[TASK:answer\]/.test(p) ? '첫 답' : react(a, p) }));
function run(t, text = '질문') {
  const ended = [];
  t.on('ended', e => ended.push(e));
  const done = waitIdle(t);
  t.userSays(text);
  return done.then(() => ended);
}
const reacts = t => t.messages.filter(m => m.role === 'agent' && m.kind !== 'answer');

test('주고받기 횟수 값: -1은 멈출 때까지, 나머지는 0~50', () => {
  assert.equal(normFollowUps(-1), Infinity);
  assert.equal(normFollowUps('until'), Infinity);
  assert.equal(normFollowUps(5), 5);
  assert.equal(normFollowUps(999), 50);
  assert.equal(normFollowUps(-7), 0);
  assert.equal(normFollowUps('x'), 2);
  assert.equal(new Roundtable({ agents: [], followUps: -1 }).followUpsValue, -1);
});

test('정한 횟수만큼 주고받고, 새 주장이 이어지면 알아서 끝나지 않는다', async () => {
  const t = new Roundtable({ agents: scripted(a => `${a.name}의 반박`), followUps: 5 });
  const ended = await run(t);
  assert.equal(reacts(t).length, 5);
  assert.deepEqual(ended, []);
  // 같은 AI가 연달아 말하지 않는다
  const seq = reacts(t).map(m => m.agentId);
  assert.ok(seq.every((id, i) => i === 0 || id !== seq[i - 1]));
});

test('알아서 끝내기: 모두 넘기면 멈춘다', async () => {
  const t = new Roundtable({ agents: scripted(() => '[PASS]'), followUps: -1 });
  const ended = await run(t);
  assert.equal(ended.length, 1);
  assert.equal(ended[0].reason, 'pass');
  assert.ok(ended[0].turns >= 3 && ended[0].turns < 100);
});

test('알아서 끝내기: 모두 동의하면 멈추고, 동의 표시는 떼고 보여 준다', async () => {
  const t = new Roundtable({ agents: scripted(a => `[AGREE] ${a.name}도 동의`), followUps: -1 });
  const ended = await run(t);
  assert.equal(ended[0].reason, 'agree');
  assert.ok(reacts(t).length >= 3);
  assert.ok(reacts(t).every(m => m.kind === 'agree' && !m.text.includes('[AGREE]')));
});

test('한 명이라도 새 주장을 하면 처음부터 다시 센다', async () => {
  let n = 0;
  // 반응 차례마다 넘기다가, 2번째에 한 번 반박한다 → 그 뒤로 셋 모두 다시 넘겨야 끝난다
  const t = new Roundtable({ agents: scripted(() => (++n === 2 ? '아니, 그건 틀렸어' : '[PASS]')), followUps: -1 });
  const ended = await run(t);
  assert.equal(ended[0].reason, 'pass');
  assert.ok(ended[0].turns >= 2 + 3);
  assert.equal(reacts(t).length, 1);
});

test('알아서 끝내기를 끄면 다들 넘겨도 정한 횟수까지 간다, 멈출 때까지는 상한에서 쉰다', async () => {
  let calls = 0;
  const t = new Roundtable({ agents: scripted(() => { calls++; return '[PASS]'; }), followUps: -1, autoEnd: false, maxTurns: 6 });
  const ended = await run(t);
  assert.equal(calls, 6);
  assert.deepEqual(ended.map(e => [e.reason, e.turns]), [['limit', 6]]);
});

test('토론 중에 횟수를 바꾸면 그 토론에도 바로 적용된다', async () => {
  const t = new Roundtable({ agents: scripted(a => `${a.name}의 반박`), followUps: 2, maxTurns: 8 });
  const done = run(t);
  t.setFollowUps(-1);                                  // 2번 → 멈출 때까지 (상한 8)
  const ended = await done;
  assert.equal(reacts(t).length, 8);
  assert.equal(ended[0].reason, 'limit');
});

test('동의 규칙은 알아서 끝내기를 켠 반응 차례에만 들어간다', () => {
  const agents = mocks();
  const p = o => buildPrompt({ agent: agents[0], agents, messages: [], ...o });
  assert.match(p({ task: 'react', autoEnd: true }), /\[AGREE\]/);
  assert.doesNotMatch(p({ task: 'react', autoEnd: false }), /\[AGREE\]/);
  assert.doesNotMatch(p({ task: 'answer', autoEnd: true }), /\[AGREE\]/);
  assert.deepEqual(splitAgree('[AGREE] 맞아'), { agree: true, text: '맞아' });
  assert.deepEqual(splitAgree('[AGREE]'), { agree: true, text: '' });
  assert.deepEqual(splitAgree('아니야'), { agree: false, text: '아니야' });
});

// ---- 요약 저장 ----
test('요약 지시문: 고른 언어의 제목 다섯 개, 존댓말, 긴 토론은 최근 것만', () => {
  const msgs = [{ role: 'user', text: '진리란?' }, { role: 'agent', name: '안티그래비티', text: '합의예요' }];
  const ko = buildSummaryPrompt({ messages: msgs, lang: 'ko' });
  for (const h of ['## 주제', '## 참가자별 핵심 주장', '## 합의한 점', '## 남은 쟁점', '## 결론']) assert.ok(ko.includes(h), h);
  assert.match(ko, /\[TASK:summary\]/);
  assert.match(ko, /\[User\] 진리란\?/);
  assert.match(ko, /존댓말/);
  assert.match(buildSummaryPrompt({ messages: msgs, lang: 'en' }), /## Conclusion/);
  const long = Array.from({ length: 50 }, (_, i) => ({ role: 'agent', name: 'A', text: `말${i} ` + 'x'.repeat(100) }));
  const cut = buildSummaryPrompt({ messages: long, lang: 'ko', maxChars: 1000 });
  assert.match(cut, /earlier part omitted/);
  assert.ok(cut.includes('말49') && cut.includes('말0 ') && !cut.includes('말1 ')); // 주제인 첫 말은 남긴다
  assert.equal(cleanSummary('```markdown\n## 주제\n진리\n```'), '## 주제\n진리');
});

test('한국어 답은 존댓말로 하라고 지시한다', () => {
  assert.match(STRINGS.ko.style, /존댓말/);
  assert.match(STRINGS.ko.style, /Never use banmal/);
  const agents = mocks();
  assert.match(buildPrompt({ agent: agents[0], agents, messages: [], task: 'answer' }), /존댓말/);
});

test('요약: 켜 둔 AI가 쓰고, 실패하면 다음 AI에게 넘기고, 다 실패하면 알려 준다', async () => {
  const t = new Roundtable({ agents: mocks() });
  await assert.rejects(t.summarize(), /토론이 없어요/);
  t.addMessage({ role: 'user', text: '진리란?' });
  const r = await t.summarize();
  assert.match(r.markdown, /^## 주제/);
  assert.match(r.markdown, /## 결론/);
  assert.ok(['클로드', '안티그래비티', '코덱스'].includes(r.by));

  const broken = { id: 'bad', name: '고장', mock: true, mockFail: 'other', available: true };
  const t2 = new Roundtable({ agents: [broken, ...mocks().slice(0, 1)] });
  t2.addMessage({ role: 'user', text: '질문' });
  assert.equal((await t2.summarize()).by, '클로드');

  const t3 = new Roundtable({ agents: [{ ...broken }] });
  t3.addMessage({ role: 'user', text: '질문' });
  await assert.rejects(t3.summarize(), /요약을 못 했어요/);
});
