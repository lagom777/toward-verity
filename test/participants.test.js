import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultParticipants, buildParticipants, findDuplicate, newParticipantId, displayName } from '../src/participants.js';
import { Roundtable } from '../src/roundtable.js';
import { applyLang } from '../src/agents.js';
import { t, LANGS, STRINGS, detectLang, normLang } from '../public/i18n.js';

const prog = (id, extra = {}) => ({ id, name: id, color: '#111', available: true, ...extra });

test('기본 참가자: 쓸 수 있는 프로그램마다 한 명, 기본 모델이 겹치는 안티그래비티·제미나이는 하나만', () => {
  const programs = [prog('claude'), prog('antigravity', { defaultFamily: 'gemini' }), prog('muse', { available: false }),
    prog('gemini', { defaultFamily: 'gemini' }), prog('codex', { enabled: false })];
  assert.deepEqual(defaultParticipants(programs).map(s => s.id), ['claude', 'antigravity']);
  // 안티그래비티가 없으면 제미나이가 들어간다
  programs[1].available = false;
  assert.deepEqual(defaultParticipants(programs).map(s => s.id), ['claude', 'gemini']);
});

test('같은 프로그램을 모델만 달리해 여러 명 넣고, 이름에 모델이 붙는다', () => {
  const programs = [prog('claude', { name: '클로드', modelArgs: ['--model', '{model}'] })];
  const specs = [{ id: 'claude', program: 'claude', model: 'opus' }, { id: 'claude-2', program: 'claude', model: 'haiku' }];
  const parts = buildParticipants(programs, specs);
  assert.deepEqual(parts.map(p => p.name), ['클로드(opus)', '클로드(haiku)']);
  assert.notEqual(parts[0].color, parts[1].color);
  assert.equal(displayName(programs[0]), '클로드');
  assert.equal(newParticipantId('claude', specs), 'claude-3');
  assert.equal(newParticipantId('gemini', specs), 'gemini');
});

test('로그인은 프로그램 단위: 한 참가자가 로그인 오류면 같은 프로그램 참가자 모두 빠진다', async () => {
  const program = { id: 'p', name: 'P', color: '#000', available: true, mock: true, mockFail: 'auth' };
  const other = { id: 'q', name: 'Q', color: '#000', available: true, mock: true };
  const parts = buildParticipants([program, other], [
    { id: 'p', program: 'p', model: 'a-1' }, { id: 'p-2', program: 'p', model: 'b-2' }, { id: 'q', program: 'q' }]);
  const table = new Roundtable({ agents: parts, followUps: 0 });
  const done = new Promise(r => table.on('busy', b => { if (!b) r(); }));
  table.userSays('hi');
  await done;
  assert.equal(program.auth, 'needs-login');
  assert.deepEqual(table.activeAgents().map(a => a.id), ['q']);
});

test('겹치는 참가자 알림: 같은 프로그램+모델, 또는 기본 모델이 같은 회사 것', () => {
  const programs = [prog('claude', { name: '클로드' }), prog('antigravity', { name: '안티그래비티', defaultFamily: 'gemini' }),
    prog('gemini', { name: '제미나이', defaultFamily: 'gemini' })];
  const specs = [{ id: 'claude', program: 'claude', model: 'opus' }, { id: 'antigravity', program: 'antigravity' }];
  assert.equal(findDuplicate(programs, specs, { id: 'x', program: 'claude', model: 'opus' }), '클로드(opus)');
  assert.equal(findDuplicate(programs, specs, { id: 'x', program: 'claude', model: 'haiku' }), null);
  assert.equal(findDuplicate(programs, specs, { id: 'x', program: 'gemini' }), '안티그래비티');
  assert.equal(findDuplicate(programs, specs, { id: 'x', program: 'gemini', model: 'gemini-x-pro' }), null);
});

test('다국어: 모든 언어가 같은 문구를 갖고, 이름·문구가 언어에 따라 바뀐다', () => {
  const keys = Object.keys(STRINGS.ko);
  for (const l of LANGS) for (const k of keys) assert.ok(k in STRINGS[l], `${l}.${k}`);
  assert.equal(t('en', 'title'), 'Toward Verity');
  assert.equal(t('ko', 'title'), '진리가 뭘까');
  assert.equal(t('en', 'thinking', { name: 'Claude' }), 'Claude is thinking');
  assert.equal(detectLang('ko-KR'), 'ko');
  assert.equal(detectLang('fr-FR'), 'en');
  assert.equal(detectLang(''), 'ko');
  assert.equal(normLang('xx'), 'ko');
  const agents = applyLang([{ id: 'c', name: '클로드', names: { ko: '클로드', en: 'Claude' } }], 'en');
  assert.equal(agents[0].name, 'Claude');
});

test('가짜 AI도 고른 언어로 답한다', async () => {
  const { runAgent } = await import('../src/agents.js');
  const a = { id: 'm', name: 'M', mock: true };
  assert.match(await runAgent(a, '[TASK:answer]', { lang: 'en' }).promise, /[a-z]/i);
  assert.match(await runAgent(a, '[TASK:answer]', { lang: 'ja' }).promise, /[ぁ-んァ-ン一-龯]/);
});
