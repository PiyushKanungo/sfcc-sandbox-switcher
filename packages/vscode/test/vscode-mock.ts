/**
 * Minimal stand-in for the `vscode` module.
 *
 * Enough of the API to activate the extension and drive its commands in a plain Node test,
 * so the interesting logic — session resolution, status bar rendering, the switch flow — is
 * exercised against a real `dw.json` on disk without launching an editor.
 *
 * Only what the extension actually uses is implemented. Anything else should fail loudly
 * rather than silently returning undefined.
 */

 

export enum StatusBarAlignment {
  Left = 1,
  Right = 2,
}

/** Where a settings write is applied. */
export enum ConfigurationTarget {
  Global = 1,
  Workspace = 2,
  WorkspaceFolder = 3,
}

export class ThemeColor {
  constructor(public readonly id: string) {}
}

/** Codicon reference, used for the edit button on picker rows. */
export class ThemeIcon {
  constructor(
    public readonly id: string,
    public readonly color?: ThemeColor,
  ) {}
}

/** Mirrors the real enum: only Error blocks the user from accepting the value. */
export const InputBoxValidationSeverity = {
  Ignore: 0,
  Info: 1,
  Warning: 2,
  Error: 3,
} as const;

export class MarkdownString {
  supportThemeIcons = false;
  constructor(public value = '') {}

  /** Appends text that must never be interpreted as markdown, as the real API does. */
  appendText(text: string): this {
    this.value += text;
    return this;
  }
}

export class Uri {
  private constructor(
    public readonly scheme: string,
    public readonly fsPath: string,
    public readonly external: string,
  ) {}

  static file(fsPath: string): Uri {
    return new Uri('file', fsPath, `file://${fsPath}`);
  }

  static parse(value: string): Uri {
    return new Uri(value.split(':')[0] ?? '', value, value);
  }

  toString(): string {
    return this.external;
  }
}

export class RelativePattern {
  constructor(
    public readonly baseUri: Uri,
    public readonly pattern: string,
  ) {}
}

export interface StatusBarItem {
  text: string;
  tooltip: MarkdownString | string | undefined;
  backgroundColor: ThemeColor | undefined;
  command: string | undefined;
  visible: boolean;
  show(): void;
  hide(): void;
  dispose(): void;
}

/** The single status bar item the extension creates, exposed for assertions. */
export let lastStatusBarItem: StatusBarItem | undefined;

/** The most recent quick pick built with createQuickPick, for assertions about focus. */
export let lastQuickPick: any;

/** Queued answers for the next prompts, so a test can drive an interactive flow. */
export const responses = {
  inputBox: [] as Array<string | undefined>,
  quickPick: [] as Array<unknown>,
  warningMessage: [] as Array<string | undefined>,
  quickPickAccept: [] as Array<unknown>,
  /** Text "typed" into the next quick pick before a selection is made, for free-text flows. */
  quickPickTyped: [] as Array<string>,
  /**
   * Click an item's button instead of selecting the item — how the pencil is reached.
   * The function receives the picker's items and returns the one whose button to press.
   */
  quickPickItemButton: [] as Array<unknown>,
  /** Set true to press the picker's title-bar button instead of choosing a row. */
  quickPickTitleButton: [] as Array<boolean>,
  /** Which action button to press on the next information message that offers any. */
  informationMessage: [] as Array<string | undefined>,
};

/** Everything shown to the user, so tests can assert on it — including that secrets are absent. */
export const shown = {
  information: [] as string[],
  warnings: [] as string[],
  errors: [] as string[],
  statusMessages: [] as string[],
  openedExternal: [] as string[],
  outputChannel: [] as string[],
  /** Titles of input boxes shown, so tests can assert on step numbering. */
  inputBoxTitles: [] as string[],
  /** Action-button labels offered with each information message, in order. */
  informationActions: [] as string[][],
  /** Validation messages an input box refused a value with. */
  inputRejections: [] as string[],
};

