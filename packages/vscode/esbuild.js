/**
 * Bundle the extension into a single CommonJS file.
 *
 * Bundling matters here beyond size: it inlines `@dw-json-manager/core` and `jsonc-parser`,
 * so the packaged extension has no runtime `node_modules` to install and nothing to resolve
 * at load time. On a managed laptop that is one less thing to go wrong.
 */

const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/**
 * The JSON Schema is authored once at the repository root and consumed by both the CLI docs
 * and the extension's `jsonValidation` contribution. Manifest paths are relative to the
 * extension root, so it is copied in rather than referenced across packages.
 */
function copySchema() {
  const source = path.join(__dirname, '..', '..', 'schemas', 'sandboxes.schema.json');
  const targetDir = path.join(__dirname, 'schemas');
  fs.mkdirSync(targetDir, { recursive: true });
  fs.copyFileSync(source, path.join(targetDir, 'sandboxes.schema.json'));
}

/** vsce looks for the licence in the extension root, but it is owned by the repository root. */
function copyLicense() {
  fs.copyFileSync(
    path.join(__dirname, '..', '..', 'LICENSE'),
    path.join(__dirname, 'LICENSE'),
  );
}

/** @type {import('esbuild').BuildOptions} */
const options = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  format: 'cjs',
  platform: 'node',
  // VS Code 1.75 ships Node 16, which is also the team's baseline.
  target: 'node16',
  // Provided by the VS Code runtime; must never be bundled.
  external: ['vscode'],
  sourcemap: !production,
  minify: production,
  logLevel: 'info',
};

async function main() {
  copySchema();
  copyLicense();

  if (watch) {
    const context = await esbuild.context(options);
    await context.watch();
    return;
  }
  await esbuild.build(options);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
