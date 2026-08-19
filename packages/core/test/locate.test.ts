/**
 * The locator must agree with Prophet's rule (PRD §7): shallowest `dw.{json,js}` wins.
 * If we edited a different file than Prophet reads, the status bar would lie — which is
 * the exact failure this product exists to prevent.
 */

import * as path from 'path';
import { locateDwJson } from '../src/dwjson';
import { REALISTIC_DW_JSON, cleanupTempDirs, makeTempDir, writeFile } from './helpers';

afterAll(cleanupTempDirs);

describe('locateDwJson', () => {
  it('returns none when there is no connection file', () => {
    const dir = makeTempDir();
    writeFile(path.join(dir, 'package.json'), '{}\n');
    expect(locateDwJson(dir)).toEqual({ kind: 'none' });
  });

  it('finds a dw.json at the root', () => {
    const dir = makeTempDir();
    const file = writeFile(path.join(dir, 'dw.json'), REALISTIC_DW_JSON);
    expect(locateDwJson(dir)).toEqual({ kind: 'json', path: file });
  });

  it('takes the shallowest when several exist', () => {
    const dir = makeTempDir();
    const shallow = writeFile(path.join(dir, 'dw.json'), REALISTIC_DW_JSON);
    writeFile(path.join(dir, 'cartridges', 'dw.json'), REALISTIC_DW_JSON);
    writeFile(path.join(dir, 'a', 'b', 'dw.json'), REALISTIC_DW_JSON);

    expect(locateDwJson(dir)).toEqual({ kind: 'json', path: shallow });
  });

  it('descends when the only file is nested', () => {
    const dir = makeTempDir();
    const nested = writeFile(path.join(dir, 'projects', 'storefront', 'dw.json'), REALISTIC_DW_JSON);
    expect(locateDwJson(dir)).toEqual({ kind: 'json', path: nested });
  });

  it('ignores node_modules and .git', () => {
    const dir = makeTempDir();
    writeFile(path.join(dir, 'node_modules', 'pkg', 'dw.json'), REALISTIC_DW_JSON);
    writeFile(path.join(dir, '.git', 'dw.json'), REALISTIC_DW_JSON);
    expect(locateDwJson(dir)).toEqual({ kind: 'none' });
  });

  it('reports dw.js as detected but unwritable', () => {
    const dir = makeTempDir();
    const file = writeFile(path.join(dir, 'dw.js'), 'module.exports = { hostname: "x" };\n');
    expect(locateDwJson(dir)).toEqual({ kind: 'js-unwritable', path: file });
  });

  it('prefers dw.json over dw.js at the same depth', () => {
    const dir = makeTempDir();
    const json = writeFile(path.join(dir, 'dw.json'), REALISTIC_DW_JSON);
    writeFile(path.join(dir, 'dw.js'), 'module.exports = {};\n');
    expect(locateDwJson(dir)).toEqual({ kind: 'json', path: json });
  });

  it('prefers a shallow dw.js over a deeper dw.json, matching Prophet', () => {
    const dir = makeTempDir();
    const js = writeFile(path.join(dir, 'dw.js'), 'module.exports = {};\n');
    writeFile(path.join(dir, 'nested', 'dw.json'), REALISTIC_DW_JSON);
    expect(locateDwJson(dir)).toEqual({ kind: 'js-unwritable', path: js });
  });

  it('does not throw on an unreadable directory', () => {
    expect(() => locateDwJson(path.join(makeTempDir(), 'does-not-exist'))).not.toThrow();
  });
});
