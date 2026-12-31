/**
 * Adding a sandbox reports honestly, and never switches.
 *
 * These exist because of a report that could not be reproduced: a developer completed the add
 * flow and ended up switched to the new sandbox, with the sandbox itself missing from the
 * list. Both halves of that are covered here — adding must never repoint the workspace, and a
 * write that does not show up in the list must say so instead of flashing "Added".
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { activate } from '../src/extension';
import {
  TestSecretStorage,
  registeredCommands,
  resetMock,
  responses,
  setWorkspaceFolder,
  shown,
} from './vscode-mock';
import * as mock from './vscode-mock';

const DW_JSON = [
  '{',
  '  "hostname": "abcd-001.dx.commercecloud.salesforce.com",',
  '  "username": "first.last@example.com",',
  '  "password": "placeholder",',
  '  "code-version": "version1"',
  '}',
  '',
].join('\n');

const temporaryDirectories: string[] = [];

function makeWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-add-'));
  temporaryDirectories.push(dir);
  fs.writeFileSync(path.join(dir, 'dw.json'), DW_JSON);
  fs.writeFileSync(
    path.join(dir, 'sandboxes.json'),
    JSON.stringify(
      { sandboxes: [{ id: 'dev', hostname: 'abcd-001.dx.commercecloud.salesforce.com' }] },
      null,
      2,
    ),
  );
  setWorkspaceFolder(dir);
  return dir;
}

function activateExtension(): TestSecretStorage {
  const secrets = new TestSecretStorage();
  activate({ secrets, subscriptions: [] } as never);
  return secrets;
}

/** Answer every prompt in the add chain, saving to the project list. */
function completeAddFlow(id = 'qa2', hostname = 'efgh-009'): void {
  responses.inputBox.push(hostname, id, '', 'first.last@example.com', '');
  responses.quickPick.push((items: Array<{ label: string }>) => items[0]); // not protected
  responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('This project')),
    );
}

beforeEach(() => {
  resetMock();
  registeredCommands.clear();
  mock.state.configuration = {};
});

