import assert from 'node:assert/strict';
import Module from 'node:module';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, it } from 'node:test';

const ENV_VAR = 'CLAUDE_CONFIG_DIR';

interface MockState {
  folders: string[];
  settings: Record<string, unknown>;
  claudeEnv?: Array<{ name: string; value: string }>;
  claudeActive: boolean;
  terminalEnv: Map<string, string>;
  terminalCleared: number;
  warnings: string[];
  infos: string[];
  statusText?: string;
  statusVisible: boolean;
  configListeners: Array<(e: { affectsConfiguration(s: string): boolean }) => void>;
  folderListeners: Array<() => void>;
}

function createVscodeMock(state: MockState) {
  const disposable = { dispose() {} };
  return {
    StatusBarAlignment: { Left: 1, Right: 2 },
    ConfigurationTarget: { Global: 1 },
    ThemeColor: class {
      constructor(public id: string) {}
    },
    MarkdownString: class {
      constructor(public value: string) {}
    },
    window: {
      createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }),
      createStatusBarItem: () => ({
        show() {
          state.statusVisible = true;
        },
        hide() {
          state.statusVisible = false;
        },
        set text(v: string) {
          state.statusText = v;
        },
        dispose() {},
      }),
      showWarningMessage: (m: string) => {
        state.warnings.push(m);
        return Promise.resolve(undefined);
      },
      showInformationMessage: (m: string) => {
        state.infos.push(m);
        return Promise.resolve(undefined);
      },
    },
    workspace: {
      get workspaceFolders() {
        return state.folders.map((p) => ({ name: path.basename(p), uri: { scheme: 'file', fsPath: p } }));
      },
      getConfiguration: (section: string) => ({
        get: (key: string) => (section === 'claudeConfigDirByFolder' ? state.settings[key] : undefined),
        inspect: (key: string) =>
          section === 'claudeCode' && key === 'environmentVariables' ? { globalValue: state.claudeEnv } : undefined,
        update: () => Promise.resolve(),
      }),
      onDidChangeWorkspaceFolders: (fn: () => void) => {
        state.folderListeners.push(fn);
        return disposable;
      },
      onDidChangeConfiguration: (fn: (e: { affectsConfiguration(s: string): boolean }) => void) => {
        state.configListeners.push(fn);
        return disposable;
      },
    },
    extensions: {
      getExtension: (id: string) => (id === 'anthropic.claude-code' ? { isActive: state.claudeActive } : undefined),
    },
    commands: {
      registerCommand: () => disposable,
      executeCommand: () => Promise.resolve(),
    },
  };
}

function makeContext(state: MockState) {
  return {
    subscriptions: [] as Array<{ dispose(): void }>,
    environmentVariableCollection: {
      description: '',
      replace(name: string, value: string) {
        state.terminalEnv.set(name, value);
      },
      clear() {
        state.terminalCleared++;
        state.terminalEnv.clear();
      },
    },
  };
}

const home = os.homedir();
const abcRepo = path.join(home, 'repos', 'client-abc', 'app');
const xyzRepo = path.join(home, 'repos', 'client-xyz', 'api');
const abcDir = path.join(home, '.claude-abc');
const xyzDir = path.join(home, '.claude-xyz');
const mapping = {
  [path.join(home, 'repos', 'client-abc')]: abcDir,
  [path.join(home, 'repos', 'client-xyz')]: xyzDir,
};

