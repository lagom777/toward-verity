#!/usr/bin/env node
// 테스트용 가짜 CLI: claude -p --output-format json 흉내
let input = '';
const arg = process.argv.at(-1) || '';
process.stdin.on('data', d => { input += d; });
process.stdin.on('end', () => {
  if (process.argv.includes('status')) {
    const st = process.env.FAKE_STATUS || 'in';
    if (st === 'code-out') process.exit(1);
    const exp = st === 'expired' ? '2020-01-01T00:00:00Z' : null;
    console.log(JSON.stringify({ loggedIn: st !== 'out', loginExpiresAt: exp }));
    return;
  }
  const prompt = input || arg;
  const mode = process.env.FAKE_MODE || 'json';
  if (mode === 'echo') { console.log(JSON.stringify({ result: prompt })); return; }
  if (mode === 'fail') { console.error('authentication required'); process.exit(1); }
  const said = prompt.includes('[과제:반응]') ? '[PASS]' : `가짜: 프롬프트 ${prompt.length}자 받음`;
  if (mode === 'json') console.log('log line\n' + JSON.stringify({ result: '클로드: ' + said }));
  else console.log(said);
});
