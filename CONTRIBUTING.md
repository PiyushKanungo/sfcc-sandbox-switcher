# Contributing

Thanks for taking a look. This is a small, deliberately boring codebase: plain TypeScript,
no framework, one runtime dependency.

## Getting set up

```bash
npm install
npm test
```

`npm test` builds first, because one of the tests loads the built bundle rather than the
source (see below).

| Command | What it does |
|---|---|
| `npm test` | Build, then run every test |
| `npm run typecheck` | Types only, no output |
| `npm run lint` | ESLint, type-aware |
| `npm run lint:fix` | Lint and fix what can be fixed |
| `npm run build` | Compile `core`, bundle the extension |
| `npm run package --workspace sfcc-sandbox-switcher` | Build the production bundle and write a `.vsix` |

## Running it

Press **F5**. That builds the extension and opens an Extension Development Host with it
loaded; `.vscode/launch.json` is committed so this works on a fresh clone.

Open a folder containing a `dw.json` inside that window. The extension looks at the workspace
folder you open, not at this repository, so it will find nothing until you do — the indicator
hides itself when there is no `dw.json`, which is the correct behaviour and looks identical to
being broken.

To try the packaged artifact rather than the source, build a `.vsix` with the `package` script
above and install it with `code --install-extension <file>.vsix --force`. That is worth doing
before any release: CI packages on every push, but installing is the only thing that proves the
result actually loads in a real editor.

Node 16.20 is the baseline — CI runs 16, 18 and 20, and the 16 job also runs on Windows and
macOS. Nothing may depend on a Node 18+ API.

## The rules that matter

Most of this codebase is ordinary. These few things are not, and a change that breaks one of
them is a bug even if every test passes.

**Never reconstruct `dw.json` — patch it.** Real connection files carry `cartridge`,
`client-id`, `p12`, `sitecode` and other keys this tool knows nothing about. Rebuilding the
object from known fields destroys them. All edits go through `jsonc-parser` so key order,
indentation, line endings and the trailing newline survive byte-for-byte.

**Write UTF-8 with no BOM.** Tools in this ecosystem call `JSON.parse` on raw bytes without
stripping one, so a BOM produces a syntax error far from its cause. Where a BOM must appear in
source, write it as the escape `\uFEFF` — never as a literal character, which is invisible and
can be silently stripped by another tool.

**Never echo a rejected value.** The picker accepts free text, so a mis-pasted clipboard can
put a password into a hostname field. An error message that helpfully quotes its input would
render that secret into a notification and from there into the editor's logs. Identify entries
by file, index, or id instead. There are canary tests for this; keep them passing.

**No child processes, no native modules, no network.** This tool is aimed at locked-down
corporate laptops where EDR or AppLocker blocks anything that shells out. A test asserts the
shipped bundle requires nothing beyond `vscode` and Node's `fs`, `os` and `path`.

**Test the bundle, not just the source.** Version 0.1.0 shipped completely broken while all
163 source-level tests passed: the bundler had inlined a dependency's UMD build, whose dynamic
`require()` calls could not be followed. `packages/vscode/test/bundle.test.ts` loads
`dist/extension.js` and activates it for exactly this reason.

## Keeping it publishable

No real hostnames, realms, usernames or passwords anywhere — not in code, tests, fixtures,
commit messages, or issues. Use `abcd-001` and `example.com`. A test greps the repository for
violations, but it cannot catch everything, and the commit history is permanent.

## Pull requests

Small and focused, with tests. Explain *why* in the commit message; the diff already says what.
