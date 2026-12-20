// Finder·Dock에서 앱을 열면 PATH가 짧아서 claude·agy·muse·gemini를 못 찾는다.
// 터미널(로그인 셸)이 보는 PATH와 명령 위치를 그대로 읽어 와서 쓴다.
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const MARK = '__VERITY__';

function loginShell() {
  if (process.env.VERITY_SHELL) return process.env.VERITY_SHELL;
  return process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
}

/** 로그인 셸에서 스크립트를 돌려 MARK 사이의 출력을 돌려준다. 실패하면 null. */
function runInLoginShell(script, timeoutMs = 12000) {
  const shell = loginShell();
  // 대화형(-i)로 먼저: nvm 같은 설정이 .zshrc에 있는 경우가 많다. 안 되면 로그인(-l)만.
  for (const flags of [['-ilc'], ['-lc']]) {
    try {
      const r = spawnSync(shell, [...flags, script], {
        encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, DISABLE_AUTO_UPDATE: 'true', ZSH_DISABLE_COMPFIX: 'true' },
      });
      const m = new RegExp(`${MARK}([\\s\\S]*?)${MARK}`).exec(r.stdout || '');
      if (m) return m[1];
    } catch { /* 다음 방법 */ }
  }
  return null;
}

/** 윈도우: 앱을 켠 뒤에 설치한 CLI도 "다시 찾기"로 보이게, 저장된 PATH(시스템+사용자)를 새로 읽는다. */
function windowsPath() {
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"],
    { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    return (r.stdout || '').trim() || null;
  } catch { return null; }
}

export function fixPath() {
  const shellPath = process.platform === 'win32' ? windowsPath() : runInLoginShell(`printf "${MARK}%s${MARK}" "$PATH"`);
  if (!shellPath) return;
  const merged = [...shellPath.split(path.delimiter), ...(process.env.PATH || '').split(path.delimiter)];
  process.env.PATH = [...new Set(merged.filter(Boolean))].join(path.delimiter);
}

/**
 * 터미널에서 `command -v`로 각 명령의 실제 위치를 찾는다.
 * 반환: { cmd: '/abs/path' } (찾은 것만, 별칭·함수는 제외)
 */
export function shellWhich(cmds) {
  const names = [...new Set(cmds)].filter(c => /^[A-Za-z0-9._-]+$/.test(c));
  if (!names.length || process.platform === 'win32') return {};
  const script = `printf "${MARK}"; for c in ${names.join(' ')}; do p=$(command -v "$c" 2>/dev/null); printf "%s=%s\\n" "$c" "$p"; done; printf "${MARK}"`;
  const out = runInLoginShell(script);
  const found = {};
  for (const line of (out || '').split('\n')) {
    const i = line.indexOf('=');
    if (i < 1) continue;
    const name = line.slice(0, i);
    const p = line.slice(i + 1).trim();
    if (p.startsWith('/')) found[name] = p;
  }
  return found;
}
