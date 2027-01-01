# SFCC Sandbox Switcher — Product Requirements

A VS Code extension and companion CLI that make the sandbox you are pointed at
impossible to forget — and trivial to change.

| | |
|---|---|
| **Version** | 0.2 |
| **Date** | 19 Aug 2026 |
| **Status** | Requirements as of the 0.2 release. Extension shipped; CLI not started |
| **Distribution** | Public Marketplace (eventual target) |

> This document supersedes the original draft, archived as
> [`docs/archive/prd-0.1-draft.md`](archive/prd-0.1-draft.md). Section 12 lists what changed
> and why.
>
> It is kept as the record of what was specified, not as a live changelog: the product has
> shipped several releases since, and features added after 0.2 — opening Business Manager,
> the logs and storefronts; per-row actions; forgetting and rotating passwords — are not in
> the requirements table below. The
> [changelog](../packages/vscode/CHANGELOG.md) is the accurate account of what exists.

> **What exists today:** `@dw-json-manager/core` and the VS Code extension, published to the
> Marketplace. The CLI described in §4 and §10 is **not built**; requirements R10, and
> acceptance criteria A10 and A14, are therefore outstanding rather than met.

---

## 1. Problem

SFCC developers work against several sandboxes — a personal dev instance, a shared
integration box, a QA tier, sometimes a second brand's instance. The target lives in a
single field in `dw.json`, and there is no supported way to keep more than one.

So everybody improvises the same workaround: a text file of hostnames and passwords,
copy-pasted into `dw.json` whenever they switch. It is tedious, and it puts plaintext
Business Manager credentials in an unmanaged file that gets pasted into chat during
onboarding.

> **The real cost**
>
> The typing is the annoyance. The *expense* is not knowing which sandbox you are on.
> Prophet uploads on save, silently, to whatever `dw.json` last said. A developer who
> switched instances on Friday and forgot will quietly deploy onto the wrong one on
> Monday — and the failure is invisible until someone else notices broken code on a
> shared box. There is currently no ambient indicator of the active target anywhere in
> the editor.

That reframes the product. This is not a convenience wrapper; it is a guardrail that
happens to also save typing.

---

## 2. Why this doesn't already exist

The established SFCC extensions all *consume* `dw.json` and none of them manage it:

| Extension | Relationship to dw.json | Overlap |
|---|---|---|
| Prophet Debugger | Reads it to upload cartridges and attach the debugger | None — complementary |
| SFCC Metadata Explorer | Requires it for the connection to read system objects | None |
| sfccdevops / sfcc-vscode-extension | Reads it, and adds its own `sitecode` key | Must preserve its key |

Salesforce's own B2C tools (CLI, MCP server and VS Code extension) can also hold several
sandboxes, in a `configs` list inside `dw.json`, with their passwords in plain text. Prophet
does not read that list. What nothing else does is move every tool at once, keep the passwords in
the keychain, and warn before a shared sandbox. How each tool reads the file is recorded in
[dw-json-formats-spec.md](dw-json-formats-spec.md).

---

## 3. Goals and non-goals

### Goals

- Make the active sandbox visible at all times without the developer asking.
- Reduce switching to two clicks or one command, with no retyping.
- Get Business Manager passwords out of plaintext files and into the OS keychain.
- Let a team share one sandbox list through version control, safely.
- Work alongside Prophet rather than replacing any part of it.

### Non-goals

- Uploading cartridges, debugging, or log tailing — Prophet owns these and does them well.
- Provisioning or managing on-demand sandboxes through the SFCC API.
- Any form of telemetry, analytics, or crash reporting.
- Editing anything in `dw.json` beyond the connection target.

---

## 4. Architecture

One shared core, two front ends. The core holds all file handling and credential logic;
neither front end reimplements it.

| Package | Responsibility |
|---|---|
| `@dw-json-manager/core` | Locate, parse and rewrite `dw.json`; load and merge sandbox lists; normalise hostnames; abstract credential storage behind an interface. |
| `@dw-json-manager/cli` | Terminal front end. Cross-platform, scriptable, usable in CI and by coding agents. Owns the OS-keychain credential implementations. |
| `vscode` extension | Status bar item, quick pick, commands. Supplies a VS Code `SecretStorage` implementation of the credential interface. |

**TypeScript, compiled to CommonJS targeting Node 16.20** (the team baseline). No build-time
native dependencies; the only runtime dependency of `core` is `jsonc-parser`. npm workspaces
with TS project references; no bundler for `core`/`cli` (the extension is bundled with esbuild
at package time). This keeps the barrier to contribution low and avoids native install failures
on locked-down corporate Windows machines.

---