/** The most recently opened page, so a test can read what it was sent and press its buttons. */
export let lastPanel: TestWebviewPanel | undefined;

export const ViewColumn = { Active: -1 } as const;

export class TestWebviewPanel {
  /** Everything the extension sent to the page. */
  readonly sent: unknown[] = [];
  revealed = 0;
  private receive: ((message: unknown) => unknown) | undefined;
  private disposed: (() => void) | undefined;

  readonly webview = {
    html: '',
    onDidReceiveMessage: (handler: (message: unknown) => unknown): void => {
      this.receive = handler;
    },
    postMessage: async (message: unknown): Promise<boolean> => {
      this.sent.push(message);
      return true;
    },
  };

  constructor(readonly title: string) {}

  /** Say something as the page would, and wait for the extension to finish with it. */
  async say(message: unknown): Promise<void> {
    await this.receive?.(message);
  }

  onDidDispose(handler: () => void): void {
    this.disposed = handler;
  }

  reveal(): void {
    this.revealed += 1;
  }

  dispose(): void {
    this.disposed?.();
  }
}

export function resetMock(): void {
  lastPanel = undefined;
  lastStatusBarItem = undefined;
  lastQuickPick = undefined;
  watchers.length = 0;
  prophet.reset();
  executedCommands.length = 0;
  responses.inputBox.length = 0;
  responses.quickPick.length = 0;
  responses.warningMessage.length = 0;
  responses.quickPickAccept.length = 0;
  responses.quickPickTyped.length = 0;
  responses.quickPickItemButton.length = 0;
  responses.quickPickTitleButton.length = 0;
  responses.informationMessage.length = 0;
  shown.information.length = 0;
  shown.informationActions.length = 0;
  shown.inputRejections.length = 0;
  shown.warnings.length = 0;
  shown.errors.length = 0;
  shown.statusMessages.length = 0;
  shown.openedExternal.length = 0;
  shown.outputChannel.length = 0;
  shown.inputBoxTitles.length = 0;
  state.workspaceFolders = undefined;
  state.configuration = {};
  state.configurationUpdatesPersist = true;
  state.saveDialogResult = undefined;
}

/** Test-controlled workspace state. */
export const state: {
  workspaceFolders: Array<{ uri: Uri; name: string; index: number }> | undefined;
  configuration: Record<string, unknown>;
  /** Set false to simulate a settings write that does not take effect. */
  configurationUpdatesPersist: boolean;
  /** Path the next save dialog returns, or undefined for a dismissed dialog. */
  saveDialogResult: string | undefined;
} = {
  workspaceFolders: undefined,
  configuration: {},
  configurationUpdatesPersist: true,
  saveDialogResult: undefined,
};

/** Set the (single) workspace folder the extension should see. */
export function setWorkspaceFolder(fsPath: string): void {
  state.workspaceFolders = [{ uri: Uri.file(fsPath), name: 'test', index: 0 }];
}

/** Every file watcher created, so a test can check what is watched and report a change. */
export const watchers: Array<{
  glob: string | RelativePattern;
  fire: (uri?: Uri) => void;
  disposed: boolean;
}> = [];

/** Say that the text of a document changed, as an open output panel does. */
export let changeDocument: (uri: Uri) => void = () => undefined;

/** Move the focus to or away from the window. */
export let focusWindow: (focused: boolean) => void = () => undefined;

const noopDisposable = { dispose: (): void => undefined };

/** Set to keep questions that stop everything on screen until the test answers them. */
export const modal = { answer: undefined as ((choice?: string) => void) | undefined, wait: false };

