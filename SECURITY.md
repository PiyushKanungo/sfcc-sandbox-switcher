# Security

This tool exists partly to *improve* credential hygiene for SFCC developers, so it owes you a
precise account of what it does with secrets — including the parts that are imperfect.

## Everything stays on your machine

The product makes **no network calls of any kind**: no telemetry, no crash reporting, no
update pings, no license checks. Nothing you configure is transmitted anywhere.

This is enforced structurally rather than promised:

- `@dw-json-manager/core` imports only `fs`, `path` and `os` from Node, plus a single runtime
  dependency (`jsonc-parser`, from Microsoft, which has no dependencies of its own).
- There is no HTTP client, socket, or DNS call anywhere in the source.
- CI runs `npm audit` on every push, and the shipped dependency tree is small enough to
  read in full.

The one thing it does with the network is open a page **in your browser** when you ask: Business
Manager, the logs or a storefront, using the addresses you configured.

## AI tools

If you say yes to connecting AI tools, a `sandbox` command is put in `~/.dw-json-manager/bin`. It
leaves a request in `~/.dw-json-manager/agent`, and the VS Code window that has the project open
decides what to do with it.

- That folder holds sandbox names, addresses, code versions and folder paths. Passwords, keys and
  usernames are never written there or printed.
- A protected sandbox always needs a click in VS Code.
- Any program running as you can ask for a switch between saved sandboxes, just as it could already
  edit `dw.json`.
- An AI tool that can read your files can read `dw.json`, password included. The instructions ask it
  to keep that out of the chat, but nothing enforces it.

## Where secrets live

| Data | Location | Protection |
|---|---|---|
| Business Manager password | OS keychain, keyed `username@hostname` | Platform keychain (see below) |
| WebDAV access key | OS keychain, one per sandbox | Platform keychain (see below) |
| The active sandbox's password or key | `dw.json` | Plaintext — **required by the platform**, see below |
| Hostnames, usernames, code versions | `sandboxes.json` | None; these are not secrets |

Keychain backend: VS Code `SecretStorage` in the extension. (A companion CLI is described in
the PRD and is **not built yet**; when it exists it will use `security` on macOS, DPAPI on
Windows and `secret-tool` on Linux, none of which the extension needs.)

### The unavoidable plaintext: `dw.json`

**`dw.json` contains your password in plaintext, and this tool cannot change that.** Prophet,
the metadata explorer, and every other SFCC tool read the password from that file — it is the
platform's interface, not our choice.

What this tool changes is everything *around* it. The password no longer lives in an
unmanaged notes file that gets pasted into chat during onboarding; it lives in your OS
keychain, and `dw.json` becomes a generated artifact rather than a document you maintain by
hand.

**You must keep `dw.json` out of version control.** This is the single most important thing
you can do, and it is outside the tool's control. Add it to `.gitignore`:

```
dw.json
```

The extension does this for you: when the active `dw.json` sits in a git repository with no
`.gitignore` rule covering it, it says so and offers to add one. Turn it off with
`sfccSandboxSwitcher.warnWhenDwJsonIsCommittable` if your team handles it another way.

### The plaintext fallback store

For machines with no working keychain (a headless CI box, a container without libsecret),
the code has a fallback file at `~/.dw-json-manager/credentials.json`. **The extension never uses it**
and has no setting that turns it on. It was written for a command-line version that is not built. It
is:

- **Opt-in only.** Constructing it without explicitly passing `allowInsecureFileStore: true`
  throws. It is never selected automatically.
- **Created with mode `0600`** on macOS and Linux, re-applied on every write so a
  pre-existing loose-permission file is tightened rather than trusted.
- **Accompanied by a warning** the front end is required to display.

**Known limitation on Windows.** `chmod` is a no-op there, so the file inherits user-profile
ACLs: readable by your account, SYSTEM, and local Administrators. That is weaker than `0600`,
and it is why DPAPI — which encrypts per user and per machine rather than relying on ACLs —
is the intended Windows backend. Do not use the fallback store on a shared Windows machine.

## Secrets never reach messages or logs

An error message that helpfully quotes its input is the natural thing to write, and it is a
real leak: the quick pick accepts free text (R4), so a developer who pastes the wrong
clipboard entry can put a password into the hostname field. If that value were echoed, the
secret would be rendered into a VS Code notification and from there into the editor's logs.

So error paths **never quote the value they rejected**. Where an entry must be identified,
it is identified by file, array index, or an `id` that has already passed a restrictive
character pattern. `packages/core/test/security.test.ts` enforces this with a canary value
run through every failing path, checking the returned value, the error message *and* the
stack.

Related invariants, also tested:

- Loading a sandbox list **drops unknown keys** rather than carrying them into memory, so a
  password mistakenly pasted into `sandboxes.json` never propagates through the program.
- A switch writes the password to `dw.json` and to no other file in the project.
- Switching accounts replaces the previous secret rather than leaving a second copy behind.

## Writing `dw.json`

The writer patches the file in place rather than using the customary
write-to-temp-then-rename. A rename would replace the file with a fresh one carrying default
permissions, silently widening access to a file that contains a password on a machine where
the developer had deliberately tightened it. Writing in place preserves the existing mode and
ownership.

Only the connection fields are ever modified; every other key, and the file's formatting, is
preserved byte-for-byte. See PRD §7 and the A1/A2/R8 tests.

## Keeping the repository clean

The commit history is part of the published artifact, so a real hostname committed once is
public forever. `packages/core/test/publish-hygiene.test.ts` fails the build if the working
tree contains a non-placeholder sandbox hostname — in either the on-demand
(`abcd-001.dx.commercecloud.salesforce.com`) or the classic
(`development-na01-acme.demandware.net`) form — a committed `dw.json`, or a populated sandbox
list. Test fixtures use `abcd-001` style realms, `acme` as the classic customer segment, and
`example.com` exclusively.

That scan once covered only the on-demand form, and a real customer name reached a source
comment through the gap it left. It now watches both.

## Restricted and managed machines

The extension takes **no privileged action**: no admin rights, no native module, no child
process, no elevation. Credentials go to VS Code's `SecretStorage`, which runs in-process
(Electron `safeStorage`, backed by DPAPI on Windows and the login keychain on macOS). It
therefore keeps working under EDR, AppLocker and PowerShell Constrained Language Mode, where
tools that shell out to a keychain helper do not.

The CLI, when it is built, will necessarily shell out for keychain access; it is planned to
report which backend failed and offer the opt-in fallback rather than failing opaquely. The
extension has no such dependency.

If your `%USERPROFILE%` is redirected to a network share, set `DW_JSON_MANAGER_HOME` to a
local directory. Missing or unreadable configuration is always treated as an empty list, so
an offline share degrades function rather than breaking startup.

## Reporting a vulnerability

Please do not put the details in a public issue. [Open an
issue](https://github.com/PiyushKanungo/sfcc-sandbox-switcher/issues) that says only that you have a
security report, and I will arrange a private way to send it. Then include the version, the platform
and a way to reproduce it if you have one.

**Never include a real hostname, username or password in a report** — a placeholder is always
sufficient to describe the problem.
