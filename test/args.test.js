import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildArgs, errorText, parseModelList, isCliFile, which, runAgent } from '../src/agents.js';

test('모델을 고르면 모델 인자가 프롬프트 앞에 들어가고, 안 고르면 그대로', () => {
  const muse = { args: ['exec', '--max-model-steps', '4', '{prompt}'], modelArgs: ['--model', '{model}'] };
  assert.deepEqual(buildArgs(muse, 'Q'), ['exec', '--max-model-steps', '4', 'Q']);
  assert.deepEqual(buildArgs({ ...muse, model: 'muse-pro' }, 'Q'), ['exec', '--max-model-steps', '4', '--model', 'muse-pro', 'Q']);
  const claude = { args: ['-p', '--output-format', 'json'], modelArgs: ['--model', '{model}'], model: 'opus' };
  assert.deepEqual(buildArgs(claude, 'Q'), ['-p', '--output-format', 'json', '--model', 'opus']);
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
  assert.deepEqual(parseModelList(''), []);
});

test('앱 본체(.app/Contents/MacOS)와 이름이 다른 파일은 CLI로 치지 않는다', { skip: process.platform === 'win32' }, () => {
  const root = mkdtempSync(path.join(tmpdir(), 'tv-app-'));
  const macos = path.join(root, 'Muse.app', 'Contents', 'MacOS');
  mkdirSync(macos, { recursive: true });
  const gui = path.join(macos, 'muse');
  writeFileSync(gui, '#!/bin/sh\n'); chmodSync(gui, 0o755);
  assert.equal(isCliFile(gui), false);
  assert.equal(which('muse', { paths: [gui] }), null);
  const bin = path.join(root, 'bin');
  mkdirSync(bin);
  const real = path.join(bin, 'Muse');          // 대문자 파일
  writeFileSync(real, '#!/bin/sh\n'); chmodSync(real, 0o755);
  assert.equal(isCliFile(path.join(bin, 'muse')), false); // 글자가 다르면 아님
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