afterAll(() => {
  for (const dir of temporaryDirectories) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('adding a sandbox', () => {
  it('adds it to the list', async () => {
    const dir = makeWorkspace();
    activateExtension();

    completeAddFlow();
    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

    const list = JSON.parse(fs.readFileSync(path.join(dir, 'sandboxes.json'), 'utf8')) as {
      sandboxes: Array<{ id: string }>;
    };
    expect(list.sandboxes.map((entry) => entry.id)).toEqual(['dev', 'qa2']);
  });

  it('does not switch to it', async () => {
    // Saving an entry and repointing the workspace are separate decisions. Doing the second
    // because the user asked for the first would move their uploads without being asked.
    const dir = makeWorkspace();
    activateExtension();
    const before = fs.readFileSync(path.join(dir, 'dw.json'), 'utf8');

    completeAddFlow();
    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toBe(before);
  });

  it('asks for no password, since nothing is being connected to', async () => {
    const dir = makeWorkspace();
    const secrets = activateExtension();

    completeAddFlow();
    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

    expect(secrets.secrets.size).toBe(0);
    expect(fs.readFileSync(path.join(dir, 'dw.json'), 'utf8')).toContain('"password": "placeholder"');
  });

  it('confirms quietly when the entry reads back', async () => {
    makeWorkspace();
    activateExtension();

    completeAddFlow();
    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

    expect(shown.statusMessages.join(' ')).toContain('Added');
    expect(shown.warnings).toEqual([]);
  });
});

describe('when a saved entry does not appear in the list', () => {
  it('says so, naming the file, instead of reporting success', async () => {
    // The unreproducible report: the entry was written, and then was not in the list.
    // Simulated here by a settings write that does not take effect — the list is saved to a
    // chosen location, but the location is never recorded, so the loader keeps reading the
    // default and the entry is invisible. A managed machine can refuse a settings write for
    // exactly this kind of reason.
    makeWorkspace();
    activateExtension();

    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-elsewhere-'));
    temporaryDirectories.push(elsewhere);
    mock.state.saveDialogResult = path.join(elsewhere, 'my-sandboxes.json');
    mock.state.configurationUpdatesPersist = false;

    responses.inputBox.push('efgh-009', 'ghost', '', 'first.last@example.com', '');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    // Relocate the personal list from the row's own button, then save into it.
    responses.quickPickItemButton.push(
      (items: Array<{ label: string; buttons?: unknown[] }>) => {
        const item = items.find((entry) => entry.label.includes('Personal'));
        return { item, button: item?.buttons?.[0] };
      },
    );
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Personal')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

    // It really was written.
    expect(fs.existsSync(path.join(elsewhere, 'my-sandboxes.json'))).toBe(true);

    // And the user is told it will not be seen, rather than told it worked.
    const warning = shown.warnings.join(' ');
    expect(warning).toContain('does not appear in your sandbox list');
    expect(warning).toContain('my-sandboxes.json');
    expect(shown.statusMessages.join(' ')).not.toContain('Added');
  });
});

describe('choosing where a sandbox is saved', () => {
  it('says who will see it, not just where the file goes', async () => {
    // Naming the places without saying what follows from them left the choice to guesswork,
    // and the wrong guess puts a new file in a team's repository.
    makeWorkspace();
    activateExtension();

    responses.inputBox.push('efgh-009', 'scratch', '', 'first.last@example.com', '');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.quickPick.push(
      (items: Array<{ label: string; description?: string; detail?: string }>) => {
        const personal = items.find((item) => item.label.includes('Personal'));
        const project = items.find((item) => item.label.includes('This project'));

        // Each row shows where the file actually goes, so the choice is not a guess about
        // what "personal" and "project" mean.
        expect(personal?.description).toContain('.dw-json-manager');
        expect(personal?.description).toContain('sandboxes.json');
        expect(project?.description).toContain('sandboxes.json');
        expect(personal?.detail).toContain('only you');
        expect(project?.detail).toContain('commit it');
        return personal;
      },
    );

    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();
  });
});

describe('a project list in a repository', () => {
  it('offers to keep itself out of your changes, and does it in your clone only', async () => {
    // A project list is meant to be committed. But the first person on a team to try this is
    // left with an untracked file in everybody's changes until the team adopts it.
    const dir = makeWorkspace();
    fs.rmSync(path.join(dir, 'sandboxes.json')); // the question is asked when it is created
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    activateExtension();

    responses.inputBox.push('efgh-009', 'shared', '', 'first.last@example.com', '');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('This project')),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Keep it out of my changes')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

    // Written where git keeps per-clone rules, which is never shared.
    expect(fs.readFileSync(path.join(dir, '.git', 'info', 'exclude'), 'utf8')).toContain(
      'sandboxes.json',
    );
    // And nothing the team pulls was touched.
    expect(fs.existsSync(path.join(dir, '.gitignore'))).toBe(false);
  });

  it('does nothing when you say you will commit it', async () => {
    const dir = makeWorkspace();
    fs.rmSync(path.join(dir, 'sandboxes.json'));
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    activateExtension();

    responses.inputBox.push('efgh-009', 'shared', '', 'first.last@example.com', '');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('This project')),
    );
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Leave it visible')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

    expect(fs.existsSync(path.join(dir, '.git', 'info', 'exclude'))).toBe(false);
  });

  it('does not ask when the list is personal', async () => {
    // Nothing in a home directory is in anybody's source control.
    const dir = makeWorkspace();
    fs.rmSync(path.join(dir, 'sandboxes.json'));
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    activateExtension();

    responses.inputBox.push('efgh-009', 'mine', '', 'first.last@example.com', '');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Personal')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

    expect(mock.shown.informationActions.flat()).not.toContain('Add the exclude rule for me locally');
  });

  it('does not ask outside a repository', async () => {
    const dir = makeWorkspace();
    fs.rmSync(path.join(dir, 'sandboxes.json'));
    activateExtension();

    responses.inputBox.push('efgh-009', 'shared', '', 'first.last@example.com', '');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.quickPickAccept.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('This project')),
    );

    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

    expect(mock.shown.informationActions.flat()).not.toContain('Add the exclude rule for me locally');
    expect(fs.existsSync(path.join(dir, '.git'))).toBe(false);
  });
});

