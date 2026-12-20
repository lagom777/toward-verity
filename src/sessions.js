// 토론을 주제별로 나눠 둔다. 세션 하나 = 파일 하나 (~/.toward-verity/sessions/<id>.json).
// dir이 없으면 저장하지 않고 메모리에만 둔다 (가짜 AI 모드).
import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const ID_RE = /^[a-z0-9-]{6,40}$/;
const TITLE_MAX = 40;

export function newSessionId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 제목은 첫 질문에서 딴다 (사용자가 아직 말하지 않았으면 첫 발언). */
export function titleFrom(messages) {
  const first = messages.find(m => m.role === 'user') || messages[0];
  const text = String(first?.text || '').replace(/\s+/g, ' ').trim();
  return text.length > TITLE_MAX ? text.slice(0, TITLE_MAX - 1) + '…' : text;
}

export class SessionStore {
  constructor({ dir = null } = {}) {
    this.dir = dir;
    this.sessions = new Map();
    if (!dir) return;
    let files = [];
    try { files = readdirSync(dir).filter(f => f.endsWith('.json')); } catch { /* 아직 없음 */ }
    for (const f of files) {
      try {
        const s = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
        if (ID_RE.test(s.id) && Array.isArray(s.messages) && s.messages.length) this.sessions.set(s.id, s);
      } catch { /* 깨진 파일은 건너뛴다 */ }
    }
  }

  /** 목록: 최근에 말한 토론이 위로. 대화 내용은 빼고 보낸다. */
  list() {
    return [...this.sessions.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(s => ({ id: s.id, title: s.title, updatedAt: s.updatedAt, count: s.messages.length }));
  }

  get(id) { return this.sessions.get(id) || null; }

  /** 대화가 있는 세션만 저장한다 (빈 새 토론은 목록에 올리지 않는다). */
  save({ id, createdAt, messages }) {
    if (!ID_RE.test(id) || !messages.length) return null;
    const s = { id, title: titleFrom(messages), createdAt, updatedAt: messages.at(-1).ts || Date.now(), messages };
    this.sessions.set(id, s);
    if (this.dir) {
      mkdirSync(this.dir, { recursive: true });
      writeFileSync(path.join(this.dir, `${id}.json`), JSON.stringify(s, null, 2) + '\n');
    }
    return s;
  }

  remove(id) {
    if (!this.sessions.delete(id)) return false;
    if (this.dir) rmSync(path.join(this.dir, `${id}.json`), { force: true });
    return true;
  }
}
