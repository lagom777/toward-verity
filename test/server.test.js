// 서버 전체 흐름: 가짜 AI로 띄워서 언어 바꾸기·참가자 추가/빼기/모델 바꾸기를 API로 확인
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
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
    assert.deepEqual(s.participants.map(p => p.name), ['소크라', '데카', '니체']);

    await post(srv.url, '/api/lang', { lang: 'en' });
    s = await firstEvent(srv.url);
    assert.equal(s.lang, 'en');
    assert.deepEqual(s.participants.map(p => p.name), ['Socra', 'Desca', 'Nietz']);

    // 같은 프로그램을 한 번 더 넣으면 알림(막지는 않음)
    const r = await post(srv.url, '/api/participants/add', { program: 'mock-a' });
    assert.equal(r.ok, true);
    assert.match(r.warning, /Socra/);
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
