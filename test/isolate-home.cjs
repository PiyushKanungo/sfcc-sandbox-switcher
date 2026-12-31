/**
 * Point the personal sandbox list at a throwaway directory for the whole run.
 *
 * Without this, `loadSandboxes` reads the developer's real
 * `~/.dw-json-manager/sandboxes.json` as the user-level list in every test. It passed on a
 * machine that had never used the product and would start failing the moment the author
 * dogfooded a release — the picker-ordering tests, "says so when there is nothing to edit"
 * and "does not force focus when the active host is not in the list" all assume the personal
 * list is empty. A suite that depends on the machine it runs on is not a suite you can
 * believe when it goes green.
 *
 * It also closes a hole in the "nothing was written" guarantees: `partial-flows` snapshots
 * `dw.json` and the project list, so a stray write into the personal list was invisible to
 * them. Now that list lives inside a temp directory that starts out empty.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

process.env['DW_JSON_MANAGER_HOME'] = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-test-home-'));

// Starting the extension looks for AI tools in the home directory and keeps their files up to
// date, so point that somewhere empty as well.
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-test-profile-'));
os.homedir = () => profile;
for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'COPILOT_HOME']) {
  delete process.env[name];
}
