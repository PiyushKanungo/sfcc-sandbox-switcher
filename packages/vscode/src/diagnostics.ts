/**
 * A report the user can paste into an issue without having to sanitise it first.
 *
 * The people using this tool work on internal instances whose names they usually should not
 * publish, and the tool's own premise is that credentials leak by being pasted into chat
 * during onboarding. So the report redacts every hostname and username by construction:
 * there is no "safe mode" to forget to turn on, because the unredacted form is never built.
 *
 * What survives redaction is the *shape* of the value — enough to debug with, useless to an
 * attacker. `development-na01-acme.demandware.net` becomes `<host>.demandware.net`, which
 * still tells us it is a classic instance rather than an on-demand one.
 */

import {
  type Sandbox,
  CONFIG_DIR_ENV_VAR,
  credentialAccount,
  projectSandboxListPath,
} from '@dw-json-manager/core';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { personalListPath } from './list-files';
import type { SecretStorageCredentialStore } from './secret-storage';
import { type Session, configuredUserListPath } from './session';
import { signInFor } from './sign-ins';

/** On-demand sandboxes: `<realm>-<instance>.dx.commercecloud.salesforce.com`. */
const ON_DEMAND = /^([a-z0-9]+)-([0-9]+)\.dx\.commercecloud\.salesforce\.com$/;

/**
 * Reduce a hostname to its shape.
 *
 * Keeps the domain, which is public knowledge and tells us which kind of instance this is;
 * drops the realm and instance, which identify the customer.
 */
export function redactHostname(hostname: string | undefined): string {
  if (hostname === undefined || hostname === '') {
    return '(none)';
  }

  const host = hostname.toLowerCase();
  if (ON_DEMAND.test(host)) {
    return '<realm>-<nnn>.dx.commercecloud.salesforce.com';
  }

  const firstDot = host.indexOf('.');
  return firstDot === -1 ? '<host>' : `<host>${host.slice(firstDot)}`;
}

/** Reduce a username to its shape: whether it is set, and whether it looks like an email. */
export function redactUsername(username: string | undefined): string {
  if (typeof username !== 'string' || username === '') {
    return '(not set)';
  }
  return username.includes('@') ? '<user>@<domain>' : '<user>';
}

/**
 * Reduce a path to its filename, keeping only whether it sits under the home directory.
 *
 * Directory names are as identifying as hostnames in this domain — a project folder is
 * routinely the client's name — so the report keeps the filename, which is what anyone
 * debugging actually needs, and drops everything above it. Anything less would make the
 * promise at the top of the report false, and a safety claim that is only usually true is
 * worse than no claim.
 */
function redactPath(filePath: string): string {
  const normalized = filePath.split(path.sep).join('/');
  const home = os.homedir().split(path.sep).join('/');
  const name = normalized.slice(normalized.lastIndexOf('/') + 1);

  return normalized.startsWith(home) ? `~/…/${name}` : `…/${name}`;
}

/**
 * Redact every path that appears *inside* a message written elsewhere.
 *
 * The report builds most of its own lines and redacts those by construction, but two kinds of
 * text arrive pre-formatted: the parse failure from `parseDwJson` and each entry in
 * `session.problems`, both of which lead with the absolute path of the offending file. Passing
 * those through untouched published the developer's username and their project folder — which
 * in this domain is routinely the client's name — under a line promising the report was safe
 * to paste publicly. A safety claim that is only usually true is worse than no claim.
 *
 * Matches both separators and both roots (`C:\…`, `/…`), since the message is produced by the
 * core package on whatever platform the developer is on.
 */