export const window = {
  activeTextEditor: undefined as unknown,

  createStatusBarItem(_alignment?: StatusBarAlignment, _priority?: number): StatusBarItem {
    const item: StatusBarItem = {
      text: '',
      tooltip: undefined,
      backgroundColor: undefined,
      command: undefined,
      visible: false,
      show() {
        this.visible = true;
      },
      hide() {
        this.visible = false;
      },
      dispose() {
        this.visible = false;
      },
    };
    lastStatusBarItem = item;
    return item;
  },

  createQuickPick<T>(): any {
    // Recorded so tests can assert which row the picker focused.
    const handlers: {
      accept?: () => void;
      hide?: () => void;
      change?: (value: string) => void;
      itemButton?: (event: { button: unknown; item: T }) => unknown;
      titleButton?: (button: unknown) => void;
    } = {};
    // Real VS Code leaves the picker open after an item button unless the handler hides it,
    // so a flow that changes something from a row and then asks the user to choose one is
    // two interactions on one picker. The mock has to allow that or such a flow is untestable.
    let hidden = false;
    let items: T[] = [];
    const picker: any = {
      title: '',
      placeholder: '',
      matchOnDescription: false,
      matchOnDetail: false,
      get items(): T[] {
        return items;
      },
      /** Real VS Code highlights the first match itself when the rows change under a filter. */
      set items(next: T[]) {
        items = next;
        const typed = this.value.toLowerCase();
        this.activeItems = items
          .filter((item) => (item as { label: string }).label.toLowerCase().includes(typed))
          .slice(0, 1);
      },
      selectedItems: [] as T[],
      buttons: [] as unknown[],
      /** What the picker has focused — the row Enter would activate. */
      activeItems: [] as T[],
      value: '',
      onDidAccept(handler: () => void) {
        handlers.accept = handler;
      },
      onDidHide(handler: () => void) {
        handlers.hide = handler;
      },
      onDidChangeValue(handler: (value: string) => void) {
        handlers.change = handler;
      },
      onDidTriggerItemButton(handler: (event: { button: unknown; item: T }) => unknown) {
        handlers.itemButton = handler;
      },
      onDidTriggerButton(handler: (button: unknown) => void) {
        handlers.titleButton = handler;
      },
      async show() {
        // Replay any typing first, so the extension rebuilds its item list exactly as it
        // would for a real user before they pick something.
        const typed = responses.quickPickTyped.shift();
        if (typed !== undefined) {
          this.value = typed;
          handlers.change?.(typed);
        }

        // A queued button click takes priority: the user clicked the pencil rather than
        // selecting the row.
        const buttonChooser = responses.quickPickItemButton.shift() as
          | ((items: T[]) => { item: T; button?: unknown } | T | undefined)
          | undefined;
        if (buttonChooser !== undefined) {
          const chosen = buttonChooser(this.items) as
            | { item?: T; button?: unknown }
            | undefined;
          if (chosen !== undefined) {
            // A test may name the button; otherwise the first one on the row is pressed.
            const item = (chosen.item ?? chosen) as T & { buttons?: unknown[] };
            const button = chosen.button ?? item.buttons?.[0];
            // Awaited, so a handler that asks its own questions finishes before the test's
            // next answer is consumed. Real VS Code ignores the return; nothing depends on it.
            await handlers.itemButton?.({ button, item });
            // Handlers that finish the flow call hide(); those that do not leave the picker
            // up, and the user then chooses a row.
            if (hidden) {
              return;
            }
          } else {
            handlers.hide?.();
            return;
          }
        }

        // A queued title-bar button click, for actions that are not about one row.
        if (responses.quickPickTitleButton.shift() === true) {
          handlers.titleButton?.({});
          return;
        }

        // Then resolve with whatever the test queued, mimicking a user choosing.
        const queued = responses.quickPickAccept.shift();
        if (queued === undefined) {
          handlers.hide?.();
          return;
        }
        const chooser = queued as (items: T[]) => T | undefined;
        const chosen = typeof queued === 'function' ? chooser(this.items) : (queued as T);
        this.selectedItems = chosen === undefined ? [] : [chosen];
        handlers.accept?.();
      },
      hide() {
        hidden = true;
        handlers.hide?.();
      },
      dispose() {
        /* nothing to release */
      },
    };
    lastQuickPick = picker;
    return picker;
  },

  async showInputBox(options?: {
    title?: string;
    value?: string;
    validateInput?: (
      value: string,
    ) => string | { message: string; severity: number } | undefined;
  }): Promise<string | undefined> {
    if (options?.title !== undefined) {
      shown.inputBoxTitles.push(options.title);
    }
    // Real VS Code prefills `value` and returns it when the user presses Enter, so a test
    // that queues nothing gets what the box was showing rather than undefined.
    const queued = responses.inputBox.shift();
    const value = queued === undefined && options?.value !== undefined ? options.value : queued;
    if (value !== undefined && options?.validateInput !== undefined) {
      const result = options.validateInput(value);
      // Info and Warning explain without blocking; only Error refuses the value.
      const problem =
        typeof result === 'object' && result !== null
          ? result.severity === InputBoxValidationSeverity.Error
            ? result.message
            : undefined
          : result;
      if (problem !== undefined) {
        shown.inputRejections.push(problem);
        // Real VS Code refuses to accept the value and leaves the box open; the nearest
        // equivalent here is that the caller never receives it. Tests that mean to exercise a
        // rejection assert on `shown.inputRejections`; one that did not mean to gets a flow
        // that stops, which is loud enough to notice.
        return undefined;
      }
    }
    return value;
  },

  createWebviewPanel(_type: string, title: string): TestWebviewPanel {
    lastPanel = new TestWebviewPanel(title);
    return lastPanel;
  },

  async showQuickPick(items: unknown, options?: { ignoreFocusOut?: boolean }): Promise<unknown> {
    // Clicking elsewhere is how people close a menu. Only a box somebody types into may stay.
    if (options?.ignoreFocusOut === true) {
      throw new Error('A menu must close when the user clicks outside it.');
    }
    const queued = responses.quickPick.shift();
    return typeof queued === 'function'
      ? (queued as (items: unknown) => unknown)(items)
      : queued;
  },

  async showWarningMessage(message: string, ...rest: unknown[]): Promise<string | undefined> {
    // A modal's detail is user-visible text like any other, so it is recorded too — the
    // canary tests that assert no secret is ever shown would otherwise miss it entirely.
    const options = rest[0] as { modal?: boolean; detail?: string } | undefined;
    const detail = typeof options?.detail === 'string' ? ` ${options.detail}` : '';
    shown.warnings.push(message + detail);
    if (modal.wait && options?.modal === true) {
      return new Promise((resolve) => {
        modal.answer = resolve;
      });
    }
    return responses.warningMessage.shift();
  },

  async showErrorMessage(message: string): Promise<undefined> {
    shown.errors.push(message);
    return undefined;
  },

  async showSaveDialog(_options?: unknown): Promise<Uri | undefined> {
    return state.saveDialogResult === undefined ? undefined : Uri.file(state.saveDialogResult);
  },

  async showInformationMessage(message: string, ...rest: unknown[]): Promise<string | undefined> {
    // An options object may carry detail text, which is shown to the user like any other
    // string and so is recorded for the canary tests.
    const options = rest[0] as { detail?: string } | undefined;
    const hasOptions = typeof options === 'object' && options !== null;
    const detail = hasOptions && typeof options.detail === 'string' ? ` ${options.detail}` : '';
    shown.information.push(message + detail);

    const actions = (hasOptions ? rest.slice(1) : rest) as string[];
    // Button labels are user-visible text too, and a test asserting an offer was *not* made
    // cannot fail unless they are recorded somewhere.
    shown.informationActions.push(actions);
    // Only messages that offer actions can be answered; the rest are notifications.
    return actions.length === 0 ? undefined : responses.informationMessage.shift();
  },

  setStatusBarMessage(message: string, _timeout?: number): { dispose(): void } {
    shown.statusMessages.push(message);
    return noopDisposable;
  },

  async showTextDocument(): Promise<undefined> {
    return undefined;
  },

  onDidChangeActiveTextEditor(): { dispose(): void } {
    return noopDisposable;
  },

  onDidChangeWindowState(handler: (change: { focused: boolean }) => void): { dispose(): void } {
    focusWindow = (focused) => handler({ focused });
    return noopDisposable;
  },

  createOutputChannel(name: string): any {
    const channel = {
      name,
      lines: [] as string[],
      appendLine(line: string) {
        this.lines.push(line);
        shown.outputChannel.push(line);
      },
      append(text: string) {
        shown.outputChannel.push(text);
      },
      clear() {
        this.lines.length = 0;
      },
      show() {
        /* nothing to focus in tests */
      },
      hide() {},
      dispose() {},
    };
    return channel;
  },
};

