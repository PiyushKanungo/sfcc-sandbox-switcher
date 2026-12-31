/**
 * Run by VS Code after the extension is uninstalled, outside the editor.
 *
 * Without this, AI tools would go on being told about a command that no longer works. Sandbox
 * lists are left alone, because they are the person's own.
 */

import { userConfigDir } from '@dw-json-manager/core';
import { findAiTools, removeInstructions } from './instructions';
import { removeLauncher } from './launcher';

for (const tool of findAiTools()) {
  try {
    removeInstructions(tool);
  } catch {
    // One unusual file must not keep the others from being cleaned.
  }
}
try {
  removeLauncher(userConfigDir());
} catch {
  // Nobody is left to tell.
}
