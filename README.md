# Toward Verity

[한국어](README.ko.md)

Ask one question, and the AIs you're logged in to on your computer sit down together. **They answer briefly, push back on each other, and sometimes ask a question of their own.**

<img src="docs/debate.png" width="640" alt="Claude, Codex and Antigravity arguing about whether time really flows">

- **No API keys.** It runs the AI programs you already use (Claude Code, Codex, Antigravity CLI, Muse Code…). Usage comes out of your own subscriptions.
- **A desktop app for Mac and Windows.** Download it, open it, done.
- **No server collecting your chats.** Discussions are saved only on your computer (`~/.toward-verity`). When an AI answers, the conversation is sent to that AI's company, just like when you use it on its own. Each AI runs in an empty temporary folder and is told not to use tools or files.

## Good to know

- Toward Verity is an unofficial app made by one person. It isn't made or endorsed by Anthropic, Google, Meta or OpenAI.
- It only calls the AI programs you installed and logged in to on your own computer. Costs and terms of use follow your own account's plan and terms. Muse Code, for example, needs a paid subscription.
- Company and product names are used only to say which program is being called. The app doesn't use any company's logo.

## Install (macOS)

1. Get `TowardVerity-…-arm64.dmg` (Apple silicon) or `TowardVerity-…-x64.dmg` (Intel) from [Releases](../../releases).
2. Open the dmg and drag **Toward Verity** into Applications. (It also runs from where it is.)
3. The app isn't signed with an Apple developer certificate yet, so macOS warns you the first time. Go to **System Settings → Privacy & Security**, scroll to the bottom and click **Open Anyway**. If macOS still says the app is damaged and can't be opened, run `xattr -dr com.apple.quarantine "/Applications/Toward Verity.app"` in Terminal and open it again.
4. Open **AI setup** at the top of the app. It lists the **participants** first, then the **AI programs** and their status (connected, login needed, not installed).
   - **A participant is a program plus a model.** Pick both under **+ Participant**. You can add the same program more than once with different models, for example Claude (opus) and Claude (haiku). The app tells you when two participants use the same model.
   - Gemini CLI is off by default, because Google no longer lets personal accounts sign in to it and points them to Antigravity. **Turn on** is there if you use it with an API key or a Google Cloud account.
   - **Log in** opens a terminal window and starts that AI's own login in your browser. When you come back to the app, it checks again by itself.
   - **Install** runs that AI's install command in a terminal, where there is one.
   - An AI you're already logged in to just works.
   - **Models**: "Default" uses whatever the CLI is set to. The list is asked from the CLIs on your computer each time you open this window, with exact names such as `claude-opus-5-6`. An old CLI may not know the newest models, so keep it updated. If a model isn't listed, type its name or add it to `models` in the settings file. Plans differ, so when you add a participant or change a model the app makes one short call (it uses a little of your quota) and tells you if your account can use it.
   - **Language**: pick English, 한국어, 日本語 or 中文 at the top right. It changes the app and the AIs' answers. If you write in another language, they answer in that one.
   - The app looks for the AIs in the same places your terminal does, including nvm. If one is installed but shows as missing, click **Set the location** and paste the output of `which <command>`.