/** VS Code's own version, reported in diagnostics. */
export const version = '1.75.0-test';

export const workspace = {
  get workspaceFolders() {
    return state.workspaceFolders;
  },

  getWorkspaceFolder(_uri: Uri) {
    return state.workspaceFolders?.[0];
  },

  getConfiguration(section: string) {
    return {
      get<T>(key: string): T | undefined {
        return state.configuration[`${section}.${key}`] as T | undefined;
      },
      async update(key: string, value: unknown): Promise<void> {
        // A settings write can fail or be overridden by policy on a managed machine, which is
        // how a list ends up written somewhere the loader never reads.
        if (state.configurationUpdatesPersist) {
          state.configuration[`${section}.${key}`] = value;
        }
      },
    };
  },

  createFileSystemWatcher(glob: string | RelativePattern) {
    const watcher = { glob, fire: (_uri?: Uri): void => undefined, disposed: false };
    watchers.push(watcher);
    return {
      onDidChange: (handler: (uri?: Uri) => void) => {
        watcher.fire = handler;
        return noopDisposable;
      },
      onDidCreate: () => noopDisposable,
      onDidDelete: () => noopDisposable,
      dispose: () => {
        watcher.disposed = true;
      },
    };
  },

  onDidOpenTextDocument(): { dispose(): void } {
    return noopDisposable;
  },

  onDidChangeTextDocument(handler: (event: { document: { uri: Uri } }) => void): {
    dispose(): void;
  } {
    changeDocument = (uri) => handler({ document: { uri } });
    return noopDisposable;
  },

  onDidChangeWorkspaceFolders(): { dispose(): void } {
    return noopDisposable;
  },

  onDidChangeConfiguration(): { dispose(): void } {
    return noopDisposable;
  },

  fs: {
    async readFile(uri: Uri): Promise<Uint8Array> {
       
      return require('fs').readFileSync(uri.fsPath);
    },
    async writeFile(uri: Uri, contents: Uint8Array): Promise<void> {
       
      require('fs').writeFileSync(uri.fsPath, contents);
    },
  },
};

