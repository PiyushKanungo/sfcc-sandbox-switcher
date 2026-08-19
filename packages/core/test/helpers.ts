/**
 * Test helpers. Fixtures are generated in a temp directory rather than committed, so the
 * repository can never accumulate a file that looks like a real connection (PRD §8).
 *
 * Every hostname here is a placeholder: `abcd-001` style realms and `example.com`.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** Create an isolated temp directory that is removed when the test run ends. */
export function makeTempDir(prefix = 'dwjm-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporaryDirectories.push(dir);
  return dir;
}

const temporaryDirectories: string[] = [];

export function cleanupTempDirs(): void {
  for (const dir of temporaryDirectories.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Write a file, creating parent directories as needed. Returns the path. */
export function writeFile(filePath: string, contents: string): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents, 'utf8');
  return filePath;
}

/**
 * A realistic `dw.json`: the four connection keys plus the vendor and platform keys that
 * real files carry and that R8 must preserve.
 */
export const REALISTIC_DW_JSON = [
  '{',
  '  "hostname": "abcd-001.dx.commercecloud.salesforce.com",',
  '  "username": "first.last@example.com",',
  '  "password": "old-password",',
  '  "code-version": "version1",',
  '  "cartridge": ["app_storefront", "int_vendor"],',
  '  "client-id": "00000000-0000-0000-0000-000000000000",',
  '  "client-secret": "placeholder-secret",',
  '  "self-signed": false,',
  '  "sitecode": "RefArch",',
  '  "p12": {',
  '    "path": "certs/client.p12",',
  '    "passphrase": "placeholder-passphrase"',
  '  }',
  '}',
  '',
].join('\n');
