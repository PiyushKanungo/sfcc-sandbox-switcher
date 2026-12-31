# SFCC Sandbox Switcher

**Always know which SFCC sandbox you are uploading to. Switch instances in two clicks.**

Salesforce Commerce Cloud developers work against several sandboxes, but `dw.json` holds
exactly one. So everyone improvises the same workaround: a text file of hostnames and
passwords, copy-pasted whenever they switch.

The typing is the annoyance. The expense is **not knowing which sandbox you are on**.

Prophet uploads on save, silently, to whichever sandbox it started with. Switch instances on
Friday, forget over the weekend, and Monday's work goes quietly onto the wrong box — invisible
until someone else notices broken code on a shared sandbox.

This extension puts the active sandbox in your status bar and makes switching a two-click
operation. It is a guardrail that happens to also save the typing.

Around that it does the rest of the connection housekeeping: passwords in your OS keychain
rather than a text file, Business Manager, logs and storefronts one click from any sandbox in
your list, and a warning when `dw.json` is sitting somewhere it could be committed.

![Switching sandbox from the status bar](https://raw.githubusercontent.com/PiyushKanungo/sfcc-sandbox-switcher-media/main/demo.gif)

## What you get

**An indicator that is always right.** The status bar shows the instance you are pointed at
and its code version. Hand-edit `dw.json`, run `git checkout`, let another tool rewrite it —
the indicator updates immediately, no reload.

**Protected instances look different.** Flag your shared integration and QA boxes as
`protected`. They get a warning-coloured status bar and ask for confirmation before you switch
to them. An unrecognised hostname is marked too, since that usually means a hand edit nobody
remembers making.

**Passwords out of plaintext files.** Credentials go to your operating system's keychain via
VS Code's `SecretStorage`, keyed per `username@hostname`. You are asked once per instance.

**A sandbox list your team can share.** Commit a `sandboxes.json` next to `dw.json` and
everyone gets the same list. Personal sandboxes live in your home directory and merge on top,
so your own instances never need to go in the shared file.

## It works alongside Prophet, not instead of it

This extension does not upload cartridges, debug, or tail logs — [Prophet
Debugger](https://marketplace.visualstudio.com/items?itemName=SqrTT.prophet) owns those and
does them well. It only manages the connection target.

Prophet reads the address and password from `dw.json` when its uploads **start**, and keeps using
them. Change the file while it is uploading and your saves still go to the previous sandbox. So
when you switch, this extension:

1. stops Prophet's uploads before it writes `dw.json`;
2. shows a **Start uploading to uat** button;
3. checks that Prophet really started on the new sandbox when you press it.

It never starts uploads on its own, because Prophet replaces every cartridge on the sandbox when
it starts. The same happens if `dw.json` is changed by hand or by `git checkout`. If you do not
upload with Prophet, you see none of this.

## It works with Salesforce's own tools too

Salesforce's B2C CLI, MCP server and VS Code extension read `dw.json` differently. They can keep
several sandboxes in a `configs` list and use the one marked `"active": true`:

```json
{
  "hostname": "abcd-001.dx.commercecloud.salesforce.com",
  "configs": [
    { "name": "dev", "hostname": "abcd-001.dx.commercecloud.salesforce.com", "active": true },
    { "name": "uat", "hostname": "abcd-002.dx.commercecloud.salesforce.com" }
  ]
}
```

One switch updates both places, so every tool lands on the same sandbox. If something else leaves
them pointing at different ones, the status bar shows both, like `abcd-001 ≠ abcd-002`, until you
choose. The other spellings those tools accept, such as `server` and `codeVersion`, are
understood as well.

If your `configs` list has sandboxes this extension does not know, it offers once to add them. You
pick which. They go in your personal list and their passwords in your keychain.

Two things it cannot do anything about:

- Environment variables such as `SFCC_SERVER`, and a `.env` file, override `dw.json` in Salesforce's
  tools.
- Some tools read `dw.json` only once. The older `sfcc-dev-mcp` server stays on the previous
  sandbox until you restart it.

## Your `dw.json` survives intact

Real connection files carry `cartridge`, `client-id`, `client-secret`, `p12`, `self-signed`,
and vendor keys like `sitecode`. A switch changes the connection fields, marks the matching `configs` entry active, and changes
**nothing else** —
key order, indentation, line endings and the trailing newline are all preserved byte-for-byte.

## Designed for a locked-down work laptop

No admin rights. No native modules to compile. **No child processes and no network calls at
all** — nothing for EDR, AppLocker or PowerShell Constrained Language Mode to block. No
telemetry, no crash reporting, no update pings.

If your home directory is redirected to a network share, set `DW_JSON_MANAGER_HOME` to a local
directory.

## Getting started

1. Open a project containing a `dw.json`. The indicator appears, showing the instance you are
   already pointed at.
2. Click it. The first row offers to **save that sandbox to your list** — two questions, since
   the address and username are read from `dw.json`.
3. From then on the picker switches between saved sandboxes. You can also type an address or
   an on-demand id like `abcd-001` to switch straight away without saving it; it offers to
   save that afterwards too.

The extension ships with an empty list and no bundled hostnames.

### Sandbox list format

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

Two places a sandbox can be saved, and the extension asks which you want:

| | Where it lives | Who sees it |
|---|---|---|
| **Personal** | `~/.dw-json-manager/sandboxes.json` | every project on your machine, and only you |
| **This project** | `sandboxes.json` beside `dw.json` | this project only — your team too, if you commit it |

Choosing **This project** the first time creates the file, and the extension then asks what to
do about source control — see below.

Each row shows the file it will write to, so the choice is never a guess about what "personal"
and "project" mean. The folder button on the **Personal** row keeps that list somewhere else —
a local folder, when your home directory is on a slow or offline network share. It offers to
take the sandboxes already in it along, and leaves the old file on disk either way.

Project entries win on an id collision, so a team default cannot be silently shadowed by
something on your machine.

If your team has not adopted this extension yet, a project list is an untracked file sitting in
your changes. So choosing **This project** for the first time asks one more question, in the
same flow:

> **This project — what about source control?**
>
> 👁 **Keep it out of my changes** — *this clone only*
> Adds sandboxes.json to .git/info/exclude — private to your clone, and .gitignore is left alone
>
> ⎇ **Leave it visible** — *commit it when you like*
> sandboxes.json appears in Source Control like any other new file

It names the file it would write, because it is your repository. `.git/info/exclude` is git's
own place for per-clone ignore rules: never committed, never shared. `.gitignore` is left alone
on purpose — editing it would change a file the whole team pulls, which is the thing you are
avoiding. The file stays in your Explorer either way; what changes is whether it turns up in
Source Control. When the team adopts the extension, delete the line and commit the file.

## Finding things

Almost everything lives in the sandbox picker — click the status bar indicator.

- **A row** switches to that sandbox.
- **The pencil** on a row edits it.
- **The `⋯`** on a row opens the rest: Business Manager, the storefront, the logs, its
  storefront aliases, forgetting its stored password, removing it from your list.
- **Sites…** at the bottom of the picker manages the sites every sandbox can open. It
  sits there rather than on a row because it is not about one sandbox.
- **The key** in the picker's title bar updates or forgets Business Manager passwords.

The sandbox you are currently on is listed first and highlighted, so the row actions you
reach for most are at the top and pressing Enter on an unchanged picker moves you nowhere.

Everything is also in the command palette (`Ctrl+Shift+P`, type `SFCC`), which is the only
place **Show Diagnostics** lives.

## Commands

| Command | What it does |
|---|---|
| **SFCC Sandbox: Switch Sandbox** | Open the picker (also the status bar click action) |
| **SFCC Sandbox: Add Sandbox** | Save a new sandbox, choosing where the list is kept |
| **SFCC Sandbox: Add Sandboxes from dw.json** | Pick sandboxes from the file's `configs` list to save to your personal list |
| **SFCC Sandbox: Edit Sandbox** | Change one field of a saved sandbox (or click the pencil on any row of the picker) |
| **SFCC Sandbox: Remove Sandbox** | Remove an entry from a list |
| **SFCC Sandbox: Update or Forget Passwords** | Store a new password for an account or one sandbox, or forget the stored ones so each is asked for again |
| **SFCC Sandbox: Open Business Manager** | Open the active instance in your browser |
| **SFCC Sandbox: Open Storefront** | Open a storefront for the active instance |
| **SFCC Sandbox: Open Logs** | Open the active instance's WebDAV log directory |
| **SFCC Sandbox: Forget Stored Password for Active Sandbox** | Forget the keychain entry for the instance you are on |
| **SFCC Sandbox: Show Diagnostics** | A report you can paste into a bug report — hostnames and usernames are redacted, passwords never included |

## Opening an instance in the browser

The `⋯` on any sandbox row opens three things for **that** sandbox, not whichever one you
happen to be pointed at. All three are also in the command palette, where they act on the
instance you are currently on.

**Business Manager** and **the logs** need no setup — both live at a fixed path on every
instance, so the hostname is enough. The logs open the WebDAV directory listing, which is the
place to go when you want to see what files exist or download one whole; Prophet tails them
inside the editor and does that better.

**A storefront** takes two facts, and they belong in different places.

### Sites belong to the project

A site id means the same thing wherever the project is deployed: `RefArch` is `RefArch` on dev,
QA and staging. So the site list is declared once for the whole sandbox list and works on every
entry, unchanged:

```json
{
  "sites": ["RefArch", { "site": "RefArchGlobal", "label": "EU storefront" }],
  "sandboxes": [
    { "id": "dev", "hostname": "abcd-001.dx.commercecloud.salesforce.com" },
    { "id": "qa", "hostname": "abcd-002.dx.commercecloud.salesforce.com" }
  ]
}
```

Add one from **Sites…** at the bottom of the picker, or the first time you ask a row to
open a storefront. You are asked for the site id and, optionally, a name — `RefArchGlobal` says
little, "EU storefront" says what you are opening. Nothing asks you to confirm the save:
choosing to add a storefront is already the decision to keep it.

There is no per-sandbox site list, and nothing to reason about: every sandbox shows the same
sites, resolved against its own hostname.

### An alias belongs to one sandbox

An address does not travel. `https://dev-shop.example.com` is one box, and the same site on
staging answers somewhere else — so where an instance is reached through a configured domain,
that is an **alias**, set on that sandbox and always **against a site the project already
has**:

```json
{
  "sites": ["RefArch", "RefArchGlobal"],
  "sandboxes": [
    {
      "id": "dev",
      "hostname": "abcd-001.dx.commercecloud.salesforce.com",
      "aliases": { "RefArch": "https://dev-shop.example.com" }
    },
    { "id": "qa", "hostname": "abcd-002.dx.commercecloud.salesforce.com" }
  ]
}
```

Opening **RefArch** on `dev` goes to `https://dev-shop.example.com`. Opening it on `qa` — which
has no alias — builds the standard path on `qa`'s own hostname, as does **RefArchGlobal**
everywhere. Leave a sandbox's aliases empty and every site resolves the ordinary way.

Set them from **Storefront aliases…** on the row's `⋯` menu, from the **pencil** under
**Storefront aliases**, or as an optional step when adding a sandbox. All three open the same
list: every site with the address this sandbox answers on, or the standard one where it has
none. Choosing a site edits it and returns to the list, so a project with five sites takes one
visit rather than five. **Done** ends it, and blanking an address puts that site back on the
standard one.

Enter it in whichever form you have. Business Manager lists aliases as bare hosts under
**Merchant Tools → SEO → Aliases**, so `dev-shop.example.com` is accepted and stored as
`https://dev-shop.example.com` — the field shows you what it will save as you type. A scheme
or a path you type yourself is kept exactly as entered.

## Starting over

Your sandbox list is a plain file you own, so resetting it is a file operation — nothing in the
extension is hiding state somewhere else.

- **Clear one list:** replace its contents with `{ "sandboxes": [] }`, or delete the file. Both
  read as an empty list. `{}` on its own does not — the extension reports it as a file with no
  `"sandboxes"` array, because an empty object is more often a mistake than an intention.
- **Keep your sites, drop your sandboxes:** empty the `sandboxes` array and leave `sites` where
  it is. They are independent.
- **Which file:** the paths are shown on each row when you add a sandbox, and in **SFCC
  Sandbox: Show Diagnostics**. Personal is `~/.dw-json-manager/sandboxes.json`; a project list
  sits beside `dw.json`.

Emptying a list does **not** forget your stored passwords. Those live in your OS keychain, keyed
by `username@hostname`, and outlive any list that mentioned them — use **Update or Forget
Passwords → Forget all stored passwords** to clear them, which asks for confirmation and tells
you how many it found.

## Settings

All optional. The defaults suit most people.

| Setting | Default | What it does |
|---|---|---|
| `sfccSandboxSwitcher.statusBar.alignment` | `right` | Which side of the status bar the indicator sits on. Move it to `left` if your right side is crowded. |
| `sfccSandboxSwitcher.statusBar.priority` | `100` | Ordering within that side. Higher sits further left, and is less likely to be dropped when the bar runs out of room. |
| `sfccSandboxSwitcher.confirmProtectedSwitch` | `true` | Ask before switching to an instance flagged `protected`. |
| `sfccSandboxSwitcher.warnWhenDwJsonIsCommittable` | `true` | Warn when `dw.json` sits in a git repository with no `.gitignore` rule covering it. |
| `sfccSandboxSwitcher.sandboxListPath` | *(blank)* | Where your personal list is kept. Blank means `~/.dw-json-manager/sandboxes.json`. Set it if you keep the file elsewhere — the list is only read from a location the extension knows about. |

There is also an environment variable, `DW_JSON_MANAGER_HOME`, for machines where the home
directory is redirected to a network share.

## When your Business Manager password expires

Most teams authenticate to every sandbox with one Business Manager account, and most
employers expire it on a schedule. The key in the picker's title bar offers two ways through
that, because they fail differently rather than because one is better.

**Update password** asks what changed: the password for a Business Manager account, or one
sandbox on its own. A password belongs to an account rather than to an instance, so that is what
it names — if your team uses one account everywhere, rotating it is two questions, the account
and the new password. Sandboxes whose passwords have diverged are what the single-sandbox answer
is for. Each account row says how many instances it covers before you commit to it.

There is deliberately no "apply this to everything" spanning several accounts: one password
across different logins is right for nobody except by coincidence.

If the sandbox you are currently on is among those updated, `dw.json` is updated too, and you are
offered a button to restart Prophet's uploads so they use the new password. The catch is that it stores whatever you
typed without any way to check it — a typo becomes several instances that quietly fail to
upload.

**Forget all stored passwords** removes them instead, so the next switch to each sandbox asks
again. More typing, spread across the days you actually visit each instance, but it cannot
store a wrong value and it is the only option that copes with instances whose passwords have
diverged.

Worth knowing what it does and does not do: `dw.json` keeps the password it already has, and
Prophet read it from there, so uploads carry on using the old one until it is replaced. That
is true from the moment your password is rotated, before you run anything here. Because the
instance you are currently on is the one case a switch cannot fix, it offers to take the new
password straight away; every other sandbox asks on the next switch.

Each instance keeps its own keychain entry rather than sharing one. Writing the same value to
several entries costs nothing and means forgetting one instance does not forget the rest.

## Code version

Switching leaves `dw.json`'s `code-version` **alone** unless a sandbox explicitly declares
one, in your list or in the file's own `configs`. Which code version you deploy into is your decision, not a property of the instance you
happen to be pointed at, so nothing changes it behind your back. Set `codeVersion` on an entry
only for an instance that genuinely needs a different one — and nothing is validated, so if
the version does not exist, Prophet will tell you at upload time.

## One thing to be aware of

`dw.json` holds your Business Manager password in plaintext. That is the platform's interface
and no tool can change it — Prophet and everything else read it from there.

So **keep `dw.json` out of version control**. The extension warns you if it sits in a git
repository without a `.gitignore` rule covering it, and offers to add one.

## Reporting a problem

Use the **Q & A** tab on this page. Include the output of **SFCC Sandbox: Show Diagnostics** —
it is already redacted, so hostnames, usernames and paths are removed and passwords are never
included. That report usually answers the question on its own.

Please do not paste a real sandbox hostname or a password. The whole point of this extension is
that those stay on your machine.

## License

MIT
