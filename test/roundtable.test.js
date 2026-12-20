import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPrompt, cleanReply, Roundtable } from '../src/roundtable.js';
import { extractText, runAgent, MOCK_AGENTS, checkAuth, isAuthError } from '../src/agents.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-cli.mjs');
const mocks = () => MOCK_AGENTS.map(a => ({ ...a, available: true }));

test('프롬프트에 규칙·과제·대화와 답할 언어가 들어간다', () => {
  const agents = mocks();
  const p = buildPrompt({ agent: agents[0], agents, task: 'react',
    messages: [{ role: 'user', text: '진리란?' }, { role: 'agent', name: '데카', text: '합의야' }] });
  assert.match(p, /1-3 sentences/);
  assert.match(p, /\[TASK:react\]/);
  assert.match(p, /\[User\] 진리란\?/);
  assert.match(p, /\[데카\] 합의야/);
  assert.match(p, /데카, 니체/);
  assert.match(p, /Reply in Korean/);
  assert.match(p, /진리가 뭘까/);
  const en = buildPrompt({ agent: agents[0], agents, task: 'start', messages: [], lang: 'en' });
  assert.match(en, /Reply in English/);
  assert.match(en, /Toward Verity/);
  assert.match(buildPrompt({ agent: agents[0], agents, task: 'answer', messages: [], lang: 'ja' }), /Reply in Japanese/);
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
