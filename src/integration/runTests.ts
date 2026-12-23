import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runTests } from '@vscode/test-electron';

/**
 * Launches a real VS Code with this extension, a workspace folder under a
 * mapped path, and user settings containing the mapping, then runs
 * `integration/suite.js` inside the extension host.
 */
async function main(): Promise<void> {
  const extensionDevelopmentPath = path.resolve(__dirname, '../../');
  const extensionTestsPath = path.resolve(__dirname, './suite');

  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'ccdbf-'));
  const clientRoot = path.join(sandbox, 'repos', 'client-abc');
  const workspace = path.join(clientRoot, 'some-service');
  const configDir = path.join(sandbox, '.claude-abc');
  const userDataDir = path.join(sandbox, 'user-data');
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(path.join(userDataDir, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(userDataDir, 'User', 'settings.json'),
    JSON.stringify({ 'claudeConfigDirByFolder.mapping': { [clientRoot]: configDir } }, null, 2),
  );

  // Simulate an inherited value so the test proves it was overridden, not merely absent.
  process.env.CLAUDE_CONFIG_DIR = path.join(sandbox, 'inherited');
  process.env.CCDBF_EXPECTED_DIR = configDir;

  try {
    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: [
        workspace,
        '--user-data-dir',
        userDataDir,
        '--disable-extensions',
        '--disable-workspace-trust',
        '--skip-welcome',
        '--skip-release-notes',
      ],
    });
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Integration tests failed:', err);
  process.exit(1);
});
