// 서버 전체 흐름: 가짜 AI로 띄워서 언어 바꾸기·참가자 추가/빼기/모델 바꾸기를 API로 확인
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.VERITY_HOME = mkdtempSync(path.join(tmpdir(), 'tv-srv-'));
process.env.VERITY_LANG = 'ko-KR';
const { startServer } = await import('../src/server.js');

async function firstEvent(url) {
  const res = await fetch(url + '/api/stream');
  const reader = res.body.getReader();
  let buf = '';
  while (!buf.includes('\n\n')) buf += new TextDecoder().decode((await reader.read()).value);
  reader.cancel();
  return JSON.parse(buf.split('data: ')[1].split('\n')[0]);
}
const post = (url, p, body) => fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());

test('언어·참가자 API', async () => {
  const srv = await startServer({ port: 0, mock: true, log: () => {} });
  try {
    let s = await firstEvent(srv.url);
    assert.equal(s.lang, 'ko');
    assert.deepEqual(s.participants.map(p => p.name), ['클로드', '안티그래비티', '코덱스']);

    await post(srv.url, '/api/lang', { lang: 'en' });
    s = await firstEvent(srv.url);
    assert.equal(s.lang, 'en');
    assert.deepEqual(s.participants.map(p => p.name), ['Claude', 'Antigravity', 'Codex']);

    // 같은 프로그램을 한 번 더 넣으면 알림(막지는 않음)
    const r = await post(srv.url, '/api/participants/add', { program: 'mock-a' });
    assert.equal(r.ok, true);
    assert.match(r.warning, /Claude/);
    s = await firstEvent(srv.url);
    assert.equal(s.participants.length, 4);
    assert.equal(s.participants[3].id, 'mock-a-2');

    await post(srv.url, '/api/participants/remove', { id: 'mock-b' });
    s = await firstEvent(srv.url);
    assert.deepEqual(s.participants.map(p => p.id), ['mock-a', 'mock-c', 'mock-a-2']);

    const saved = JSON.parse(readFileSync(path.join(process.env.VERITY_HOME, 'agents.json'), 'utf8'));
    assert.equal(saved.lang, 'en');
    assert.equal(saved.participants.length, 3);

    // 가짜 AI는 모델을 못 고른다
    const bad = await post(srv.url, '/api/participants/model', { id: 'mock-a', model: 'x' });
    assert.ok(bad.error);
  } finally { srv.close(); }
});

test('토론 세션: 주제별로 나뉘어 저장되고, 목록에서 오가고, 지울 수 있다', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tv-sessions-'));
  const wait = async (srv, ok) => { for (let i = 0; i < 100; i++) { const s = await firstEvent(srv.url); if (ok(s)) return s; await new Promise(r => setTimeout(r, 100)); } throw new Error('timeout'); };
  let srv = await startServer({ port: 0, mock: true, log: () => {}, sessionsDir: dir });
  let firstId;
  try {
    let s = await firstEvent(srv.url);
    assert.deepEqual(s.sessions, []);                     // 빈 새 토론은 목록에 없다
    firstId = s.currentId;
    await post(srv.url, '/api/say', { text: '진리가 뭘까?' });
    s = await wait(srv, x => !x.busy && x.messages.length >= 4);
    assert.deepEqual(s.sessions.map(x => [x.id, x.title]), [[firstId, '진리가 뭘까?']]);

    await post(srv.url, '/api/reset', {});                // 새 토론: 앞의 토론은 남는다
    s = await firstEvent(srv.url);
    assert.notEqual(s.currentId, firstId);
    assert.deepEqual(s.messages, []);
    assert.equal(s.sessions.length, 1);
    await post(srv.url, '/api/say', { text: '거짓말은 항상 나빠?' });
    s = await wait(srv, x => !x.busy && x.messages.length >= 4);
    assert.deepEqual(s.sessions.map(x => x.title), ['거짓말은 항상 나빠?', '진리가 뭘까?']);

    await post(srv.url, '/api/sessions/open', { id: firstId });
    s = await firstEvent(srv.url);
    assert.equal(s.currentId, firstId);
    assert.equal(s.messages[0].text, '진리가 뭘까?');
    assert.ok((await post(srv.url, '/api/sessions/open', { id: 'no-such-id' })).error);
  } finally { srv.close(); }

  // 앱을 다시 켜도 남아 있다
  srv = await startServer({ port: 0, mock: true, log: () => {}, sessionsDir: dir });
  try {
    let s = await firstEvent(srv.url);
    assert.equal(s.sessions.length, 2);
    assert.deepEqual(s.messages, []);
    await post(srv.url, '/api/sessions/delete', { id: firstId });
    s = await firstEvent(srv.url);
    assert.deepEqual(s.sessions.map(x => x.title), ['거짓말은 항상 나빠?']);
    assert.deepEqual(readdirSync(dir).length, 1);
  } finally { srv.close(); }
});

