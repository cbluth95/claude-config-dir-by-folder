import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { ClaudeConfigDirApi } from '../extension';

const EXTENSION_ID = 'cbluth95.claude-config-dir-by-folder';

/** Entry point called by @vscode/test-electron inside the extension host. */
export async function run(): Promise<void> {
  const expected = process.env.CCDBF_EXPECTED_DIR;
  assert.ok(expected, 'CCDBF_EXPECTED_DIR must be set by the runner');

  const ext = vscode.extensions.getExtension<ClaudeConfigDirApi>(EXTENSION_ID);
  assert.ok(ext, `extension ${EXTENSION_ID} not found`);

  // `*` activation should already have run; this just awaits it if not.
  const api = await ext.activate();
  assert.ok(ext.isActive, 'extension did not activate');

  const res = api.getResolution();
  assert.equal(res.kind, 'match', `expected a match, got ${JSON.stringify(res)}`);
  assert.equal(res.kind === 'match' && res.configDir, expected);

  assert.equal(process.env.CLAUDE_CONFIG_DIR, expected, 'extension host env was not updated');

  const commands = await vscode.commands.getCommands(true);
  assert.ok(commands.includes('claudeConfigDirByFolder.showResolved'), 'showResolved command not registered');
  assert.ok(commands.includes('claudeConfigDirByFolder.addMapping'), 'addMapping command not registered');

  const terminalValue = await readEnvFromTerminal('CLAUDE_CONFIG_DIR');
  assert.equal(terminalValue, expected, 'integrated terminal did not receive CLAUDE_CONFIG_DIR');

  console.log(`OK: CLAUDE_CONFIG_DIR=${expected} in extension host and integrated terminal`);
}

async function readEnvFromTerminal(name: string): Promise<string> {
  const outFile = path.join(os.tmpdir(), `ccdbf-term-${process.pid}.txt`);
  fs.rmSync(outFile, { force: true });

  const isWin = process.platform === 'win32';
  const terminal = vscode.window.createTerminal({
    name: 'ccdbf-probe',
    shellPath: isWin ? 'powershell.exe' : '/bin/sh',
    shellArgs: isWin
      ? ['-NoProfile', '-NonInteractive', '-Command', `[IO.File]::WriteAllText('${outFile}', [string]$env:${name}); exit`]
      : ['-c', `printf '%s' "$${name}" > '${outFile}'; exit`],
  });

  try {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      if (fs.existsSync(outFile)) {
        const value = fs.readFileSync(outFile, 'utf8').trim();
        if (value.length > 0) {
          return value;
        }
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('timed out waiting for terminal probe output');
  } finally {
    terminal.dispose();
    fs.rmSync(outFile, { force: true });
  }
}
