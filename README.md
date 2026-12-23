# Claude Config Dir by Folder

Pick the Claude Code account (`CLAUDE_CONFIG_DIR`) **per folder**, from a single
user-level mapping. New clones and worktrees under a mapped path use the right
account from the first prompt, with no per-repo setup.

This is a companion extension for the official
[Claude Code for VS Code](https://marketplace.visualstudio.com/items?itemName=Anthropic.claude-code)
extension. It implements the behaviour requested in
[anthropics/claude-code#116656](https://github.com/anthropics/claude-code/issues/116656)
until it is supported natively.

## Why

If you work for several clients who each provide their own Claude subscription,
their code and sessions must stay in their account. The official extension reads
`claudeCode.environmentVariables` from **user** settings only, so you get one
config dir per VS Code profile. A window on the wrong account usually goes
unnoticed until prompts have already gone there.

## Setup

Add a mapping to your **user** `settings.json` (it is deliberately not allowed
in workspace settings, so personal paths never land in a shared repo):

```jsonc
"claudeConfigDirByFolder.mapping": {
  "~/repos/client-abc": "~/.claude-abc",
  "~/repos/client-xyz": "~/.claude-xyz"
  // everything else stays on the default (~/.claude)
}
```

Or run **Claude Config Dir: Map Workspace Folder to a Config Directory...** from
the Command Palette.

Then log in once per directory, e.g. from an integrated terminal in a mapped
folder (the variable is already set there):

```sh
claude auth login
```

## How it resolves

- A workspace folder **at or below** a key uses that key's directory.
- The **longest** matching key wins, so you can nest a client-wide default with
  per-repo exceptions.
- Folders matching nothing are left unchanged (Claude Code's default, `~/.claude`,
  or whatever `CLAUDE_CONFIG_DIR` the window already had).
- **Multi-root** workspaces whose folders resolve to *different* directories are
  a conflict: a warning is shown and nothing is applied, rather than guessing.
- `~` and `${userHome}` are expanded. Matching is case-insensitive on Windows.

The resolved directory is shown in the status bar (`$(account) Claude: ~/.claude-abc`);
click it, or run **Claude Config Dir: Show Resolved Config Directory**, for details
and the log.

## What it affects

| Surface | Covered? | How |
| --- | --- | --- |
| Claude Code side bar / editor-tab sessions | Yes | `CLAUDE_CONFIG_DIR` is set in the shared extension host before Claude Code activates, so the CLI it spawns inherits it. Session history follows the account. |
| IDE lock file (`<dir>/ide/`) | Yes | Same mechanism; the official extension reads `process.env.CLAUDE_CONFIG_DIR` for it. |
| New integrated terminals | Yes (`claudeConfigDirByFolder.applyToTerminals`) | Contributed via VS Code's terminal environment variable collection. |
| External terminals | No | Set the variable in your shell as usual. |

## Caveats

- **Precedence.** If `claudeCode.environmentVariables` also sets `CLAUDE_CONFIG_DIR`,
  the official extension uses *that* value for chat sessions and ignores this
  mapping. The extension warns you when it detects this; remove the entry there.
- **Activation order.** This extension activates at startup (`*`), while Claude
  Code activates on `onStartupFinished`, which runs afterwards, so the variable is
  normally in place in time. If it ever isn't (for example on first install), or
  when the mapping changes while Claude Code is running, you are prompted to
  reload the window.
- **Remote.** The extension runs in the same extension host as Claude Code
  (`extensionKind: workspace`), so it works in Remote-SSH / WSL / Dev Containers
  too, using paths on the remote machine.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `claudeConfigDirByFolder.mapping` | `{}` | Folder path → config dir. |
| `claudeConfigDirByFolder.applyToTerminals` | `true` | Also set the variable in new integrated terminals. |
| `claudeConfigDirByFolder.showStatusBarItem` | `true` | Show the resolved directory in the status bar. |

## Development

Requires Node.js 22 or newer (the test runner uses `node --test` with a glob).

```sh
npm install
npm test                 # compiles and runs the resolver + wiring unit tests (node:test)
npm run test:integration # launches a real VS Code and verifies the env var in the host and a terminal
npm run package          # builds a .vsix with vsce
```

Press <kbd>F5</kbd> in VS Code to launch an Extension Development Host.

## License

[MIT](./LICENSE)
