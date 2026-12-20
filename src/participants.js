// 토론 참가자 = 프로그램(클로드·안티그래비티·뮤즈·제미나이·코덱스) + 모델.
// 같은 프로그램도 모델을 달리해 여러 명 넣을 수 있다 (예: 클로드(opus), 클로드(haiku)).
// 로그인·설치·경로는 프로그램에 붙어 있고, 참가자는 그걸 물려받는다.

const EXTRA_COLORS = ['#e8a33d', '#2fa37a', '#c2549a', '#5f7bd8', '#a0703f', '#3aa6b9', '#8a8f2e', '#d0585d'];

/** 설정에 참가자 목록이 없을 때: 쓸 수 있는 프로그램마다 한 명 (기본 모델이 겹치는 둘은 하나만). */
export function defaultParticipants(programs) {
  const out = [];
  const usedFamilies = new Set();
  for (const p of programs) {
    if (!p.available || p.enabled === false || p.defaultOff) continue;
    const fam = p.defaultFamily; // 안티그래비티·제미나이는 기본 모델이 둘 다 제미나이
    if (fam && usedFamilies.has(fam)) continue;
    if (fam) usedFamilies.add(fam);
    out.push({ id: p.id, program: p.id, ...(p.model ? { model: p.model } : {}) });
  }
  return out;
}

/** 이름: 모델을 골랐으면 "클로드(opus)", 아니면 "클로드" */
export function displayName(program, model) {
  return model ? `${program.name}(${model})` : program.name;
}

/**
 * 참가자 객체를 만든다. 프로그램을 프로토타입으로 물려받아서
 * 로그인 상태(auth)·경로(resolved)·실행 인자 등은 프로그램 것을 그대로 본다.
 */
export function buildParticipants(programs, specs) {
  const byId = Object.fromEntries(programs.map(p => [p.id, p]));
  const usedColors = new Map();
  const out = [];
  for (const spec of specs || []) {
    const program = byId[spec.program];
    if (!program) continue;
    const n = usedColors.get(program.id) || 0;
    usedColors.set(program.id, n + 1);
    const part = Object.create(program);
    Object.assign(part, {
      id: spec.id,
      programId: program.id,
      model: spec.model || undefined,
      name: displayName(program, spec.model),
      // 같은 프로그램 두 번째부터는 다른 색
      color: spec.color || (n === 0 ? program.color : EXTRA_COLORS[(n - 1 + out.length) % EXTRA_COLORS.length]),
    });
    out.push(part);
  }
  return out;
}

/** 겹치는 참가자가 있으면 그 이름, 없으면 null. 같은 프로그램+모델, 또는 기본 모델이 같은 회사 모델인 둘. */
export function findDuplicate(programs, specs, spec) {
  const byId = Object.fromEntries(programs.map(p => [p.id, p]));
  const fam = s => (s.model ? null : byId[s.program]?.defaultFamily || null);
  for (const s of specs) {
    if (s.id === spec.id) continue;
    const same = s.program === spec.program && (s.model || '') === (spec.model || '');
    const sameFamily = fam(s) && fam(s) === fam(spec);
    if (same || sameFamily) return displayName(byId[s.program], s.model);
  }
  return null;
}

export function newParticipantId(program, specs) {
  const taken = new Set(specs.map(s => s.id));
  if (!taken.has(program)) return program;
  for (let i = 2; ; i++) if (!taken.has(`${program}-${i}`)) return `${program}-${i}`;
}
