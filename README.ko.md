# Toward Verity — 진리가 뭘까

[English](README.md)

질문 하나를 던지면, 내 컴퓨터에 로그인된 AI들이 한 방에 모여 **핵심만 답하고, 서로 반박하고, 가끔 먼저 질문을 던지는** 원탁 토론 앱.

<img src="docs/debate.ko.png" width="640" alt="시간은 정말 흐르는지를 두고 클로드, 코덱스, 안티그래비티가 서로 반박하는 토론">

- **API 키 필요 없음.** 이미 로그인해 둔 AI 프로그램(Claude Code, Antigravity CLI, Muse Code, Codex…)을 그대로 불러요. 요금은 각자 쓰는 구독에서 나가요.
- **맥·윈도우 앱.** 설치 파일을 받아서 열면 끝.
- **대화를 모으는 서버가 없어요.** 대화는 내 컴퓨터(`~/.toward-verity`)에만 저장돼요. 답을 받을 때는 평소 그 AI를 쓸 때처럼 대화 내용이 각 AI 회사로 보내져요. AI는 빈 임시 폴더에서 실행하고, 도구나 파일을 쓰지 말라고 지시해요.

## 알아 두세요

- Toward Verity는 개인이 만든 비공식 앱이에요. Anthropic·Google·Meta·OpenAI가 만들거나 보증한 앱이 아니에요.
- 이 앱은 각자 컴퓨터에 설치하고 로그인한 AI 프로그램을 부를 뿐이에요. 사용료와 이용 약관은 각자 계정의 요금제와 약관을 따라요. 예를 들어 Muse Code는 유료 구독이 필요해요.
- 회사·제품 이름은 어떤 프로그램을 부르는지 알려 주려고만 쓰고, 각 회사의 로고는 쓰지 않아요.

## 설치 (macOS)

1. [Releases](../../releases)에서 `TowardVerity-…-arm64.dmg`(애플 실리콘) 또는 `TowardVerity-…-x64.dmg`(인텔 맥)를 받아요.
2. dmg를 열고 **Toward Verity**를 응용 프로그램 폴더로 끌어 넣어요. (옮기지 않고 그 자리에서 열어도 돼요.)
3. 처음 열 때 "확인되지 않은 개발자" 경고가 나오면: **시스템 설정 → 개인정보 보호 및 보안** 맨 아래에서 **그래도 열기**를 눌러요. (애플 개발자 인증을 받기 전까지 한 번은 필요해요.) 그래도 "손상되어 열 수 없음"이 나오면 터미널에서 `xattr -dr com.apple.quarantine "/Applications/Toward Verity.app"`을 실행한 뒤 다시 열어요.
4. 앱 위쪽 **AI 연결**을 열어요. 위에는 **토론 참가자**, 아래에는 **AI 프로그램**과 상태(연결됨·로그인 필요·설치 필요)가 보여요.
   - **참가자 = 프로그램 + 모델**: '+ 참가자'에서 프로그램과 모델을 골라 넣어요. 같은 프로그램도 모델을 달리해 여러 명 넣을 수 있어요(예: 클로드(opus)와 클로드(haiku)). 같은 모델이 겹치면 알려 줘요.
   - 제미나이(Gemini CLI)는 기본으로 꺼져 있어요. 구글이 개인 계정의 Gemini CLI 로그인을 막고 안티그래비티로 옮기게 했기 때문이에요. API 키나 Google Cloud 계정으로 쓰는 경우에만 **켜기**를 누르세요.
   - **로그인** 버튼: 터미널 창이 열리고 그 AI의 로그인(브라우저 로그인)이 시작돼요. 마치고 앱으로 돌아오면 자동으로 다시 확인해요.
   - **설치** 버튼: 설치 명령이 정해진 AI는 터미널에서 바로 설치돼요.
   - 이미 맥에 로그인해 둔 AI는 그 로그인을 그대로 써요. API 키는 필요 없어요.
   - **모델**: '기본'이면 각 CLI에 설정된 모델을 써요. 목록은 이 창을 열 때마다 이 컴퓨터의 CLI에 물어본 것이고, 버전까지 붙은 정확한 이름(예: `claude-opus-5-6`)으로 나와요. CLI가 오래되면 최신 모델이 빠질 수 있으니 업데이트하세요. 목록에 없는 모델은 직접 입력하거나 `agents.config.json`의 `models`에 적어 두면 돼요. 쓸 수 있는 모델은 요금제마다 달라서, 참가자를 넣거나 모델을 바꾸면 한 번 짧게 불러 보고(사용량이 조금 들어요) 이 계정에서 되는지 알려 줘요.
   - **언어**: 오른쪽 위에서 한국어·English·日本語·中文을 고르면 화면과 AI 답이 그 언어로 바뀌어요. 다른 언어로 물으면 AI는 그 언어로 답해요.
   - 앱은 터미널과 같은 경로(nvm 등 포함)에서 AI를 찾아요. 깔려 있는데 '설치 필요'로 나오면 **위치 직접 지정**에 터미널의 `which 명령` 결과를 붙여 넣으세요.

