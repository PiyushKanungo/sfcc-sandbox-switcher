# SFCC Sandbox Switcher

**Always know which SFCC sandbox you are uploading to. Switch instances in two clicks.**

Salesforce Commerce Cloud developers work against several sandboxes, but `dw.json` holds
exactly one. So everyone improvises the same workaround: a text file of hostnames and
passwords, copy-pasted whenever they switch.

The typing is the annoyance. The expense is **not knowing which sandbox you are on**.

Prophet uploads on save, silently, to whatever `dw.json` last said. Switch instances on
Friday, forget over the weekend, and Monday's work goes quietly onto the wrong box — invisible
until someone else notices broken code on a shared sandbox.

This extension puts the active sandbox in your status bar and makes switching a two-click
operation. It is a guardrail that happens to also save the typing.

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

Prophet re-reads `dw.json` when it changes, so switching takes effect immediately. No restart,
no reload, no configuration linking the two.

## Your `dw.json` survives intact

Real connection files carry `cartridge`, `client-id`, `client-secret`, `p12`, `self-signed`,
and vendor keys like `sitecode`. A switch changes the connection fields and **nothing else** —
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

Project list: `sandboxes.json` next to `dw.json`, committed. Personal list:
`~/.dw-json-manager/sandboxes.json`. Project entries win on id collision.

## Finding things

Almost everything lives in the sandbox picker — click the status bar indicator.

- **A row** switches to that sandbox.
- **The pencil** on a row edits it.
- **The `⋯`** on a row opens the rest: Business Manager, the storefront, the logs, forgetting
  its stored password, removing it from your list.
- **Storefronts…** at the bottom of the picker manages the sites every sandbox can open. It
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
| **SFCC Sandbox: Edit Sandbox** | Change one field of a saved sandbox (or click the pencil on any row of the picker) |
| **SFCC Sandbox: Remove Sandbox** | Remove an entry from a list |
| **SFCC Sandbox: Update or Forget Passwords** | Store a new password for an account or one sandbox, or forget the stored ones so each is asked for again |
| **SFCC Sandbox: Open Business Manager** | Open the active instance in your browser |
| **SFCC Sandbox: Open Storefront** | Open a storefront for the active instance |
| **SFCC Sandbox: Open Logs** | Open the active instance's WebDAV log directory |
| **SFCC Sandbox: Clear Stored Password for Active Sandbox** | Forget a keychain entry |
| **SFCC Sandbox: Show Diagnostics** | A report you can paste into a bug report — hostnames and usernames are redacted, passwords never included |

## Opening an instance in the browser

The `⋯` on any sandbox row opens three things for **that** sandbox, not whichever one you
happen to be pointed at.

**Business Manager** and **the logs** need no setup — both live at a fixed path on every
instance, so the hostname is enough. The logs open the WebDAV directory listing, which is the
place to go when you want to see what files exist or download one whole; Prophet tails them
inside the editor and does that better.

**A storefront** needs one thing the hostname cannot supply. An instance hosts as many sites as
the project defines, and their ids are only discoverable through an authenticated API call this
extension does not make — so the first time you ask, it asks you.

It asks **once**. A project's sites are a property of the project, not of the box it is
deployed to: `RefArch` is `RefArch` on dev, QA and staging. So the answer is stored once for the
whole list and every sandbox inherits it:

```json
{
  "sites": ["RefArch", { "site": "RefArchGlobal", "label": "EU storefront" }],
  "sandboxes": [
    { "id": "dev", "hostname": "abcd-001.dx.commercecloud.salesforce.com" },
    { "id": "qa", "hostname": "abcd-002.dx.commercecloud.salesforce.com" }
  ]
}
```

A storefront is either a **site id** or a **full URL**, and the extension asks which you are
entering rather than leaving you to guess what one box wants. A site id becomes the generic
storefront path on whichever instance you open it from; a URL is opened exactly as written,
which is what a site on its own domain needs.

You can **name** one. `RefArchGlobal` says little and a URL says less, so the last step offers
an optional label — that is what the picker shows, with the underlying site id beside it.
Leave it blank and the site id is used as-is.

Nothing asks you to confirm the save. Choosing to add a storefront is already the decision to
keep it.

**To add or remove them**, use **Storefronts…** at the bottom of the sandbox picker. It is
there rather than on a sandbox's `⋯` menu because the list is not about one sandbox — the same
reason the password key sits in the title bar. Opening a storefront stays on the row, since
that part genuinely is per-sandbox: it opens on that instance.

### Aliases, and anything else that belongs to one instance

A site id and an alias are different kinds of fact. `RefArch` is `RefArch` wherever the project
is deployed, so it is shared. A domain is not: `shop.example.com` is one box, and dev's alias is
a different host entirely — a shared URL would mean the row for `qa` opening production.

So the kind you pick decides where it is saved, and the prompt says so as you pick it:

| You enter | Saved to | Because |
|---|---|---|
| **Site id** | the whole list | it means the same thing on every instance |
| **Full URL** | that sandbox only | a domain resolves to exactly one |

A sandbox's own storefronts are shown **in addition to** the shared ones, not instead of them,
so adding dev's alias does not hide the project's sites on dev:

```json
{
  "sites": ["RefArch", { "site": "RefArchGlobal", "label": "EU storefront" }],
  "sandboxes": [
    {
      "id": "dev",
      "hostname": "abcd-001.dx.commercecloud.salesforce.com",
      "sites": [{ "site": "https://dev-shop.example.com", "label": "Dev storefront" }]
    },
    { "id": "qa", "hostname": "abcd-002.dx.commercecloud.salesforce.com" }
  ]
}
```

`dev` offers three storefronts — its own domain, plus both shared site ids, with its own marked
as *this sandbox*. `qa` offers the two shared ones, resolved against its own hostname. Naming a
shared site in a sandbox's own list refines it rather than duplicating it, so one instance can
give a site a different label or reach it through a different address.

The **pencil** on a row, under **Storefronts**, edits that sandbox's own list directly —
including **Remove all of this sandbox's own storefronts**, which leaves the shared ones in
place.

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

If the sandbox you are currently on is among those updated, `dw.json` is updated too, so
uploads keep working without switching away and back. The catch is that it stores whatever you
typed without any way to check it — a typo becomes several instances that quietly fail to
upload.

**Forget all stored passwords** removes them instead, so the next switch to each sandbox asks
again. More typing, spread across the days you actually visit each instance, but it cannot
store a wrong value and it is the only option that copes with instances whose passwords have
diverged.

Worth knowing what it does and does not do: `dw.json` keeps the password it already has, and
Prophet reads it from there — so uploads carry on using the old one until it is replaced. That
is true from the moment your password is rotated, before you run anything here. Because the
instance you are currently on is the one case a switch cannot fix, it offers to take the new
password straight away; every other sandbox asks on the next switch.

Each instance keeps its own keychain entry rather than sharing one. Writing the same value to
several entries costs nothing and means forgetting one instance does not forget the rest.

## Code version

Switching leaves `dw.json`'s `code-version` **alone** unless a sandbox explicitly declares
one. Which code version you deploy into is your decision, not a property of the instance you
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
