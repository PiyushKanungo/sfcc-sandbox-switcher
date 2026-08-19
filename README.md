# SFCC Sandbox Switcher

Make the SFCC sandbox you are pointed at **impossible to forget** — and trivial to change.

SFCC developers work against several sandboxes, but `dw.json` holds exactly one. Everyone
improvises the same workaround: a text file of hostnames and passwords, copy-pasted whenever
they switch.

The typing is the annoyance. The expense is *not knowing which sandbox you are on*. Prophet
uploads on save, silently, to whatever `dw.json` last said — so a developer who switched on
Friday and forgot will quietly deploy onto the wrong instance on Monday. This tool is a
guardrail against that, which happens to also save the typing.

> **Status: in development.** The shared core is built and tested; the CLI and the VS Code
> extension are next. See [docs/PRD.md](docs/PRD.md) for the full product requirements.

## What it will do

- Show the active sandbox in the status bar at all times, so the target is never a guess.
- Switch instances in two clicks, with no retyping.
- Keep Business Manager passwords in the OS keychain instead of a plaintext file.
- Let a team share one sandbox list through version control.
- Require confirmation before switching to instances flagged as protected.

It does **not** upload cartridges, debug, or tail logs — [Prophet
Debugger](https://marketplace.visualstudio.com/items?itemName=SqrTT.prophet) owns those and
does them well. This works alongside it.

## Design commitments

- **Your `dw.json` is never rebuilt, only patched.** Key order, indentation, line endings,
  the trailing newline, and every key this tool does not own (`cartridge`, `client-id`,
  `p12`, vendor keys like `sitecode`) survive a switch byte-for-byte.
- **No network calls.** No telemetry, no crash reporting, no update pings.
- **Secrets stay on your machine.** Passwords live in the OS keychain, keyed by
  `username@hostname`. A plaintext fallback exists for machines without a keychain, and it is
  strictly opt-in. Error messages never quote the value they rejected, so a mis-pasted
  password cannot end up in a notification or a log. See [SECURITY.md](SECURITY.md).
- **Works on a locked-down work laptop.** The extension needs no admin rights, compiles no
  native module, and never spawns a process — so it keeps working under EDR, AppLocker, or
  PowerShell Constrained Language Mode. Passwords go to VS Code's `SecretStorage`, which is
  in-process. If your home directory is redirected to a network share, point
  `DW_JSON_MANAGER_HOME` somewhere local.

## Repository layout

| Path | Contents |
|---|---|
| `packages/core` | `dw.json` handling, sandbox list resolution, credential abstraction |
| `schemas/` | JSON Schema for `sandboxes.json` |
| `docs/PRD.md` | Product requirements |

## Development

Requires Node 16.20 or newer.

```bash
npm install
npm run typecheck
npm test
```

CI runs the suite on Node 16, 18 and 20, and additionally on Windows and macOS — the
`dw.json` writer is the most platform-sensitive code in the project.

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
Project entries win on id collision.

> **Keep `dw.json` out of version control.** It holds your password in plaintext — that is the
> platform's interface, not this tool's choice — so add `dw.json` to your `.gitignore`. This
> is the one protection the tool cannot apply for you. See [SECURITY.md](SECURITY.md).

## License

MIT
