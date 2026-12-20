// 로그인·설치 명령을 사용자의 터미널 창에서 실행한다 (브라우저 로그인이 거기서 열린다).
import { execFile, spawn } from 'node:child_process';

const appleScriptString = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

/** 반환: { ok: true } 또는 { ok: false, command } (직접 붙여 넣을 명령) */
export function runInTerminal(command) {
  return new Promise(resolve => {
    if (process.platform === 'darwin') {
      execFile('osascript', [
        '-e', `tell application "Terminal" to do script ${appleScriptString(command)}`,
        '-e', 'tell application "Terminal" to activate',
      ], err => resolve(err ? { ok: false, command } : { ok: true }));
      return;
    }
    if (process.platform === 'linux') {
      try {
        const child = spawn('x-terminal-emulator', ['-e', 'sh', '-c', `${command}; exec sh`], { detached: true, stdio: 'ignore' });
        child.on('error', () => resolve({ ok: false, command }));
        child.unref();
        setTimeout(() => resolve({ ok: true }), 300);
      } catch { resolve({ ok: false, command }); }
      return;
    }
    resolve({ ok: false, command });
  });
}
