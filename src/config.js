// 설정 파일 찾기: ~/.toward-verity/agents.json (사용자) → 앱에 든 기본값
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_CONFIG = path.join(ROOT, 'agents.config.json');
export const USER_DIR = process.env.VERITY_HOME || path.join(homedir(), '.toward-verity');
export const USER_CONFIG = path.join(USER_DIR, 'agents.json');

export function configPath() {
  if (process.env.VERITY_CONFIG) return process.env.VERITY_CONFIG;
  if (existsSync(USER_CONFIG)) return USER_CONFIG;
  return DEFAULT_CONFIG;
}

export function loadConfig() {
  const file = configPath();
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  // 사용자 설정에 빠진 기본 AI의 안내 문구는 기본값에서 채운다.
  const defaults = JSON.parse(readFileSync(DEFAULT_CONFIG, 'utf8'));
  const byId = Object.fromEntries(defaults.agents.map(a => [a.id, a]));
  cfg.agents = (cfg.agents || []).map(a => ({ ...(byId[a.id] || {}), ...a }));
  // 새 버전에서 추가된 기본 AI는 사용자 설정에 없어도 보여 준다 (끄려면 enabled: false로 적기).
  const have = new Set(cfg.agents.map(a => a.id));
  for (const a of defaults.agents) if (!have.has(a.id)) cfg.agents.push(a);
  // 윈도우는 설치 명령이 다르다 (installWin이 있으면 그걸 쓴다).
  if (process.platform === 'win32') for (const a of cfg.agents) if (a.installWin !== undefined) { a.install = a.installWin; delete a.installText; }
  return { ...defaults, ...cfg, file };
}

const USER_TEMPLATE = {
  _설명: '여기 적은 값만 기본값 위에 덮어써요. AI 하나를 바꾸려면 agents에 { "id": "claude", "cmd": "/전체/경로/claude" }처럼 바꿀 것만 적으세요. 새 AI는 cmd·args까지 모두 적어요.',
  _note: 'Only what you write here overrides the defaults. To change one AI, add just the changed values to agents, like { "id": "claude", "cmd": "/full/path/to/claude" }. A new AI needs everything, including cmd and args.',
  agents: [],
};

/** 사용자 설정 파일이 없으면 빈 덮어쓰기 파일을 만든다. 경로를 돌려준다. */
export function ensureUserConfig() {
  if (!existsSync(USER_CONFIG)) {
    mkdirSync(USER_DIR, { recursive: true });
    writeFileSync(USER_CONFIG, JSON.stringify(USER_TEMPLATE, null, 2) + '\n');
  }
  return USER_CONFIG;
}

/** 사용자 설정에서 AI 하나의 값을 바꾼다 (예: 켜기, 직접 고른 경로). */
export function updateUserAgent(id, patch) {
  const file = ensureUserConfig();
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  cfg.agents = cfg.agents || [];
  let entry = cfg.agents.find(a => a.id === id);
  if (!entry) { entry = { id }; cfg.agents.push(entry); }
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete entry[k]; else entry[k] = v;
  }
  writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
}

/** 사용자 설정의 맨 위 값(예: 언어)을 바꾼다. */
export function updateUserSetting(key, value) {
  const file = ensureUserConfig();
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  if (value === undefined) delete cfg[key]; else cfg[key] = value;
  writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
}
