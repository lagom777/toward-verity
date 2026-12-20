// 원탁 토론 진행자: 누가 언제 말할지 정하고, 대화를 프롬프트로 만든다.
import { EventEmitter } from 'node:events';
import { runAgent, isAuthError } from './agents.js';
import { STRINGS, normLang, t } from '../public/i18n.js';

const PASS = '[PASS]';

/** AI에게 보내는 지시문. 규칙은 영어로 쓰고, 답은 고른 언어로 하게 한다. */
export function buildPrompt({ agent, agents, messages, task, historyLimit = 24, lang = 'ko' }) {
  const L = STRINGS[normLang(lang)];
  const others = agents.filter(a => a.id !== agent.id).map(a => a.name).join(', ');
  const rules = [
    `You are ${agent.name}, one participant in a roundtable discussion called "${L.title}". Participants: the user (a human)${others ? ', ' + others : ''}.`,
    'Rules:',
    `- Reply in ${L.langPrompt}. If the user writes in a different language, reply in the user's language instead. ${L.style}`,
    '- Only the core point: 1-3 sentences. No greetings, preamble, summaries or lists.',
    '- Put **double asterisks** around the one phrase that carries your point (one, at most two, per reply; a few words, not a whole sentence). No other markdown.',
    "- Don't repeat what others said. If you agree, add a new reason briefly; if you disagree, push back clearly.",
    '- Sometimes (not every time) ask one sharp question to another participant or to the user.',
    `- If you have nothing to add, write exactly ${PASS} and nothing else.`,
    "- Don't use tools or files; answer directly in words. Don't put your own name in front.",
  ];
  const tasks = {
    answer: "[TASK:answer] Give your view on the user's last message.",
    react: '[TASK:react] React to the one point in the conversation that bothers you most: rebut, add to it, or ask about it.',
    oppose: "[TASK:oppose] Take the opposing side on purpose. Give the strongest counter-argument to the view most participants share so far, even if you partly agree with it. Do not pass.",
    open: '[TASK:open] Raise a question of your own that takes the discussion one step deeper, mainly as a one-sentence question to the user or another participant.',
    start: '[TASK:start] Nothing has been said yet. Open the discussion with one interesting question connected to "what is truth?".',
  };
  const history = messages.slice(-historyLimit).map(m =>
    `[${m.role === 'user' ? 'User' : m.name}] ${m.text}`).join('\n');
  return [
    ...rules,
    '',
    tasks[task] || tasks.answer,
    '',
    '--- Conversation so far ---',
    history || '(nothing yet)',
    '---',
    `${agent.name}:`,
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
  constructor({ agents, followUps = 2, timeoutSec = 150, historyLimit = 24, idleQuestionSec = 0, oppose = false, lang = 'ko' }) {
    super();
    this.lang = normLang(lang);
    this.agents = agents;
    this.active = new Set(agents.filter(a => a.available).map(a => a.id));
    this.followUps = followUps;
    this.oppose = Boolean(oppose); // 켜면 반응 차례 중 첫 번째가 일부러 반대편에 선다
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

  /** 사용자가 말함 → 모두 동시에 한 번씩 답하고, 이어서 서로 몇 번 주고받는다. */
  userSays(text) {
    this.stop({ silent: true });
    this.clearIdle();
    this.nudgedSinceUser = false;
    this.failed = new Set();
    this.addMessage({ role: 'user', text });
    const order = shuffle(this.activeAgents());
    // 첫 답은 모두 동시에 생각한다. 서로의 답을 보기 전에 각자 생각을 내고, 그다음에 차례로 토의한다.
    this.queue = [{ parallel: order.map(a => ({ agentId: a.id, task: 'answer' })) }];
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
    const turns = Math.max(this.followUps, this.oppose ? 1 : 0);
    for (let i = 0; i < turns; i++) {
      const choices = order.filter(a => a.id !== prev);
      const pick = choices[Math.floor(Math.random() * choices.length)];
      out.push({ agentId: pick.id, task: this.oppose && i === 0 ? 'oppose' : 'react' });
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
      // 차례 하나는 한 명이거나, 동시에 말하는 여러 명(parallel)이다.
      const item = this.queue.shift();
      const turns = (item.parallel || [item])
        .map(turn => ({ turn, agent: this.agents.find(a => a.id === turn.agentId) }))
        // 꺼졌거나, 이번 차례에 이미 실패한 AI는 부르지 않는다.
        .filter(({ agent }) => agent && this.activeAgents().includes(agent) && !this.failed?.has(agent.id));
      if (!turns.length) continue;
      // 동시에 말하는 AI는 모두 같은 대화를 보고 답한다 (서로의 답은 못 본다).
      const seen = [...this.messages];
      const thinking = new Set(turns.map(x => x.agent.id));
      const jobs = turns.map(({ turn, agent }) => {
        const prompt = buildPrompt({ agent, agents: this.activeAgents(), messages: seen, task: turn.task, historyLimit: this.historyLimit, lang: this.lang });
        return { turn, agent, job: runAgent(agent, prompt, { timeoutSec: this.timeoutSec, lang: this.lang }) };
      });
      this.current = { cancel() { for (const j of jobs) j.job.cancel(); } };
      this.emit('typing', [...thinking]);
      await Promise.all(jobs.map(async ({ turn, agent, job }) => {
        try {
          const raw = await job.promise;
          if (gen !== this.generation) return;
          const text = cleanReply(raw, agent);
          if (!text || text.includes(PASS)) { this.emit('pass', agent.id); return; }
          this.addMessage({ role: 'agent', agentId: agent.id, name: agent.name, color: agent.color, text, kind: turn.task });
        } catch (e) {
          if (gen !== this.generation) return;
          this.failed?.add(agent.id);
          if (isAuthError(e.message)) {
            // 참가자는 프로그램을 물려받으므로, 로그인 표시는 프로그램에 단다 (같은 프로그램 참가자 모두 빠짐).
            const target = agent.programId ? Object.getPrototypeOf(agent) : agent;
            target.auth = 'needs-login';
            this.emit('agents');
            this.emit('agentError', { agentId: agent.id, message: t(this.lang, 'needLogin', { name: agent.name }), needsLogin: true });
          } else {
            this.emit('agentError', { agentId: agent.id, message: t(this.lang, 'skipAgent', { msg: e.message, name: agent.name }) });
          }
        } finally {
          if (gen === this.generation) { thinking.delete(agent.id); this.emit('typing', [...thinking]); }
        }
      }));
      if (gen !== this.generation) break;
      this.current = null;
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

  setOppose(on) { this.oppose = Boolean(on); }

  setIdle(sec) { this.idleQuestionSec = Math.max(0, Number(sec) || 0); this.armIdle(); }

  stop({ silent = false } = {}) {
    this.generation++;
    this.queue = [];
    this.clearIdle();
    if (this.current) this.current.cancel();
    this.current = null;
    this.running = false;
    if (!silent) { this.emit('typing', []); this.emit('busy', false); }
  }

  reset() {
    this.stop();
    this.messages = [];
    this.emit('reset');
  }
}