| AI | Install | Log in |
|---|---|---|
| Claude | `curl -fsSL https://claude.ai/install.sh \| bash` | `claude auth login` |
| Codex | `npm install -g @openai/codex` | `codex login` |
| Antigravity | Install `agy` by following the Antigravity guide | `agy login` |
| Muse (Meta's Muse Code) | `curl -fsSL https://dev.meta.ai/install.sh \| bash` | `muse login` |
| Gemini (off by default) | `npm install -g @google/gemini-cli` | run `gemini` in a terminal |

> Muse is called through Meta's Muse Code CLI (`muse exec`), because the desktop app's window can't be called directly. Meta may charge for Muse Code separately (by usage or with a Muse Code plan).

## Install (Windows)

1. Get `TowardVerity-…-x64.exe` from [Releases](../../releases) and open it. It installs for your account only, without administrator rights, and adds desktop and Start menu icons.
2. If you see "Windows protected your PC", click **More info → Run anyway**. (This can show up until the app has a code signing certificate.)
3. The rest is the same as step 4 for the Mac. The differences are under "On Windows" below.

## How it works

1. You ask. Every AI that's on thinks at the same time and gives its first answer without seeing the others.
2. Then they react to each other: they rebut, add to a point or ask about it, and skip when they have nothing to say. The same AI doesn't take two turns in a row, and an AI that gets asked by name answers next. If an AI fails, it sits out until your next message, and if its login ran out, until you log in again.
   - **Back-and-forth**: 2, 5 or 10 turns, or **until I stop**. You can change it in the middle. "Until I stop" uses up your limits fast, so it pauses after 100 turns (`maxTurns`) in case you step away.
   - **End on its own** (on by default): the discussion ends when nobody has more to say or everyone agrees. A new argument starts the count again.
   - **■ Stop** (or Esc): stop any time and say something yourself.
3. With **AI asks first**, or **If quiet, an AI asks**, an AI raises the question.
4. You can jump in any time. The discussion picks up again from what you said.
5. There are two ways to save. **Save summary** has one of the AIs write down only what matters (topic, each side's main claim, what was agreed, what's still open, conclusion) as a .md file. **Save all** writes the whole discussion to a .md file. **Image** makes a picture like the one above.

## Adding an AI and other settings

**AI setup → Open settings file** opens `~/.toward-verity/agents.json`. To add an AI, put this under `agents` and click **Rescan**:

```json
{
  "id": "my-ai",
  "name": "My AI",
  "color": "#e0569b",
  "cmd": "my-ai",
  "args": ["-p", "{prompt}"],
  "promptVia": "arg",
  "output": "text"
}
```

| Key | Meaning |
|---|---|
| `cmd` | Command to run (on your PATH, or a full path) |
| `args` | Arguments. `{prompt}` is replaced with the prompt |
| `promptVia` | `arg` (as an argument) or `stdin` |
| `output` | `text` or `json` |
| `jsonField` | For JSON, the field that holds the answer (`result`, `response`, or a path like `a.b`) |
| `enabled` | `false` turns it off |
| `names` | Name per language (`{ "ko": "클로드", "en": "Claude" }`) |
| `defaultFamily` | Same value for programs whose default models come from the same company (used for the "same model" notice) |
| `install`, `login` | Install and login commands, run in a terminal by the buttons in AI setup |
| `modelArgs`, `modelsCmd`, `modelsInput`, `models` | Model arguments (`{model}` is the name), the command that lists models, what to send to its standard input, and names to put at the top of the list |
| `model` | The chosen model (saved here when you change it in AI setup) |
| `env` | Extra environment variables for this AI |
| `status` | Command that checks the login. With `{ "args": [...] }`, exit code 0 means logged in; with `jsonField`, that JSON value must be true |

Participants are saved in `participants` (for example `[{ "id": "claude", "program": "claude", "model": "opus" }]`) and the language in `lang` (`ko`, `en`, `ja`, `zh`).

Other settings: `followUps` (turns after the first answers, -1 for until you stop), `autoEnd` (end on its own, default true), `maxTurns` (limit for "until I stop", default 100), `timeoutSec` (how long to wait for one AI), `historyLimit` (how many recent messages go into the prompt; your first question and your last message are always included), `idleQuestionSec` (when an AI asks if it's quiet, 0 for off).

## Supported systems

Every version comes with a macOS dmg and a 64-bit Windows exe. An AI that isn't on your computer shows as "Not installed", and the others talk without it.

## On Windows

- The app finds commands with an extension, such as `claude.exe` or an npm-installed `gemini.cmd`, on your PATH and in the usual install folders.
- **Log in** and **Install** open a new command window (cmd).
- If an AI isn't found, run `where claude` in a command window and paste the path into **AI setup**.
- To run from source, install [Node.js](https://nodejs.org) (22 or newer) and [Git](https://git-scm.com), then:

  ```
  git clone https://github.com/lagom777/toward-verity
  cd toward-verity
  npx pnpm@10.28.0 install
  npx pnpm@10.28.0 app
  ```
- Muse: the Muse desktop app is Mac only, but Meta supports the Muse Code CLI on Windows too. Its install command (`irm https://dev.meta.ai/install.ps1 | iex`) is for PowerShell, so **Install** opens a PowerShell window.

## Similar open source projects

- [AgentPipe](https://github.com/kevinelliott/agentpipe) (Go, MIT): a terminal (TUI) tool that puts several CLI agents in one conversation.
- GPT Engage (Rust, MIT): a terminal tool where Claude, Codex and Gemini CLI debate.

Toward Verity is a **chat-style round table you sit at too**: an app you install, short answers, real pushback, and AIs that sometimes ask first.

## Development

It uses [pnpm](https://pnpm.io).

```bash
pnpm install
pnpm app:mock     # see the app with three fake AIs (nothing to install)
pnpm app          # run it with real AIs
pnpm test         # turn-taking, CLI and stop tests (no real AI calls)
pnpm dist         # build installers into dist/ (.dmg on a Mac, .exe on Windows)
pnpm start        # no app, in a browser: http://localhost:4747
```

Pushing a tag like `v0.11.0` makes GitHub Actions build the Mac dmg and the Windows exe, check that both open, and attach them to a release (`.github/workflows/release.yml`). Running it by hand without a tag only builds and opens them.

Layout: `electron/main.mjs` (app window) · `src/server.js` (local server, SSE) · `src/roundtable.js` (who speaks when, prompts) · `src/agents.js` (CLI adapter, fake AIs) · `src/participants.js` (participant = program + model) · `public/i18n.js` (text per language) · `public/` (the screen).

Bug reports, ideas and pull requests are welcome, in English or Korean.

## License

MIT. Claude Code, Codex, Antigravity, Muse Code and Gemini CLI are products of their own companies. This app is not made or endorsed by them.
