#!/usr/bin/env node
// 테스트용 가짜 CLI: claude -p --output-format json 흉내
let input = '';
const arg = process.argv.at(-1) || '';
process.stdin.on('data', d => { input += d; });
process.stdin.on('end', () => {
  const prompt = input || arg;
  const mode = process.env.FAKE_MODE || 'json';
  if (mode === 'fail') { console.error('authentication required'); process.exit(1); }
  const said = prompt.includes('[과제:반응]') ? '[PASS]' : `가짜: 프롬프트 ${prompt.length}자 받음`;
  if (mode === 'json') console.log('log line\n' + JSON.stringify({ result: '클로드: ' + said }));
  else console.log(said);
});
