# SFCC Sandbox Switcher — Product Requirements

A VS Code extension and companion CLI that make the sandbox you are pointed at
impossible to forget — and trivial to change.

| | |
|---|---|
| **Version** | 0.1 draft |
| **Date** | 19 Aug 2026 |
| **Status** | Ready to build |
| **Distribution** | Undecided |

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

No extension in the ecosystem stores multiple sandboxes or switches between them. The
gap is genuine and the addressable audience is every SFCC developer, not just one team.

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
| `core` | Locate, parse and rewrite `dw.json`; load and merge sandbox lists; normalise hostnames; abstract credential storage behind an interface. |
| `cli` | Terminal front end. Cross-platform, scriptable, usable in CI and by coding agents. |
| `vscode` | Status bar item, quick pick, commands. Supplies a VS Code `SecretStorage` implementation of the credential interface. |

Plain JavaScript with JSDoc types, CommonJS, no build step for core and CLI. This keeps
the barrier to contribution low for an audience whose day job is SFCC cartridge
JavaScript, and avoids native dependencies entirely.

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
| **R7** | When a target has no stored credential, the user is prompted once and the value is saved to the keychain. |
| **R8** | Rewriting `dw.json` preserves all unrecognised keys, key order, indentation, line endings and trailing newline. |
| **R9** | The extension ships with an empty sandbox list and no bundled hostnames. |
| **R10** | The CLI exposes the same operations: list, switch, add, remove, and current target. |
| **R11** | A command opens Business Manager for the active instance in the browser. |
| **R12** | Sandboxes may be flagged as protected; switching to one requires an explicit confirmation. |

> **Rationale for R12** — Shared integration and QA instances are where an accidental
> upload does the most damage. A confirmation step on those specific targets costs one
> keystroke and directly addresses the failure described in section 1.

---

## 6. Data model

Two files, split strictly along the secret boundary. The list is designed to be
committed; nothing in it is sensitive beyond internal hostnames, which is the team's
call to make.

### sandboxes.json — committed to the project

```json
{
  "$schema": "https://.../sandboxes.schema.json",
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

Resolution order: a project-level file next to `dw.json`, merged over a user-level file
in the home directory, so personal sandboxes coexist with the shared team list. Project
entries win on id collision.

### Credentials — never in a file

- **VS Code:** the built-in `SecretStorage` API.
- **CLI, macOS:** `security add-generic-password` / `find-generic-password`.
- **CLI, Windows:** DPAPI via PowerShell `ConvertFrom-SecureString`, which encrypts per
  user and machine.
- **CLI, Linux:** `secret-tool` where libsecret is present.
- **Fallback:** a mode-0600 file, only after an explicit warning.

> **Implementation note** — Shell out to the OS tools rather than depending on `keytar`.
> It is unmaintained and its native build step is a recurring install failure on
> locked-down corporate Windows machines — precisely the environment this tool targets.

---

## 7. Verified technical constraints

These were confirmed by reading the installed Prophet 1.4.81 bundle and a live MCP log
reader, not inferred from documentation. Each one changes the design.

### Prophet reloads on file change — no restart needed

Prophet registers a `FileSystemWatcher` on `**/dw.{json,js}` and re-reads its
configuration on change, debounced by roughly one second. Writing the file is therefore
sufficient to repoint uploads; the extension needs no integration with Prophet at all.

### Only the shallowest dw.json is used

Prophet globs `**/dw.{js,json}`, sorts matches by path depth and takes the shallowest
per workspace folder. Its *Select configuration* quick pick only appears when a
multi-root workspace yields several. A directory of `dw.dev.json` style files would
therefore never be offered as a choice — which is why this product rewrites one file in
place rather than swapping between many. Match that resolution rule so both tools agree
on which file is authoritative.

### A byte-order mark breaks downstream readers

Tools in this ecosystem call `JSON.parse` on raw file bytes with no BOM stripping, so a
BOM produces a confusing syntax error far from its cause. Always write UTF-8 without a
BOM.

> **Windows trap** — PowerShell 5.1's `Set-Content -Encoding utf8` emits a BOM. In Node,
> write an explicit `Buffer`; in PowerShell, use
> `New-Object System.Text.UTF8Encoding($false)`. This will silently corrupt other
> people's setups if missed.

### dw.json is not a fixed four-key file

Beyond `username`, `password`, `hostname` and `code-version`, real files carry
`cartridge`, `client-id`, `client-secret`, `self-signed`, `p12`, `passphrase`, and
vendor keys such as `sitecode`. Rebuilding the object from known fields destroys the
rest. **Clone and patch — never reconstruct.** This is R8, and it is the single most
likely source of a damaging bug report.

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
  individual, not an employer. Develop on personal hardware to keep ownership
  unambiguous.

The commit history is part of the published artifact. Never paste a real hostname or
credential into a commit message, test fixture or issue.

---

## 9. Acceptance criteria

The build is done when each of these passes on a real project.

| ID | Test | Expected |
|---|---|---|
| **A1** | Switch sandbox, then inspect `dw.json` | Only `hostname` and `code-version` differ; a byte comparison of all other keys is identical |
| **A2** | Add `cartridge` and `sitecode` keys, then switch | Both keys survive with original position and formatting |
| **A3** | Switch while Prophet upload is enabled | Next save uploads to the new instance with no reload or restart |
| **A4** | Read the written file as bytes | First byte is `{`, not `0xEF` |
| **A5** | Search the whole repository for the password | No match outside `dw.json` |
| **A6** | Fresh install with no configuration | Empty list, clear first-run prompt, no errors |
| **A7** | Open a folder with no `dw.json` | Status bar hides itself; no error notification |
| **A8** | Edit `dw.json` by hand externally | Status bar reflects the new value without a reload |
| **A9** | Switch to a target marked `protected` | Confirmation required before the write |
| **A10** | Run the CLI on macOS, Windows and Linux | Credentials store and retrieve on each platform's native keychain |

---

## 10. Build sequence

Ordered so that something usable exists early and the riskiest work is validated before
the UI is built on top of it.

1. **Core file handling** — Locate, read, patch and write `dw.json` with full key and
   format preservation. Hostname normalisation. Unit tests covering R8 and A1–A4 — this
   is where correctness is won or lost.
2. **Sandbox list and credential interface** — Schema, two-level resolution and merge.
   Credential abstraction with the per-platform implementations behind it.
3. **CLI** — Full command surface over the core. Ships independently and is testable
   without any VS Code involvement.
4. **Extension** — Status bar, quick pick, commands, `SecretStorage`, and a file watcher
   so external edits stay reflected (A8).
5. **Field test** — Install the packaged build against a real multi-sandbox project and
   run the full acceptance table before any wider release.
6. **Release** — README with generic examples, MIT license, a demo recording with no real
   hostnames, then the distribution decision.

---

## 11. Open questions

- **Distribution.** Public Marketplace, or an internally shared `.vsix` first? Deferred
  deliberately; nothing in the design depends on the answer, and section 8 keeps both
  open.
- **Product name.** *SFCC Sandbox Switcher* is descriptive and searchable, which matters
  more than memorability for Marketplace discovery. Worth revisiting only if the scope
  broadens.
- **Code version handling.** Should switching offer the instance's available code
  versions? That requires an authenticated API call, which conflicts with the
  no-network-calls stance. Likely a later opt-in feature.
- **Multi-root workspaces.** One status bar item per workspace folder, or a single item
  following the active editor? Resolve during the extension milestone with a real
  multi-root project.

---

*Constraints in §7 verified against Prophet 1.4.81.*