describe('extension activation wiring', () => {
  const moduleLoader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
  const originalLoad = moduleLoader._load;
  const extensionPath = require.resolve('../extension');
  let state: MockState;
  let originalEnv: string | undefined;

  function loadExtension() {
    moduleLoader._load = function (request: string, ...rest: unknown[]) {
      return request === 'vscode' ? createVscodeMock(state) : originalLoad.call(this, request, ...rest);
    };
    delete require.cache[extensionPath];
    return require('../extension') as { activate(ctx: unknown): void; deactivate(): void };
  }

  beforeEach(() => {
    originalEnv = process.env[ENV_VAR];
    delete process.env[ENV_VAR];
    state = {
      folders: [],
      settings: { mapping, applyToTerminals: true, showStatusBarItem: true },
      claudeActive: false,
      terminalEnv: new Map(),
      terminalCleared: 0,
      warnings: [],
      infos: [],
      statusVisible: false,
      configListeners: [],
      folderListeners: [],
    };
  });

  afterEach(() => {
    moduleLoader._load = originalLoad;
    delete require.cache[extensionPath];
    if (originalEnv === undefined) {
      delete process.env[ENV_VAR];
    } else {
      process.env[ENV_VAR] = originalEnv;
    }
  });

  it('sets CLAUDE_CONFIG_DIR in process.env and terminals synchronously during activate', () => {
    state.folders = [abcRepo];
    const ext = loadExtension();
    ext.activate(makeContext(state));
    assert.equal(process.env[ENV_VAR], abcDir);
    assert.equal(state.terminalEnv.get(ENV_VAR), abcDir);
    assert.equal(state.statusVisible, true);
    assert.match(state.statusText ?? '', /Claude:/);
    assert.deepEqual(state.warnings, []);
    assert.deepEqual(state.infos, []);
  });

  it('leaves the environment untouched when nothing matches', () => {
    process.env[ENV_VAR] = '/inherited';
    state.folders = [path.join(home, 'personal')];
    loadExtension().activate(makeContext(state));
    assert.equal(process.env[ENV_VAR], '/inherited');
    assert.equal(state.terminalEnv.has(ENV_VAR), false);
    assert.equal(state.statusVisible, false);
  });

  it('warns and applies nothing on a multi-root conflict', () => {
    state.folders = [abcRepo, xyzRepo];
    loadExtension().activate(makeContext(state));
    assert.equal(process.env[ENV_VAR], undefined);
    assert.equal(state.terminalEnv.has(ENV_VAR), false);
    assert.equal(state.warnings.length, 1);
    assert.match(state.warnings[0], /different config directories/);
    assert.match(state.statusText ?? '', /conflicting/);
  });

  it('prompts to reload when Claude Code was already active', () => {
    state.folders = [abcRepo];
    state.claudeActive = true;
    loadExtension().activate(makeContext(state));
    assert.equal(state.infos.length, 1);
    assert.match(state.infos[0], /Reload/);
  });

  it('warns when claudeCode.environmentVariables overrides the mapping', () => {
    state.folders = [abcRepo];
    state.claudeEnv = [{ name: ENV_VAR, value: '/elsewhere' }];
    loadExtension().activate(makeContext(state));
    assert.equal(state.warnings.length, 1);
    assert.match(state.warnings[0], /claudeCode\.environmentVariables/);
  });

  it('re-resolves on workspace folder changes and prompts to reload if the value changed', () => {
    state.folders = [abcRepo];
    state.claudeActive = true;
    loadExtension().activate(makeContext(state));
    state.infos.length = 0;

    state.folders = [xyzRepo];
    state.folderListeners.forEach((fn) => fn());
    assert.equal(process.env[ENV_VAR], xyzDir);
    assert.equal(state.terminalEnv.get(ENV_VAR), xyzDir);
    assert.equal(state.infos.length, 1);
  });

  it('respects applyToTerminals=false', () => {
    state.folders = [abcRepo];
    state.settings = { ...state.settings, applyToTerminals: false };
    loadExtension().activate(makeContext(state));
    assert.equal(process.env[ENV_VAR], abcDir);
    assert.equal(state.terminalEnv.has(ENV_VAR), false);
  });

  it('restores the inherited value on deactivate', () => {
    process.env[ENV_VAR] = '/inherited';
    state.folders = [abcRepo];
    const ext = loadExtension();
    ext.activate(makeContext(state));
    assert.equal(process.env[ENV_VAR], abcDir);
    ext.deactivate();
    assert.equal(process.env[ENV_VAR], '/inherited');
  });
});
