// 원탁 토론 진행자: 누가 언제 말할지 정하고, 대화를 프롬프트로 만든다.
import { EventEmitter } from 'node:events';
import { runAgent, isAuthError, explainError } from './agents.js';
import { STRINGS, normLang, t } from '../public/i18n.js';

const PASS = '[PASS]';
const AGREE = '[AGREE]';
/** 끝없이 주고받기('멈출 때까지')를 고르면 쓰는 값. 화면·설정에는 -1로 적는다. */
export const UNTIL_STOP = -1;
const MAX_TURNS = 100; // '멈출 때까지'여도 이만큼 주고받으면 일단 쉰다 (자리를 비웠을 때 사용량 보호)

/** 주고받기 횟수: -1(또는 'until')은 멈출 때까지, 나머지는 0~50. */
export function normFollowUps(v) {
  if (v === UNTIL_STOP || v === 'until' || v === Infinity) return Infinity;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(50, Math.max(0, n)) : 2;
}

// 지시문에 넣는 대화의 글자 수. 윈도우는 명령 한 줄이 32,767자까지라, 규칙과 따옴표 처리 몫을 빼고 잡았다.
const MAX_CHARS = 28000;

/** 지시문에 넣을 대화. 길면 오래된 것부터 빼되, 주제인 첫 말과 사용자의 마지막 말은 늘 남긴다. */
function historyText(messages, { limit = Infinity, maxChars = MAX_CHARS } = {}) {
  const line = m => `[${m.role === 'user' ? 'User' : m.name}] ${m.text}`;
  const keep = new Set([messages[0], messages.findLast(m => m.role === 'user')].filter(Boolean));
  let left = maxChars;
  for (const m of keep) left -= line(m).length + 1;
  let start = messages.length;
  while (start > 0 && messages.length - start < limit) {
    const m = messages[start - 1];
    if (!keep.has(m)) left -= line(m).length + 1;
    if (left < 0) break;
    start--;
  }
  const old = messages.slice(0, start);
  const kept = old.filter(m => keep.has(m));
  return [...kept.map(line), ...(kept.length < old.length ? ['(earlier part omitted)'] : []), ...messages.slice(start).map(line)].join('\n');
}

/** AI에게 보내는 지시문. 규칙은 영어로 쓰고, 답은 고른 언어로 하게 한다. */
export function buildPrompt({ agent, agents, messages, task, historyLimit = 24, lang = 'ko', autoEnd = false }) {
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
  // 알아서 끝내기: 반응 차례에서 다들 동의하면 토론을 마친다.
  if (autoEnd && task === 'react') rules.push(`- If the discussion has settled and you now agree with where it ended up, start your reply with ${AGREE} and add at most one short sentence. Only do this if you truly have no objection left.`);
  const tasks = {
    answer: "[TASK:answer] Give your view on the user's last message.",
    react: '[TASK:react] React to the one point in the conversation that bothers you most: rebut, add to it, or ask about it.',
    oppose: "[TASK:oppose] Take the opposing side on purpose. Give the strongest counter-argument to the view most participants share so far, even if you partly agree with it. Do not pass.",
    open: '[TASK:open] Raise a question of your own that takes the discussion one step deeper, mainly as a one-sentence question to the user or another participant.',
    start: '[TASK:start] Nothing has been said yet. Open the discussion with one interesting question connected to "what is truth?".',
  };
  return [
    ...rules,
    '',
    tasks[task] || tasks.answer,
    '',
    '--- Conversation so far ---',
    historyText(messages, { limit: historyLimit }) || '(nothing yet)',
    '---',
    `${agent.name}:`,
  ].join('\n');
}

/** 답에서 [AGREE] 표시를 떼어 낸다. */
export function splitAgree(text) {
  if (!text.includes(AGREE)) return { agree: false, text };
  return { agree: true, text: text.replace(AGREE, '').replace(/^[\s:：,.-]+/, '').trim() };
}

