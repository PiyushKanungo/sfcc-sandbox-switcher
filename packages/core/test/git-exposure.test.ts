/**
 * R14 / A12 — warn when dw.json can be committed.
 *
 * False negatives (staying quiet when the file is exposed) are the costly failure here.
 * False positives are merely annoying, but the checker still must not cry wolf on the
 * ordinary setups people actually have.
 */

import * as fs from 'fs';
import * as path from 'path';
import { addLocalExclude, checkGitExposure, localExcludePath } from '../src/git-exposure';
import { REALISTIC_DW_JSON, cleanupTempDirs, makeTempDir, writeFile } from './helpers';

afterAll(cleanupTempDirs);

/** Build a fake repository. `gitignore` is written at the root unless a path is given. */
function makeRepo(options: {
  gitignore?: string;
  nestedGitignore?: { dir: string; contents: string };
  dwJsonAt?: string;
  withGit?: boolean;
}): { root: string; dwJson: string } {
  const root = makeTempDir('dwjm-repo-');

  if (options.withGit !== false) {
    fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  }
  if (options.gitignore !== undefined) {
    writeFile(path.join(root, '.gitignore'), options.gitignore);
  }
  if (options.nestedGitignore !== undefined) {
    writeFile(
      path.join(root, options.nestedGitignore.dir, '.gitignore'),
      options.nestedGitignore.contents,
    );
  }

  const dwJson = writeFile(path.join(root, options.dwJsonAt ?? 'dw.json'), REALISTIC_DW_JSON);
  return { root, dwJson };
}

describe('outside a repository', () => {
  it('says nothing when there is no git working tree', () => {
    const { dwJson } = makeRepo({ withGit: false });
    expect(checkGitExposure(dwJson)).toEqual({ kind: 'no-repository' });
  });
});

describe('exposed', () => {
  it('reports a repository with no .gitignore at all', () => {
    const { root, dwJson } = makeRepo({});
    expect(checkGitExposure(dwJson)).toEqual({ kind: 'exposed', repositoryRoot: root });
  });

  it('reports a .gitignore that does not cover dw.json', () => {
    const { dwJson } = makeRepo({ gitignore: 'node_modules/\n*.log\ndist/\n' });
    expect(checkGitExposure(dwJson).kind).toBe('exposed');
  });

  it('is not fooled by a directory-only rule', () => {
    // `dw.json/` can only match a directory, so it must not count as covering the file.
    expect(checkGitExposure(makeRepo({ gitignore: 'dw.json/\n' }).dwJson).kind).toBe('exposed');
  });

  it('respects a negation that re-includes the file', () => {
    const { dwJson } = makeRepo({ gitignore: 'dw.json\n!dw.json\n' });
    expect(checkGitExposure(dwJson).kind).toBe('exposed');
  });

  it('lets a nested .gitignore override the root, as git does', () => {
    const { dwJson } = makeRepo({
      gitignore: 'dw.json\n',
      nestedGitignore: { dir: 'storefront', contents: '!dw.json\n' },
      dwJsonAt: path.join('storefront', 'dw.json'),
    });
    expect(checkGitExposure(dwJson).kind).toBe('exposed');
  });
});

describe('ignored', () => {
  it.each([
    ['a bare name', 'dw.json\n'],
    ['an anchored name', '/dw.json\n'],
    ['a wildcard', 'dw.*\n'],
    ['a globstar', '**/dw.json\n'],
    ['a rule among others', 'node_modules/\ndw.json\n*.log\n'],
    ['a rule with surrounding blank lines and comments', '# secrets\n\ndw.json\n\n'],
  ])('recognises %s', (_label, gitignore) => {
    const result = checkGitExposure(makeRepo({ gitignore }).dwJson);
    expect(result.kind).toBe('ignored');
  });

  it('reports which rule and file decided it', () => {
    const { root } = makeRepo({ gitignore: 'node_modules/\ndw.json\n' });
    const result = checkGitExposure(path.join(root, 'dw.json'));

    expect(result).toMatchObject({
      kind: 'ignored',
      rule: 'dw.json',
      ignoreFile: path.join(root, '.gitignore'),
    });
  });

  it('covers a nested dw.json from a root rule', () => {
    const { dwJson } = makeRepo({
      gitignore: 'dw.json\n',
      dwJsonAt: path.join('cartridges', 'storefront', 'dw.json'),
    });
    expect(checkGitExposure(dwJson).kind).toBe('ignored');
  });

  it('does not let an anchored root rule cover a nested file', () => {
    // `/dw.json` is anchored to the repository root only.
    const { dwJson } = makeRepo({
      gitignore: '/dw.json\n',
      dwJsonAt: path.join('cartridges', 'dw.json'),
    });
    expect(checkGitExposure(dwJson).kind).toBe('exposed');
  });

  it('honours a rule in a nested .gitignore', () => {
    const { dwJson } = makeRepo({
      nestedGitignore: { dir: 'storefront', contents: 'dw.json\n' },
      dwJsonAt: path.join('storefront', 'dw.json'),
    });
    expect(checkGitExposure(dwJson).kind).toBe('ignored');
  });
});

