# SFCC Sandbox Switcher user guide

Detailed help for each feature. For installation, commands and settings, see the
[extension page](../packages/vscode/README.md).

- [Find your way around](#find-your-way-around)
- [Use it with Prophet](#use-it-with-prophet)
- [Use it with Salesforce's tools](#use-it-with-salesforces-tools)
- [Let AI tools switch sandboxes](#let-ai-tools-switch-sandboxes)
- [Passwords and keys](#passwords-and-keys)
- [Code versions](#code-versions)
- [Change `dw.json` by hand](#change-dwjson-by-hand)
- [Sandbox lists](#sandbox-lists)
- [Open a sandbox in the browser](#open-a-sandbox-in-the-browser)
- [What a switch changes in `dw.json`](#what-a-switch-changes-in-dwjson)
- [Restricted work computers](#restricted-work-computers)
- [Reset the extension](#reset-the-extension)

## Find your way around

Most features are in the sandbox picker. To open it, select the active sandbox in the status bar.

- **A row** switches to that sandbox.
- **The pencil** on a row edits it. If it is the sandbox you are on, `dw.json` is updated too.
- **The `⋯`** on a row opens the rest: Business Manager, the storefront, the logs, its
  storefront aliases, passwords and keys, removing it from your list.
- **Sites…** at the bottom of the picker manages the sites every sandbox can open. It
  is not part of a row because it is not about one sandbox.
- **The key** in the picker's title bar opens your passwords and keys.

The active sandbox is listed first and highlighted, so pressing Enter without choosing another one
changes nothing.

Everything is also in the command palette (`Ctrl+Shift+P`, type `SFCC`). **Connect AI Tools**, **Add
Sandboxes from dw.json** and **Show Diagnostics** are only there.

## Use it with Prophet

This extension does not upload cartridges, debug or follow logs. [Prophet
Debugger](https://marketplace.visualstudio.com/items?itemName=SqrTT.prophet) does that. This extension
only manages which sandbox Prophet connects to.

Prophet reads the address and password from `dw.json` when its uploads **start**, and keeps using
them. Change the file while it is uploading and your saves still go to the previous sandbox. So
when you switch, this extension:

1. stops Prophet's uploads before it writes `dw.json`;
2. shows a **Start uploading to uat** button;
3. checks that Prophet really started on the new sandbox when you press it, and on the right code
   version once Prophet says which one it uses.

Prophet uploads every cartridge first, and does not notice files saved during that. The status bar
says **Wait before saving**, and then **Ready: saves now upload**. If a cartridge file changed too
early, you are told which one, so you can save it again. You see the same when Prophet starts by
itself, which it does as you open a project with uploads turned on. If you start it with its own
**Enable Upload** command, the messages begin when you save a file or have its output open.

If Prophet cannot connect, it tries a few times. You are told when it stops trying, and why: the
sign-in was not accepted, the code version does not exist, or the sandbox cannot be reached.

After a switch or any other change, the button can take about 12 seconds. Prophet needs a moment to
read the file, and started too early it would begin on the old sandbox or code version. Uploads only
continue once Prophet says that it is on the right sandbox.

It never starts uploads on its own, because Prophet replaces every cartridge on the sandbox when
it starts. The same happens if `dw.json` is changed by hand or by `git checkout`. If you do not
upload with Prophet, you see none of this.

## Use it with Salesforce's tools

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

There are three limitations:

- A sandbox chosen in the picker of Salesforce's VS Code extension applies to that workspace, and is
  used instead of the one in `dw.json`. The status bar cannot see that choice. To undo it, run **B2C DX:
  Follow Default Instance**.
- Environment variables such as `SFCC_SERVER`, and a `.env` file, override `dw.json` in Salesforce's
  tools.
- Some tools read `dw.json` only once. The older `sfcc-dev-mcp` server stays on the previous
  sandbox until you restart it.

## Let AI tools switch sandboxes

Working in a chat, you can ask which sandbox you are on, or be asked:

> **AI:** This needs checking on uat. You are on dev. Shall I switch?
> **You:** Yes
> **AI:** Switched. You are now on uat.

Once you have two sandboxes saved, the extension asks one question: may your AI tools do this? Say
**Yes** and start a new chat. That is the whole setup. To change your mind, run **SFCC Sandbox:
Connect AI Tools** and untick a tool.

**What Yes does.** It puts a small `sandbox` command in `~/.dw-json-manager/bin`, and adds a few
marked lines about it to your personal instruction file for each AI tool you use. Unticking a tool
takes its lines out again. Project files are never touched.

| Tool | File |
|---|---|
| Claude Code | `~/.claude/CLAUDE.md` |
| Codex | `~/.codex/AGENTS.md` |
| GitHub Copilot CLI | `~/.copilot/copilot-instructions.md` |
| Gemini CLI and Antigravity | `~/.gemini/GEMINI.md` |

**What the AI tool can do.** Two things, and you can type them in a terminal as well:

```
sandbox status          which sandbox this project uses, and the others available
sandbox switch <name>   switch to another saved sandbox, through VS Code
```

- The switch is done by this extension, with everything a normal switch does. Prophet's uploads are
  stopped first.
- **A protected sandbox always needs your click in VS Code**, even if you turned that question off
  for yourself. The command waits almost two minutes for it. If the AI tool has stopped waiting by
  then, nothing is switched.
- The command never shows a password or key. If a sandbox has none saved, you are sent to VS Code to
  switch to it once yourself.
- VS Code has to be open on the project.

**More than one editor.** VS Code, Cursor and similar editors on one computer share the command, and
the newest version is kept. Uninstalling this extension from one of them disconnects your AI tools in
all of them. Run **Connect AI Tools** in the other to set it up again.

**What to expect.** Your AI tool may ask before it runs the command. This was tested with Claude
Code. The others are set up the way their documentation describes, but have not been tested yet.
AI tools follow instructions most of the time, not always. One that edits `dw.json` directly skips
the question about protected sandboxes, though the status bar still shows where you ended up. These
lines also do not stop an AI tool from reading `dw.json`, which has your password in it.

## Passwords and keys

A sandbox accepts uploads with one of two things:

| | Your password | A WebDAV key |
|---|---|---|
| **What it is** | Your Business Manager password | An access key you make in Business Manager |
| **Works on** | Often every sandbox you use | One sandbox |
| **Runs out** | When your company says so | A year after you make it |

Once you make a WebDAV key on a sandbox, that sandbox stops accepting your password for uploads.
Your other sandboxes are not affected. If a sandbox uses a key, the key is what goes in the
`password` field of `dw.json`, so Prophet and the other tools need no changes.

The first time you switch to a sandbox you are asked which of the two it uses. After that,
everything is on one page: click the key in the picker's title bar, or run **SFCC Sandbox:
Passwords and Keys**.

If `dw.json` and your keychain hold different ones for the sandbox you are leaving, you are asked
which to keep.

**Your password changed?** Choose **Update** next to your username. You type the new password once
and choose which sandboxes use it. Sandboxes with a key are left out, because writing a password
over a key would break uploads there. A sandbox whose saved password differs from the rest starts
unticked, because it may really be a key.

**A key is running out?** Choose **Replace** next to that sandbox. You are reminded two weeks
before and again when it has passed. The date is counted from the day you saved the key here, so
the real one can be a little earlier.

**Saved a key as a password by mistake?** Choose **Add a key**, pick the sandbox, then **It
is already saved as my password**. The expiry date is not known for those.

**Making a key.** In the sandbox's Business Manager click your name, then **Manage Access Keys**, and
choose **WebDAV File Access and UX Studio**. Business Manager shows a key only once.

When you change the one for the sandbox you are on, `dw.json` is updated too, and you are offered a
button to restart Prophet's uploads. Nothing here can check that what you typed is right, so a typo
shows up as uploads that fail.

**Forget** removes a password or key from your keychain. `dw.json` keeps the copy it already has, so
uploads carry on with it until you replace it or switch.

## Code versions

Each sandbox keeps its own code version, so one never runs on the version of the sandbox you
used before it.

- **No version saved yet?** You are asked for it the first time you switch there, and only then.
- **Switching away from a sandbox with none saved?** The one in `dw.json` is saved for it, unless
  the sandbox is in a list you share with your team. Then you are asked when you come back.

The name is not checked. If the version does not exist, Prophet tells you when it uploads.

## Change `dw.json` by hand

Change the code version, username, upload address or password in the file, and you are asked
what to do with it:

- **Save** keeps it for the sandbox you are on. For a password you are asked whether it is your
  Business Manager password or a WebDAV key. Either one goes to your keychain, never to the list.
- **Use temporarily** leaves it in `dw.json` until you switch. After that the saved details are
  used again. To go back sooner, choose the same sandbox in the status bar. A temporary password
  is not kept anywhere, so keep your own copy of a key.

Change the address to one of your saved sandboxes and you are offered a proper switch to it, with
its saved username, password and code version. Say no and `dw.json` stays as you typed it. An
address that is not in your list can be added to it.

## Sandbox lists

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

Only `id` and `hostname` are needed. Saving to **This project** leaves out the username from your
`dw.json`, so each teammate signs in as themselves. The first time you switch to a sandbox without a
username, you are asked for yours. It is remembered on your computer, not in the list.

Choosing **This project** the first time creates the file, and the extension then asks what to
do about source control. See below.

Each row shows the file it will write to. The folder button on the **Personal** row keeps that list somewhere else, such as
a local folder when your home directory is on a slow or offline network share. It offers to
take everything already in it along, and leaves the old file on disk either way.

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
on purpose, because editing it would change a file the whole team shares. The file stays in your Explorer either way; what changes is whether it turns up in
Source Control. When the team adopts the extension, delete the line and commit the file.

## Open a sandbox in the browser

The `⋯` on any row opens Business Manager, the logs or a storefront for **that** sandbox. From the
command palette they open for the one you are on. Business Manager and the logs need no setup.

**A storefront needs a site id.** Add one from **Sites…** at the bottom of the picker, or the first
time you open a storefront. Sites belong to the project, so you add each one once and it works on
every sandbox.

**A sandbox with its own web address needs an alias.** Set it under **Storefront aliases…** on the
row's `⋯` menu. Business Manager lists these under **Merchant Tools → SEO → Aliases**, and
`dev-shop.example.com` is accepted as it is written there.

```json
{
  "sites": ["RefArch", { "site": "RefArchGlobal", "label": "EU storefront" }],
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

Here **RefArch** on `dev` opens `https://dev-shop.example.com`. On `qa`, which has no alias, it opens
the standard address, and so does **RefArchGlobal** on both.

## What a switch changes in `dw.json`

Real connection files carry `cartridge`, `client-id`, `client-secret`, `p12`, `self-signed`,
and vendor keys like `sitecode`. A switch changes the connection fields, marks the matching
`configs` entry active, and changes **nothing else**. Key order, indentation, line endings and the trailing newline all stay the same.

## Restricted work computers

The extension needs no administrator rights and no native modules, starts no other programs and makes
**no network requests**, so security tools such as EDR, AppLocker and PowerShell Constrained Language
Mode have nothing to block. It collects no telemetry or crash reports.

The `sandbox` command for AI tools is the one thing that runs outside VS Code. It exists only if you
say yes to it. If your company blocks scripts in your home folder, it will not run, and everything
else still works.

If your home directory is redirected to a network share, set `DW_JSON_MANAGER_HOME` to a local
directory.

## Reset the extension

Your sandbox list is a plain file you own, so resetting it only means editing that file.

- **Clear one list:** replace its contents with `{ "sandboxes": [] }`, or delete the file. Both
  read as an empty list. `{}` on its own does not: the extension reports that the file has no
  `"sandboxes"` array.
- **Keep your sites, drop your sandboxes:** empty the `sandboxes` array and leave `sites` where
  it is. They are independent.
- **Which file:** the paths are shown on each row when you add a sandbox, and in **SFCC
  Sandbox: Show Diagnostics**. Personal is `~/.dw-json-manager/sandboxes.json`; a project list
  sits beside `dw.json`.

Emptying a list does **not** forget your stored passwords and keys. Those live in your OS keychain
and outlive any list that mentioned them. The **Passwords and Keys** page shows the sandboxes in
your list, so forget them there **before** you empty it.