/**
 * 토론 요약 지시문: 중요한 것만 마크다운으로. 제목은 고른 언어로 정해 준다.
 * 긴 토론은 주제인 첫 말과 최근 것만 넣는다 (historyText).
 */
export function buildSummaryPrompt({ messages, lang = 'ko', maxChars }) {
  const L = STRINGS[normLang(lang)];
  return [
    `You are writing a short summary of a roundtable discussion called "${L.title}" so the user can keep it as notes.`,
    'Rules:',
    `- Write in ${L.langPrompt}. ${L.style}`,
    '- Keep only what matters. Be brief: the whole summary should fit on one screen.',
    '- Output Markdown only, with exactly these sections in this order, as level-2 headings:',
    `  ## ${L.sumTopic} (one line: what was discussed)`,
    `  ## ${L.sumClaims} (one bullet per participant: **name**: their main claim in one sentence)`,
    `  ## ${L.sumAgreed} (bullets; write "${L.sumNone}" if none)`,
    `  ## ${L.sumOpen} (bullets; write "${L.sumNone}" if none)`,
    `  ## ${L.sumConclusion} (one or two sentences)`,
    "- No preamble, no closing remarks, no code fences. Don't use tools or files.",
    '',
    '[TASK:summary]',
    '',
    '--- Discussion ---',
    historyText(messages, { maxChars }),
    '---',
  ].filter(l => l !== '').join('\n');
}

/** 요약 답에서 앞뒤 군더더기(코드 울타리 등)를 걷어 낸다. */
export function cleanSummary(text) {
  let t = (text || '').trim();
  t = t.replace(/^```(?:markdown|md)?\s*\n/i, '').replace(/\n```\s*$/, '').trim();
  return t;
}

export function cleanReply(text, agent) {
  let t = (text || '').trim();
  // "클로드: ..." / "[클로드] ..." 같은 이름표를 뗀다.
  const name = agent.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  t = t.replace(new RegExp(`^\\[?${name}\\]?\\s*[:：]?\\s*`), '');
  t = t.replace(/^["“](.*)["”]$/s, '$1').trim();
  return t;
}

