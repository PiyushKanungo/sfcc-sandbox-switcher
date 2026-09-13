/** @type {import('jest').Config} */
module.exports = {
  projects: [
    {
      displayName: 'core',
      preset: 'ts-jest',
      testEnvironment: 'node',
      rootDir: 'packages/core',
      roots: ['<rootDir>/test'],
      setupFiles: ['<rootDir>/../../test/isolate-home.cjs'],
      testMatch: ['<rootDir>/test/**/*.test.ts'],
      transform: {
        '^.+\\.ts$': [
          'ts-jest',
          { tsconfig: '<rootDir>/tsconfig.spec.json' },
        ],
      },
    },
    {
      displayName: 'vscode',
      preset: 'ts-jest',
      testEnvironment: 'node',
      rootDir: 'packages/vscode',
      roots: ['<rootDir>/test'],
      setupFiles: ['<rootDir>/../../test/isolate-home.cjs'],
      testMatch: ['<rootDir>/test/**/*.test.ts'],
      // The extension imports `vscode`, which only exists inside the editor. Tests supply a
      // stand-in so the real activation path can run in a plain Node process.
      moduleNameMapper: {
        '^vscode$': '<rootDir>/test/vscode-mock.ts',
      },
      transform: {
        '^.+\\.ts$': [
          'ts-jest',
          { tsconfig: '<rootDir>/tsconfig.spec.json' },
        ],
      },
    },
  ],
};
