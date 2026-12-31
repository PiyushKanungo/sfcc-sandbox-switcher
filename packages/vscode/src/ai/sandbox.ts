/** Entry point of the `sandbox` command. Copied to `<home>/bin/sandbox.js` when connected. */

import * as path from 'path';
import { runCommand } from './command';

void runCommand(process.argv.slice(2), path.dirname(__dirname), process.cwd()).then(
  ({ code, text }) => {
    process.stdout.write(`${text}\n`);
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stdout.write(`The sandbox command failed: ${(error as Error).message}\n`);
    process.exitCode = 1;
  },
);
