// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * Type-aware linting, because the rules worth having here need types: a floating promise in a
 * command handler swallows the error, and an unchecked `any` from the VS Code API defeats the
 * point of writing this in TypeScript at all.
 *
 * Style is left to the formatter and to review. These rules are for correctness.
 */
export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/*.vsix',
      'packages/vscode/esbuild.js',
      'jest.config.cjs',
      'test/isolate-home.cjs',
      'eslint.config.mjs',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,

  {
    languageOptions: {
      parserOptions: {
        // The spec configs are listed explicitly because they are the only ones that
        // include `test/`; the build configs deliberately exclude it so `dist/` holds
        // shipped code only.
        project: [
          './packages/core/tsconfig.spec.json',
          './packages/vscode/tsconfig.spec.json',
        ],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // An unhandled rejection inside a command handler is invisible to the user: VS Code
      // logs it to a channel nobody opens. Every promise is awaited or explicitly voided.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',

      // Unused code is the thing this audit exists to prevent accumulating.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],

      // Prefer the narrower construct where it is available.
      '@typescript-eslint/prefer-nullish-coalescing': 'error',
      '@typescript-eslint/prefer-optional-chain': 'error',

      // Off deliberately: implementing an async interface without awaiting anything is
      // normal and correct — MemoryCredentialStore holds a Map, and the VS Code API it
      // stands in for is asynchronous. Flagging that would push us toward fake awaits.
      '@typescript-eslint/require-await': 'off',

      // Template literals stringify anything; this catches `${someObject}` rendering as
      // "[object Object]" in a message shown to a user.
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: true },
      ],
    },
  },

  {
    // The test double deliberately mirrors an untyped external API, and must match its
    // async signatures even where it has nothing to await.
    files: ['packages/*/test/**/*.ts'],
    rules: {
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
);
