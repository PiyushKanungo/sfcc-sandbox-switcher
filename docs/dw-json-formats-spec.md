# Step 1 spec: understand every common `dw.json`

Status: built, not released. Researched 2026-12-31 from source code, then checked the same day
against the real tools (see "Tested with the real tools").

## Goal

After a switch, every tool that reads `dw.json` points at the same sandbox, and our status bar
names that sandbox. Today this is only true for the simple, single-sandbox file.

## What each tool reads

| Tool | Top-level fields | `configs` list | Other spellings |
| --- | --- | --- | --- |
| Prophet 1.4.81 | yes | ignored | `version` when `code-version` is missing or empty |
| Salesforce B2C tools (CLI, MCP, VS Code) | only if no entry is active | the first entry with `"active": true` wins | see below |
| `sfcc-ci` | yes | no handling found | none found |
| `sfcc-dev-mcp` (archived) | yes | no handling found | none found |

Salesforce details that matter:

- It accepts `code-version` and `codeVersion`, and `server` for `hostname`. For the WebDAV host it
  accepts `webdav-hostname`, `webdavHostname`, `webdav-server`, `secure-server`, `secureHostname`.
- If two spellings of one field are present, the **first in the file** wins.
- Entries stand alone. They do not inherit top-level fields.
- With no active entry, a top level marked `"active": false` is skipped.
- Looking up a sandbox by name checks the top level before the list.
- It reads only `dw.json` in the project folder. We and Prophet also search subfolders.
- Environment variables such as `SFCC_SERVER`, and `.env`, override the file.

Prophet 1.4.81 also offers `.env` files as a "site context", but uses `dw.json` unless the developer
picks another one in its status bar item. If they do, it ignores `dw.json` and so ignores us. Its
public source is still at 1.3.22, so check the published extension, not the repository.

## What was wrong before this work

0. **Prophet keeps uploading to the old sandbox. Most serious, and affects simple files.** Its
   uploader reads `dw.json` once, when it starts. After a switch, saved files still go to the
   previous sandbox until uploads are restarted. Our README says "switching takes effect
   immediately. No restart", which is wrong for Prophet 1.4.81.
1. **Only a `configs` list:** we show "No sandbox". A switch adds top-level fields, but Salesforce's
   tools stay on the active entry.
2. **Top level plus an active entry:** we show the top level while Salesforce's tools use the entry.
   After a switch, Prophet and Salesforce's tools can be on different sandboxes.
3. **Named top level:** a switch changes the address but keeps the name. Asking Salesforce's CLI for
   `dev` could then reach UAT.
4. **Old WebDAV host left behind:** we never touch `webdav-hostname`, so after a switch Salesforce's
   tools can still use the previous sandbox for file access. This affects simple files too.
5. **Other spellings:** `server` shows as "No sandbox". With `codeVersion`, we add a second field
   and Salesforce's tools keep using the old one.

## Reading rules

1. Accept all the spellings above; first in the file wins, as Salesforce does.
2. Work out two answers: what top-level readers see, and what Salesforce's tools see.
3. If they agree, show that sandbox. If they differ, show a warning naming both and offer to fix it
   by switching. Never silently pick one.
4. A malformed entry is reported without repeating its values, and does not hide the others.

## Writing rules

One switch is one write. Everything not listed here stays byte for byte as it was.

1. **Top level:** always write the target's hostname, username and password, for Prophet.
2. **Target is in `configs`** (matched by hostname): set that entry active and every other active
   flag to `false`. Replace its username and password only if it already has those fields; never
   add a password to an entry that lacks one.
3. **Target is not in `configs`:** set every active flag in the list to `false`, so the top level
   is used. Do not add an entry.
4. **Top level has `"active": false`:** set it to `true` when rule 3 applies.
5. **Code version:** use our saved one, else the matching entry's own, else keep the current one.
   The top level and the active entry must end up with the same value.
6. **WebDAV host:** write the target's if known, otherwise remove the old one. If the old one is not
   saved in our list, offer to save it first, because removing it would lose it.
7. **Top-level `name`:** remove it when it no longer matches, so a lookup by name fails instead of
   reaching the wrong sandbox. If the top level is the only copy of that sandbox, offer to save it
   first.
8. **Spellings:** when changing a field, leave one copy, in the spelling every tool reads
   (`hostname`, `code-version`, `webdav-hostname`).
9. Other fields such as `client-id`, `certificate` and `safety` are never changed. Consequence: in a
   file without a matching entry, the old `client-id` stays in use.

