import * as os from 'os';
import * as vscode from 'vscode';
import { resolveConfigDir, Resolution, normalizeForCompare } from './resolve';

const ENV_VAR = 'CLAUDE_CONFIG_DIR';
const SECTION = 'claudeConfigDirByFolder';
const CLAUDE_EXTENSION_ID = 'anthropic.claude-code';

let output: vscode.OutputChannel;
let statusItem: vscode.StatusBarItem;
let current: Resolution = { kind: 'none', matches: [] };
/** Value of CLAUDE_CONFIG_DIR before this extension touched it, so it can be restored. */
let inheritedValue: string | undefined;
let warnedAboutOverride = false;

/** Read-only API returned from `activate`, for tests and other extensions. */
export interface ClaudeConfigDirApi {
  getResolution(): Resolution;
}

export function activate(context: vscode.ExtensionContext): ClaudeConfigDirApi {
  inheritedValue = process.env[ENV_VAR];
  // Apply synchronously, before any await, so the Claude Code extension
  // (activated later on `onStartupFinished`) spawns the CLI with the variable set.
  current = computeResolution();
  applyToProcessEnv(current);

  output = vscode.window.createOutputChannel('Claude Config Dir by Folder');
  statusItem = vscode.window.createStatusBarItem('claudeConfigDirByFolder.status', vscode.StatusBarAlignment.Left, 0);
  statusItem.name = 'Claude Config Dir';
  statusItem.command = `${SECTION}.showResolved`;
  context.subscriptions.push(output, statusItem);

  applyToTerminals(context, current);
  updateStatusBar(current);
  log(describe(current));
  reportConflict(current);
  warnIfClaudeSettingOverrides();

  if (current.kind === 'match' && isClaudeActive()) {
    void promptReload('Claude Code was already running when the per-folder config directory was applied.');
  }

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => refresh(context, 'workspace folders changed')),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(SECTION)) {
        refresh(context, 'settings changed');
      }
      if (e.affectsConfiguration('claudeCode.environmentVariables')) {
        warnedAboutOverride = false;
        warnIfClaudeSettingOverrides();
      }
    }),
    vscode.commands.registerCommand(`${SECTION}.showResolved`, showResolved),
    vscode.commands.registerCommand(`${SECTION}.addMapping`, addMapping),
  );

  return { getResolution: () => current };
}

export function deactivate(): void {
  restoreProcessEnv();
}

function config(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration(SECTION);
}

function computeResolution(): Resolution {
  const mapping = config().get<Record<string, unknown>>('mapping') ?? {};
  const folders = (vscode.workspace.workspaceFolders ?? [])
    .filter((f) => f.uri.scheme === 'file')
    .map((f) => f.uri.fsPath);
  return resolveConfigDir({ folders, mapping, homedir: os.homedir() });
}

function applyToProcessEnv(res: Resolution): void {
  if (res.kind === 'match') {
    process.env[ENV_VAR] = res.configDir;
  } else {
    restoreProcessEnv();
  }
}

function restoreProcessEnv(): void {
  if (inheritedValue === undefined) {
    delete process.env[ENV_VAR];
  } else {
    process.env[ENV_VAR] = inheritedValue;
  }
}

function applyToTerminals(context: vscode.ExtensionContext, res: Resolution): void {
  const collection = context.environmentVariableCollection;
  const enabled = config().get<boolean>('applyToTerminals') ?? true;
  if (res.kind === 'match' && enabled) {
    collection.description = `Claude Code uses ${res.configDir} in this workspace`;
    collection.replace(ENV_VAR, res.configDir);
  } else {
    collection.clear();
  }
}

function refresh(context: vscode.ExtensionContext, reason: string): void {
  const next = computeResolution();
  const changed = effectiveDir(next) !== effectiveDir(current);
  current = next;
  applyToProcessEnv(current);
  applyToTerminals(context, current);
  updateStatusBar(current);
  log(`${reason}: ${describe(current)}`);
  reportConflict(current);
  if (changed && isClaudeActive()) {
    void promptReload('The Claude config directory for this window changed.');
  }
}

function effectiveDir(res: Resolution): string | undefined {
  return res.kind === 'match' ? normalizeForCompare(res.configDir) : undefined;
}

function isClaudeActive(): boolean {
  return vscode.extensions.getExtension(CLAUDE_EXTENSION_ID)?.isActive ?? false;
}

function describe(res: Resolution): string {
  switch (res.kind) {
    case 'none':
      return `no mapping matched; ${ENV_VAR} left unchanged (${inheritedValue ?? 'unset'})`;
    case 'match':
      return `${ENV_VAR}=${res.configDir} (via ${res.matches.map((m) => `"${m.key}" for ${m.folder}`).join('; ')})`;
    case 'conflict':
      return `conflict, nothing applied: ${res.matches.map((m) => `${m.folder} -> ${m.configDir}`).join('; ')}`;
  }
}