describe('moving the personal list', () => {
  it('takes the sandboxes with it', async () => {
    // Relocating used to be a third destination row that silently replaced the personal one,
    // so everything already saved there stopped appearing with nothing said.
    makeWorkspace();
    const secrets = activateExtension();
    void secrets;

    const personal = path.join(
      process.env['DW_JSON_MANAGER_HOME'] as string,
      'sandboxes.json',
    );
    fs.mkdirSync(path.dirname(personal), { recursive: true });
    fs.writeFileSync(
      personal,
      JSON.stringify({
        sandboxes: [
          { id: 'kept', hostname: 'wxyz-001.dx.commercecloud.salesforce.com', protected: true },
        ],
      }),
    );

    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-moved-'));
    temporaryDirectories.push(elsewhere);
    mock.state.saveDialogResult = path.join(elsewhere, 'my-list.json');

    responses.inputBox.push('efgh-009', 'new-one', '', 'first.last@example.com', '');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.quickPickItemButton.push(
      (items: Array<{ label: string; buttons?: unknown[] }>) => {
        const item = items.find((entry) => entry.label.includes('Personal'));
        return { item, button: item?.buttons?.[0] };
      },
    );
    responses.informationMessage.push('Move them');

    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

    const moved = JSON.parse(fs.readFileSync(path.join(elsewhere, 'my-list.json'), 'utf8')) as {
      sandboxes: Array<{ id: string; protected?: boolean }>;
    };
    // The sandbox that was already there came across, with its fields, and the new one landed
    // in the same place.
    expect(moved.sandboxes.map((entry) => entry.id)).toEqual(['kept', 'new-one']);
    expect(moved.sandboxes[0]?.protected).toBe(true);
    // And nothing was destroyed: the old file is still readable.
    expect(fs.existsSync(personal)).toBe(true);
  });

  /** Move the personal list to `target` on the way to adding a sandbox. */
  async function move(before: string, target: string): Promise<void> {
    makeWorkspace();
    activateExtension();
    const personal = path.join(process.env['DW_JSON_MANAGER_HOME'] as string, 'sandboxes.json');
    fs.mkdirSync(path.dirname(personal), { recursive: true });
    fs.writeFileSync(personal, before);
    mock.state.saveDialogResult = target;
    responses.inputBox.push('efgh-009', 'new-one', '', '', '');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    // The list has sites, so the form also asks about their addresses.
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Done')),
    );
    responses.quickPickItemButton.push((items: Array<{ label: string; buttons?: unknown[] }>) => {
      const item = items.find((entry) => entry.label.includes('Personal'));
      return { item, button: item?.buttons?.[0] };
    });
    responses.informationMessage.push('Move them');
    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();
  }
  const newFile = (): string => {
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-moved-'));
    temporaryDirectories.push(elsewhere);
    return path.join(elsewhere, 'my-list.json');
  };
  const sandbox = (id: string, label?: string): object => ({
    id,
    hostname: 'wxyz-001.dx.commercecloud.salesforce.com',
    ...(label === undefined ? {} : { label }),
  });

  it('takes the sites, comments and unknown fields along', async () => {
    const target = newFile();
    await move(
      `{\n  // mine\n  "sites": ["RefArch"],\n  "later": 1,\n  "sandboxes": [${JSON.stringify(sandbox('kept'))}]\n}\n`,
      target,
    );
    const moved = fs.readFileSync(target, 'utf8');
    for (const part of ['// mine', '"sites": ["RefArch"]', '"later": 1', 'kept', 'new-one']) {
      expect(moved).toContain(part);
    }
  });

  it('adds what is missing to a list that is already there', async () => {
    const target = newFile();
    fs.writeFileSync(
      target,
      JSON.stringify({ sites: ['SiteA'], sandboxes: [sandbox('dev', 'theirs')] }),
    );
    await move(
      JSON.stringify({ sites: ['SiteA', 'SiteB'], sandboxes: [sandbox('dev', 'mine'), sandbox('uat')] }),
      target,
    );
    const moved = JSON.parse(fs.readFileSync(target, 'utf8')) as {
      sites: unknown[];
      sandboxes: Array<{ id: string; label?: string }>;
    };
    expect(moved.sites).toEqual(['SiteA', 'SiteB']);
    expect(moved.sandboxes.map((entry) => entry.id)).toEqual(['dev', 'uat', 'new-one']);
    expect(moved.sandboxes[0]?.label).toBe('theirs');
    expect(shown.warnings.join()).toContain('already had dev');
  });

  it('can leave them behind, when that is what you say', async () => {
    makeWorkspace();
    activateExtension();

    const personal = path.join(
      process.env['DW_JSON_MANAGER_HOME'] as string,
      'sandboxes.json',
    );
    fs.mkdirSync(path.dirname(personal), { recursive: true });
    fs.writeFileSync(
      personal,
      JSON.stringify({
        sandboxes: [{ id: 'left', hostname: 'wxyz-002.dx.commercecloud.salesforce.com' }],
      }),
    );

    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'dwjm-moved-'));
    temporaryDirectories.push(elsewhere);
    mock.state.saveDialogResult = path.join(elsewhere, 'my-list.json');

    responses.inputBox.push('efgh-009', 'new-one', '', 'first.last@example.com', '');
    responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
    responses.quickPickItemButton.push(
      (items: Array<{ label: string; buttons?: unknown[] }>) => {
        const item = items.find((entry) => entry.label.includes('Personal'));
        return { item, button: item?.buttons?.[0] };
      },
    );
    responses.informationMessage.push('Start empty');

    await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();

    const moved = JSON.parse(fs.readFileSync(path.join(elsewhere, 'my-list.json'), 'utf8')) as {
      sandboxes: Array<{ id: string }>;
    };
    expect(moved.sandboxes.map((entry) => entry.id)).toEqual(['new-one']);
  });
});

