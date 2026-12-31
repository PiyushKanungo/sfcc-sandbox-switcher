# SFCC Sandbox Switcher

[![Marketplace](https://vsmarketplacebadges.dev/version-short/piyushkanungo.sfcc-sandbox-switcher.svg?label=marketplace)](https://marketplace.visualstudio.com/items?itemName=piyushkanungo.sfcc-sandbox-switcher)
[![Installs](https://vsmarketplacebadges.dev/installs-short/piyushkanungo.sfcc-sandbox-switcher.svg)](https://marketplace.visualstudio.com/items?itemName=piyushkanungo.sfcc-sandbox-switcher)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Make the SFCC sandbox you are pointed at **impossible to forget** — and trivial to change.

SFCC developers work against several sandboxes, but `dw.json` holds exactly one. Everyone
improvises the same workaround: a text file of hostnames and passwords, copy-pasted whenever
they switch.

The typing is the annoyance. The expense is *not knowing which sandbox you are on*. Prophet
uploads on save, silently, to whichever sandbox it started with — so a developer who switched on
Friday and forgot will quietly deploy onto the wrong instance on Monday. This tool is a
guardrail against that, which happens to also save the typing.

[**Install from the VS Code Marketplace**](https://marketplace.visualstudio.com/items?itemName=piyushkanungo.sfcc-sandbox-switcher)
 · [Changelog](packages/vscode/CHANGELOG.md) · [Product requirements](docs/PRD.md)

![Switching from the status bar, then from an AI chat, with a protected sandbox asking first](https://raw.githubusercontent.com/PiyushKanungo/sfcc-sandbox-switcher-media/main/demo-0.8.0.gif)

## What it does

- Shows the active sandbox in the status bar at all times, so the target is never a guess.
- Switches instances in two clicks, with no retyping. The instance you are on sits at the top
  of the picker, and pressing Enter on an unchanged picker moves you nowhere.
- Keeps Business Manager passwords and WebDAV keys in the OS keychain instead of a plaintext
  file. Change a password once for every sandbox that uses it, without touching the keys. One that
  was only in `dw.json` is saved before a switch replaces it.
- Moves every tool together: Prophet, and Salesforce's B2C CLI, MCP server and VS Code extension.
  Prophet's uploads are stopped before the switch, and started again when you say so.
- Lets AI tools check and switch the sandbox, once you say yes. They run a small `sandbox` command,
  and the switch itself is done by the extension. Tested with Claude Code. Codex, GitHub Copilot CLI,
  Gemini CLI and Antigravity are set up from their documentation and not tested yet.
- Opens Business Manager, the WebDAV log directory, or a storefront for any sandbox in the
  list — not just whichever one you happen to be pointed at. Sites are declared once for the
  whole list and work on every sandbox; an instance reached through its own domain gets an
  alias, set against a site you already have.
- Adds, edits and removes sandboxes from the picker itself, so managing the list never means
  hand-editing the JSON this tool exists to stop you hand-editing.
- Lets a team share one sandbox list through version control, with personal instances merged
  on top from your home directory so they never enter the shared file.
- Requires confirmation before switching to instances flagged as protected. A switch by an AI tool
  always needs that click, even with the setting off.
- Warns when `dw.json` is committable, and offers to add it to `.gitignore`.

Your sandbox list is a plain JSON file you own. To start over, empty it to
`{ "sandboxes": [] }` or delete it — stored passwords live in the OS keychain and are cleared
separately, on the **Passwords and Keys** page. Do that before emptying the list.

The [extension page](packages/vscode/README.md) covers all of it in detail: every command,
every setting, and how storefronts are configured.

It does **not** upload cartridges, debug, or tail logs — [Prophet
Debugger](https://marketplace.visualstudio.com/items?itemName=SqrTT.prophet) owns those and
does them well. This works alongside it, and alongside Salesforce's own B2C tools: one switch puts
them all on the same sandbox.

## Design commitments

- **Your `dw.json` is never rebuilt, only patched.** Key order, indentation, line endings,
  the trailing newline, and every key this tool does not own (`cartridge`, `client-id`,
  `p12`, vendor keys like `sitecode`) survive a switch byte-for-byte.
- **No network calls.** No telemetry, no crash reporting, no update pings.
- **Secrets stay on your machine.** Passwords live in the OS keychain, keyed by
  `username@hostname`. The one in use is also in `dw.json` in plain text, because every tool reads
  it from there. Error messages never quote the value they rejected, so a mis-pasted
  password cannot end up in a notification or a log. See [SECURITY.md](SECURITY.md).
- **Works on a locked-down work laptop.** The extension needs no admin rights, compiles no
  native module, and never spawns a process — so it keeps working under EDR, AppLocker, or
  PowerShell Constrained Language Mode. Passwords go to VS Code's `SecretStorage`, which is
  in-process. If your home directory is redirected to a network share, point
  `DW_JSON_MANAGER_HOME` somewhere local. The `sandbox` command for AI tools runs outside VS Code,
  and exists only if you say yes to it.

## Repository layout

| Path | Contents |
|---|---|
| `packages/vscode` | The extension: status bar, picker, commands, keychain |
| `packages/core` | `dw.json` handling, sandbox list resolution, credential abstraction |
| `packages/vscode/src/ai` | The `sandbox` command, and connecting AI tools to it |
| `schemas/` | JSON Schema for `sandboxes.json` |
| `docs/PRD.md` | Product requirements |
| `CONTRIBUTING.md` | How to build and run it, and the rules that matter more than the tests |
| `packages/vscode/README.md` | The Marketplace listing: commands, settings, storefronts |
| `SECURITY.md` | How credentials are handled, and how to report a problem |

The PRD also describes a stand-alone command-line version. It is **not built**. The `sandbox` command
above works only while the project is open in VS Code.

Found a problem? [Open an issue](https://github.com/PiyushKanungo/sfcc-sandbox-switcher/issues), without
real hostnames or passwords. For a security problem, see [SECURITY.md](SECURITY.md).

CI runs on every push and pull request — typecheck, lint, tests and `npm audit`, with
the suite on Node 16, 18 and 20 and the Node 16 job also on Windows and macOS. It packages the
`.vsix` too, since the shipped artifact depends on build steps no test covers.

## Development

Requires Node 16.20 or newer. See [CONTRIBUTING.md](CONTRIBUTING.md) for the handful of rules
that matter more than the tests.

```bash
npm install
npm test
```

| Command | What it does |
|---|---|
| `npm test` | Build, then run every test |
| `npm run typecheck` | Types only |
| `npm run lint` | ESLint, type-aware |
| `npm run build` | Compile `core`, bundle the extension |

CI runs the suite on Node 16, 18 and 20, and additionally on Windows and macOS — the
`dw.json` writer is the most platform-sensitive code in the project. One test loads the
*built bundle* rather than the source, because a shipped artifact can be broken while every
source-level test passes.

## Configuration

Sandboxes are listed in a `sandboxes.json` that contains **no secrets**:

```json
{
  "sandboxes": [
    {
      "id": "dev",
      "label": "My dev sandbox",
      "hostname": "abcd-001.dx.commercecloud.salesforce.com",
      "codeVersion": "version1",
      "username": "first.last@example.com",
      "protected": false
    }
  ]
}
```

A project-level file (committed, next to `dw.json`) is merged over a user-level file at
`~/.dw-json-manager/sandboxes.json`, so personal sandboxes coexist with the shared team list.
Project entries win on id collision. Leave `username` out of a shared list, so that everybody signs in
as themselves.

> **Keep `dw.json` out of version control.** It holds your password in plaintext — that is the
> platform's interface, not this tool's choice — so add `dw.json` to your `.gitignore`. This
> is the one protection the tool cannot apply for you. See [SECURITY.md](SECURITY.md).

## License

MIT
