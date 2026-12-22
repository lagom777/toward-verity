import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildArgs, errorText, parseModelList, isCliFile, which, runAgent, waitingPrompt, isAuthError } from '../src/agents.js';

test('모델을 고르면 모델 인자가 프롬프트 앞에 들어가고, 안 고르면 그대로', () => {
  const muse = { args: ['exec', '--max-model-steps', '4', '{prompt}'], modelArgs: ['--model', '{model}'] };
  assert.deepEqual(buildArgs(muse, 'Q'), ['exec', '--max-model-steps', '4', 'Q']);
  assert.deepEqual(buildArgs({ ...muse, model: 'muse-pro' }, 'Q'), ['exec', '--max-model-steps', '4', '--model', 'muse-pro', 'Q']);
  const claude = { args: ['-p', '--output-format', 'json'], modelArgs: ['--model', '{model}'], model: 'opus' };
  assert.deepEqual(buildArgs(claude, 'Q'), ['-p', '--output-format', 'json', '--model', 'opus']);
  // `-p 질문`은 떼어 놓지 않는다 (안티그래비티·제미나이)
  const agy = { args: ['-p', '{prompt}', '--output-format', 'json'], modelArgs: ['--model', '{model}'], model: 'gemini-4-neon-low' };
  assert.deepEqual(buildArgs(agy, 'Q'), ['--model', 'gemini-4-neon-low', '-p', 'Q', '--output-format', 'json']);
  // 이상한 모델 이름은 무시
  assert.deepEqual(buildArgs({ ...muse, model: 'x; rm -rf ~' }, 'Q'), ['exec', '--max-model-steps', '4', 'Q']);
});

test('오류 글에서 괄호 찌꺼기를 빼고, JSON 오류면 message만', () => {
  assert.equal(errorText('] }\nGemini CLI is not running in a trusted directory.'), 'Gemini CLI is not running in a trusted directory.');
  assert.equal(errorText('{\n "error": { "message": "not trusted" }\n}'), 'not trusted');
  assert.equal(errorText('', '{"error":"quota"}'), 'quota');
});

test('모델 목록 읽기: 줄 단위·JSON', () => {
  assert.deepEqual(parseModelList('Available models:\ngemini-4-hydrogen-medium (default)\n- gemini-4-helium-high\n'), ['gemini-4-hydrogen-medium', 'gemini-4-helium-high']);
  assert.deepEqual(parseModelList('[{"id":"llama-5"},{"slug":"muse-pro-2"}]'), ['llama-5', 'muse-pro-2']);
  // 코덱스(codex debug models): 숨긴 모델은 뺀다
  assert.deepEqual(parseModelList('{"models":[{"slug":"gpt-reserve","visibility":"hide"},{"slug":"gpt-5.6-luna","visibility":"list"}]}'), ['gpt-5.6-luna']);
  // 클로드(초기화 응답): 별칭 말고 정확한 이름, 겹치면 한 번만, 다른 줄이 섞여도 읽는다
  assert.deepEqual(parseModelList('{"type":"system","subtype":"hook_started"}\n{"type":"control_response","response":{"response":{"models":[{"value":"default","resolvedModel":"claude-opus-5-5"},{"value":"opus","resolvedModel":"claude-opus-5-5"},{"value":"sonnet","resolvedModel":"claude-sonnet-5-5"}]}}}'), ['claude-opus-5-5', 'claude-sonnet-5-5']);
  assert.deepEqual(parseModelList(''), []);
});

test('앱 본체(.app/Contents/MacOS)와 이름이 다른 파일은 CLI로 치지 않는다', { skip: process.platform === 'win32' }, () => {
  const root = mkdtempSync(path.join(tmpdir(), 'tv-app-'));
  // 실제 컴퓨터에 깔린 muse와 겹치지 않게, 어디에도 없을 이름을 쓴다 (which는 PATH도 본다).
  const name = 'tvfakecli' + process.pid;
  const macos = path.join(root, 'Fake.app', 'Contents', 'MacOS');
  mkdirSync(macos, { recursive: true });
  const gui = path.join(macos, name);
  writeFileSync(gui, '#!/bin/sh\n'); chmodSync(gui, 0o755);
  assert.equal(isCliFile(gui), false);
  assert.equal(which(name, { paths: [gui] }), null);
  const bin = path.join(root, 'bin');
  mkdirSync(bin);
  const real = path.join(bin, name.toUpperCase()); // 대문자 파일
  writeFileSync(real, '#!/bin/sh\n'); chmodSync(real, 0o755);
  assert.equal(isCliFile(path.join(bin, name)), false); // 글자가 다르면 아님
  assert.equal(isCliFile(real), true);
});

test('AI별 환경 변수(예: 제미나이 폴더 신뢰)가 실행에 전달된다', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tv-env-'));
  const script = path.join(dir, 'env-cli.mjs');
  writeFileSync(script, "process.stdin.resume(); process.stdin.on('end', () => console.log(JSON.stringify({ response: process.env.GEMINI_CLI_TRUST_WORKSPACE || 'none' })));\n");
  const agent = { name: '제미나이', resolved: process.execPath, args: [script, '{prompt}'], promptVia: 'arg', output: 'json', jsonField: 'response', env: { GEMINI_CLI_TRUST_WORKSPACE: 'true' } };
  assert.equal(await runAgent(agent, 'hi').promise, 'true');
  const cfg = JSON.parse(readFileSync(new URL('../agents.config.json', import.meta.url)));
  assert.equal(cfg.agents.find(a => a.id === 'gemini').env.GEMINI_CLI_TRUST_WORKSPACE, 'true');
  assert.ok(!cfg.agents.find(a => a.id === 'muse').paths.some(p => p.includes('.app/')));
});

test('로그인 물음을 찍고 입력을 기다리는 CLI는 제한 시간까지 기다리지 않고 바로 끝낸다', async () => {
  assert.equal(waitingPrompt('\nOpening authentication page in your browser. Do you want to continue? [Y/n]: '),
    'Opening authentication page in your browser. Do you want to continue? [Y/n]:');
  assert.equal(waitingPrompt('{"response":"물은 가시광선을 거의 흡수하지 않아요."}\n'), null);
  const dir = mkdtempSync(path.join(tmpdir(), 'tv-ask-'));
  const script = path.join(dir, 'ask-cli.mjs');
  // 로그인이 풀린 제미나이 흉내: 물음만 찍고 끝나지 않는다.
  writeFileSync(script, "process.stdout.write('\\nOpening authentication page in your browser. Do you want to continue? [Y/n]: '); setInterval(() => {}, 1000);\n");
  const agent = { name: '제미나이', resolved: process.execPath, args: [script, '{prompt}'], promptVia: 'arg', output: 'json', jsonField: 'response' };
  const started = Date.now();
  await assert.rejects(runAgent(agent, 'hi', { timeoutSec: 30 }).promise, e => /^제미나이: Opening authentication page/.test(e.message) && isAuthError(e.message));
  assert.ok(Date.now() - started < 10000);
});

test('PowerShell 명령을 알아본다 (윈도우 뮤즈 설치)', async () => {
  const { isPowerShell } = await import('../src/terminal.js');
  assert.equal(isPowerShell('irm https://dev.meta.ai/install.ps1 | iex'), true);
  assert.equal(isPowerShell('curl -fsSL https://claude.ai/install.cmd -o install.cmd'), false);
  assert.equal(isPowerShell(''), false);
});
