/**
 * Connecting AI tools: one question after installing, and one command to change the answer.
 *
 * Asked, never assumed, because it writes to files that belong to the person and to other tools.
 */

import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { Session } from '../session';
import {
  type AiTool,
  addInstructions,
  findAiTools,
  instructions,
  isConnected,
  removeInstructions,
} from './instructions';
import { installLauncher, removeLauncher } from './launcher';

const ANSWERED = 'aiToolsAnswered';

/** Where things are on this computer. Passed in, so a test can never reach the real ones. */
export interface Places {
  /** The built command, which `esbuild.js` puts beside the extension. */
  script: string;
  /** The home directory that holds each AI tool's folder. */
  profile: string;
}

const PLACES: Places = { script: path.join(__dirname, 'sandbox.js'), profile: os.homedir() };

function listNames(tools: readonly AiTool[]): string {
  const names = tools.map((tool) => tool.name);
  const last = names.pop() ?? '';
  return names.length === 0 ? last : `${names.join(', ')} and ${last}`;
}

/** Make exactly these tools connected, and report what happened. */
function apply(home: string, script: string, all: AiTool[], chosen: readonly AiTool[]): void {
  const failures: string[] = [];
  const attempt = (work: () => void): boolean => {
    try {
      work();
      return true;
    } catch (error) {
      failures.push((error as Error).message);
      return false;
    }
  };

  // The command first: instructions that name something missing are worse than none.
  const ready = chosen.length === 0 || attempt(() => installLauncher(home, script));
  const block = instructions(home);
  const connected = ready
    ? chosen.filter((tool) => attempt(() => addInstructions(tool, block)))
    : [];
  for (const tool of all.filter((candidate) => !chosen.includes(candidate))) {
    attempt(() => removeInstructions(tool));
  }
  if (!all.some(isConnected)) {
    attempt(() => removeLauncher(home));
  }

  if (failures.length > 0) {
    void vscode.window.showErrorMessage(`Not every AI tool was updated. ${failures.join(' ')}`);
  }
  if (connected.length > 0) {
    void vscode.window.showInformationMessage(
      `${listNames(connected)} can now check and switch your sandbox. Start a new chat for it to ` +
        'take effect.',
    );
  } else if (failures.length === 0) {
    void vscode.window.showInformationMessage('No AI tools are connected now.');
  }
}

/** Keep the command and its description current after an update, or on a second computer. */
export function refreshConnection(home: string, places = PLACES): void {
  try {
    const connected = findAiTools(places.profile).filter(isConnected);
    // Another editor may have a newer version of this extension. What it put there is left alone.
    if (connected.length === 0 || !installLauncher(home, places.script)) {
      return;
    }
    for (const tool of connected) {
      addInstructions(tool, instructions(home));
    }
  } catch {
    // The previous version keeps working, and this is tried again at the next start.
  }
}

/** Choose which tools are connected. Unticking one takes our lines out of its file again. */
export async function chooseAiTools(
  home: string,
  memory: vscode.Memento | undefined,
  places = PLACES,
): Promise<void> {
  const tools = findAiTools(places.profile);
  if (tools.length === 0) {
    void vscode.window.showInformationMessage(
      'No supported AI tool was found on this computer. Claude, Codex, Copilot and Gemini are ' +
        'supported. Use one once, then run this again.',
    );
    return;
  }

  const any = tools.some(isConnected);
  const picked = await vscode.window.showQuickPick(
    tools.map((tool) => ({
      label: tool.name,
      detail: tool.file,
      // Everything is ticked the first time, since opening this is asking for it.
      picked: !any || isConnected(tool),
      tool,
    })),
    {
      canPickMany: true,
      title: 'AI tools that can check and switch your sandbox',
      placeHolder: 'A few lines are added to each ticked file, and taken out when you untick it',
      ignoreFocusOut: true,
    },
  );
  if (picked === undefined) {
    return;
  }
  await memory?.update(ANSWERED, true);
  apply(home, places.script, tools, picked.map((item) => item.tool));
}

/** Ask once, when there is an AI tool to connect and a second sandbox to switch to. */
export async function offerAiTools(
  session: Session,
  home: string,
  memory: vscode.Memento | undefined,
  places = PLACES,
): Promise<void> {
  if (
    session.kind !== 'ready' ||
    session.sandboxes.length < 2 ||
    memory === undefined ||
    memory.get<boolean>(ANSWERED) === true
  ) {
    return;
  }
  const tools = findAiTools(places.profile);
  if (tools.length === 0 || tools.some(isConnected)) {
    return;
  }

  const choice = await vscode.window.showInformationMessage(
    `Let ${listNames(tools)} see which sandbox you are on, and switch it after asking you? This ` +
      'adds a few lines to their personal instructions.',
    'Yes',
    'Choose…',
    'No thanks',
  );
  // Closing it counts as an answer. The command is there for anybody who changes their mind.
  await memory.update(ANSWERED, true);
  if (choice === 'Yes') {
    apply(home, places.script, tools, tools);
  } else if (choice === 'Choose…') {
    await chooseAiTools(home, memory, places);
  }
}
