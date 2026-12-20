// 앱 밖에서 설치·로그인한 뒤 상태가 바뀌는지: 설치 감시, 로그인 감시, 창으로 돌아올 때 다시 확인
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'tv-recheck-'));
const cliPath = path.join(dir, 'fakeai');          // 처음엔 없음 → "설치"하면 생김
const loggedIn = path.join(dir, 'logged-in');       // 있으면 로그인된 것
const nostatus = path.join(dir, 'nostatus');        // 로그인 확인 명령이 없는 AI (뮤즈처럼)
const script = `#!/bin/sh\nif [ "$1" = "status" ]; then [ -f "${loggedIn}" ] && exit 0 || exit 1; fi\necho '{"result":"ok"}'\n`;
writeFileSync(nostatus, '#!/bin/sh\necho "Authentication error: not signed in" 1>&2\nexit 1\n');
chmodSync(nostatus, 0o755);
// 이 컴퓨터에 실제로 깔린 AI(클로드·안티그래비티·뮤즈…)는 끈다. 켜 두면 실제 로그인 확인이 돌아 느려지고 결과가 흔들린다.
const defaults = JSON.parse(readFileSync(new URL('../agents.config.json', import.meta.url))).agents.map(a => ({ id: a.id, enabled: false }));
writeFileSync(path.join(dir, 'agents.json'), JSON.stringify({
  agents: [
    ...defaults,
    { id: 'fake', name: 'Fake', color: '#123', cmd: cliPath, args: ['-p'], promptVia: 'stdin', output: 'json', jsonField: 'result',
      install: 'curl -fsSL https://example.invalid/install.sh | sh', login: 'fakeai login', status: { args: ['status'] } },
    { id: 'nostatus', name: 'NoStatus', color: '#456', cmd: nostatus, args: ['{prompt}'], promptVia: 'arg', output: 'text', login: 'nostatus login' },
  ],
  participants: [{ id: 'fake', program: 'fake' }, { id: 'nostatus', program: 'nostatus' }],
}));

process.env.VERITY_HOME = dir;
process.env.VERITY_CONFIG = path.join(dir, 'agents.json');
process.env.VERITY_FAKE_TERMINAL = '1';
process.env.VERITY_SHELL = '/bin/sh'; // 사용자 셸 설정(zsh·nvm 등)을 읽느라 늦어지지 않게
process.env.VERITY_WATCH_EVERY_MS = '150';
process.env.VERITY_RESCAN_GAP_MS = '300';
const { startServer } = await import('../src/server.js');

async function snapshot(url) {
  const res = await fetch(url + '/api/stream');
  const reader = res.body.getReader();
  let buf = '';
  while (!buf.includes('\n\n')) buf += new TextDecoder().decode((await reader.read()).value);
  reader.cancel();
  return JSON.parse(buf.split('data: ')[1].split('\n')[0]);
}
const post = (url, p, body = {}) => fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
const prog = (s, id) => s.programs.find(p => p.id === id);
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 100)); }
  return fn();
}

test('설치·로그인 창을 연 뒤 끝나면 앱이 알아서 반영하고, 창으로 돌아오면 다시 확인한다', { skip: process.platform === 'win32' }, async () => {
  const srv = await startServer({ port: 0, log: () => {} });
  try {
    let s = await snapshot(srv.url);
    assert.equal(prog(s, 'fake').available, false);

    // 1) 설치 버튼 → 앱 밖에서 설치가 끝나면(파일 생김) 다시 찾기 없이도 "설치됨"
    assert.equal((await post(srv.url, '/api/install', { id: 'fake' })).ok, true);
    writeFileSync(cliPath, script); chmodSync(cliPath, 0o755);
    s = await until(async () => { const x = await snapshot(srv.url); return prog(x, 'fake').available && prog(x, 'fake').auth !== 'unknown' ? x : null; });
    assert.equal(prog(s, 'fake').available, true);
    assert.equal(prog(s, 'fake').auth, 'needs-login');

    // 2) 로그인 버튼 → 앱 밖에서 로그인이 끝나면 "연결됨"
    assert.equal((await post(srv.url, '/api/login', { id: 'fake' })).ok, true);
    writeFileSync(loggedIn, '');
    s = await until(async () => { const x = await snapshot(srv.url); return prog(x, 'fake').auth === 'ok' ? x : null; });
    assert.equal(prog(s, 'fake').auth, 'ok');

    // 3) 확인 명령이 없는 AI: 대화 중 로그인 오류로 "로그인 필요"가 되면,
    //    사용자가 앱 밖에서 로그인하고 창으로 돌아왔을 때(자동 확인) 표시가 풀려 다시 시도된다.
    await post(srv.url, '/api/say', { text: 'hi' });
    s = await until(async () => { const x = await snapshot(srv.url); return prog(x, 'nostatus').auth === 'needs-login' ? x : null; });
    assert.equal(prog(s, 'nostatus').auth, 'needs-login');
    // 자동 확인은 너무 자주 돌지 않게 막혀 있으니, 창으로 돌아오는 것처럼 몇 번 불러 본다.
    s = await until(async () => {
      await post(srv.url, '/api/rescan', { auto: true });
      const x = await snapshot(srv.url);
      return prog(x, 'nostatus').auth !== 'needs-login' ? x : null;
    });
    assert.notEqual(prog(s, 'nostatus').auth, 'needs-login');
    assert.equal(prog(s, 'fake').auth, 'ok'); // 확인 명령이 있는 AI는 실제 상태 그대로
  } finally {
    srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
