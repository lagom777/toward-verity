// Finder·Dock에서 앱을 열면 PATH가 짧아서 claude·agy를 못 찾는다.
// 로그인 셸의 PATH를 한 번 읽어 와서 합친다 (터미널에서 쓰던 그대로).
import { spawnSync } from 'node:child_process';
import path from 'node:path';

export function fixPath() {
  if (process.platform === 'win32') return;
  const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
  try {
    const r = spawnSync(shell, ['-ilc', 'printf "__VERITY__%s__VERITY__" "$PATH"'], {
      encoding: 'utf8', timeout: 4000, env: { ...process.env, DISABLE_AUTO_UPDATE: 'true' },
    });
    const m = /__VERITY__(.*?)__VERITY__/s.exec(r.stdout || '');
    if (!m) return;
    const merged = [...m[1].split(path.delimiter), ...(process.env.PATH || '').split(path.delimiter)];
    process.env.PATH = [...new Set(merged.filter(Boolean))].join(path.delimiter);
  } catch { /* 그대로 둔다 */ }
}
