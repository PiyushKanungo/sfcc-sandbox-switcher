# SFCC Sandbox Switcher

[![CI](https://github.com/PiyushKanungo/sfcc-sandbox-switcher/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/PiyushKanungo/sfcc-sandbox-switcher/actions/workflows/ci.yml)
[![Version](https://vsmarketplacebadges.dev/version-short/piyushkanungo.sfcc-sandbox-switcher.svg?label=version)](https://marketplace.visualstudio.com/items?itemName=piyushkanungo.sfcc-sandbox-switcher)
[![Installs](https://vsmarketplacebadges.dev/installs-short/piyushkanungo.sfcc-sandbox-switcher.svg)](https://marketplace.visualstudio.com/items?itemName=piyushkanungo.sfcc-sandbox-switcher)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A VS Code extension that shows which Salesforce B2C Commerce sandbox your project uses, and switches
between sandboxes from the status bar or your AI tool.

[**Install from the Visual Studio Marketplace**](https://marketplace.visualstudio.com/items?itemName=piyushkanungo.sfcc-sandbox-switcher)
 · [User guide](docs/guide.md) · [Changelog](packages/vscode/CHANGELOG.md)

![Switching sandboxes from the status bar, then from an AI chat, with a protected sandbox asking for confirmation](https://raw.githubusercontent.com/PiyushKanungo/sfcc-sandbox-switcher-media/main/demo-0.8.0.gif)

## Overview

The `dw.json` file holds one sandbox at a time, and it is easy to upload to the wrong one without
noticing. The extension:

- shows the active sandbox and code version in the status bar;
- asks for confirmation before switching to a protected sandbox;
- keeps passwords and WebDAV access keys in the operating system's keychain;
- switches Prophet and Salesforce's B2C tools together, stops Prophet's uploads first, and shows when
  saved files start to upload again;
- lets AI tools check and switch the sandbox, with your permission;
- supports sandbox lists shared with a team, alongside personal ones.

It does not upload code. It works alongside [Prophet
Debugger](https://marketplace.visualstudio.com/items?itemName=SqrTT.prophet), which does.

See the [extension page](packages/vscode/README.md) for a quick start, commands and settings.

## Privacy and security

The extension makes no network requests and collects no telemetry. It changes only the connection
details in `dw.json`, and never includes a rejected value in an error message. The password or key in
use is stored in `dw.json` in plain text, because other tools read it from there, so keep that file out
of source control.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Repository structure

| Path | Contents |
|---|---|
| `packages/vscode` | The VS Code extension |
| `packages/core` | `dw.json` editing and sandbox lists, independent of VS Code |
| `schemas` | JSON Schema for `sandboxes.json` |
| `docs/guide.md` | User guide |
| `docs/release-test.md` | What to check by hand before a big release |
| `docs/PRD.md` | Product requirements and design decisions |

## Development

Requires Node.js 16.20 or later.

```bash
npm install
npm test
```

| Command | Description |
|---|---|
| `npm test` | Build and run all tests |
| `npm run typecheck` | Check types |
| `npm run lint` | Run ESLint |
| `npm run build` | Build the core package and the extension |

Every pull request, and every change to `main`, is checked on Windows, macOS and Linux.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open a pull request. To
report a problem or suggest a feature, [open an
issue](https://github.com/PiyushKanungo/sfcc-sandbox-switcher/issues). Do not include passwords, keys or
real sandbox addresses.

## Support this project

The extension is free. If it saves you time, you can [sponsor its
development](https://github.com/sponsors/PiyushKanungo) on GitHub.

## License

Licensed under the [MIT License](LICENSE).

This is an independent open source project. It is not affiliated with, endorsed by or supported by
Salesforce. Salesforce and Salesforce Commerce Cloud are trademarks of Salesforce, Inc. Other product
names belong to their owners.