## 5. Functional requirements

| ID | Requirement |
|---|---|
| **R1** | A status bar item shows the active hostname in shortened form (on-demand sandboxes collapse to their `realm-instance` id) plus the code version. |
| **R2** | Clicking the status bar item opens a quick pick of configured sandboxes, with the current one marked. |
| **R3** | Selecting an entry rewrites `dw.json` and updates the status bar immediately. |
| **R4** | The quick pick accepts free text: a bare id such as `abcd-001` expands to the full on-demand hostname; anything containing a dot is treated as a hostname. Scheme, port and path are stripped from pasted input. |
| **R5** | Sandboxes can be added, edited and removed from the list without hand-editing JSON. |
| **R6** | Passwords are stored per `username@hostname` in the OS keychain and are never written to any file other than `dw.json`. |
| **R7** | When a target has no stored credential, the user is prompted once and the value is saved to the keychain. A username that no list gives is asked for too, never taken from the sandbox being left, and remembered on that computer only. |
| **R8** | Rewriting `dw.json` preserves all unrecognised keys, key order, indentation, line endings and trailing newline. |
| **R9** | The extension ships with an empty sandbox list and no bundled hostnames. |
| **R10** | The CLI exposes the same operations: list, switch, add, remove, and current target. |
| **R11** | A command opens Business Manager for the active instance in the browser. |
| **R12** | Sandboxes may be flagged as protected; switching to one requires an explicit confirmation. |
| **R13** | No error message, notification or log line ever quotes a value the tool rejected. |
| **R14** | The user is warned when the active `dw.json` is tracked by version control. |

> **Rationale for R12** — Shared integration and QA instances are where an accidental
> upload does the most damage. A confirmation step on those specific targets costs one
> keystroke and directly addresses the failure described in section 1.

> **Rationale for R13** — R4 lets the quick pick accept free text, so a developer who pastes
> the wrong clipboard entry can put a password into the hostname field. An error message that
> helpfully quotes its input would render that secret into a VS Code notification and from
> there into the editor's logs. Entries are identified by file, index, or a pattern-restricted
> `id` instead. Enforced by a canary test over every failing path.

> **Rationale for R14** — `dw.json` necessarily holds the password in plaintext, so the
> realistic way a credential becomes public is a committed connection file. This is the one
> exposure the tool cannot prevent on the user's behalf, which makes warning about it the
> highest-value guardrail after the active-target indicator itself.

---

## 6. Data model

Two files, split strictly along the secret boundary. The list is designed to be
committed; nothing in it is sensitive beyond internal hostnames, which is the team's
call to make.

### sandboxes.json — committed to the project

