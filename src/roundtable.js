// 원탁 토론 진행자: 누가 언제 말할지 정하고, 대화를 프롬프트로 만든다.
import { EventEmitter } from 'node:events';
import { runAgent, isAuthError } from './agents.js';

const PASS = '[PASS]';

export function buildPrompt({ agent, agents, messages, task, historyLimit = 24 }) {
  const others = agents.filter(a => a.id !== agent.id).map(a => a.name).join(', ');
  const rules = [
    `너는 '진리가 뭘까'라는 원탁 토론에 참여한 ${agent.name}이야. 참가자: 사용자(사람)${others ? ', ' + others : ''}.`,
    '규칙:',
    '- 사용자가 쓰는 말(보통 한국어)로, 핵심만 1~3문장. 인사·서론·요약·목록·마크다운 금지.',
    '- 앞사람 말을 되풀이하지 마. 동의하면 새 근거를 짧게 더하고, 다르면 분명하게 반박해.',
    '- 가끔(매번은 아님) 다른 참가자나 사용자에게 날카로운 질문 하나를 던져도 돼.',
    `- 더할 말이 없으면 정확히 ${PASS} 라고만 써.`,
    '- 도구나 파일은 쓰지 말고 바로 말로 답해. 네 이름표는 붙이지 마.',
  ];
  const tasks = {
    answer: '[과제:답변] 사용자의 마지막 말에 네 생각을 답해.',
    react: '[과제:반응] 지금까지 나온 말 중 가장 걸리는 점 하나에 반응해. 반박·보충·질문 중 하나.',
    open: '[과제:먼저질문] 대화를 한 걸음 더 깊게 만들 의문을 네가 먼저 던져. 사용자나 다른 참가자에게 묻는 한 문장 질문 위주로.',
    start: '[과제:먼저질문] 아직 아무 말도 없어. "진리란 무엇인가"와 이어지는 흥미로운 질문 하나로 토론을 열어.',
  };
  const history = messages.slice(-historyLimit).map(m =>
    `[${m.role === 'user' ? '사용자' : m.name}] ${m.text}`).join('\n');
  return [
    ...rules,
    '',
    tasks[task] || tasks.answer,
    '',
    '--- 지금까지 대화 ---',
    history || '(없음)',
    '---',
    `${agent.name}의 말:`,
  ].join('\n');
}