If two entries share the target's hostname, prefer the one already active, then the one with the same
username, then the first.

## Prophet uploads after a switch

1. If Prophet is installed and active, and its uploads are on, run its own
   `extension.prophet.command.disable.upload` command **before** writing `dw.json`. A saved file then
   goes nowhere instead of to the wrong sandbox.
2. After the write, say "Prophet uploads are stopped" with a **Start uploading to UAT** button, which
   runs `extension.prophet.command.enable.upload`.
3. Never start uploads automatically: starting them replaces every cartridge on the new sandbox.
   For a protected sandbox, say so in the button's confirmation.
4. If `dw.json` is changed by something else, show the same message.
5. If the command is missing or fails, tell the developer to run "Prophet: Clean Project/Upload all".
6. Correct the README now, whatever else is built.

Prophet 1.4.81 has a language model tool, `sfcc_upload_status`, that returns its recent messages. It
shows whether stopping really stopped something, and which address uploads started on. Older versions
lack it, and then the message says "If Prophet was uploading".

Starting too soon after the write starts on the **old** sandbox: Prophet waits a second and then
searches the project before it has the new address. So wait first, check the reported address, and if it
is wrong stop, wait and try again.

## Import

- When `configs` holds sandboxes we do not know, offer once per project to add them. Never automatic.
- Show a checklist with names and addresses, never passwords.
- Add to the **personal** list only. The project list is committed to git.
- Copy passwords into the keychain. If one is already stored and differs, ask which to keep.
- Entries with Salesforce `safety` settings are pre-ticked as protected.
- Unnamed entries use their short address as the name. Known addresses are skipped.
- Then ask **separately** whether to remove the plain-text passwords of sandboxes not in use. Say
  plainly that Salesforce's tools will then need another sign-in for those.

## Not included

- Editing or creating `configs` entries, OAuth, SCAPI or MRT settings.
- Reading `.env` or environment variables. The README should say that they override the file.
- `dw.js` files, which stay read-only as now.

## Tests before release

- Every format above, before and after a switch, checked against both reading rules.
- Switching A to B to A restores the same sandbox for both kinds of reader.
- Untouched text is byte-identical: comments, CRLF, tabs, odd key order.
- Duplicate spellings, several active entries, unnamed entries, `configs` empty or not a list.
- No password appears in any message, list file or log.
- Repeat the real-tool tests below with the finished build.
- A file saved straight after a switch never reaches the old sandbox.
- Every CI step locally.

## Tested with the real tools

Run on Windows in a throwaway VS Code 1.148.0 profile, with fake sandboxes. "Proposed" files were
written by a test script that follows the rules above, before the code existed.

| Tool | Result |
| --- | --- |
| Salesforce CLI 2.19.0 | Problems 1 to 5 all reproduced. The proposed rules fixed all six sample files. |
| Salesforce VS Code extension 1.12.0 | Stayed on `qa` after our switch to `uat`. Followed with the proposed rules, without a restart. |
| Salesforce MCP 3.20.0 | Followed a switch on its next call, without a restart, for settings and logs. |
| `sfcc-dev-mcp` 1.1.0 | Did **not** follow. It kept asking the old sandbox for logs until restarted. |
| Prophet 1.4.81 | After a switch, a saved file was uploaded to the **old** sandbox. Stopping uploads prevented it, and starting them again used the new one. |

The finished build was then checked the same way:

- **Prophet and our extension in a real VS Code window**, driving our own picker and button. Before the
  switch a save reached STAGING. After it, a save reached nobody. After pressing the button, the
  upload and later saves reached DEV. Switching back and pressing the button at once reached STAGING.
- **Salesforce CLI**, on all six sample files written by the finished code: every one followed.

The Prophet upload tests used two local fake servers, so the destination was observed, not inferred.

Not tested: a real sandbox, macOS, a very large project, Prophet's debugger and log viewer, and uploads
by Salesforce's extension.

## Sources

- `SalesforceCommerceCloud/b2c-developer-tooling`: `packages/b2c-tooling-sdk/src/config/`
  (`dw-json.ts`, `mapping.ts`, `sources/dw-json-source.ts`, `sources/env-source.ts`)
- `SqrTT/prophet`: `src/lib/FileHelper.ts`, `src/server/WebDav.ts`, `src/server/uploadServer.ts`
- `SalesforceCommerceCloud/sfcc-ci`: `lib/dwjson.js` (searched, not read in full)
- `taurgis/sfcc-dev-mcp`: `src/config/` (searched, not read in full)