| AI | 설치 | 로그인 |
|---|---|---|
| 클로드 | `curl -fsSL https://claude.ai/install.sh \| bash` | `claude auth login` |
| 안티그래비티 | Antigravity 설치 안내대로 `agy` 설치 | `agy login` |
| 뮤즈 (메타, Muse Code) | `curl -fsSL https://dev.meta.ai/install.sh \| bash` | `muse login` |
| 제미나이 (기본 꺼짐) | `npm install -g @google/gemini-cli` | 터미널에서 `gemini` |
| 코덱스 | `npm install -g @openai/codex` | `codex login` |

> 뮤즈는 메타의 Muse Code CLI(`muse exec`)로 불러요. 데스크톱 앱 창은 직접 부를 수 없어서예요. Muse Code는 메타 쪽 요금(사용량 또는 Muse Code 요금제)이 따로 들 수 있어요.

## 설치 (윈도우)

1. [Releases](../../releases)에서 `TowardVerity-…-x64.exe`를 받아 열어요. 관리자 권한 없이 내 계정에만 설치되고, 바탕 화면과 시작 메뉴에 아이콘이 생겨요.
2. "Windows의 PC 보호" 창이 나오면 **추가 정보 → 실행**을 눌러요. (코드 서명 인증서를 받기 전까지 나올 수 있어요.)
3. 그다음은 위의 맥 4번과 같아요. 다른 점은 아래 '윈도우에서 쓰기'에 있어요.

## 어떻게 굴러가나

1. 내가 질문 → 켜 둔 AI들이 동시에 각자 첫 답을 내요. 서로의 답은 보기 전이라 생각이 섞이지 않아요.
2. 이어서 서로 반응해요: 반박·보충·질문. 할 말 없으면 넘어가요. 같은 AI가 연달아 말하지는 않고, 이름을 불러 물으면 그 AI가 다음에 답해요. 오류가 난 AI는 그 차례 동안 다시 부르지 않고, 로그인 오류면 다시 로그인할 때까지 빠져요.
   - **주고받기**: 2·5·10번, 또는 **멈출 때까지** 고를 수 있어요. 토론 중에 바꿔도 바로 적용돼요. 멈출 때까지는 AI 사용량이 빨리 닳아서, 자리를 비워도 100번(`maxTurns`) 주고받으면 일단 멈춰요.
   - **알아서 끝내기**(기본 켬): 다들 더 할 말이 없다고 넘기거나, 모두 동의하면 토론을 마쳐요. 누가 새 주장을 하면 처음부터 다시 세요.
   - **■ 멈추기**(또는 Esc): 언제든 멈추고 내 말을 넣을 수 있어요.
3. **AI가 먼저 질문** 버튼, 또는 "조용하면 AI가 먼저 묻기"를 켜 두면 AI가 의문을 먼저 던져요.
4. 언제든 끼어들 수 있어요. 새로 말하면 진행 중이던 순서는 멈추고 내 말부터 다시 시작해요.
5. 저장은 두 가지예요. **요약 저장**은 켜 둔 AI 하나가 중요한 것만(주제·참가자별 핵심 주장·합의한 점·남은 쟁점·결론) 추려서 .md로 저장하고, 안 되면 다음 AI에게 넘겨요. **전체 저장**은 대화 전체를 그대로 .md로 저장해요.

## AI 추가·설정

**AI 연결 → 설정 파일 열기**를 누르면 `~/.toward-verity/agents.json`이 열려요. AI를 하나 더 붙이려면 이렇게 추가하고 **다시 찾기**:

```json
{
  "id": "my-ai",
  "name": "새 AI",
  "color": "#e0569b",
  "cmd": "my-ai",
  "args": ["-p", "{prompt}"],
  "promptVia": "arg",
  "output": "text"
}
```

| 키 | 뜻 |
|---|---|
| `cmd` | 실행할 명령 (PATH에 있거나 전체 경로) |
| `args` | 인자. `{prompt}` 자리에 프롬프트가 들어가요 |
| `promptVia` | `arg`(인자로) 또는 `stdin`(표준입력으로) |
| `output` | `text` 또는 `json` |
| `jsonField` | JSON일 때 답이 든 필드 (`result`, `response`, `a.b` 형식 가능) |
| `enabled` | `false`면 꺼 둠 |
| `names` | 언어별 이름 (`{ "ko": "클로드", "en": "Claude" }`) |
| `defaultFamily` | 기본 모델이 같은 회사 것인 프로그램끼리 같은 값 (겹침 알림용) |
| `install`, `login` | 설치·로그인 명령 (AI 연결 화면의 버튼이 터미널에서 실행) |
| `modelArgs`, `modelsCmd`, `modelsInput`, `models` | 모델 인자(`{model}` 자리에 이름), 목록을 물어볼 명령, 그 명령의 표준 입력으로 보낼 글, 목록 앞에 붙일 이름 |
| `model` | 고른 모델 (AI 연결 화면에서 바꾸면 여기에 저장) |
| `env` | 이 AI를 실행할 때 더할 환경 변수 |
| `status` | 로그인 상태 확인 명령. `{ "args": [...] }`면 종료 코드 0이 로그인, `jsonField`가 있으면 JSON의 그 값이 true여야 로그인 |