/** Commands registered during activation, so tests can invoke them. */
export const registeredCommands = new Map<string, (...args: unknown[]) => unknown>();

export const commands = {
  registerCommand(id: string, handler: (...args: unknown[]) => unknown): { dispose(): void } {
    registeredCommands.set(id, handler);
    return noopDisposable;
  },

  async executeCommand(id: string, ...args: unknown[]): Promise<unknown> {
    executedCommands.push(id);
    if (prophet.installed && id.startsWith('extension.prophet.command.')) {
      return prophet.run(id);
    }
    const handler = registeredCommands.get(id);
    if (handler === undefined) {
      throw new Error(`command '${id}' not found`);
    }
    return handler(...args);
  },
};

/** Every command the extension asked the editor to run, in order. */
export const executedCommands: string[] = [];

/**
 * Prophet, as far as uploads go.
 *
 * Modelled on what the real extension was seen to do: it uploads to the address it held when
 * uploads *started*, whatever the file says since, and picks a new address up only some time
 * after the file changes. `staleStarts` is how many starts happen before it has.
 */
export const prophet = {
  installed: false,
  /** False for versions without the status tool. */
  reports: true,
  failsToStop: false,
  /** How many questions after a start it is too busy to answer. */
  silentAfterStart: 0,
  silent: 0,
  uploading: undefined as string | undefined,
  staleStarts: 0,
  stale: '',
  /** The code version uploads go to, which it names once connected. Silent when undefined. */
  version: undefined as (() => string) | undefined,
  /** The version that is active on the sandbox. */
  activeVersion: 'v1',
  refuses: false,
  /** What it says when it cannot connect. */
  refusal: 'Validation error: fetch failed',
  /** False until the editor has loaded it. */
  active: true,
  /** Set to keep it busy with its first upload until the test says `Watching files`. */
  busy: false,
  startedAt: [] as number[],
  /** Reads the address in `dw.json`; set by the test. */
  address: (): string => '',
  /** What `dw.json` said each time uploads were stopped. */
  stoppedWhile: [] as string[],
  messages: [] as string[],

  run(id: string): void {
    if (id.endsWith('disable.upload')) {
      if (this.failsToStop) {
        throw new Error('nope');
      }
      if (this.uploading !== undefined) {
        this.stoppedWhile.push(this.address());
        this.messages.push('Stopping');
      }
      this.uploading = undefined;
      return;
    }
    this.uploading = this.staleStarts > 0 ? this.stale : this.address();
    this.staleStarts -= 1;
    this.silent = this.silentAfterStart;
    this.startedAt.push(Date.now());
    this.messages.push(
      'Starting...',
      `dw.json hostname: '${this.uploading}'`,
      "dw.json version: 'undefined'",
    );
    if (this.refuses) {
      this.messages.push(
        'Unable validate connection!',
        this.refusal,
        'Error: TypeError: fetch failed',
        'Trying to re-upload',
      );
    } else if (this.version !== undefined) {
      const version = this.version();
      if (version !== this.activeVersion) {
        this.messages.push(
          `\nWarn: Current code version is "${this.activeVersion}" while uploading is processed into "${version}"\n`,
        );
      }
      this.messages.push(`Current active version is: '${this.activeVersion}'`);
    }
    if (!this.refuses && !this.busy) {
      this.messages.push('Watching files');
    }
  },

  reset(): void {
    this.installed = false;
    this.reports = true;
    this.failsToStop = false;
    this.silentAfterStart = 0;
    this.silent = 0;
    this.uploading = undefined;
    this.staleStarts = 0;
    this.version = undefined;
    this.activeVersion = 'v1';
    this.refuses = false;
    this.refusal = 'Validation error: fetch failed';
    this.active = true;
    this.busy = false;
    this.startedAt.length = 0;
    this.messages.length = 0;
    this.stoppedWhile.length = 0;
  },
};

export const extensions = {
  getExtension(id: string): unknown {
    return prophet.installed && id === 'SqrTT.prophet'
      ? { id, isActive: prophet.active, packageJSON: { version: '1.4.81' } }
      : undefined;
  },
};

export const lm = {
  async invokeTool(name: string): Promise<{ content: Array<{ value: string }> }> {
    if (!prophet.installed || !prophet.reports || name !== 'sfcc_upload_status') {
      throw new Error('Tool not found');
    }
    if (prophet.silent > 0) {
      prophet.silent -= 1;
      return new Promise(() => undefined);
    }
    return { content: [{ value: 'status' }, { value: prophet.messages.join('\n') }] };
  },
};

export const env = {
  async openExternal(uri: Uri): Promise<boolean> {
    shown.openedExternal.push(uri.toString());
    return true;
  },
};

/** A stand-in `SecretStorage` backed by a Map, mirroring the real API's shape. */
export class TestSecretStorage {
  readonly secrets = new Map<string, string>();

  async get(key: string): Promise<string | undefined> {
    return this.secrets.get(key);
  }

  async store(key: string, value: string): Promise<void> {
    this.secrets.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.secrets.delete(key);
  }

  onDidChange(): { dispose(): void } {
    return noopDisposable;
  }
}
