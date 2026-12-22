// 고른 모델이 이 계정(요금제)에서 되는지: 가짜 CLI를 실제로 띄워서 확인
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makeCli } from './make-cli.mjs';

const dir = mkdtempSync(path.join(tmpdir(), 'tv-check-'));
const cli = path.join(dir, 'fakeai');
// paid 모델은 뮤즈처럼 402, none 모델은 코덱스처럼 '지원 안 함', 나머지는 답한다. 인자: --model 이름 -p 질문
makeCli(cli, `
const errors = {
  paid: 'agent loop failed: model failed: API error 402: Billing verification failed. (billing_error)',
  none: "ERROR: The 'none' model is not supported when using Codex with a ChatGPT account.",
  busy: 'ERROR: Selected model is at capacity. Please try a different model.',
};
const error = errors[process.argv[3]];
if (error) { console.error(error); process.exitCode = 1; } else console.log('ok');
`);
const defaults = JSON.parse(readFileSync(new URL('../agents.config.json', import.meta.url))).agents.map(a => ({ id: a.id, enabled: false }));
writeFileSync(path.join(dir, 'agents.json'), JSON.stringify({
  lang: 'ko',
  agents: [...defaults, { id: 'fake', name: '가짜', color: '#123', cmd: cli, args: ['-p', '{prompt}'], promptVia: 'arg', output: 'text', modelArgs: ['--model', '{model}'] }],
  participants: [{ id: 'fake', program: 'fake' }],
}));
process.env.VERITY_HOME = dir;
process.env.VERITY_CONFIG = path.join(dir, 'agents.json');
process.env.VERITY_SHELL = '/bin/sh';
const { startServer } = await import('../src/server.js');
const { explainError, errorText, listModels, which } = await import('../src/agents.js');

test('모델을 고르면 이 계정에서 되는지 불러 보고 알려 준다', async () => {
  const srv = await startServer({ port: 0, log: () => {} });
  const post = (p, body) => fetch(srv.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  const pick = async model => { await post('/api/participants/model', { id: 'fake', model }); return post('/api/participants/check', { id: 'fake' }); };
  try {
    assert.deepEqual(await pick('good'), { ok: true, message: '이 계정에서 돼요' });
    const paid = await pick('paid');
    assert.equal(paid.ok, false);
    assert.match(paid.message, /가짜\(paid\).*결제나 구독이 필요/);
    assert.match((await pick('none')).message, /가짜\(none\).*못 쓰는 모델/);
    assert.match((await pick('busy')).message, /at capacity/);         // 모르는 오류는 CLI 글 그대로
    const added = await post('/api/participants/add', { program: 'fake', model: 'paid' });
    assert.equal((await post('/api/participants/check', { id: added.id })).ok, false);
    assert.ok((await post('/api/participants/check', { id: '없음' })).error);
  } finally { srv.close(); }
});

test('모델 목록은 부를 때마다 CLI에 새로 묻고, 설정에 적은 이름은 앞에 한 번만 붙인다', async () => {
  const bin = path.join(dir, 'lister');
  makeCli(bin, `
const fs = require('fs');
const asked = JSON.parse(fs.readFileSync(0, 'utf8'));
if (asked.request.subtype === 'initialize') process.stdout.write(fs.readFileSync(${JSON.stringify(path.join(dir, 'list.json'))}, 'utf8'));
`);
  const answer = (...ids) => writeFileSync(path.join(dir, 'list.json'), JSON.stringify({ type: 'control_response', response: { response: { models: ids.map(id => ({ value: 'x', resolvedModel: id })) } } }));
  const claude = JSON.parse(readFileSync(new URL('../agents.config.json', import.meta.url))).agents.find(a => a.id === 'claude');
  const ask = () => listModels({ ...claude, resolved: which(bin), models: ['m-6'] });
  answer('m-5');
  assert.deepEqual(await ask(), ['m-6', 'm-5']);
  answer('m-7', 'm-6');                               // CLI를 업데이트한 뒤
  assert.deepEqual(await ask(), ['m-6', 'm-7']);
});

test('CLI 오류 풀어 말하기: 실제로 나온 글', () => {
  const say = m => explainError(m, 'X', 'ko');
  assert.match(say('X: agent loop failed: model failed: API error 402 [request_id=1]: Billing verification failed. Billing Issue. To use this API key, your team needs to resolve a billing issue first.'), /결제나 구독/);
  assert.match(say("There's an issue with the selected model (claude-nope-1). It may not exist or you may not have access to it."), /못 쓰는 모델/);
  assert.match(say('invalid model selection (--model "gemini-9-nope" --effort ""): model gemini-9-nope is not recognized as a known model'), /못 쓰는 모델/);
  assert.match(say('X: Authentication error · not signed in'), /로그인이 필요/);
  assert.equal(say('X: rate limited'), 'X: rate limited');
  // 코덱스 0.179는 받은 질문과 상관없는 MCP 서버의 로그인 경고를 같이 찍고, 오류를 두 번 쓴다 → 로그인 오류로 읽지 않는다
  const codex = errorText(`user
로그인은 꼭 해야 할까?
2026-12-22T13:30:50.478998Z  WARN codex_mcp_startup: MCP server unavailable server_name="supabase" reason="authentication required; sign in to the MCP server"
ERROR: The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account.
ERROR: The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account.
`);
  assert.equal(codex, "ERROR: The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account.");
  assert.match(say(codex), /못 쓰는 모델/);
});