describe('robustness', () => {
  it('does not throw on an unreadable .gitignore', () => {
    const { root, dwJson } = makeRepo({});
    // A directory where a .gitignore is expected.
    fs.mkdirSync(path.join(root, '.gitignore'), { recursive: true });
    expect(() => checkGitExposure(dwJson)).not.toThrow();
  });

  it('does not throw on a pattern it cannot interpret', () => {
    const { dwJson } = makeRepo({ gitignore: 'dw.[jJ]son\n' });
    // Character classes are not attempted, so this stays conservative rather than claiming
    // the file is safely ignored.
    expect(checkGitExposure(dwJson).kind).toBe('exposed');
  });

  it('treats a .git file (worktree or submodule) as a repository', () => {
    const root = makeTempDir('dwjm-repo-');
    writeFile(path.join(root, '.git'), 'gitdir: ../.git/worktrees/x\n');
    const dwJson = writeFile(path.join(root, 'dw.json'), REALISTIC_DW_JSON);

    expect(checkGitExposure(dwJson).kind).toBe('exposed');
  });
});

describe('the clone-private exclude file', () => {
  it('is read, so a locally hidden file is not reported as exposed', () => {
    // This is how somebody keeps a file out of their own changes without touching a file
    // their team pulls, so the extension has to understand it or it contradicts git.
    const { root } = makeRepo({});
    const list = writeFile(path.join(root, 'sandboxes.json'), '{}');
    expect(checkGitExposure(list).kind).toBe('exposed');

    addLocalExclude(root, 'sandboxes.json');

    expect(checkGitExposure(list).kind).toBe('ignored');
  });

  it('is outranked by .gitignore, as git orders them', () => {
    // gitignore(5): working-tree .gitignore files take precedence over $GIT_DIR/info/exclude.
    const { root } = makeRepo({});
    const list = path.join(root, 'sandboxes.json');
    fs.writeFileSync(list, '{}');
    addLocalExclude(root, 'sandboxes.json');
    fs.writeFileSync(path.join(root, '.gitignore'), '!sandboxes.json\n');

    expect(checkGitExposure(list).kind).toBe('exposed');
  });

  it('is created when it does not exist yet', () => {
    const { root } = makeRepo({});
        addLocalExclude(root, 'sandboxes.json');

    expect(fs.readFileSync(localExcludePath(root), 'utf8')).toBe('sandboxes.json\n');
  });

  it('adds a rule once, however many times it is asked', () => {
    const { root } = makeRepo({});
    addLocalExclude(root, 'sandboxes.json');
    addLocalExclude(root, 'sandboxes.json');

    const lines = fs.readFileSync(localExcludePath(root), 'utf8').split('\n');
    expect(lines.filter((line) => line === 'sandboxes.json')).toHaveLength(1);
  });

  it('keeps whatever was already in the file', () => {
    const { root } = makeRepo({});
    fs.mkdirSync(path.dirname(localExcludePath(root)), { recursive: true });
    fs.writeFileSync(localExcludePath(root), '# mine\nscratch/\n');

    addLocalExclude(root, 'sandboxes.json');

    expect(fs.readFileSync(localExcludePath(root), 'utf8')).toBe(
      '# mine\nscratch/\nsandboxes.json\n',
    );
  });
});
