import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, mkdirSync, readFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// 이 파일 안에서만 쓰는 임시 설정 폴더 (실제 ~/.toward-verity는 건드리지 않음)
const home = mkdtempSync(path.join(tmpdir(), 'tv-home-'));
process.env.VERITY_HOME = path.join(home, '.toward-verity');

const { which, shimTarget, runAgent, checkAuth } = await import('../src/agents.js');
const WIN = process.platform === 'win32';
const { shellWhich } = await import('../src/env.js');
const { loadConfig, updateUserAgent, ensureUserConfig } = await import('../src/config.js');

function fakeBin(dir, name) {
  mkdirSync(dir, { recursive: true });
  const p = path.join(dir, name);
  writeFileSync(p, '#!/bin/sh\necho hi\n');
  chmodSync(p, 0o755);
  return p;
}

test('설정의 paths 후보와 터미널이 찾은 위치로 명령을 찾는다', { skip: WIN }, () => {
  const p = fakeBin(path.join(home, 'muse-app', 'bin'), 'muse-x1');
  assert.equal(which('muse-x1'), null);                       // PATH에는 없음
  assert.equal(which('muse-x1', { paths: [p] }), p);          // 후보 경로
  assert.equal(which('muse-x1', { shellFound: { 'muse-x1': p } }), p); // 터미널 결과
  assert.equal(which(p), p);                                  // 전체 경로
  assert.equal(which('muse-x1', { paths: ['/no/such/file'] }), null);
});

test('로그인 셸에서 command -v로 위치를 읽어 온다 (nvm처럼 앱 PATH에 없는 곳)', { skip: WIN }, () => {
  const dir = path.join(home, 'nvm-like', 'bin');
  const p = fakeBin(dir, 'gemini-x2');
  // 앱의 PATH에는 없고, 셸 설정 파일(.bash_profile)에서만 PATH에 더해지는 상황
  const rcHome = mkdtempSync(path.join(tmpdir(), 'tv-rc-'));
  writeFileSync(path.join(rcHome, '.bash_profile'), `export PATH="${dir}:$PATH"\n`);
  writeFileSync(path.join(rcHome, '.bashrc'), `export PATH="${dir}:$PATH"\n`);
  const oldHome = process.env.HOME;
  process.env.HOME = rcHome;
  process.env.VERITY_SHELL = '/bin/bash';
  assert.ok(!(process.env.PATH || '').includes(dir));
  try {
    const found = shellWhich(['gemini-x2', 'no-such-cmd-x3', 'bad;name']);
    assert.equal(found['gemini-x2'], p);
    assert.equal(found['no-such-cmd-x3'], undefined);
    assert.equal(found['bad;name'], undefined);
  } finally {
    process.env.HOME = oldHome;
    delete process.env.VERITY_SHELL;
  }
});

test('안티그래비티는 기본으로 켜져 있고, 사용자 설정은 바꾼 값만 덮어쓴다', () => {
  let cfg = loadConfig();
  assert.notEqual(cfg.agents.find(a => a.id === 'antigravity').enabled, false);
  ensureUserConfig();
  updateUserAgent('antigravity', { enabled: false });
  updateUserAgent('muse', { cmd: '/opt/muse/bin/muse' });
  cfg = loadConfig();
  assert.equal(cfg.agents.find(a => a.id === 'antigravity').enabled, false);
  const muse = cfg.agents.find(a => a.id === 'muse');
  assert.equal(muse.cmd, '/opt/muse/bin/muse');
  assert.deepEqual(muse.args.slice(0, 1), ['exec']);           // 나머지는 기본값 그대로
  updateUserAgent('antigravity', { enabled: undefined });           // 다시 켜기
  assert.notEqual(loadConfig().agents.find(a => a.id === 'antigravity').enabled, false);
  const saved = JSON.parse(readFileSync(path.join(process.env.VERITY_HOME, 'agents.json'), 'utf8'));
  assert.equal(saved.agents.find(a => a.id === 'antigravity').enabled, undefined);
  // 기본값이 꺼짐인 제미나이는 true를 적어야 켜진다 (값을 지우기만 하면 기본값 false가 남는다).
  assert.equal(loadConfig().agents.find(a => a.id === 'gemini').enabled, false);
  updateUserAgent('gemini', { enabled: true });
  assert.equal(loadConfig().agents.find(a => a.id === 'gemini').enabled, true);
});

test('npm·pnpm이 만든 .cmd에서 실행 대상을 읽는다', () => {
  const npm = '@ECHO off\r\nSETLOCAL\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@google\\gemini-cli\\dist\\index.js" %*\r\n';
  assert.equal(shimTarget(npm), 'node_modules\\@google\\gemini-cli\\dist\\index.js');
  const pnpm = '@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\global\\5\\node_modules\\x\\cli.js" %*\r\n) ELSE (\r\n  node  "%~dp0\\global\\5\\node_modules\\x\\cli.js" %*\r\n)\r\n';
  assert.equal(shimTarget(pnpm), 'global\\5\\node_modules\\x\\cli.js');
  assert.equal(shimTarget('@ECHO off\r\n"%dp0%\\node_modules\\pkg\\bin\\tool.exe"   %*\r\n'), 'node_modules\\pkg\\bin\\tool.exe');
  assert.equal(shimTarget('@echo off\r\necho hi\r\n'), null);
});

test('윈도우: 확장자 붙은 명령을 찾고, .cmd는 셸 없이 띄워 프롬프트를 그대로 넘긴다', { skip: !WIN }, async () => {
  // npm install -g 가 만드는 것과 같은 모양: 확장자 없는 sh 파일 + .cmd + node_modules 안의 스크립트
  const dir = path.join(home, 'npm-like');
  mkdirSync(path.join(dir, 'node_modules', 'fake'), { recursive: true });
  copyFileSync(new URL('./fake-cli.mjs', import.meta.url), path.join(dir, 'node_modules', 'fake', 'cli.mjs'));
  writeFileSync(path.join(dir, 'fakeai'), '#!/bin/sh\nexit 1\n');
  writeFileSync(path.join(dir, 'fakeai.cmd'), '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\fake\\cli.mjs" %*\r\n');
  const found = which('fakeai', { paths: [path.join(dir, 'fakeai')] });
  assert.equal(found, path.join(dir, 'fakeai.cmd'));
  assert.equal(which(path.join(dir, 'fakeai')), found);        // 전체 경로에 확장자를 안 적어도
  assert.equal(which('no-such-cmd-x9'), null);

  const tricky = '첫 줄 "따옴표" & echo hacked | %PATH% ^ <>\n둘째 줄 100%';
  const agent = { name: '가짜', cmd: 'fakeai', resolved: found, args: ['-p', '{prompt}'], promptVia: 'arg', output: 'json', jsonField: 'result' };
  process.env.FAKE_MODE = 'echo';
  try {
    assert.equal(await runAgent(agent, tricky).promise, tricky);
  } finally { delete process.env.FAKE_MODE; }
  assert.equal(await checkAuth({ resolved: found, status: { args: ['status'], jsonField: 'loggedIn' } }), 'ok');
});
