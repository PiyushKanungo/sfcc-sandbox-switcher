# SFCC Sandbox Switcher

See which Salesforce B2C Commerce sandbox your project uses, and switch between sandboxes from the VS
Code status bar or your AI tool.

The `dw.json` file holds one sandbox at a time, and it is easy to upload to the wrong one without
noticing. This extension always shows the active sandbox, switches your tools together, and keeps
your passwords and keys in your operating system's keychain.

![Switching sandboxes from the status bar, then from an AI chat, with a protected sandbox asking for confirmation](https://raw.githubusercontent.com/PiyushKanungo/sfcc-sandbox-switcher-media/main/demo-0.8.0.gif)

## Quick start

1. Install the extension and open a project that contains a `dw.json` file. The active sandbox appears
   in the status bar.
2. Select it, then choose the first row to save that sandbox to your list.
3. Choose **Add a sandbox…** in the same list to add others. To switch, select the status bar item and pick one.

You can also type an address, or a sandbox ID such as `abcd-001`, to switch without saving it first.

## Features

- **Active sandbox in the status bar.** Shows the sandbox and code version, and follows changes made to
  `dw.json` by hand, by Git or by another tool.
- **Protected sandboxes.** Mark shared sandboxes as protected to give them a warning color and ask for
  confirmation before each switch.
- **Passwords and keys in the keychain.** Stores Business Manager passwords and WebDAV access keys with
  VS Code's `SecretStorage`, and reminds you before a key expires.
- **One switch for every tool.** Updates `dw.json` for Prophet and for Salesforce's B2C CLI, MCP server
  and VS Code extension.
- **Safer Prophet uploads.** Stops uploads before a switch, restarts them when you choose, and shows
  when saved files start to upload.
- **AI tools.** Lets Claude Code, Codex, GitHub Copilot CLI, Gemini CLI and Antigravity check and switch
  the sandbox, with your permission.
- **Shared sandbox lists.** Share a list with your team through source control, and keep personal
  sandboxes separate.
- **Quick links.** Opens Business Manager, logs or a storefront for any sandbox in your list.

## Use it with Prophet

This extension does not upload code. [Prophet
Debugger](https://marketplace.visualstudio.com/items?itemName=SqrTT.prophet) does that, and keeps using
the details it started with even after `dw.json` changes. When you switch:

1. Prophet's uploads are stopped, so nothing more is sent to the previous sandbox.
2. Choose **Start uploading** to start them on the new one. Prophet then replaces all your cartridges
   on that sandbox.
3. Wait until the status bar says **Ready: saves now upload**. Files saved before that may be missed,
   and are listed for you to save again.

After a change to only the code version, password or key, starting takes about 12 seconds, because
Prophet has to read the new details first. [Learn more](https://github.com/PiyushKanungo/sfcc-sandbox-switcher/blob/main/docs/guide.md#use-it-with-prophet)

## Use it with AI tools

When you have saved two sandboxes, the extension asks whether your AI tools may check and switch them.
If you agree, it installs a small `sandbox` command and adds a short, marked note to each tool's personal
instruction file. Start a new chat for it to take effect.

- Protected sandboxes always need your confirmation in VS Code.
- The command never shows a password or key.
- To change your choice, run **SFCC Sandbox: Connect AI Tools**.

This has been tested with Claude Code. The other tools are set up according to their documentation and
have not been tested yet. An AI tool that can read your files can also read `dw.json`.
[Learn more](https://github.com/PiyushKanungo/sfcc-sandbox-switcher/blob/main/docs/guide.md#let-ai-tools-switch-sandboxes)

## Commands

Open the Command Palette (`Ctrl+Shift+P`, or `Cmd+Shift+P` on macOS) and type `SFCC`.

| Command | What it does |
|---|---|
| **SFCC Sandbox: Switch Sandbox** | Choose a sandbox. Same as selecting the status bar item |
| **SFCC Sandbox: Add Sandbox** | Save a new sandbox, choosing where the list is kept |
| **SFCC Sandbox: Add Sandboxes from dw.json** | Pick sandboxes from the file's `configs` list to save to your personal list |
| **SFCC Sandbox: Edit Sandbox** | Change one field of a saved sandbox (or click the pencil on any row of the picker) |
| **SFCC Sandbox: Remove Sandbox** | Remove an entry from a list |
| **SFCC Sandbox: Passwords and Keys** | See what each sandbox signs in with, and update, replace or forget it |
| **SFCC Sandbox: Open Business Manager** | Open the active sandbox in your browser |
| **SFCC Sandbox: Open Storefront** | Open a storefront for the active sandbox |
| **SFCC Sandbox: Open Logs** | Open the active sandbox's WebDAV log directory |
| **SFCC Sandbox: Forget Stored Password or Key for Active Sandbox** | Remove what is stored for the active sandbox from the keychain |
| **SFCC Sandbox: Connect AI Tools** | Choose which AI tools can check and switch your sandbox, or disconnect them |
| **SFCC Sandbox: Show Diagnostics** | A report you can paste into a bug report. Hostnames, usernames and code versions are redacted, and passwords and keys are never included |

## Settings

All settings are optional.

| Setting | Default | What it does |
|---|---|---|
| `sfccSandboxSwitcher.statusBar.alignment` | `right` | Side of the status bar where the active sandbox appears: `left` or `right`. |
| `sfccSandboxSwitcher.statusBar.priority` | `100` | Position on that side. Items with a higher number are further left. |
| `sfccSandboxSwitcher.confirmProtectedSwitch` | `true` | Ask before switching to a protected sandbox. A switch by an AI tool always asks. |
| `sfccSandboxSwitcher.warnWhenDwJsonIsCommittable` | `true` | Warn when `dw.json` is in a Git repository with no `.gitignore` rule covering it. |
| `sfccSandboxSwitcher.sandboxListPath` | *(empty)* | Location of your personal sandbox list. When empty, `~/.dw-json-manager/sandboxes.json` is used. |

If your home directory is on a network share, set the `DW_JSON_MANAGER_HOME` environment variable to
a local directory.

## Privacy and security

- The extension makes no network requests and collects no telemetry.
- Passwords and keys are stored in your operating system's keychain. The one in use is also in
  `dw.json` in plain text, because Prophet and other tools read it from there.
- **Keep `dw.json` out of source control.** The extension warns you when Git could commit it, and offers
  to add it to `.gitignore`.
- A switch changes only the connection details in `dw.json`. Everything else in the file stays the same.

For details, see the [security policy](https://github.com/PiyushKanungo/sfcc-sandbox-switcher/blob/main/SECURITY.md).

## Requirements

- VS Code 1.75 or later
- A project with a `dw.json` file. A `dw.js` file is detected, but cannot be changed.

## Documentation and support

- [User guide](https://github.com/PiyushKanungo/sfcc-sandbox-switcher/blob/main/docs/guide.md): sandbox lists, passwords and keys, code versions, storefronts, and more
- [Changelog](https://github.com/PiyushKanungo/sfcc-sandbox-switcher/blob/main/packages/vscode/CHANGELOG.md)
- [Report a problem or request a feature](https://github.com/PiyushKanungo/sfcc-sandbox-switcher/issues).
  Include the output of **SFCC Sandbox: Show Diagnostics**, and never post a password, key or real
  sandbox address.

## Support this project

The extension is free. If it saves you time, you can [sponsor its
development](https://github.com/sponsors/PiyushKanungo) on GitHub.

## License

[MIT](https://github.com/PiyushKanungo/sfcc-sandbox-switcher/blob/main/LICENSE)

This is an independent open source project. It is not affiliated with, endorsed by or supported by
Salesforce. Salesforce and Salesforce Commerce Cloud are trademarks of Salesforce, Inc. Other product
names belong to their owners.