function redactPathsIn(message: string): string {
  return message.replace(/(?:[A-Za-z]:)?(?:[\\/][^\s:*?"<>|]+){2,}/g, (match) =>
    redactPath(match),
  );
}

/** Describe one sandbox without revealing which instance it is. */
function describeSandbox(sandbox: Sandbox, active: boolean): string {
  const flags = [
    active ? 'active' : undefined,
    sandbox.protected ? 'protected' : undefined,
    sandbox.codeVersion === undefined ? undefined : 'has code version',
    sandbox.username === undefined ? undefined : 'has username',
  ].filter((flag): flag is string => flag !== undefined);

  const source = sandbox.source === 'user' ? 'personal' : 'project';
  return `  - ${source.padEnd(8)} ${redactHostname(sandbox.hostname)}${
    flags.length > 0 ? `  [${flags.join(', ')}]` : ''
  }`;
}

/**
 * Build the diagnostic report.
 *
 * @param session the current state of the workspace
 * @param secrets used only to check whether a credential exists — never to read one
 */
export async function buildReport(
  session: Session,
  secrets: SecretStorageCredentialStore,
  extensionVersion: string,
): Promise<string> {
  const lines: string[] = [];
  const add = (label: string, value: string): void => {
    lines.push(`${label.padEnd(14)}${value}`);
  };

  lines.push('SFCC Sandbox Switcher — diagnostics');
  lines.push('Hostnames, usernames, code versions and paths are redacted; this is safe to paste publicly.');
  lines.push('');

  add('Extension', extensionVersion);
  add('VS Code', vscode.version);
  add('Platform', `${process.platform} ${process.arch}, Node ${process.versions.node}`);
  add(
    'Config dir',
    process.env[CONFIG_DIR_ENV_VAR] === undefined
      ? 'default (~/.dw-json-manager)'
      : `overridden by ${CONFIG_DIR_ENV_VAR}`,
  );
  add('Folders', String(vscode.workspace.workspaceFolders?.length ?? 0));
  lines.push('');

  switch (session.kind) {
    case 'none':
      add('Status', 'no dw.json found — the indicator hides itself');
      return lines.join('\n');

    case 'unwritable':
      add('Status', 'found dw.js, which this extension will not rewrite');
      add('File', redactPath(session.file));
      return lines.join('\n');

    case 'unreadable':
      add('Status', 'dw.json could not be parsed');
      add('File', redactPath(session.file));
      add('Problem', redactPathsIn(session.message));
      return lines.join('\n');

    case 'ready':
      break;
  }

  add('Status', 'ready');
  add('dw.json', redactPath(session.file));
  add('Keys', Object.keys(session.dwJson).sort().join(', ') || '(none)');
  lines.push('');

  add('Target', redactHostname(session.hostname));
  // Not the name itself, which is often a person's.
  add('Code version', session.codeVersion === undefined ? '(not set in dw.json)' : 'set');
  add('Username', redactUsername(session.username));
  add(
    'Other tools',
    session.salesforce === undefined
      ? "Salesforce's tools agree with the target above"
      : session.salesforce.hostname === session.hostname
        ? "WARNING — Salesforce's tools would use a different code version"
        : `WARNING — Salesforce's tools would use ${redactHostname(session.salesforce.hostname)}`,
  );
  const prophet = vscode.extensions.getExtension('SqrTT.prophet');
  add(
    'Prophet',
    prophet === undefined
      ? 'not installed'
      : String((prophet.packageJSON as { version?: string }).version ?? 'installed'),
  );
  add(
    'Matched',
    session.active === undefined
      ? 'no — this host is not in the sandbox list'
      : `yes${session.active.protected ? ' (protected)' : ''}`,
  );

  // Whether a credential exists, never what it is.
  const username = session.active?.username ?? session.username;
  if (typeof username === 'string' && username !== '' && session.hostname !== undefined) {
    const account = credentialAccount(username, session.hostname);
    const stored = (await signInFor(secrets, account))?.kind;
    add(
      'Keychain',
      stored === undefined
        ? 'no stored password for this target'
        : stored === 'key'
          ? 'WebDAV key stored'
          : 'password stored',
    );
  } else {
    add('Keychain', 'not checked — no username configured');
  }

  switch (session.exposure.kind) {
    case 'no-repository':
      add('Git', 'not in a git repository');
      break;
    case 'ignored':
      add('Git', `dw.json ignored by rule "${session.exposure.rule}"`);
      break;
    case 'exposed':
      add('Git', 'WARNING — in a repository and not covered by .gitignore');
      break;
  }

  lines.push('');
  // The personal list is reported from where it is actually read, not from the default —
  // a report that names the wrong file sends whoever reads it looking in the wrong place.
  add('Lists', `project: ${redactPath(projectSandboxListPath(session.projectDir))}`);
  add(
    '',
    `user:    ${redactPath(personalListPath())}` +
      (configuredUserListPath() === undefined ? '' : ' (custom location)'),
  );
  add('Sandboxes', String(session.sandboxes.length));

  for (const sandbox of session.sandboxes) {
    lines.push(describeSandbox(sandbox, sandbox.hostname === session.hostname));
  }

  if (session.problems.length > 0) {
    lines.push('');
    lines.push(`${'Problems'.padEnd(14)}${session.problems.length}`);
    for (const problem of session.problems) {
      lines.push(`  - ${redactPathsIn(problem)}`);
    }
  }

  return lines.join('\n');
}

/** Show the report in an output channel, which the user can copy from. */
export async function showDiagnostics(
  channel: vscode.OutputChannel,
  session: Session,
  secrets: SecretStorageCredentialStore,
  extensionVersion: string,
): Promise<void> {
  channel.clear();
  channel.appendLine(await buildReport(session, secrets, extensionVersion));
  channel.show(true);
}