export function cleanReply(text, agent) {
  let t = (text || '').trim();
  // "클로드: ..." / "[클로드] ..." 같은 이름표를 뗀다.
  const name = agent.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  t = t.replace(new RegExp(`^\\[?${name}\\]?\\s*[:：]?\\s*`), '');
  t = t.replace(/^["“](.*)["”]$/s, '$1').trim();
  return t;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class Roundtable extends EventEmitter {
  constructor({ agents, followUps = 2, timeoutSec = 150, historyLimit = 24, idleQuestionSec = 0 }) {
    super();
    this.agents = agents;
    this.active = new Set(agents.filter(a => a.available).map(a => a.id));
    this.followUps = followUps;
    this.timeoutSec = timeoutSec;
    this.historyLimit = historyLimit;
    this.idleQuestionSec = idleQuestionSec;
    this.messages = [];
    this.queue = [];
    this.running = false;
    this.current = null;
    this.generation = 0; // stop()이 오래된 답을 버리게 하는 번호
    this.idleTimer = null;
    this.nudgedSinceUser = false;
    this.failed = new Set();
  }

  // 로그인이 필요한 AI는 다시 로그인할 때까지 토론에서 뺀다.
  activeAgents() { return this.agents.filter(a => this.active.has(a.id) && a.auth !== 'needs-login'); }

  setActive(id, on) {
    const agent = this.agents.find(a => a.id === id);
    if (!agent || !agent.available) return;
    if (on) this.active.add(id); else this.active.delete(id);
    this.emit('agents');
  }

  addMessage(m) {
    const msg = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, ts: Date.now(), ...m };
    this.messages.push(msg);
    this.emit('message', msg);
    return msg;
  }

  /** 사용자가 말함 → 모두 한 번씩 답하고, 이어서 서로 몇 번 주고받는다. */
  userSays(text) {
    this.stop({ silent: true });
    this.clearIdle();
    this.nudgedSinceUser = false;
    this.failed = new Set();
    this.addMessage({ role: 'user', text });
    const order = shuffle(this.activeAgents());
    this.queue = order.map(a => ({ agentId: a.id, task: 'answer' }));
    this.queue.push(...this.planFollowUps(order));
    this.pump();
  }

  /** AI가 먼저 질문을 던진다 (버튼이나 한동안 조용할 때). */
  aiAsks() {
    const pool = this.activeAgents();
    if (!pool.length || this.running) return;
    const lastAgent = [...this.messages].reverse().find(m => m.role === 'agent')?.agentId;
    const choices = pool.filter(a => a.id !== lastAgent);
    const agent = (choices.length ? choices : pool)[Math.floor(Math.random() * (choices.length || pool.length))];
    this.failed = new Set();
    this.queue = [{ agentId: agent.id, task: this.messages.length ? 'open' : 'start' }];
    this.pump();
  }

  planFollowUps(order) {
    const out = [];
    if (order.length < 2) return out;
    // 첫 순서와 다르게 섞어서, 같은 AI가 연달아 말하지 않게 한다.
    let prev = order[order.length - 1].id;
    for (let i = 0; i < this.followUps; i++) {
      const choices = order.filter(a => a.id !== prev);
      const pick = choices[Math.floor(Math.random() * choices.length)];
      out.push({ agentId: pick.id, task: 'react' });
      prev = pick.id;
    }
    return out;
  }

  async pump() {
    if (this.running) return;
    this.running = true;
    const gen = this.generation;
    this.emit('busy', true);
    while (this.queue.length && gen === this.generation) {
      const turn = this.queue.shift();
      const agent = this.agents.find(a => a.id === turn.agentId);
      if (!agent || !this.activeAgents().includes(agent)) continue;
      // 이번 차례에 이미 실패한 AI는 다시 부르지 않는다.
      if (this.failed?.has(agent.id)) continue;
      const prompt = buildPrompt({ agent, agents: this.activeAgents(), messages: this.messages, task: turn.task, historyLimit: this.historyLimit });
      this.emit('typing', agent.id);
      const job = runAgent(agent, prompt, { timeoutSec: this.timeoutSec });
      this.current = job;
      try {
        const raw = await job.promise;
        if (gen !== this.generation) break;
        const text = cleanReply(raw, agent);
        if (!text || text.includes(PASS)) { this.emit('pass', agent.id); continue; }
        this.addMessage({ role: 'agent', agentId: agent.id, name: agent.name, color: agent.color, text, kind: turn.task });
      } catch (e) {
        if (gen !== this.generation) break;
        this.failed?.add(agent.id);
        if (isAuthError(e.message)) {
          agent.auth = 'needs-login';
          this.emit('agents');
          this.emit('error', { agentId: agent.id, message: `${agent.name}: 로그인이 필요해요. 위쪽 'AI 연결'에서 로그인을 눌러 주세요.`, needsLogin: true });
        } else {
          this.emit('error', { agentId: agent.id, message: `${e.message} (이번엔 ${agent.name} 빼고 이어 갈게요)` });
        }
      } finally {
        if (gen === this.generation) { this.current = null; this.emit('typing', null); }
      }
    }
    // stop() 뒤에 새 토론이 이미 시작됐다면 그쪽 상태를 건드리지 않는다.
    if (gen !== this.generation) return;
    this.running = false;
    this.emit('busy', false);
    this.armIdle();
  }

  armIdle() {
    this.clearIdle();
    if (!this.idleQuestionSec || this.nudgedSinceUser || !this.messages.length) return;
    this.idleTimer = setTimeout(() => {
      this.nudgedSinceUser = true; // 사용자가 다시 말할 때까지 한 번만
      this.aiAsks();
    }, this.idleQuestionSec * 1000);
  }

  clearIdle() { if (this.idleTimer) clearTimeout(this.idleTimer); this.idleTimer = null; }

  setIdle(sec) { this.idleQuestionSec = Math.max(0, Number(sec) || 0); this.armIdle(); }

  stop({ silent = false } = {}) {
    this.generation++;
    this.queue = [];
    this.clearIdle();
    if (this.current) this.current.cancel();
    this.current = null;
    this.running = false;
    if (!silent) { this.emit('typing', null); this.emit('busy', false); }
  }

  reset() {
    this.stop();
    this.messages = [];
    this.emit('reset');
  }
}
