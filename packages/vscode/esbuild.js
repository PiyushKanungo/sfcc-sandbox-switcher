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
  entryPoints: {
    extension: 'src/extension.ts',
    // Copied out of the extension and run on its own by AI tools.
    sandbox: 'src/ai/sandbox.ts',
    // Run by VS Code after the extension is gone.
    uninstall: 'src/ai/uninstall.ts',
  },
  bundle: true,
  // Read by src/ai/launcher.ts, so an older editor never replaces a newer `sandbox` command.
  banner: { js: `/* sfcc-sandbox-switcher ${require('./package.json').version} */` },
  outdir: 'dist',
  format: 'cjs',
  platform: 'node',
  // VS Code 1.75 ships Node 16, which is also the team's baseline.
  target: 'node16',
  // Provided by the VS Code runtime; must never be bundled.
  external: ['vscode'],
  // Prefer each dependency's ESM entry point.
  //
  // This is load-bearing, not a preference. `jsonc-parser`'s `main` is a UMD build whose
  // internal `require('./impl/format')` calls cannot be followed statically, so bundling it
  // silently produces a file that throws MODULE_NOT_FOUND on first load — which VS Code
  // surfaces as an extension stuck forever on "Activating...". The ESM entry uses static
  // imports and bundles correctly. Shipped 0.1.0 with this wrong; see the bundle smoke test.
  mainFields: ['module', 'main'],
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