```json
{
  "$schema": "https://raw.githubusercontent.com/PiyushKanungo/sfcc-sandbox-switcher/main/schemas/sandboxes.schema.json",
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

Resolution order: a project-level file next to `dw.json`, merged over a user-level file at
`~/.dw-json-manager/sandboxes.json`, so personal sandboxes coexist with the shared team list.
Project entries win on id collision.

### Credentials — never in a file

- **VS Code:** the built-in `SecretStorage` API. A password is filed under `username@hostname`
  and a WebDAV access key separately, under `webdav-key:username@hostname`, with the date it was
  saved. When both exist the key is used, because a sandbox with a key refuses the password for
  WebDAV. Keeping them apart is what stops a password change overwriting a key.
- **CLI, macOS:** `security add-generic-password` / `find-generic-password`.
- **CLI, Windows:** DPAPI via PowerShell `ConvertFrom/To-SecureString`, which encrypts per
  user and machine.
- **CLI, Linux:** `secret-tool` where libsecret is present.
- **Fallback:** a mode-0600 file at `~/.dw-json-manager/credentials.json`, only after an
  explicit opt-in and warning.

> **Implementation note** — Shell out to the OS tools rather than depending on `keytar`.
> It is unmaintained and its native build step is a recurring install failure on
> locked-down corporate Windows machines — precisely the environment this tool targets.

---

## 7. Verified technical constraints

These were confirmed by reading the installed Prophet 1.4.81 bundle and a live MCP log
reader, not inferred from documentation. Each one changes the design.

### The target machine is a managed corporate laptop

Most of this audience works on locked-down hardware, and that is a design input rather than
an edge case. Assume, in combination:

- **No admin rights**, so nothing may require installation or elevation.
- **No native module compilation** — this is why `keytar` is rejected (PRD §6).
- **EDR or AppLocker blocking child processes**, including PowerShell.
- **PowerShell Constrained Language Mode**, under which `New-Object` and arbitrary .NET type
  access fail even when PowerShell itself runs.
- **A redirected `%USERPROFILE%`** on a network share: slow, sometimes offline, sometimes
  read-only.
- **A blocked Marketplace**, making `.vsix` sideloading the installation path for some teams.

Two consequences shape the architecture:

1. **The extension never spawns a process and never loads a native module.** VS Code's
   `SecretStorage` is in-process (Electron `safeStorage`, which is DPAPI on Windows), so the
   full extension experience survives maximum lockdown. This is the primary deliverable and it
   has no privileged dependencies at all. Enforced by a test over `core`'s imports.
2. **The CLI degrades, it does not fail.** Its keychain backends shell out by necessity, so
   every invocation must treat "the helper is unavailable, blocked, or refused" as an expected
   outcome: report which backend failed and why, then offer the opt-in fallback — never a
   stack trace.

A `DW_JSON_MANAGER_HOME` environment variable overrides the configuration directory, for
machines where the home directory is redirected, slow or read-only. Missing and unreadable
configuration is always treated as an empty list, never an error dialog.

### Prophet's uploader does not follow a file change

Prophet registers a `FileSystemWatcher` on `**/dw.{json,js}` and re-reads its
configuration on change, debounced by roughly one second. Its uploader is the exception: it
captures the address and password when uploads start and keeps them until they start again. An
earlier version of this section concluded that writing the file was enough. Uploads observed
against two local servers showed that it is not.

So a switch runs Prophet's own `disable.upload` command before writing, and offers
`enable.upload` afterwards. Starting too soon starts on the old sandbox, which took up to
8 seconds to pass on a real project, so the start waits 12 seconds after any change. The address
Prophet reports is then checked, and uploads are stopped again if it is wrong or not reported. On a
busy computer Prophet can take longer than 3 seconds to answer, so silence is never taken for a yes.

The address shows nothing when only the code version or sign-in changed. Prophet's own line for the
version always reads `undefined`, so here the wait is the only protection at first. Once connected, Prophet names the active code version, and warns when it
uploads to a different one. That is compared too. A stale password cannot be told apart from a
wrong one.

Prophet watches for changes only after its first full upload, 34 to 48 seconds on a real project.
Files changed before its `Watching files` message are never uploaded, so the status bar says to wait
until then, and the files that changed are named.

Prophet announces nothing when its own command starts uploads, and it reports each use of its tools to
its maker. So it is not asked on a timer, only when its output changes or a cartridge file is saved.

### Only the shallowest dw.json is used

Prophet globs `**/dw.{js,json}`, sorts matches by path depth and takes the shallowest
per workspace folder. A directory of `dw.dev.json` style files would therefore never be
offered as a choice — which is why this product rewrites one file in place rather than
swapping between many. We match that resolution rule so both tools agree on which file is
authoritative. **`dw.js` (the JS-module variant) is detected but never rewritten** — we
refuse rather than risk corrupting a module; only `dw.json` is edited.

### A byte-order mark breaks downstream readers

Tools in this ecosystem call `JSON.parse` on raw file bytes with no BOM stripping, so a
BOM produces a confusing syntax error far from its cause. Always write UTF-8 without a
BOM. Strip a leading BOM on read before parsing.

> **Windows trap** — PowerShell 5.1's `Set-Content -Encoding utf8` emits a BOM. In Node,
> write the string with the default `'utf8'` encoding (which never prepends a BOM); in
> PowerShell, use `New-Object System.Text.UTF8Encoding($false)`.

### dw.json is not a fixed four-key file

Beyond `username`, `password`, `hostname` and `code-version`, real files carry
`cartridge`, `client-id`, `client-secret`, `self-signed`, `p12`, `passphrase`, and
vendor keys such as `sitecode`. Rebuilding the object from known fields destroys the
rest. **Clone and patch — never reconstruct.** This is R8, and it is the single most
likely source of a damaging bug report. Implemented with `jsonc-parser`'s `modify()` +
`applyEdits()`, which return the minimal edits needed to change a single value while
preserving everything else byte-for-byte.

---

## 8. Keeping it publishable

The tool must be safe to open-source from the first commit, which requires discipline in
four specific places. Employer-specific data lives only in the consuming repository,
never in the product.

- **No seeded data.** The sandbox list ships empty. No default hostnames, realms or
  usernames anywhere in the source.
- **Generic documentation.** Examples use placeholder realms such as `abcd-001` and
  `example.com`. Screenshots and demo recordings must not show real instance names.
- **No network calls.** No telemetry, no crash reporting, no update pings. This is also a
  selling point for enterprise adoption.
- **Neutral identity.** Publisher name, repository owner and license belong to an
  individual, not an employer.

The commit history is part of the published artifact. Never paste a real hostname or
credential into a commit message, test fixture or issue.

---

## 9. Acceptance criteria

The build is done when each of these passes on a real project.

| ID | Test | Expected |
|---|---|---|
| **A1** | Switch sandbox, then inspect `dw.json` | Only the connection fields (`hostname`, `code-version`, and — when the target differs — `username`/`password`) change; a byte comparison of all other keys is identical |
| **A2** | Add `cartridge` and `sitecode` keys, then switch | Both keys survive with original position and formatting |
| **A3** | Switch while Prophet upload is enabled | A save never reaches the old instance; uploads resume on the new one from the button offered |
| **A4** | Read the written file as bytes | First byte is `{`, not `0xEF` |
| **A5** | Search the whole repository for the password | No match outside `dw.json` and the keychain |
| **A6** | Fresh install with no configuration | Empty list, clear first-run prompt, no errors |
| **A7** | Open a folder with no `dw.json` | Status bar hides itself; no error notification |
| **A8** | Edit `dw.json` by hand externally | Status bar reflects the new value without a reload |
| **A9** | Switch to a target marked `protected` | Confirmation required before the write |
| **A10** | Run the CLI on macOS, Windows and Linux | Credentials store and retrieve on each platform's native keychain |
| **A11** | Paste a password into the hostname field, then read the error | The message does not contain the pasted value; nor does any log line |
| **A12** | Open a project whose `dw.json` is tracked by git | A warning appears explaining the exposure and how to fix it |
| **A13** | Run the extension on a machine with no admin rights and PowerShell blocked | Full function: list, switch, keychain storage all work |
| **A14** | Run the CLI where the keychain helper is blocked | A clear message naming the backend and the fallback; no stack trace |
| **A15** | Point `DW_JSON_MANAGER_HOME` at a writable directory with the home share offline | Configuration loads and saves from the override |

---

## 10. Build sequence

Ordered so that something usable exists early and the riskiest work is validated before
the UI is built on top of it.

1. **Core file handling** — Locate, read, patch and write `dw.json` with full key and
   format preservation. Hostname normalisation. Unit tests covering R8 and A1–A4 — this
   is where correctness is won or lost. *(shipped)*
2. **Sandbox list and credential interface** — Schema, two-level resolution and merge.
   Credential abstraction with the fallback file store; OS/SecretStorage implementations
   deferred to the front ends. *(shipped)*
3. **CLI** — Full command surface over the core. Ships independently and is testable
   without any VS Code involvement.
4. **Extension** — Status bar, quick pick, commands, `SecretStorage`, and a file watcher
   so external edits stay reflected (A8).
5. **Field test** — Install the packaged build against a real multi-sandbox project and
   run the full acceptance table before any wider release.
6. **Release** — README with generic examples, MIT license, a demo recording with no real
   hostnames, then the Marketplace publish.

---

## 11. Open questions

- **Code version handling.** Should switching offer the instance's available code
  versions? That requires an authenticated API call, which conflicts with the
  no-network-calls stance. Likely a later opt-in feature. **Still open.**

Settled since:

- **Product name.** Published as *SFCC Sandbox Switcher*, extension id
  `piyushkanungo.sfcc-sandbox-switcher`. The CLI bin name remains undecided because the CLI
  remains unbuilt.
- **Multi-root workspaces.** One status bar item, following the active editor's workspace
  folder.
- **Code version on switch.** Every sandbox has its own. One without is asked for it on the first
  switch (0.8.1). Leaving `code-version` alone, as before, meant uploading to the version of
  whichever sandbox came before it.

---

## 12. Refinements since the 0.1 draft

- **A1 semantics clarified.** A switch may also change `username`/`password` when moving to a
  target with different credentials; A1 is scoped to "connection fields only, everything else
  byte-identical."
- **Format preservation is `jsonc-parser`-based** (§7) rather than hand-rolled string editing.
- **Toolchain fixed:** TypeScript → CommonJS, Node 16.20 runtime target, Jest + ts-jest, CI on
  Node 16/18/20.
- **`dw.js` is out of scope for rewriting** — detected and refused (§7).
- **Concrete paths** for the user-level list and fallback credential file (§6).
- **Distribution decided:** public Marketplace is the target; publisher-account creation, PAT
  generation and the actual publish are performed by the maintainer, not automated. A `.vsix`
  is also published per release, since some teams cannot reach the Marketplace.
- **Managed-laptop constraints promoted to §7**, with R13–R14 and A11–A15 added: the extension
  takes no privileged action at all, and the CLI must degrade rather than fail.

---

*Constraints in §7 verified against Prophet 1.4.81.*
