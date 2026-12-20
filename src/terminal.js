// 로그인·설치 명령을 사용자의 터미널 창에서 실행한다 (브라우저 로그인이 거기서 열린다).
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const appleScriptString = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

/** PowerShell에서만 도는 명령인지 (예: 뮤즈의 윈도우 설치 `irm … | iex`) */
export const isPowerShell = command => /^(irm|iwr|Invoke-\w+)\s/i.test(String(command || ''));

/** 반환: { ok: true } 또는 { ok: false, command } (직접 붙여 넣을 명령) */
export function runInTerminal(command) {
  // 테스트에서는 창을 열지 않고 연 것처럼 한다.
  if (process.env.VERITY_FAKE_TERMINAL === '1') return Promise.resolve({ ok: true });
  return new Promise(resolve => {
    if (process.platform === 'darwin') {
      execFile('osascript', [
        '-e', `tell application "Terminal" to do script ${appleScriptString(command)}`,
        '-e', 'tell application "Terminal" to activate',
      ], err => resolve(err ? { ok: false, command } : { ok: true }));
      return;
    }
    if (process.platform === 'win32' && isPowerShell(command)) {
      // PowerShell 명령은 cmd에서 안 돌아서, 임시 .ps1 파일에 적어 새 PowerShell 창에서 실행한다.
      try {
        const file = path.join(mkdtempSync(path.join(tmpdir(), 'toward-verity-run-')), 'run.ps1');
        writeFileSync(file, `${command}\r\n`);
        const child = spawn('cmd.exe', ['/d', '/c', 'start', '', 'powershell.exe', '-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { detached: true, stdio: 'ignore' });
        child.on('error', () => resolve({ ok: false, command }));
        child.unref();
        setTimeout(() => resolve({ ok: true }), 300);
      } catch { resolve({ ok: false, command }); }
      return;
    }
    if (process.platform === 'win32') {
      // 따옴표·파이프가 든 명령도 그대로 돌도록 임시 .cmd 파일에 적어서 새 명령 창에서 실행한다.
      try {
        const file = path.join(mkdtempSync(path.join(tmpdir(), 'toward-verity-run-')), 'run.cmd');
        writeFileSync(file, `@echo off\r\n${command}\r\n`);
        const child = spawn('cmd.exe', ['/d', '/c', 'start', '', 'cmd.exe', '/k', file], { detached: true, stdio: 'ignore' });
        child.on('error', () => resolve({ ok: false, command }));
        child.unref();
        setTimeout(() => resolve({ ok: true }), 300);
      } catch { resolve({ ok: false, command }); }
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