test('주고받기 횟수·알아서 끝내기: 화면에서 바꾸면 저장되고 다시 열어도 남는다', async () => {
  const cfg = () => JSON.parse(readFileSync(path.join(process.env.VERITY_HOME, 'agents.json'), 'utf8'));
  let srv = await startServer({ port: 0, mock: true, log: () => {} });
  try {
    let s = await firstEvent(srv.url);
    assert.equal(s.followUps, 2);
    assert.equal(s.autoEnd, true);
    await post(srv.url, '/api/rounds', { n: -1 });         // 멈출 때까지
    await post(srv.url, '/api/autoend', { on: false });
    s = await firstEvent(srv.url);
    assert.equal(s.followUps, -1);
    assert.equal(s.autoEnd, false);
    assert.equal(cfg().followUps, -1);
    assert.equal(cfg().autoEnd, false);
  } finally { srv.close(); }
  srv = await startServer({ port: 0, mock: true, log: () => {} });
  try {
    let s = await firstEvent(srv.url);
    assert.equal(s.followUps, -1);
    assert.equal(s.autoEnd, false);
    await post(srv.url, '/api/rounds', { n: 2 });           // 기본값으로 돌리면 설정에서 지운다
    await post(srv.url, '/api/autoend', { on: true });
    assert.equal(cfg().followUps, undefined);
    assert.equal(cfg().autoEnd, undefined);
    await post(srv.url, '/api/rounds', { n: 999 });         // 이상한 값은 범위 안으로
    s = await firstEvent(srv.url);
    assert.equal(s.followUps, 50);
    await post(srv.url, '/api/rounds', { n: 2 });
  } finally { srv.close(); }
});

test('이 컴퓨터 주소로 온 요청에만 답한다 (다른 사이트가 주소를 속여 대화를 읽지 못하게)', async () => {
  const srv = await startServer({ port: 0, mock: true, log: () => {} });
  const status = host => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: srv.port, path: '/api/stream', headers: { host } }, res => { resolve(res.statusCode); res.destroy(); }).on('error', reject);
  });
  try {
    assert.equal(await status(`evil.example:${srv.port}`), 403);
    assert.equal(await status(`localhost.evil.example:${srv.port}`), 403);
    assert.equal(await status(`localhost:${srv.port}`), 200);
    assert.equal(await status(`127.0.0.1:${srv.port}`), 200);
  } finally { srv.close(); }
});

test('너무 긴 글은 말없이 자르지 않고 알려 준다', async () => {
  const srv = await startServer({ port: 0, mock: true, log: () => {} });
  try {
    await post(srv.url, '/api/lang', { lang: 'ko' });
    assert.match((await post(srv.url, '/api/say', { text: '가'.repeat(10001) })).error, /10,001자.*10,000자까지/);
    assert.deepEqual((await firstEvent(srv.url)).messages, []);
    assert.equal((await post(srv.url, '/api/say', { text: '가'.repeat(9997) + 'END' })).ok, true);
    assert.ok((await firstEvent(srv.url)).messages[0].text.endsWith('END'));
  } finally { srv.close(); }
});

test('요약 저장 API: 토론이 없으면 알려 주고, 있으면 요약과 쓴 AI를 돌려준다', async () => {
  const srv = await startServer({ port: 0, mock: true, log: () => {} });
  try {
    await post(srv.url, '/api/lang', { lang: 'ko' });
    await post(srv.url, '/api/reset', {});
    const none = await post(srv.url, '/api/summary', {});
    assert.match(none.error, /토론이 없어요/);
    await post(srv.url, '/api/say', { text: '진리가 뭘까?' });
    const r = await post(srv.url, '/api/summary', {});
    assert.equal(r.ok, true);
    assert.match(r.markdown, /## 참가자별 핵심 주장/);
    assert.ok(r.by);
    await post(srv.url, '/api/stop', {});
  } finally { srv.close(); }
});