describe('the git question is asked once', () => {
  it('is not asked again on the next add, whichever way it was answered', async () => {
    // Leaving it visible leaves the file exposed, so asking whenever it was exposed
    // meant asking on every single add — a nag, and one the user had already answered.
    const dir = makeWorkspace();
    fs.rmSync(path.join(dir, 'sandboxes.json'));
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    activateExtension();

    const addToProject = async (id: string): Promise<void> => {
      responses.inputBox.push('efgh-009', id, '', 'first.last@example.com', '');
      responses.quickPick.push((items: Array<{ label: string }>) => items[0]);
      responses.quickPickAccept.push((items: Array<{ label: string }>) =>
        items.find((item) => item.label.includes('This project')),
      );
      await registeredCommands.get('sfccSandboxSwitcher.addSandbox')?.();
    };

    // The first add creates the file, so it is asked. Answering "leave it visible" leaves the
    // file exposed, which is exactly the state that used to make it ask again.
    let askedAgain = false;
    responses.quickPick.push((items: Array<{ label: string }>) =>
      items.find((item) => item.label.includes('Leave it visible')),
    );
    await addToProject('first');

    responses.quickPick.push((items: Array<{ label: string }>) => {
      askedAgain = items.some((item) => item.label.includes('Keep it out of my changes'));
      return items[0];
    });
    await addToProject('second');

    expect(askedAgain).toBe(false);
  });
});