/** 방금 한 말이 이름을 불러 물은 상대들. 예: "클로드, 왜 그렇게 봐요?" (묻는 문장에 나온 이름만 본다) */
function askedIn(msg, others) {
  if (msg?.role !== 'agent') return [];
  const asks = msg.text.split(/(?<=[.!?])\s+|(?<=[。！？])|\n/).filter(s => /[?？]/.test(s)).join('\n');
  const full = others.filter(a => asks.includes(a.name));
  // "클로드(opus)"를 "클로드"라고만 부를 때도 있다.
  return full.length ? full : others.filter(a => asks.includes(a.name.replace(/\(.*\)$/, '')));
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
  constructor({ agents, followUps = 2, autoEnd = true, maxTurns = MAX_TURNS, timeoutSec = 150, historyLimit = 24, idleQuestionSec = 0, oppose = false, lang = 'ko' }) {
    super();
    this.lang = normLang(lang);
    this.agents = agents;
    this.active = new Set(agents.filter(a => a.available).map(a => a.id));
    this.followUps = normFollowUps(followUps); // 첫 답 뒤 주고받는 횟수 (Infinity = 멈출 때까지)
    this.autoEnd = Boolean(autoEnd);           // 다들 넘기거나 동의하면 알아서 끝내기
    this.maxTurns = maxTurns;
    this.follow = null;                        // 지금 진행 중인 주고받기 상태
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
    // 반응 차례는 미리 다 정하지 않고 하나씩 정한다 (중간에 횟수를 바꾸거나, 알아서 끝낼 수 있게).
    this.follow = order.length >= 2 ? { prev: null, i: 0, quiet: new Map() } : null;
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
    this.follow = null; // AI가 먼저 물으면 그 질문 하나로 끝내고 사용자 답을 기다린다
    this.queue = [{ agentId: agent.id, task: this.messages.length ? 'open' : 'start' }];
    this.pump();
  }

  /** 반응 차례 수: 고른 횟수 (반대 의견을 켜면 최소 1번, 멈출 때까지는 maxTurns까지). */
  turnBudget() {
    const n = Math.max(this.followUps, this.oppose ? 1 : 0);
    return n === Infinity ? this.maxTurns : n;
  }

  /** 다음 반응 차례 하나. 같은 AI가 연달아 말하지 않게 직전 발언자는 빼고, 이름을 불러 물은 상대가 있으면 그 AI로 고른다. */
  pickNext(pool, prev, i) {
    const others = pool.filter(a => a.id !== prev);
    if (!others.length) return null;
    const asked = askedIn(this.messages.at(-1), others);
    const choices = asked.length ? asked : others;
    const pick = choices[Math.floor(Math.random() * choices.length)];
    return { agentId: pick.id, task: this.oppose && i === 0 ? 'oppose' : 'react', follow: true };
  }

  /** (테스트용) 지금 설정으로 반응 차례를 한꺼번에 정해 본다. */
  planFollowUps(order) {
    const out = [];
    if (order.length < 2) return out;
    let prev = order[order.length - 1].id;
    const turns = Math.min(this.turnBudget(), 1000);
    for (let i = 0; i < turns; i++) {
      const next = this.pickNext(order, prev, i);
      out.push(next);
      prev = next.agentId;
    }
    return out;
  }

  /** 지금 반응할 수 있는 AI들 (켜져 있고, 이번 차례에 실패하지 않은). */
  followPool() { return this.activeAgents().filter(a => !this.failed?.has(a.id)); }

  /** 큐가 비면 다음 반응 차례를 하나 만든다. 끝낼 때면 null. */
  nextFollowUp() {
    const f = this.follow;
    if (!f) return null;
    const pool = this.followPool();
    if (pool.length < 2) { this.follow = null; return null; } // 혼자서는 토론이 안 된다
    if (f.i >= this.turnBudget()) {
      // '멈출 때까지'인데 상한에 닿았으면 알려 준다.
      if (this.followUps === Infinity) this.emit('ended', { reason: 'limit', turns: f.i });
      this.follow = null;
      return null;
    }
    // 첫 답은 먼저 끝난 AI부터 뜨므로, 방금 누가 말했는지는 대화에서 본다.
    const next = this.pickNext(pool, f.prev ?? this.messages.at(-1)?.agentId, f.i);
    if (!next) { this.follow = null; return null; }
    f.prev = next.agentId;
    f.i++;
    return next;
  }

  /** 반응 차례 하나가 끝난 뒤: 다들 넘기거나 동의했으면 알아서 끝낸다. */
  noteFollowResult(agentId, kind) {
    const f = this.follow;
    if (!f) return;
    // kind: 'pass' | 'agree' | 'talk'. 새 주장이 나오면 처음부터 다시 센다.
    if (kind === 'talk') f.quiet.clear(); else f.quiet.set(agentId, kind);
    if (!this.autoEnd) return;
    const pool = this.followPool();
    if (pool.length < 2 || !pool.every(a => f.quiet.has(a.id))) return;
    const reason = pool.every(a => f.quiet.get(a.id) === 'pass') ? 'pass' : 'agree';
    this.follow = null;
    this.emit('ended', { reason, turns: f.i });
  }

  async pump() {
    if (this.running) return;
    this.running = true;
    const gen = this.generation;
    this.emit('busy', true);
    while (gen === this.generation) {
      // 차례 하나는 한 명이거나, 동시에 말하는 여러 명(parallel)이다. 큐가 비면 다음 반응 차례를 정한다.
      const item = this.queue.shift() || this.nextFollowUp();
      if (!item) break;
      const turns = (item.parallel || [item])
        .map(turn => ({ turn, agent: this.agents.find(a => a.id === turn.agentId) }))
        // 꺼졌거나, 이번 차례에 이미 실패한 AI는 부르지 않는다.
        .filter(({ agent }) => agent && this.activeAgents().includes(agent) && !this.failed?.has(agent.id));
      if (!turns.length) continue;
      // 동시에 말하는 AI는 모두 같은 대화를 보고 답한다 (서로의 답은 못 본다).
      const seen = [...this.messages];
      const thinking = new Set(turns.map(x => x.agent.id));
      const jobs = turns.map(({ turn, agent }) => {
        const prompt = buildPrompt({ agent, agents: this.activeAgents(), messages: seen, task: turn.task, historyLimit: this.historyLimit, lang: this.lang, autoEnd: this.autoEnd });
        return { turn, agent, job: runAgent(agent, prompt, { timeoutSec: this.timeoutSec, lang: this.lang }) };
      });
      this.current = { cancel() { for (const j of jobs) j.job.cancel(); } };
      this.emit('typing', [...thinking]);
      await Promise.all(jobs.map(async ({ turn, agent, job }) => {
        try {
          const raw = await job.promise;
          if (gen !== this.generation) return;
          const { agree, text } = splitAgree(cleanReply(raw, agent));
          if (!text || text.includes(PASS)) {
            if (agree) this.emit('agree', agent.id); else this.emit('pass', agent.id);
            if (turn.follow) this.noteFollowResult(agent.id, agree ? 'agree' : 'pass');
            return;
          }
          this.addMessage({ role: 'agent', agentId: agent.id, name: agent.name, color: agent.color, text, kind: agree ? 'agree' : turn.task });
          if (turn.follow) this.noteFollowResult(agent.id, agree ? 'agree' : 'talk');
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
            this.emit('agentError', { agentId: agent.id, message: t(this.lang, 'skipAgent', { msg: explainError(e.message, agent.name, this.lang), name: agent.name }) });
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

  /** 주고받기 횟수를 바꾼다. 진행 중이면 그 토론에도 바로 적용된다. */
  setFollowUps(v) { this.followUps = normFollowUps(v); }

  setAutoEnd(on) { this.autoEnd = Boolean(on); }

  /** 화면·설정에 쓰는 값 (멈출 때까지 = -1). */
  get followUpsValue() { return this.followUps === Infinity ? UNTIL_STOP : this.followUps; }

  setIdle(sec) { this.idleQuestionSec = Math.max(0, Number(sec) || 0); this.armIdle(); }

  stop({ silent = false } = {}) {
    this.generation++;
    this.queue = [];
    this.follow = null;
    this.clearIdle();
    if (this.current) this.current.cancel();
    this.current = null;
    this.running = false;
    if (!silent) { this.emit('typing', []); this.emit('busy', false); }
  }

  /**
   * 지금까지의 토론을 요약한다. 켜 둔 AI에게 차례로 맡겨 보고, 먼저 성공한 답을 돌려준다.
   * 토론 순서와는 따로 돈다 (진행 중이어도 됨). 반환: { markdown, by }.
   */
  async summarize() {
    if (!this.messages.length) throw new Error(t(this.lang, 'nothingYet'));
    const pool = this.activeAgents();
    if (!pool.length) throw new Error(t(this.lang, 'errNoAgents'));
    const prompt = buildSummaryPrompt({ messages: this.messages, lang: this.lang });
    let lastError = null;
    for (const agent of pool) {
      try {
        const raw = await runAgent(agent, prompt, { timeoutSec: Math.max(this.timeoutSec, 180), lang: this.lang }).promise;
        const markdown = cleanSummary(raw);
        if (markdown && !markdown.includes(PASS)) return { markdown, by: agent.name };
      } catch (e) { lastError = e; }
    }
    throw new Error(t(this.lang, 'sumFail', { msg: lastError?.message || '' }));
  }

  reset() {
    this.stop();
    this.messages = [];
    this.emit('reset');
  }
}