function updateStatusBar(res: Resolution): void {
  if (!(config().get<boolean>('showStatusBarItem') ?? true) || res.kind === 'none') {
    statusItem.hide();
    return;
  }
  if (res.kind === 'conflict') {
    statusItem.text = '$(warning) Claude: conflicting config dirs';
    statusItem.tooltip = 'Workspace folders map to different Claude config directories. Nothing was applied.';
    statusItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
  } else {
    statusItem.text = `$(account) Claude: ${shorten(res.configDir)}`;
    statusItem.tooltip = new vscode.MarkdownString(`**${ENV_VAR}** = \`${res.configDir}\`\n\nMatched by \`${res.matches[0].key}\``);
    statusItem.backgroundColor = undefined;
  }
  statusItem.show();
}

function shorten(dir: string): string {
  const home = os.homedir();
  const norm = normalizeForCompare(dir);
  const normHome = normalizeForCompare(home);
  if (norm === normHome) {
    return '~';
  }
  if (norm.startsWith(normHome + (process.platform === 'win32' ? '\\' : '/'))) {
    return '~' + dir.slice(home.length);
  }
  return dir;
}

function reportConflict(res: Resolution): void {
  if (res.kind !== 'conflict') {
    return;
  }
  const detail = res.matches.map((m) => `${m.folder} → ${m.configDir}`).join('\n');
  void vscode.window
    .showWarningMessage(
      `Claude Config Dir: workspace folders map to different config directories, so none was applied.\n${detail}`,
      'Open Settings',
    )
    .then((choice) => {
      if (choice) {
        void vscode.commands.executeCommand('workbench.action.openSettingsJson', { revealSetting: { key: `${SECTION}.mapping` } });
      }
    });
}

function warnIfClaudeSettingOverrides(): void {
  if (warnedAboutOverride || current.kind !== 'match') {
    return;
  }
  const inspected = vscode.workspace.getConfiguration('claudeCode').inspect<Array<{ name?: string }>>('environmentVariables');
  const entries = inspected?.globalValue ?? [];
  if (entries.some((e) => e?.name === ENV_VAR)) {
    warnedAboutOverride = true;
    void vscode.window
      .showWarningMessage(
        `"claudeCode.environmentVariables" sets ${ENV_VAR}, which overrides the per-folder mapping for Claude Code chat sessions. Remove it there to let the mapping take effect.`,
        'Open Settings',
      )
      .then((choice) => {
        if (choice) {
          void vscode.commands.executeCommand('workbench.action.openSettingsJson', {
            revealSetting: { key: 'claudeCode.environmentVariables' },
          });
        }
      });
  }
}

async function promptReload(message: string): Promise<void> {
  const choice = await vscode.window.showInformationMessage(`${message} Reload the window so Claude Code picks it up.`, 'Reload Window');
  if (choice) {
    await vscode.commands.executeCommand('workbench.action.reloadWindow');
  }
}

async function showResolved(): Promise<void> {
  const res = current;
  const message =
    res.kind === 'match'
      ? `${ENV_VAR} = ${res.configDir}`
      : res.kind === 'conflict'
        ? 'Conflicting mappings; nothing applied.'
        : `No mapping matched. Claude Code uses ${inheritedValue ?? '~/.claude'}.`;
  const choice = await vscode.window.showInformationMessage(`Claude Config Dir: ${message}`, 'Show Log', 'Open Settings');
  if (choice === 'Show Log') {
    output.show();
  } else if (choice === 'Open Settings') {
    await vscode.commands.executeCommand('workbench.action.openSettingsJson', { revealSetting: { key: `${SECTION}.mapping` } });
  }
}

async function addMapping(): Promise<void> {
  const folders = vscode.workspace.workspaceFolders?.filter((f) => f.uri.scheme === 'file') ?? [];
  let folderPath: string | undefined;
  if (folders.length === 0) {
    const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, title: 'Folder to map' });
    folderPath = picked?.[0]?.fsPath;
  } else if (folders.length === 1) {
    folderPath = folders[0].uri.fsPath;
  } else {
    const pick = await vscode.window.showQuickPick(
      folders.map((f) => ({ label: f.name, description: f.uri.fsPath, path: f.uri.fsPath })),
      { title: 'Workspace folder to map' },
    );
    folderPath = pick?.path;
  }
  if (!folderPath) {
    return;
  }

  const key = await vscode.window.showInputBox({
    title: 'Folder path (this folder and everything below it)',
    value: folderPath,
    prompt: 'Edit to map a parent folder instead, e.g. the directory holding all repos of one client.',
  });
  if (!key) {
    return;
  }
  const configDir = await vscode.window.showInputBox({
    title: `${ENV_VAR} for ${key}`,
    placeHolder: '~/.claude-client-abc',
    prompt: 'Config directory Claude Code should use for this folder.',
    validateInput: (v) => (v.trim() ? undefined : 'Enter a directory path'),
  });
  if (!configDir) {
    return;
  }

  const mapping = { ...(config().get<Record<string, string>>('mapping') ?? {}) };
  mapping[key] = configDir.trim();
  await config().update('mapping', mapping, vscode.ConfigurationTarget.Global);
}

function log(message: string): void {
  output.appendLine(`[${new Date().toISOString()}] ${message}`);
}
