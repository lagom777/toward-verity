// 테스트용 가짜 CLI를 만든다 (source는 CommonJS). 맥·리눅스는 실행 파일 하나, 윈도우는 npm이 만드는 것과 같은 .cmd + 스크립트.
import { writeFileSync, chmodSync } from 'node:fs';
import path from 'node:path';

export function makeCli(file, source) {
  if (process.platform === 'win32') {
    writeFileSync(`${file}.cjs`, source);
    writeFileSync(`${file}.cmd`, `@ECHO off\r\n"%_prog%"  "%dp0%\\${path.basename(file)}.cjs" %*\r\n`);
  } else {
    writeFileSync(file, `#!${process.execPath}\n${source}`);
    chmodSync(file, 0o755);
  }
}
