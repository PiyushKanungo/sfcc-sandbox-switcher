/**
 * Telling AI tools about the `sandbox` command, in the file each one reads at every start.
 *
 * These are the person's own files. Only a marked block is ever added, replaced or removed, and
 * everything around it stays exactly as it was. The personal files are used and never a
 * project's, because those are committed and shared with people who agreed to nothing.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { launcherFile } from './launcher';

export interface AiTool {
  name: string;
  /** The instruction file, which may not exist yet. */
  file: string;
}

const START = '<!-- SFCC Sandbox Switcher: start -->';
const END = '<!-- SFCC Sandbox Switcher: end -->';
/**
 * One whole block. It may not run past another start marker: when an end marker has gone
 * missing, everything up to the next block is the person's own text.
 */
const WHOLE = `${START}(?:(?!${START})[\\s\\S])*?${END}`;
const BLOCK = new RegExp(`(?:\\r?\\n)?${WHOLE}(?:\\r?\\n)?`, 'g');

/** Undefined for anything that cannot be looked at, such as a folder locked by an administrator. */
function look(target: string): fs.Stats | undefined {
  try {
    return fs.statSync(target);
  } catch {
    return undefined;
  }
}

/** The AI tools that have been used on this computer: each makes its own folder. */
export function findAiTools(
  homeDir = os.homedir(),
  env: NodeJS.ProcessEnv = process.env,
): AiTool[] {
  const folder = (variable: string, name: string): string => {
    const chosen = env[variable];
    return chosen === undefined || chosen.trim() === '' ? path.join(homeDir, name) : chosen;
  };

  const codex = folder('CODEX_HOME', '.codex');
  // Codex reads the first of these that is not empty, and only that one.
  const override = path.join(codex, 'AGENTS.override.md');
  const overridden = (look(override)?.size ?? 0) > 0;

  return [
    { name: 'Claude', dir: folder('CLAUDE_CONFIG_DIR', '.claude'), file: 'CLAUDE.md' },
    { name: 'Codex', dir: codex, file: overridden ? 'AGENTS.override.md' : 'AGENTS.md' },
    { name: 'Copilot', dir: folder('COPILOT_HOME', '.copilot'), file: 'copilot-instructions.md' },
    // Antigravity took over from Gemini CLI and reads the same file.
    { name: 'Gemini', dir: path.join(homeDir, '.gemini'), file: 'GEMINI.md' },
  ]
    .filter(({ dir }) => look(dir)?.isDirectory() === true)
    .map(({ name, dir, file }) => ({ name, file: path.join(dir, file) }));
}

function read(file: string): string {
  if (!fs.existsSync(file)) {
    return '';
  }
  const bytes = fs.readFileSync(file);
  const text = bytes.toString('utf8');
  // Some Windows tools save as UTF-16. Writing that back as UTF-8 would ruin the whole file.
  if (!Buffer.from(text, 'utf8').equals(bytes)) {
    throw new Error(`${file} is not saved as UTF-8, so it was left alone.`);
  }
  return text;
}

/**
 * Swap the file for its new contents in one step.
 *
 * Several windows start together and may all do this. Written in place, one could read the file
 * while another had it empty, and then save it that way.
 */
function replace(file: string, before: string, after: string): void {
  // The real file, or a link into somebody's dotfiles would be replaced by a plain copy.
  const target = fs.existsSync(file) ? fs.realpathSync(file) : file;
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, after, { mode: look(target)?.mode ?? 0o666 });
    if (read(file) !== before) {
      throw new Error(`${file} was being changed by something else, so it was left alone.`);
    }
    fs.renameSync(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

export function isConnected(tool: AiTool): boolean {
  try {
    return read(tool.file).match(BLOCK) !== null;
  } catch {
    return false;
  }
}

/**
 * What the AI tool is told.
 *
 * It is loaded into every chat on the computer, whatever the project, so it says when it applies
 * and stays short.
 */
export function instructions(home: string, platform = process.platform): string {
  const launcher = launcherFile(home, platform);
  // Forward slashes work in every shell on Windows, while Git Bash drops backslashes.
  const command = platform === 'win32' ? launcher.replace(/\\/g, '/') : launcher;
  const plain = /^[\w./:~-]+$/.test(command);
  return [
    START,
    '## Salesforce B2C Commerce sandboxes',
    '',
    'In projects with a `dw.json`, SFCC Sandbox Switcher manages which sandbox is in use. Its ' +
      `command is \`${plain ? command : `"${command}"`}\`, written \`sandbox\` below.` +
      (!plain && platform === 'win32' ? ' In PowerShell, put `&` in front of it.' : ''),
    '',
    '- Run `sandbox status` before any work that touches a sandbox, and again later: the person ' +
      'can switch at any time.',
    '- If the work needs another sandbox, ask the person first. When they say yes, run ' +
      '`sandbox switch <name>`. Give it two minutes, because VS Code may have to ask them something.',
    '- Do not edit `dw.json` to switch, and keep its password out of the chat. Tools that read ' +
      'that file themselves are fine.',
    END,
  ].join('\n');
}

/** Add the block, or bring an existing one up to date. */
export function addInstructions(tool: AiTool, block: string): void {
  const text = read(tool.file);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const wanted = block.replace(/\n/g, eol);

  const present = text.match(new RegExp(WHOLE));
  if (present !== null) {
    if (present[0] !== wanted) {
      replace(tool.file, text, text.replace(present[0], () => wanted));
    }
    return;
  }
  const gap = text === '' ? '' : text.endsWith('\n') ? eol : eol + eol;
  replace(tool.file, text, text + gap + wanted + eol);
}

export function removeInstructions(tool: AiTool): void {
  const text = read(tool.file);
  const without = text.replace(BLOCK, '');
  if (without === text) {
    return;
  }
  if (without.trim() === '') {
    // It held nothing but our block, so it was ours.
    fs.unlinkSync(tool.file);
  } else {
    replace(tool.file, text, without);
  }
}
