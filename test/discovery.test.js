import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// 이 파일 안에서만 쓰는 임시 설정 폴더 (실제 ~/.toward-verity는 건드리지 않음)
const home = mkdtempSync(path.join(tmpdir(), 'tv-home-'));
process.env.VERITY_HOME = path.join(home, '.toward-verity');

const { which } = await import('../src/agents.js');
const { shellWhich } = await import('../src/env.js');
const { loadConfig, updateUserAgent, ensureUserConfig } = await import('../src/config.js');

function fakeBin(dir, name) {
  mkdirSync(dir, { recursive: true });
  const p = path.join(dir, name);
  writeFileSync(p, '#!/bin/sh\necho hi\n');
  chmodSync(p, 0o755);
  return p;
}

test('설정의 paths 후보와 터미널이 찾은 위치로 명령을 찾는다', () => {
  const p = fakeBin(path.join(home, 'muse-app', 'bin'), 'muse-x1');
  assert.equal(which('muse-x1'), null);                       // PATH에는 없음
  assert.equal(which('muse-x1', { paths: [p] }), p);          // 후보 경로
  assert.equal(which('muse-x1', { shellFound: { 'muse-x1': p } }), p); // 터미널 결과
  assert.equal(which(p), p);                                  // 전체 경로
  assert.equal(which('muse-x1', { paths: ['/no/such/file'] }), null);
});

test('로그인 셸에서 command -v로 위치를 읽어 온다 (nvm처럼 앱 PATH에 없는 곳)', () => {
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

test('제미나이는 기본으로 켜져 있고, 사용자 설정은 바꾼 값만 덮어쓴다', () => {
  let cfg = loadConfig();
  assert.notEqual(cfg.agents.find(a => a.id === 'gemini').enabled, false);
  ensureUserConfig();
  updateUserAgent('gemini', { enabled: false });
  updateUserAgent('muse', { cmd: '/opt/muse/bin/muse' });
  cfg = loadConfig();
  assert.equal(cfg.agents.find(a => a.id === 'gemini').enabled, false);
  const muse = cfg.agents.find(a => a.id === 'muse');
  assert.equal(muse.cmd, '/opt/muse/bin/muse');
  assert.deepEqual(muse.args.slice(0, 1), ['exec']);           // 나머지는 기본값 그대로
  updateUserAgent('gemini', { enabled: undefined });           // 다시 켜기
  assert.notEqual(loadConfig().agents.find(a => a.id === 'gemini').enabled, false);
  const saved = JSON.parse(readFileSync(path.join(process.env.VERITY_HOME, 'agents.json'), 'utf8'));
  assert.equal(saved.agents.find(a => a.id === 'gemini').enabled, undefined);
});
