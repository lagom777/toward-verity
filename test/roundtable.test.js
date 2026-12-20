import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPrompt, cleanReply, Roundtable } from '../src/roundtable.js';
import { extractText, runAgent, MOCK_AGENTS } from '../src/agents.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-cli.mjs');
const mocks = () => MOCK_AGENTS.map(a => ({ ...a, available: true }));

test('프롬프트에 규칙·과제·대화가 들어간다', () => {
  const agents = mocks();
  const p = buildPrompt({ agent: agents[0], agents, task: 'react',
    messages: [{ role: 'user', text: '진리란?' }, { role: 'agent', name: '데카', text: '합의야' }] });
  assert.match(p, /핵심만 1~3문장/);
  assert.match(p, /\[과제:반응\]/);
  assert.match(p, /\[사용자\] 진리란\?/);
  assert.match(p, /\[데카\] 합의야/);
  assert.match(p, /데카, 니체/);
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
  const done = waitIdle(t);
  t.userSays('진리가 뭘까?');
  await done;
  const answers = t.messages.filter(m => m.kind === 'answer');
  assert.equal(answers.length, 3);
  assert.equal(new Set(answers.map(m => m.agentId)).size, 3);
  const reacts = t.messages.filter(m => m.kind === 'react');
  assert.ok(reacts.length <= 2); // [PASS]는 빠진다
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