참가자 목록은 `participants`(예: `[{ "id": "claude", "program": "claude", "model": "opus" }]`), 언어는 `lang`(`ko`·`en`·`ja`·`zh`)에 저장돼요.

그 밖의 설정: `followUps`(답변 뒤 서로 주고받는 횟수, -1은 멈출 때까지), `autoEnd`(알아서 끝내기, 기본 true), `maxTurns`(멈출 때까지일 때 상한, 기본 100), `timeoutSec`(AI 한 명 대기 시간), `historyLimit`(프롬프트에 넣는 최근 대화 수. 처음 질문과 내 마지막 말은 늘 들어가요), `idleQuestionSec`(조용하면 먼저 묻기, 0이면 끔).

## 지원 환경

설치 파일은 macOS용(dmg)과 64비트 윈도우용(exe)을 버전마다 함께 만들어요. 어떤 AI가 그 컴퓨터에 없으면 '설치 필요'로만 보이고, 나머지 AI끼리 토론해요.

## 윈도우에서 쓰기

- `claude.exe`나 npm으로 깐 `gemini.cmd`처럼 확장자가 붙은 명령을 PATH와 흔한 설치 폴더에서 찾아요.
- **로그인**·**설치** 버튼은 새 명령 창(cmd)을 열어요.
- 못 찾으면 명령 창에서 `where claude`로 나온 위치를 **AI 연결**에 붙여 넣으세요.
- 소스에서 바로 켜려면 [Node.js](https://nodejs.org)(22 이상)와 [Git](https://git-scm.com)을 깔고 이렇게 해요:

  ```
  git clone https://github.com/lagom777/toward-verity
  cd toward-verity
  npx pnpm@10.28.0 install
  npx pnpm@10.28.0 app
  ```
- 뮤즈: Muse 데스크톱 앱은 맥 전용이지만, 토론에 쓰는 Muse Code CLI는 메타가 윈도우도 지원해요. 설치 명령(`irm https://dev.meta.ai/install.ps1 | iex`)은 PowerShell용이라, **설치** 버튼은 PowerShell 창을 열어요.

## 비슷한 오픈소스와 다른 점

- [AgentPipe](https://github.com/kevinelliott/agentpipe) (Go, MIT): 여러 CLI 에이전트를 한 방에서 대화시키는 터미널(TUI) 도구.
- GPT Engage (Rust, MIT): Claude·Codex·Gemini CLI끼리 토론시키는 터미널 도구.

Toward Verity는 **사람이 끼는 채팅형 원탁**에 집중해요: 설치형 앱, 짧은 답 규칙, 서로 반박, AI가 먼저 묻기.

## 개발

[pnpm](https://pnpm.io)을 써요.

```bash
pnpm install
pnpm app:mock     # 가짜 AI 셋으로 앱 화면 보기 (AI 설치 없이)
pnpm app          # 실제 AI로 앱 실행
pnpm test         # 진행 규칙·CLI 실행·멈추기 테스트 (실제 AI 호출 없음)
pnpm dist         # dist/에 설치 파일 만들기 (맥에서는 .dmg, 윈도우에서는 .exe)
pnpm start        # 앱 없이 브라우저로: http://localhost:4747
```

`v0.11.0` 같은 태그를 올리면 GitHub Actions가 맥용 dmg와 윈도우용 exe를 만들어, 둘 다 켜지는 걸 확인한 뒤 릴리스에 붙여요 (`.github/workflows/release.yml`). 태그 없이 손으로 돌리면 만들어서 켜 보기만 해요.

구조: `electron/main.mjs`(맥 앱 창) · `src/server.js`(로컬 서버·SSE) · `src/roundtable.js`(누가 언제 말할지, 프롬프트) · `src/agents.js`(CLI 어댑터, 가짜 AI) · `src/participants.js`(참가자 = 프로그램 + 모델) · `public/i18n.js`(언어별 문구) · `public/`(화면).

## 라이선스

MIT. Claude Code, Antigravity, Codex, Muse Code, Gemini CLI는 각 회사의 제품이고, 이 앱은 그 회사들이 만들거나 보증한 앱이 아니에요.
